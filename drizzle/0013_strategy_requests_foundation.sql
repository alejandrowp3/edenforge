-- Drizzle applies this migration in one transaction.
SELECT pg_advisory_xact_lock(983042);
DO $$
BEGIN
  PERFORM 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('disabled','ready')
      AND schema_capability=3 AND recovery_capability=3 FOR UPDATE;
  IF NOT FOUND OR current_user <> session_user OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Strategy Requests requires the eligible capability-3 migration owner';
  END IF;
END $$;

ALTER TABLE edenforge.cloud_team_control_backing
  DROP CONSTRAINT cloud_team_control_backing_schema_capability_check,
  DROP CONSTRAINT cloud_team_control_backing_recovery_capability_check,
  ALTER COLUMN schema_capability SET DEFAULT 4,
  ALTER COLUMN recovery_capability SET DEFAULT 4,
  ADD COLUMN strategy_lineage_id uuid,
  ADD COLUMN strategy_requests_activated_at timestamptz,
  ADD COLUMN strategy_activation_generation uuid,
  ADD COLUMN strategy_activation_release text,
  ADD COLUMN strategy_rotation_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN strategy_cut_sequence bigint,
  ADD COLUMN strategy_cut_nonce uuid,
  ADD COLUMN strategy_cut_issued_at timestamptz,
  ADD CONSTRAINT strategy_activation_lineage CHECK (
    strategy_requests_activated_at IS NULL OR strategy_lineage_id IS NOT NULL),
  ADD CONSTRAINT strategy_activation_provenance CHECK (
    (strategy_requests_activated_at IS NULL)=(strategy_activation_generation IS NULL)
    AND (strategy_requests_activated_at IS NULL)=(strategy_activation_release IS NULL)
    AND (strategy_activation_release IS NULL OR strategy_activation_release ~ '^[0-9a-f]{40}$')),
  ADD CONSTRAINT strategy_rotation_fence CHECK (NOT strategy_rotation_pending OR
    (state='restore-blocked' AND strategy_requests_activated_at IS NOT NULL)),
  -- A cut identity is issued at the source before a capture is taken, so the
  -- three fields only ever move together and a sequence is a positive integer.
  ADD CONSTRAINT strategy_cut_identity CHECK (
    (strategy_cut_sequence IS NULL)=(strategy_cut_nonce IS NULL)
    AND (strategy_cut_sequence IS NULL)=(strategy_cut_issued_at IS NULL)
    AND (strategy_cut_sequence IS NULL OR strategy_cut_sequence > 0));

CREATE FUNCTION edenforge.keep_strategy_activation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF OLD.strategy_lineage_id IS NOT NULL AND
       NEW.strategy_lineage_id IS DISTINCT FROM OLD.strategy_lineage_id OR
     OLD.strategy_requests_activated_at IS NOT NULL AND
       NEW.strategy_requests_activated_at IS DISTINCT FROM OLD.strategy_requests_activated_at OR
     OLD.strategy_activation_generation IS NOT NULL AND
       NEW.strategy_activation_generation IS DISTINCT FROM OLD.strategy_activation_generation OR
     OLD.strategy_activation_release IS NOT NULL AND
       NEW.strategy_activation_release IS DISTINCT FROM OLD.strategy_activation_release THEN
    RAISE EXCEPTION 'Strategy recovery lineage and activation are permanent';
  END IF;
  IF OLD.strategy_rotation_pending AND NOT NEW.strategy_rotation_pending AND
     current_setting('edenforge.restore_v3',true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Finish link rotation before reopening recovery';
  END IF;
  -- Cut identity is stamped at capture and only ever moves forward, so an older
  -- copy of this installation cannot acquire a newer one by being exported
  -- later. A restore brings the captured identity with it, which is the one
  -- case where it may be replaced wholesale.
  IF NEW.strategy_cut_sequence IS DISTINCT FROM OLD.strategy_cut_sequence AND
     current_setting('edenforge.restore_v3',true) IS DISTINCT FROM 'on' THEN
    IF OLD.strategy_cut_sequence IS NOT NULL AND
       (NEW.strategy_cut_sequence IS NULL OR
        NEW.strategy_cut_sequence <= OLD.strategy_cut_sequence) THEN
      RAISE EXCEPTION 'Recovery cut identity only moves forward';
    END IF;
    IF NEW.state NOT IN ('disabled','ready') THEN
      RAISE EXCEPTION 'Only an open recovery source can be issued a cut identity';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION edenforge.keep_strategy_activation() FROM PUBLIC;
CREATE TRIGGER keep_strategy_activation BEFORE UPDATE ON edenforge.cloud_team_control_backing
  FOR EACH ROW EXECUTE FUNCTION edenforge.keep_strategy_activation();

CREATE OR REPLACE FUNCTION edenforge.team_share_capability_guard() RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing WHERE singleton
                  AND schema_capability=4 AND recovery_capability=4) THEN
    RAISE EXCEPTION 'Recovery capability is unavailable';
  END IF;
  IF session_user = 'edenforge_runtime' THEN
    IF current_setting('edenforge.runtime_capability',true) IS DISTINCT FROM '4' THEN
      RAISE EXCEPTION 'Use the capability-4 EdenForge runtime';
    END IF;
  ELSIF session_user <> pg_get_userbyid((SELECT relowner FROM pg_class
          WHERE oid='edenforge.cloud_team_control_backing'::regclass))
    OR current_setting('edenforge.maintenance_capability',true) IS DISTINCT FROM 'strategy-requests-v4' THEN
    RAISE EXCEPTION 'Use the capability-4 EdenForge maintenance tools';
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION edenforge.recovery_write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE current_state text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(983042);
  SELECT state INTO current_state FROM edenforge.cloud_team_control;
  IF current_state IS NULL OR current_state='fenced' OR
     (current_state='restore-blocked' AND (
       session_user='edenforge_runtime' OR
       current_setting('edenforge.maintenance_capability',true) IS DISTINCT FROM 'strategy-requests-v4' OR
       current_setting('edenforge.restore_v3',true) IS DISTINCT FROM 'on')) THEN
    RAISE EXCEPTION 'EdenForge recovery fence is closed';
  END IF;
  RETURN NULL;
END $$;

CREATE TABLE edenforge.strategy_requests (
  id uuid PRIMARY KEY CHECK (substring(id::text,15,1)='7' AND substring(id::text,20,1) IN ('8','9','a','b')),
  owner_id text NOT NULL CHECK (owner_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(description)<=2000),
  constraints jsonb NOT NULL DEFAULT '[]' CHECK (
    jsonb_typeof(constraints)='array' AND jsonb_array_length(constraints)<=8 AND octet_length(constraints::text)<=4096),
  videos jsonb NOT NULL DEFAULT '[]' CHECK (
    jsonb_typeof(videos)='array' AND jsonb_array_length(videos)<=3 AND octet_length(videos::text)<=4096),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  closed_at timestamptz,
  expires_at timestamptz NOT NULL,
  link_generation integer NOT NULL DEFAULT 1 CHECK (link_generation>0),
  link_namespace uuid NOT NULL DEFAULT gen_random_uuid(),
  key_version smallint NOT NULL CHECK (key_version>0),
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  snapshot jsonb NOT NULL CHECK ((jsonb_typeof(snapshot)='object'
    AND snapshot->'version'='1'::jsonb AND octet_length(snapshot::text)<=524288) IS TRUE),
  snapshot_version integer NOT NULL DEFAULT 1 CHECK (snapshot_version>0),
  snapshot_refreshed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  snapshot_history jsonb NOT NULL DEFAULT '[]' CHECK (
    jsonb_typeof(snapshot_history)='array' AND jsonb_array_length(snapshot_history)<=32
    AND octet_length(snapshot_history::text)<=16384),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  next_handle integer NOT NULL DEFAULT 1 CHECK (next_handle>0),
  CHECK ((status='closed')=(closed_at IS NOT NULL))
);
CREATE INDEX strategy_requests_owner_order ON edenforge.strategy_requests(owner_id,created_at DESC);

CREATE TABLE edenforge.strategy_request_contributors (
  request_id uuid NOT NULL REFERENCES edenforge.strategy_requests ON DELETE CASCADE,
  contributor_id text NOT NULL CHECK (contributor_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  handle integer NOT NULL CHECK (handle>0),
  alias_history jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(alias_history)='array'
    AND jsonb_array_length(alias_history)<=3 AND octet_length(alias_history::text)<=1024),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (request_id,contributor_id),
  UNIQUE (request_id,handle)
);
CREATE INDEX strategy_request_contributors_account ON edenforge.strategy_request_contributors(contributor_id);

CREATE TABLE edenforge.strategy_proposals (
  id uuid PRIMARY KEY CHECK (substring(id::text,15,1)='7' AND substring(id::text,20,1) IN ('8','9','a','b')),
  request_id uuid NOT NULL,
  contributor_id text NOT NULL,
  alias text NOT NULL CHECK (length(alias) BETWEEN 1 AND 40),
  content jsonb NOT NULL CHECK ((jsonb_typeof(content)='object'
    AND content->'version'='1'::jsonb AND octet_length(content::text)<=131072) IS TRUE),
  snapshot_version integer NOT NULL CHECK (snapshot_version>0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','withdrawn')),
  hidden boolean NOT NULL DEFAULT false,
  requester_seen_revision integer NOT NULL DEFAULT 0 CHECK (requester_seen_revision BETWEEN 0 AND revision),
  requester_saved_at timestamptz,
  requester_saved_revision integer CHECK (requester_saved_revision BETWEEN 1 AND revision),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (request_id,contributor_id) REFERENCES edenforge.strategy_request_contributors ON DELETE CASCADE,
  CHECK ((state='withdrawn' AND content='{"version":1,"withdrawn":true}'::jsonb) OR
         (state='active' AND NOT (content ? 'withdrawn')))
);
CREATE INDEX strategy_proposals_request_state ON edenforge.strategy_proposals(request_id,state,hidden);
CREATE INDEX strategy_proposals_contributor_order ON edenforge.strategy_proposals(contributor_id,updated_at DESC);
CREATE INDEX strategy_proposals_unread ON edenforge.strategy_proposals(request_id)
  WHERE state='active' AND NOT hidden AND revision>requester_seen_revision;

CREATE TABLE edenforge.strategy_request_blocks (
  request_id uuid NOT NULL,
  contributor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (request_id,contributor_id),
  FOREIGN KEY (request_id,contributor_id) REFERENCES edenforge.strategy_request_contributors ON DELETE CASCADE
);
CREATE INDEX strategy_request_blocks_account ON edenforge.strategy_request_blocks(contributor_id);

CREATE TABLE edenforge.strategy_request_deletions (
  request_digest text PRIMARY KEY CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  deleted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE edenforge.strategy_commands (
  owner_id text NOT NULL CHECK (owner_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  command_id uuid NOT NULL CHECK (substring(command_id::text,15,1)='7' AND substring(command_id::text,20,1) IN ('8','9','a','b')),
  operation text NOT NULL CHECK (operation IN ('create','edit','refresh','replace','extend','close','reopen','hide','restore','block','unblock')),
  subject_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object' AND octet_length(result::text)<=2048),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id,command_id)
);
CREATE INDEX strategy_commands_expiry ON edenforge.strategy_commands(expires_at);

CREATE TABLE edenforge.strategy_command_counts (
  owner_id text PRIMARY KEY CHECK (owner_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  receipts integer NOT NULL CHECK (receipts BETWEEN 0 AND 256)
);
CREATE TABLE edenforge.strategy_write_budget (
  owner_id text NOT NULL CHECK (owner_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('request','proposal')),
  count integer NOT NULL CHECK (count BETWEEN 1 AND 256),
  PRIMARY KEY (owner_id,day,kind)
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'strategy_requests','strategy_request_contributors','strategy_proposals','strategy_request_blocks',
    'strategy_request_deletions','strategy_commands','strategy_command_counts','strategy_write_budget'
  ] LOOP
    EXECUTE format('ALTER TABLE edenforge.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE edenforge.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY recovery_owner ON edenforge.%I TO %I USING (true) WITH CHECK (true)',relation,current_user);
    EXECUTE format('REVOKE ALL ON edenforge.%I FROM PUBLIC,edenforge_runtime',relation);
    EXECUTE format('CREATE TRIGGER recovery_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON edenforge.%I FOR EACH STATEMENT EXECUTE FUNCTION edenforge.recovery_write_guard()',relation);
  END LOOP;
END $$;
CREATE FUNCTION edenforge.strategy_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('ready','disabled') AND schema_capability=4 AND recovery_capability=4
      AND strategy_requests_activated_at IS NOT NULL)
    AND current_setting('edenforge.runtime_capability',true) IS NOT DISTINCT FROM '4';
$$;

CREATE FUNCTION edenforge.strategy_actor() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT account FROM (SELECT nullif(current_setting('edenforge.user_id',true),'') AS account) AS caller
  WHERE account ~ '^[A-Za-z0-9_-]{1,255}$' AND edenforge.strategy_enabled()
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions
      WHERE account_digest=encode(sha256(convert_to(account,'UTF8')),'hex'));
$$;

CREATE POLICY strategy_request_self ON edenforge.strategy_requests FOR SELECT TO edenforge_runtime
  USING (owner_id=(SELECT edenforge.strategy_actor()));
CREATE POLICY strategy_contributor_requester ON edenforge.strategy_request_contributors FOR SELECT TO edenforge_runtime
  USING (EXISTS (SELECT 1 FROM edenforge.strategy_requests WHERE id=request_id));
CREATE POLICY strategy_blocks_requester ON edenforge.strategy_request_blocks FOR SELECT TO edenforge_runtime
  USING (EXISTS (SELECT 1 FROM edenforge.strategy_requests WHERE id=request_id));
CREATE POLICY strategy_proposal_pair ON edenforge.strategy_proposals FOR SELECT TO edenforge_runtime
  USING (contributor_id=(SELECT edenforge.strategy_actor()) OR
    (NOT hidden AND NOT EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
       WHERE b.request_id=strategy_proposals.request_id AND b.contributor_id=strategy_proposals.contributor_id)
     AND EXISTS (SELECT 1 FROM edenforge.strategy_requests WHERE id=request_id)));

CREATE POLICY strategy_command_self ON edenforge.strategy_commands FOR SELECT TO edenforge_runtime
  USING (owner_id=(SELECT edenforge.strategy_actor()));
CREATE POLICY strategy_count_self ON edenforge.strategy_command_counts FOR SELECT TO edenforge_runtime
  USING (owner_id=(SELECT edenforge.strategy_actor()));
CREATE POLICY strategy_budget_self ON edenforge.strategy_write_budget FOR SELECT TO edenforge_runtime
  USING (owner_id=(SELECT edenforge.strategy_actor()));

GRANT SELECT (id,owner_id,title,description,constraints,videos,status,created_at,updated_at,closed_at,expires_at,
  link_generation,link_namespace,key_version,snapshot,snapshot_version,snapshot_refreshed_at,snapshot_history,revision)
  ON edenforge.strategy_requests TO edenforge_runtime;
GRANT SELECT (request_id,contributor_id,handle,alias_history,created_at)
  ON edenforge.strategy_request_contributors TO edenforge_runtime;
GRANT SELECT (id,request_id,contributor_id,alias,content,snapshot_version,revision,state,requester_seen_revision,
  requester_saved_at,requester_saved_revision,created_at,updated_at) ON edenforge.strategy_proposals TO edenforge_runtime;
GRANT SELECT (request_id,contributor_id,created_at) ON edenforge.strategy_request_blocks TO edenforge_runtime;
GRANT SELECT (owner_id,command_id,operation,subject_id,result,created_at,expires_at)
  ON edenforge.strategy_commands TO edenforge_runtime;
GRANT SELECT (owner_id,receipts) ON edenforge.strategy_command_counts TO edenforge_runtime;
GRANT SELECT (owner_id,day,kind,count) ON edenforge.strategy_write_budget TO edenforge_runtime;

CREATE FUNCTION edenforge.resolve_strategy_request(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE
    WHEN status='closed' THEN jsonb_build_object('title',title,'status','closed')
    WHEN expires_at<=statement_timestamp() THEN jsonb_build_object('title',title,'status','expired')
    ELSE jsonb_build_object('id',id,'title',title,'status','open','description',description,
      'constraints',constraints,'videos',videos,'snapshot',snapshot,'snapshotVersion',snapshot_version,
      'expiresAt',expires_at) END
  FROM edenforge.strategy_requests r
  WHERE digest ~ '^[a-f0-9]{64}$' AND token_digest=digest AND edenforge.strategy_enabled()
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions
      WHERE account_digest=encode(sha256(convert_to(r.owner_id,'UTF8')),'hex'));
$$;

-- The ordinary proposal policy still hides moderated rows from the requester.
-- This owner-scoped read supports the Hidden filter without accepting an account ID.
CREATE FUNCTION edenforge.strategy_moderated_proposals(target uuid, before_id uuid DEFAULT NULL)
RETURNS TABLE (proposal_id uuid, alias text, content jsonb, snapshot_version integer,
  revision integer, state text, handle integer, hidden boolean, blocked boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.id,p.alias,p.content,p.snapshot_version,p.revision,p.state,c.handle,p.hidden,
    b.request_id IS NOT NULL
  FROM edenforge.strategy_requests r
  JOIN edenforge.strategy_proposals p ON p.request_id=r.id
  JOIN edenforge.strategy_request_contributors c
    ON (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
  LEFT JOIN edenforge.strategy_request_blocks b
    ON (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id)
  WHERE r.id=target AND r.owner_id=(SELECT edenforge.strategy_actor())
    AND (p.hidden OR b.request_id IS NOT NULL) AND (before_id IS NULL OR p.id<before_id)
  ORDER BY p.id DESC
  LIMIT 40;
$$;

-- The author receives a status only. Hide and block both yield not-shown.
CREATE FUNCTION edenforge.strategy_proposal_status(target uuid) RETURNS text
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE
    WHEN p.state='withdrawn' THEN 'withdrawn'
    WHEN EXISTS (SELECT 1 FROM edenforge.account_deletions d
      WHERE d.account_digest=encode(sha256(convert_to(r.owner_id,'UTF8')),'hex')) THEN 'request-unavailable'
    WHEN r.status='closed' THEN 'request-closed'
    WHEN r.expires_at<=statement_timestamp() THEN 'request-expired'
    WHEN p.hidden OR EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
      WHERE (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id)) THEN 'not-shown'
    ELSE 'active' END
  FROM edenforge.strategy_proposals p
  JOIN edenforge.strategy_requests r ON r.id=p.request_id
  WHERE p.id=target AND p.contributor_id=(SELECT edenforge.strategy_actor());
$$;

REVOKE ALL ON FUNCTION edenforge.strategy_moderated_proposals(uuid,uuid),
  edenforge.strategy_proposal_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_moderated_proposals(uuid,uuid),
  edenforge.strategy_proposal_status(uuid) TO edenforge_runtime;

-- Request commands and the independent write trigger share the same window rules.
CREATE FUNCTION edenforge.strategy_check_expiry(candidate timestamptz, previous timestamptz, reopening boolean)
RETURNS void LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF reopening AND (candidate IS NULL OR candidate<=statement_timestamp()) THEN
    RAISE EXCEPTION 'expiry-required' USING ERRCODE='23514';
  END IF;
  IF previous IS NOT NULL AND candidate=previous THEN RETURN; END IF;
  IF previous IS NOT NULL AND candidate<previous THEN
    RAISE EXCEPTION 'expiry-shortened' USING ERRCODE='23514';
  END IF;
  IF candidate IS NULL OR candidate<=statement_timestamp() OR
     candidate>statement_timestamp()+interval '2160 hours 1 minute' THEN
    RAISE EXCEPTION 'expiry-outside-window' USING ERRCODE='23514';
  END IF;
END $$;

-- The original login, both transaction markers and the actual target fence are
-- required for exemption. The effective owner inside a definer is insufficient.
CREATE FUNCTION edenforge.strategy_expiry_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF session_user=pg_get_userbyid((SELECT relowner FROM pg_class
       WHERE oid='edenforge.cloud_team_control_backing'::regclass))
     AND current_setting('edenforge.maintenance_capability',true)='strategy-requests-v4'
     AND current_setting('edenforge.restore_v3',true)='on'
     AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing
       WHERE singleton AND state='restore-blocked' AND schema_capability=4 AND recovery_capability=4) THEN
    RETURN NEW;
  END IF;
  IF TG_OP='INSERT' THEN
    PERFORM edenforge.strategy_check_expiry(NEW.expires_at,NULL,false);
  ELSE
    PERFORM edenforge.strategy_check_expiry(NEW.expires_at,OLD.expires_at,OLD.status='closed' AND NEW.status='open');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION edenforge.strategy_check_expiry(timestamptz,timestamptz,boolean) FROM PUBLIC;
CREATE TRIGGER strategy_expiry_guard BEFORE INSERT OR UPDATE OF expires_at,status ON edenforge.strategy_requests
  FOR EACH ROW EXECUTE FUNCTION edenforge.strategy_expiry_guard();

-- Private common boundary for Strategy mutations. The generation check precedes receipt lookup.
CREATE FUNCTION edenforge.strategy_command_actor(expected_generation uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text := nullif(current_setting('edenforge.user_id',true),'');
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR actor IS NULL THEN
    RAISE EXCEPTION 'strategy-unavailable';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(983042);
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(actor,983041));
  IF edenforge.strategy_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'strategy-unavailable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing
                 WHERE singleton AND generation=expected_generation) THEN
    RAISE EXCEPTION 'stale-generation';
  END IF;
  RETURN actor;
END $$;

CREATE FUNCTION edenforge.strategy_enroll_contributor(
  expected_generation uuid, target uuid, digest text, expected_snapshot integer
) RETURNS integer
LANGUAGE plpgsql VOLATILE STRICT SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text := edenforge.strategy_command_actor(expected_generation);
  requester text;
  assigned integer;
BEGIN
  SELECT owner_id INTO requester FROM edenforge.strategy_requests WHERE id=target AND token_digest=digest;
  IF NOT FOUND OR requester=actor THEN RAISE EXCEPTION 'not-accepting'; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(requester,983041));
  PERFORM 1 FROM edenforge.strategy_requests r WHERE id=target AND token_digest=digest
    AND status='open' AND expires_at>clock_timestamp() AND snapshot_version=expected_snapshot
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions
      WHERE account_digest=encode(sha256(convert_to(requester,'UTF8')),'hex'))
    AND NOT EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
      WHERE b.request_id=target AND b.contributor_id=actor)
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not-accepting'; END IF;
  -- Check blocks again after waiting for the request row in READ COMMITTED.
  IF EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
     WHERE b.request_id=target AND b.contributor_id=actor) THEN RAISE EXCEPTION 'not-accepting'; END IF;
  INSERT INTO edenforge.strategy_request_contributors(request_id,contributor_id,handle)
    SELECT id,actor,next_handle FROM edenforge.strategy_requests WHERE id=target
    ON CONFLICT (request_id,contributor_id) DO NOTHING
    RETURNING handle INTO assigned;
  IF FOUND THEN
    UPDATE edenforge.strategy_requests SET next_handle=next_handle+1 WHERE id=target;
  ELSE
    SELECT handle INTO assigned FROM edenforge.strategy_request_contributors
      WHERE request_id=target AND contributor_id=actor;
  END IF;
  RETURN assigned;
END $$;

REVOKE ALL ON FUNCTION edenforge.strategy_enabled(), edenforge.strategy_actor(),
  edenforge.resolve_strategy_request(text), edenforge.strategy_expiry_guard(),
  edenforge.strategy_command_actor(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION edenforge.strategy_enroll_contributor(uuid,uuid,text,integer)
  FROM PUBLIC,edenforge_runtime;
GRANT EXECUTE ON FUNCTION edenforge.strategy_actor(),
  edenforge.resolve_strategy_request(text)
  TO edenforge_runtime;
-- Owner lifecycle and moderation primitive. Client-facing preview, projection and validation
-- belong to the application. Only identity, revisions, visibility and bounded receipts live here.
CREATE FUNCTION edenforge.strategy_request_command(
  expected_generation uuid, cmd uuid, kind text, target uuid, expected_revision integer, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text := edenforge.strategy_command_actor(expected_generation);
  observed_at timestamptz := statement_timestamp();
  command_time timestamptz;
  deadline timestamptz;
  fingerprint text;
  receipt edenforge.strategy_commands%ROWTYPE;
  request edenforge.strategy_requests%ROWTYPE;
  result jsonb;
  retained integer;
  open_count integer;
  receipt_count integer;
  budget integer;
  accounting_day date := (observed_at AT TIME ZONE 'UTC')::date;
  proposal_id uuid;
  contributor text;
  changed boolean := true;
  requested_expiry timestamptz;
BEGIN
  IF cmd IS NULL OR kind IS NULL OR target IS NULL OR
     substring(cmd::text,15,1)<>'7' OR substring(cmd::text,20,1) NOT IN ('8','9','a','b')
     OR NOT (kind=ANY(ARRAY['create','edit','refresh','replace','extend','close','reopen','hide','restore','block','unblock']))
     OR jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor,983049));
  IF kind='create' THEN PERFORM pg_advisory_xact_lock(hashtextextended(target::text,983050)); END IF;
  command_time := to_timestamp((('x'||substring(replace(cmd::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000);
  deadline := command_time+interval '168 hours';
  fingerprint := encode(sha256(convert_to(jsonb_build_array(kind,target,expected_revision,input)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM edenforge.strategy_commands
    WHERE owner_id=actor AND command_id=cmd AND expires_at>observed_at;
  IF FOUND THEN
    IF receipt.request_hash<>fingerprint THEN RAISE EXCEPTION 'command-conflict'; END IF;
    RETURN receipt.result;
  END IF;

  SELECT * INTO request FROM edenforge.strategy_requests WHERE id=target AND owner_id=actor FOR UPDATE;
  IF kind='create' AND (FOUND OR EXISTS (SELECT 1 FROM edenforge.strategy_request_deletions
    WHERE request_digest=encode(sha256(convert_to(target::text,'UTF8')),'hex'))) THEN
    RAISE EXCEPTION 'request-exists';
  END IF;
  IF deadline<=observed_at OR command_time>observed_at+interval '5 minutes' THEN RAISE EXCEPTION 'command-expired'; END IF;
  IF kind<>'create' AND request.id IS NULL THEN RAISE EXCEPTION 'request-unavailable'; END IF;
  IF kind<>'create' AND request.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'revision-conflict'; END IF;

  DELETE FROM edenforge.strategy_commands WHERE owner_id=actor AND expires_at<=observed_at;
  SELECT count(*)::int INTO receipt_count FROM edenforge.strategy_commands WHERE owner_id=actor;
  IF receipt_count>=256 THEN RAISE EXCEPTION 'receipt-capacity'; END IF;
  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
    VALUES(actor,accounting_day,'request',1) ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
    DO UPDATE SET count=b.count+1 WHERE b.count<10 RETURNING count INTO budget;
  IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;

  IF kind IN ('create','reopen','extend') THEN
    SELECT count(*)::int,count(*) FILTER (WHERE status='open' AND expires_at>observed_at)::int
      INTO retained,open_count FROM edenforge.strategy_requests WHERE owner_id=actor;
    IF (kind='create' AND retained>=30) OR
       (open_count>=5 AND (kind IN ('create','reopen') OR (request.status='open' AND request.expires_at<=observed_at)))
      THEN RAISE EXCEPTION 'limit-reached'; END IF;
  END IF;

  CASE kind
    WHEN 'create' THEN
      requested_expiry := (input->>'expiresAt')::timestamptz;
      PERFORM edenforge.strategy_check_expiry(requested_expiry,NULL,false);
      INSERT INTO edenforge.strategy_requests(id,owner_id,title,description,constraints,videos,expires_at,
        key_version,link_namespace,token_digest,snapshot)
      VALUES (target,actor,input->>'title',input->>'description',coalesce(input->'constraints','[]'::jsonb),
        coalesce(input->'videos','[]'::jsonb),requested_expiry,
        (input->>'keyVersion')::smallint,(input->>'linkNamespace')::uuid,input->>'tokenDigest',input->'snapshot')
      ON CONFLICT (id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'request-exists'; END IF;
    WHEN 'edit' THEN
      UPDATE edenforge.strategy_requests SET title=input->>'title', description=input->>'description',
        constraints=coalesce(input->'constraints','[]'::jsonb), videos=coalesce(input->'videos','[]'::jsonb)
        WHERE id=target;
    WHEN 'refresh' THEN
      IF request.snapshot_version IS DISTINCT FROM (input->>'expectedSnapshotVersion')::int
        THEN RAISE EXCEPTION 'snapshot-stale'; END IF;
      UPDATE edenforge.strategy_requests SET snapshot=input->'snapshot',
        snapshot_version=snapshot_version+1,snapshot_refreshed_at=observed_at,
        snapshot_history=(CASE WHEN jsonb_array_length(snapshot_history)=32 THEN snapshot_history-0 ELSE snapshot_history END) ||
          jsonb_build_array(jsonb_build_object('version',snapshot_version,'at',snapshot_refreshed_at,
            'forms',jsonb_array_length(snapshot->'forms'),'disclosure',snapshot->'disclosure'))
        WHERE id=target;
    WHEN 'replace' THEN
      IF request.link_generation IS DISTINCT FROM (input->>'expectedLinkGeneration')::int
        OR request.token_digest IS NOT DISTINCT FROM input->>'tokenDigest' THEN RAISE EXCEPTION 'link-conflict'; END IF;
      UPDATE edenforge.strategy_requests SET link_generation=link_generation+1,
        key_version=(input->>'keyVersion')::smallint,token_digest=input->>'tokenDigest' WHERE id=target;
    WHEN 'extend' THEN
      requested_expiry := (input->>'expiresAt')::timestamptz;
      IF requested_expiry IS NULL THEN RAISE EXCEPTION 'expiry-required'; END IF;
      IF requested_expiry=request.expires_at THEN RAISE EXCEPTION 'expiry-shortened'; END IF;
      PERFORM edenforge.strategy_check_expiry(requested_expiry,request.expires_at,false);
      UPDATE edenforge.strategy_requests SET expires_at=requested_expiry WHERE id=target;
    WHEN 'close' THEN
      changed := request.status='open';
      IF changed THEN
        UPDATE edenforge.strategy_requests SET status='closed',closed_at=observed_at WHERE id=target;
      END IF;
    WHEN 'reopen' THEN
      changed := request.status='closed';
      IF changed THEN
        requested_expiry := coalesce((input->>'expiresAt')::timestamptz,request.expires_at);
        PERFORM edenforge.strategy_check_expiry(requested_expiry,request.expires_at,true);
        IF input->>'expiresAt' IS NULL THEN
          UPDATE edenforge.strategy_requests SET status='open',closed_at=NULL WHERE id=target;
        ELSE
          UPDATE edenforge.strategy_requests SET status='open',closed_at=NULL,expires_at=requested_expiry WHERE id=target;
        END IF;
      END IF;
    WHEN 'hide','restore' THEN
      proposal_id := (input->>'proposalId')::uuid;
      UPDATE edenforge.strategy_proposals SET hidden=(kind='hide')
        WHERE request_id=target AND id=proposal_id AND hidden IS DISTINCT FROM (kind='hide');
      changed := FOUND;
      IF NOT changed AND NOT EXISTS (SELECT 1 FROM edenforge.strategy_proposals WHERE request_id=target AND id=proposal_id)
        THEN RAISE EXCEPTION 'proposal-unavailable'; END IF;
    WHEN 'block','unblock' THEN
      contributor := input->>'contributorId';
      IF NOT EXISTS (SELECT 1 FROM edenforge.strategy_request_contributors
                     WHERE request_id=target AND contributor_id=contributor) THEN
        RAISE EXCEPTION 'contributor-unavailable';
      END IF;
      IF kind='block' THEN
        INSERT INTO edenforge.strategy_request_blocks(request_id,contributor_id)
          VALUES(target,contributor) ON CONFLICT DO NOTHING;
      ELSE
        DELETE FROM edenforge.strategy_request_blocks WHERE request_id=target AND contributor_id=contributor;
      END IF;
      changed := FOUND;
  END CASE;

  IF kind<>'create' AND changed THEN
    UPDATE edenforge.strategy_requests SET revision=revision+1,updated_at=observed_at WHERE id=target;
  END IF;
  SELECT jsonb_build_object('requestId',id,'revision',revision,'snapshotVersion',snapshot_version,
    'linkGeneration',link_generation) INTO result FROM edenforge.strategy_requests WHERE id=target;
  INSERT INTO edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
    VALUES(actor,cmd,kind,target,fingerprint,result,deadline);
  INSERT INTO edenforge.strategy_command_counts(owner_id,receipts) VALUES(actor,receipt_count+1)
    ON CONFLICT(owner_id) DO UPDATE SET receipts=excluded.receipts;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) TO edenforge_runtime;

-- Author-side insertion is narrow. The request lock acquired by enrollment also
-- serializes caps with moderation, expiry, and concurrent proposal submissions.
CREATE FUNCTION edenforge.strategy_submit_proposal(
  expected_generation uuid, target uuid, digest text, expected_snapshot integer,
  proposal uuid, display_alias text, envelope jsonb
) RETURNS integer
LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text;
  assigned integer;
  total integer;
  own_total integer;
  budget integer;
BEGIN
  assigned := edenforge.strategy_enroll_contributor(expected_generation,target,digest,expected_snapshot);
  actor := edenforge.strategy_actor();
  IF EXISTS (SELECT 1 FROM edenforge.strategy_proposals WHERE id=proposal AND request_id=target AND contributor_id=actor)
    THEN RAISE EXCEPTION 'proposal-exists'; END IF;
  SELECT count(*)::int,count(*) FILTER (WHERE contributor_id=actor)::int INTO total,own_total
    FROM edenforge.strategy_proposals WHERE request_id=target AND state='active';
  IF total>=40 OR own_total>=3 THEN RAISE EXCEPTION 'limit-reached'; END IF;
  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
    VALUES(actor,(statement_timestamp() AT TIME ZONE 'UTC')::date,'proposal',1)
    ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey DO UPDATE SET count=b.count+1 WHERE b.count<20 RETURNING count INTO budget;
  IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;
  INSERT INTO edenforge.strategy_proposals(id,request_id,contributor_id,alias,content,snapshot_version)
    VALUES(proposal,target,actor,display_alias,envelope,expected_snapshot);
  RETURN assigned;
END $$;
REVOKE ALL ON FUNCTION edenforge.strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb) TO edenforge_runtime;

UPDATE edenforge.cloud_team_control_backing SET schema_capability=4,recovery_capability=4 WHERE singleton;
ALTER TABLE edenforge.cloud_team_control_backing
  ADD CONSTRAINT cloud_team_control_backing_schema_capability_check CHECK (schema_capability=4),
  ADD CONSTRAINT cloud_team_control_backing_recovery_capability_check CHECK (recovery_capability=4);
