-- Drizzle applies this migration in one transaction.
-- Teams from people without an account (docs/strategy-requests-anonymous-ideas.md). Additive: capability stays 4, the
-- deployed runtime keeps working unchanged, and this must be applied before the runtime that reads it.
--
-- A guest is an ordinary contributor whose identity is `guest_` plus the SHA-256 of a secret only their browser holds.
-- Enrollment, receipts, revisions, blocks, withdrawal and recovery therefore apply to them exactly as written for
-- accounts; everything that is different for a guest is in `strategy_guest_guard`.
SELECT pg_advisory_xact_lock(983042);
DO $$
BEGIN
  PERFORM 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('disabled','ready')
      AND schema_capability=4 AND recovery_capability=4 FOR UPDATE;
  IF NOT FOUND OR current_user <> session_user OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Guest proposals require the eligible capability-4 migration owner';
  END IF;
END $$;

-- On unless the requester turns it off, including for the requests that already exist.
ALTER TABLE edenforge.strategy_requests ADD COLUMN accept_guests boolean NOT NULL DEFAULT true;
GRANT SELECT (accept_guests) ON edenforge.strategy_requests TO edenforge_runtime;

CREATE FUNCTION edenforge.strategy_is_guest(contributor text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
  SELECT contributor ~ '^guest_[a-f0-9]{64}$';
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_is_guest(text) FROM PUBLIC;

-- What the public page asks beside `resolve_strategy_request`, whose answer stays as it is because the clients already
-- deployed refuse a field they do not know.
CREATE FUNCTION edenforge.strategy_accepts_guests(digest text) RETURNS boolean
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM edenforge.strategy_requests
    WHERE token_digest=digest AND accept_guests AND status='open' AND expires_at>statement_timestamp()
      AND edenforge.strategy_enabled());
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_accepts_guests(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_accepts_guests(text) TO edenforge_runtime;

-- The guest rules, on the table itself, so a submission and an edit meet the same ones. The command that writes the row
-- already holds the request row, which is what makes the counts below exact.
CREATE FUNCTION edenforge.strategy_guest_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  observed_at timestamptz := statement_timestamp();
  today date := (observed_at AT TIME ZONE 'UTC')::date;
  own integer;
  held integer;
  sent integer;
  budget integer;
BEGIN
  -- Taking a team back is always possible, and a restore brings back what was already accepted.
  IF NEW.state='withdrawn' OR (
       session_user=pg_get_userbyid((SELECT relowner FROM pg_class
         WHERE oid='edenforge.cloud_team_control_backing'::regclass))
       AND current_setting('edenforge.maintenance_capability',true)='strategy-requests-v4'
       AND current_setting('edenforge.restore_v3',true)='on'
       AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing
         WHERE singleton AND state='restore-blocked' AND schema_capability=4 AND recovery_capability=4)) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM edenforge.strategy_requests WHERE id=NEW.request_id AND accept_guests) THEN
    RAISE EXCEPTION 'guests-not-accepted';
  END IF;
  IF NEW.content ?| ARRAY['videos','guidance'] OR octet_length(NEW.content::text)>16384 THEN
    RAISE EXCEPTION 'invalid-input';
  END IF;
  IF TG_OP='UPDATE' THEN RETURN NEW; END IF;

  -- A hidden team, or one from a blocked guest, no longer takes a place. What a request took today counts even if it was
  -- taken back or hidden since, so one person can neither refill it all day nor spend the allowance of every request.
  SELECT count(*) FILTER (WHERE p.state='active' AND p.contributor_id=NEW.contributor_id)::int,
      count(*) FILTER (WHERE p.state='active' AND NOT p.hidden AND NOT EXISTS (
        SELECT 1 FROM edenforge.strategy_request_blocks b
        WHERE (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id)))::int,
      count(*) FILTER (WHERE (p.created_at AT TIME ZONE 'UTC')::date=today)::int
    INTO own,held,sent FROM edenforge.strategy_proposals p
    WHERE p.request_id=NEW.request_id AND edenforge.strategy_is_guest(p.contributor_id);
  IF own>=1 THEN RAISE EXCEPTION 'limit-reached'; END IF;
  IF held>=20 OR sent>=40 THEN RAISE EXCEPTION 'guests-full'; END IF;

  -- One guest at a time tidies up after the others; whoever finds it taken simply goes on. Guests have no account whose
  -- deletion would ever remove their receipts and counters.
  IF pg_try_advisory_xact_lock(983051) THEN
    DELETE FROM edenforge.strategy_commands WHERE (owner_id,command_id) IN (
      SELECT c.owner_id,c.command_id FROM edenforge.strategy_commands c
      WHERE c.expires_at<=observed_at AND c.owner_id<>NEW.contributor_id
        AND edenforge.strategy_is_guest(c.owner_id)
      ORDER BY c.expires_at LIMIT 100 FOR UPDATE SKIP LOCKED);
    DELETE FROM edenforge.strategy_command_counts WHERE owner_id IN (
      SELECT t.owner_id FROM edenforge.strategy_command_counts t
      WHERE t.owner_id<>NEW.contributor_id AND edenforge.strategy_is_guest(t.owner_id)
        AND NOT EXISTS (SELECT 1 FROM edenforge.strategy_commands c WHERE c.owner_id=t.owner_id)
      LIMIT 100 FOR UPDATE SKIP LOCKED);
    DELETE FROM edenforge.strategy_write_budget WHERE (owner_id,day,kind) IN (
      SELECT w.owner_id,w.day,w.kind FROM edenforge.strategy_write_budget w
      WHERE w.day<today-1 AND w.kind='proposal'
        AND (w.owner_id='guest_all' OR edenforge.strategy_is_guest(w.owner_id))
      LIMIT 100 FOR UPDATE SKIP LOCKED);
  END IF;

  -- All guests share one daily allowance, so clearing the browser does not buy a new one. Running out of it says nothing
  -- about this request, so it has its own code.
  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count) VALUES('guest_all',today,'proposal',1)
    ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
    DO UPDATE SET count=b.count+1 WHERE b.count<200 RETURNING count INTO budget;
  IF budget IS NULL THEN RAISE EXCEPTION 'guests-paused'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION edenforge.strategy_guest_guard() FROM PUBLIC;
CREATE TRIGGER strategy_guest_guard BEFORE INSERT OR UPDATE OF content,state ON edenforge.strategy_proposals
  FOR EACH ROW WHEN (edenforge.strategy_is_guest(NEW.contributor_id))
  EXECUTE FUNCTION edenforge.strategy_guest_guard();

-- Unchanged from 0013 except for the 40 places, which are the accounts' own: guests neither use them up nor wait for them.
CREATE OR REPLACE FUNCTION edenforge.strategy_submit_proposal(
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
  SELECT count(*) FILTER (WHERE NOT edenforge.strategy_is_guest(contributor_id))::int,
      count(*) FILTER (WHERE contributor_id=actor)::int INTO total,own_total
    FROM edenforge.strategy_proposals WHERE request_id=target AND state='active';
  IF (total>=40 AND NOT edenforge.strategy_is_guest(actor)) OR own_total>=3 THEN RAISE EXCEPTION 'limit-reached'; END IF;
  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
    VALUES(actor,(statement_timestamp() AT TIME ZONE 'UTC')::date,'proposal',1)
    ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey DO UPDATE SET count=b.count+1 WHERE b.count<20 RETURNING count INTO budget;
  IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;
  INSERT INTO edenforge.strategy_proposals(id,request_id,contributor_id,alias,content,snapshot_version)
    VALUES(proposal,target,actor,display_alias,envelope,expected_snapshot);
  RETURN assigned;
END $$;

-- The requester's two reads, unchanged from 0015 except for two things. The last column says which teams came without an
-- account; the identity itself still never leaves these functions. And a team that was taken back is no longer read: the
-- client never showed it, and enough of them would have pushed the others off the page.
DROP FUNCTION edenforge.strategy_request_proposals(uuid,text,uuid);
CREATE FUNCTION edenforge.strategy_request_proposals(
  target uuid, mode text DEFAULT 'all', before_id uuid DEFAULT NULL
) RETURNS TABLE (proposal_id uuid, handle integer, alias text, content jsonb,
  snapshot_version integer, revision integer, state text, hidden boolean, blocked boolean,
  requester_seen_revision integer, requester_saved_revision integer,
  requester_saved_at timestamptz, created_at timestamptz, updated_at timestamptz, guest boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.id, c.handle, p.alias, p.content, p.snapshot_version, p.revision, p.state,
    p.hidden, b.request_id IS NOT NULL,
    p.requester_seen_revision, p.requester_saved_revision, p.requester_saved_at,
    p.created_at, p.updated_at, edenforge.strategy_is_guest(p.contributor_id)
  FROM edenforge.strategy_requests r
  JOIN edenforge.strategy_proposals p ON p.request_id=r.id
  JOIN edenforge.strategy_request_contributors c
    ON (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
  LEFT JOIN edenforge.strategy_request_blocks b
    ON (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id)
  WHERE r.id=target AND r.owner_id=(SELECT edenforge.strategy_actor())
    AND mode=ANY(ARRAY['all','new','hidden']) AND p.state='active'
    AND CASE mode
      WHEN 'hidden' THEN p.hidden OR b.request_id IS NOT NULL
      WHEN 'new' THEN NOT p.hidden AND b.request_id IS NULL
        AND p.revision>p.requester_seen_revision
      ELSE NOT p.hidden AND b.request_id IS NULL END
    AND (before_id IS NULL OR p.id<before_id)
  ORDER BY p.id DESC
  LIMIT 40;
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_request_proposals(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_proposals(uuid,text,uuid) TO edenforge_runtime;

DROP FUNCTION edenforge.strategy_request_roster(uuid);
CREATE FUNCTION edenforge.strategy_request_roster(target uuid)
RETURNS TABLE (handle integer, alias text, alias_history jsonb, blocked boolean,
  blocked_at timestamptz, proposals integer, first_seen_at timestamptz, guest boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.handle,
    (SELECT p.alias FROM edenforge.strategy_proposals p
      WHERE (p.request_id,p.contributor_id)=(c.request_id,c.contributor_id)
      ORDER BY p.updated_at DESC, p.id DESC LIMIT 1),
    c.alias_history, b.request_id IS NOT NULL, b.created_at,
    (SELECT count(p.id)::int FROM edenforge.strategy_proposals p
      WHERE (p.request_id,p.contributor_id)=(c.request_id,c.contributor_id)
        AND p.state='active'),
    c.created_at, edenforge.strategy_is_guest(c.contributor_id)
  FROM edenforge.strategy_requests r
  JOIN edenforge.strategy_request_contributors c ON c.request_id=r.id
  LEFT JOIN edenforge.strategy_request_blocks b
    ON (b.request_id,b.contributor_id)=(c.request_id,c.contributor_id)
  WHERE r.id=target AND r.owner_id=(SELECT edenforge.strategy_actor())
    -- A guest who took their team back is nobody the requester can act on.
    AND (b.request_id IS NOT NULL OR NOT edenforge.strategy_is_guest(c.contributor_id) OR EXISTS (
      SELECT 1 FROM edenforge.strategy_proposals p
      WHERE (p.request_id,p.contributor_id)=(c.request_id,c.contributor_id) AND p.state='active'))
  ORDER BY c.handle;
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_request_roster(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_roster(uuid) TO edenforge_runtime;

-- Unchanged from 0015 except for two things. `create` and `edit` carry the choice; an input that does not name it, which
-- is every one the previous client sends, creates with it on and leaves an existing request as it is. And what protects
-- the requester no longer waits behind the ten changes a day: now that anyone can send a team, hiding, blocking, turning
-- guests off, closing and deleting are charged to the 200 a day kept for reading and reviewing.
CREATE OR REPLACE FUNCTION edenforge.strategy_request_command(
  expected_generation uuid, cmd uuid, kind text, target uuid, expected_revision integer, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text := edenforge.strategy_command_actor(expected_generation);
  observed_at timestamptz := statement_timestamp();
  command_time timestamptz;
  deadline timestamptz;
  fingerprint text;
  prior_fingerprint text;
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
  requested_days integer;
  protects boolean;
BEGIN
  IF cmd IS NULL OR kind IS NULL OR target IS NULL OR
     substring(cmd::text,15,1)<>'7' OR substring(cmd::text,20,1) NOT IN ('8','9','a','b')
     OR NOT (kind=ANY(ARRAY['create','edit','refresh','replace','extend','close','reopen','hide','restore','block','unblock','delete']))
     OR jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor,983049));
  IF kind='create' THEN PERFORM pg_advisory_xact_lock(hashtextextended(target::text,983050)); END IF;
  command_time := to_timestamp((('x'||substring(replace(cmd::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000);
  deadline := command_time+interval '168 hours';
  requested_days := (input->>'expiresInDays')::integer;
  IF requested_days IS NOT NULL AND requested_days NOT IN (7,30,90) THEN RAISE EXCEPTION 'invalid-input'; END IF;
  -- The key version and token digest are derived by the server from the keyring
  -- at execution time, so they are not client input: a retry after a rotation
  -- must replay its original result rather than read as a different command.
  fingerprint := encode(sha256(convert_to(jsonb_build_array(kind,target,expected_revision,
    input - 'keyVersion' - 'tokenDigest')::text,'UTF8')),'hex');
  -- A receipt written before this migration covered the whole input. It is
  -- still that client's command, so it still replays rather than conflicting.
  prior_fingerprint := encode(sha256(convert_to(jsonb_build_array(kind,target,expected_revision,
    input)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM edenforge.strategy_commands
    WHERE owner_id=actor AND command_id=cmd AND expires_at>observed_at;
  IF FOUND THEN
    IF receipt.request_hash NOT IN (fingerprint,prior_fingerprint) THEN
      RAISE EXCEPTION 'command-conflict';
    END IF;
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
  protects := kind IN ('hide','restore','block','unblock','close','delete') OR
    (kind='edit' AND request.accept_guests AND coalesce(input->>'acceptGuests'='false',false));
  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
    VALUES(actor,accounting_day,CASE WHEN protects THEN 'marker' ELSE 'request' END,1)
    ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
    DO UPDATE SET count=b.count+1 WHERE b.count<CASE WHEN protects THEN 200 ELSE 10 END RETURNING count INTO budget;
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
      IF input->>'tokenDigest' IS NULL OR input->>'keyVersion' IS NULL THEN RAISE EXCEPTION 'invalid-input'; END IF;
      requested_expiry := (input->>'expiresAt')::timestamptz;
      PERFORM edenforge.strategy_check_expiry(requested_expiry,NULL,false);
      INSERT INTO edenforge.strategy_requests(id,owner_id,title,description,constraints,videos,expires_at,
        key_version,link_namespace,token_digest,snapshot,accept_guests)
      VALUES (target,actor,input->>'title',input->>'description',coalesce(input->'constraints','[]'::jsonb),
        coalesce(input->'videos','[]'::jsonb),requested_expiry,
        (input->>'keyVersion')::smallint,(input->>'linkNamespace')::uuid,input->>'tokenDigest',input->'snapshot',
        coalesce((input->>'acceptGuests')::boolean,true))
      ON CONFLICT (id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'request-exists'; END IF;
    WHEN 'edit' THEN
      UPDATE edenforge.strategy_requests SET title=input->>'title', description=input->>'description',
        constraints=coalesce(input->'constraints','[]'::jsonb), videos=coalesce(input->'videos','[]'::jsonb),
        accept_guests=coalesce((input->>'acceptGuests')::boolean,accept_guests)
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
      IF input->>'tokenDigest' IS NULL OR input->>'keyVersion' IS NULL THEN RAISE EXCEPTION 'invalid-input'; END IF;
      IF request.link_generation IS DISTINCT FROM (input->>'expectedLinkGeneration')::int
        OR request.token_digest IS NOT DISTINCT FROM input->>'tokenDigest' THEN RAISE EXCEPTION 'link-conflict'; END IF;
      UPDATE edenforge.strategy_requests SET link_generation=link_generation+1,
        key_version=(input->>'keyVersion')::smallint,token_digest=input->>'tokenDigest' WHERE id=target;
    WHEN 'extend' THEN
      requested_expiry := coalesce(command_time+make_interval(days => requested_days),
        (input->>'expiresAt')::timestamptz);
      IF requested_expiry IS NULL THEN RAISE EXCEPTION 'expiry-required'; END IF;
      IF requested_expiry=request.expires_at THEN RAISE EXCEPTION 'expiry-shortened'; END IF;
      PERFORM edenforge.strategy_check_expiry(requested_expiry,request.expires_at,false);
      UPDATE edenforge.strategy_requests SET expires_at=requested_expiry WHERE id=target;
    WHEN 'delete' THEN
      -- The tombstone is irreversible and is written in the same transaction as
      -- the removal, so a later create of the same id is refused and recovery
      -- can prove the request was deleted rather than lost.
      INSERT INTO edenforge.strategy_request_deletions(request_digest)
        VALUES(encode(sha256(convert_to(target::text,'UTF8')),'hex')) ON CONFLICT DO NOTHING;
      DELETE FROM edenforge.strategy_requests WHERE id=target;
    WHEN 'close' THEN
      changed := request.status='open';
      IF changed THEN
        UPDATE edenforge.strategy_requests SET status='closed',closed_at=observed_at WHERE id=target;
      END IF;
    WHEN 'reopen' THEN
      changed := request.status='closed';
      IF changed THEN
        requested_expiry := coalesce(command_time+make_interval(days => requested_days),
          (input->>'expiresAt')::timestamptz,request.expires_at);
        PERFORM edenforge.strategy_check_expiry(requested_expiry,request.expires_at,true);
        UPDATE edenforge.strategy_requests SET status='open',closed_at=NULL,expires_at=requested_expiry
          WHERE id=target;
      END IF;
    WHEN 'hide','restore' THEN
      proposal_id := (input->>'proposalId')::uuid;
      UPDATE edenforge.strategy_proposals SET hidden=(kind='hide')
        WHERE request_id=target AND id=proposal_id AND hidden IS DISTINCT FROM (kind='hide');
      changed := FOUND;
      IF NOT changed AND NOT EXISTS (SELECT 1 FROM edenforge.strategy_proposals WHERE request_id=target AND id=proposal_id)
        THEN RAISE EXCEPTION 'proposal-unavailable'; END IF;
    WHEN 'block','unblock' THEN
      -- Moderation of an identity names the stable per-request handle, which is
      -- part of the command fingerprint above, and never an account. The
      -- identity the handle stands for is resolved here, after the receipt has
      -- already settled, so a replay after the contributor was purged or the
      -- request was deleted still returns its original result rather than
      -- failing on a row that no longer exists.
      IF input->>'handle' !~ '^[0-9]{1,9}$' OR input ? 'contributorId'
        THEN RAISE EXCEPTION 'invalid-input'; END IF;
      SELECT c.contributor_id INTO contributor
        FROM edenforge.strategy_request_contributors c
        WHERE c.request_id=target AND c.handle=(input->>'handle')::integer;
      IF contributor IS NULL THEN RAISE EXCEPTION 'contributor-unavailable'; END IF;
      IF kind='block' THEN
        INSERT INTO edenforge.strategy_request_blocks(request_id,contributor_id)
          VALUES(target,contributor) ON CONFLICT DO NOTHING;
      ELSE
        DELETE FROM edenforge.strategy_request_blocks WHERE request_id=target AND contributor_id=contributor;
      END IF;
      changed := FOUND;
  END CASE;

  IF kind='delete' THEN
    -- The row is gone, so the receipt reports the state the command acted on.
    result := jsonb_build_object('requestId',target,'revision',request.revision,
      'snapshotVersion',request.snapshot_version,'linkGeneration',request.link_generation,'deleted',true);
  ELSE
    IF kind<>'create' AND changed THEN
      UPDATE edenforge.strategy_requests SET revision=revision+1,updated_at=observed_at WHERE id=target;
    END IF;
    SELECT jsonb_build_object('requestId',id,'revision',revision,'snapshotVersion',snapshot_version,
      'linkGeneration',link_generation) INTO result FROM edenforge.strategy_requests WHERE id=target;
  END IF;
  INSERT INTO edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
    VALUES(actor,cmd,kind,target,fingerprint,result,deadline);
  INSERT INTO edenforge.strategy_command_counts(owner_id,receipts) VALUES(actor,receipt_count+1)
    ON CONFLICT(owner_id) DO UPDATE SET receipts=excluded.receipts;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) TO edenforge_runtime;
