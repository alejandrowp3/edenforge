-- Drizzle applies this migration in one transaction.
-- P4 adds the contributor's own commands and the requester's per-proposal
-- markers. Both reuse the capability-4 boundary `strategy_command_actor`, so
-- the recovery generation is checked before any receipt is looked up, and both
-- write the same bounded receipts, so a retry replays its original result.
-- Nothing a merged migration shipped changes behaviour here: the two check
-- constraints only widen the vocabulary of receipts and of the write budget.
SELECT pg_advisory_xact_lock(983042);
DO $$
BEGIN
  PERFORM 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('disabled','ready')
      AND schema_capability=4 AND recovery_capability=4 FOR UPDATE;
  IF NOT FOUND OR current_user <> session_user OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Strategy Requests contributor commands require the eligible capability-4 migration owner';
  END IF;
END $$;

ALTER TABLE edenforge.strategy_commands
  DROP CONSTRAINT strategy_commands_operation_check,
  ADD CONSTRAINT strategy_commands_operation_check CHECK (operation IN
    ('create','edit','refresh','replace','extend','close','reopen','hide','restore','block','unblock','delete',
     'submit','revise','withdraw','seen','save'));

-- Markers are per proposal and far more frequent than request writes, so they
-- get a budget of their own rather than spending the requester's ten.
ALTER TABLE edenforge.strategy_write_budget
  DROP CONSTRAINT strategy_write_budget_kind_check,
  ADD CONSTRAINT strategy_write_budget_kind_check CHECK (kind IN ('request','proposal','marker'));

-- The author's own list. It names no account, no owner and no moderation
-- state: the status is the derived one, which reads `not-shown` whether the
-- proposal was hidden or the identity was blocked.
CREATE FUNCTION edenforge.strategy_contributions(before_id uuid DEFAULT NULL, only_proposal uuid DEFAULT NULL)
RETURNS TABLE (proposal_id uuid, request_id uuid, request_title text, request_status text,
  request_snapshot_version integer, request_expires_at timestamptz, handle integer,
  alias text, content jsonb, snapshot_version integer, revision integer,
  state text, status text, created_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.id, r.id, r.title,
    CASE WHEN r.status='closed' THEN 'closed'
         WHEN r.expires_at<=statement_timestamp() THEN 'expired'
         ELSE 'open' END,
    r.snapshot_version, r.expires_at, c.handle,
    p.alias, p.content, p.snapshot_version, p.revision, p.state,
    edenforge.strategy_proposal_status(p.id),
    p.created_at, p.updated_at
  FROM edenforge.strategy_proposals p
  JOIN edenforge.strategy_requests r ON r.id=p.request_id
  JOIN edenforge.strategy_request_contributors c
    ON (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
  WHERE p.contributor_id=(SELECT edenforge.strategy_actor())
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions d
      WHERE d.account_digest=encode(sha256(convert_to(r.owner_id,'UTF8')),'hex'))
    AND (before_id IS NULL OR p.id<before_id)
    AND (only_proposal IS NULL OR p.id=only_proposal)
  ORDER BY p.id DESC
  LIMIT 40;
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_contributions(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_contributions(uuid,uuid) TO edenforge_runtime;

-- The requester's proposal list, for all three approved filters.
--
-- Moderation is applied here, in the database, and not by a caller filtering a
-- wider read: `hidden` is the only filter that returns a hidden proposal or one
-- of a blocked identity, and `all` and `new` cannot be asked for them at all.
-- The author's account never leaves this function; the stable handle does.
CREATE FUNCTION edenforge.strategy_request_proposals(
  target uuid, mode text DEFAULT 'all', before_id uuid DEFAULT NULL
) RETURNS TABLE (proposal_id uuid, handle integer, alias text, content jsonb,
  snapshot_version integer, revision integer, state text, hidden boolean, blocked boolean,
  requester_seen_revision integer, requester_saved_revision integer,
  requester_saved_at timestamptz, created_at timestamptz, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.id, c.handle, p.alias, p.content, p.snapshot_version, p.revision, p.state,
    p.hidden, b.request_id IS NOT NULL,
    p.requester_seen_revision, p.requester_saved_revision, p.requester_saved_at,
    p.created_at, p.updated_at
  FROM edenforge.strategy_requests r
  JOIN edenforge.strategy_proposals p ON p.request_id=r.id
  JOIN edenforge.strategy_request_contributors c
    ON (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
  LEFT JOIN edenforge.strategy_request_blocks b
    ON (b.request_id,b.contributor_id)=(p.request_id,p.contributor_id)
  WHERE r.id=target AND r.owner_id=(SELECT edenforge.strategy_actor())
    AND mode=ANY(ARRAY['all','new','hidden'])
    AND CASE mode
      WHEN 'hidden' THEN p.hidden OR b.request_id IS NOT NULL
      WHEN 'new' THEN NOT p.hidden AND b.request_id IS NULL
        AND p.state='active' AND p.revision>p.requester_seen_revision
      ELSE NOT p.hidden AND b.request_id IS NULL END
    AND (before_id IS NULL OR p.id<before_id)
  ORDER BY p.id DESC
  LIMIT 40;
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_request_proposals(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_proposals(uuid,text,uuid) TO edenforge_runtime;

-- The moderation roster: the handles that have contributed, the aliases they
-- have used, and which of them are blocked. Blocking follows the identity the
-- handle stands for, so an alias change cannot evade or acquire a block.
CREATE FUNCTION edenforge.strategy_request_roster(target uuid)
RETURNS TABLE (handle integer, alias text, alias_history jsonb, blocked boolean,
  blocked_at timestamptz, proposals integer, first_seen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.handle,
    (SELECT p.alias FROM edenforge.strategy_proposals p
      WHERE (p.request_id,p.contributor_id)=(c.request_id,c.contributor_id)
      ORDER BY p.updated_at DESC, p.id DESC LIMIT 1),
    c.alias_history, b.request_id IS NOT NULL, b.created_at,
    (SELECT count(p.id)::int FROM edenforge.strategy_proposals p
      WHERE (p.request_id,p.contributor_id)=(c.request_id,c.contributor_id)
        AND p.state='active'),
    c.created_at
  FROM edenforge.strategy_requests r
  JOIN edenforge.strategy_request_contributors c ON c.request_id=r.id
  LEFT JOIN edenforge.strategy_request_blocks b
    ON (b.request_id,b.contributor_id)=(c.request_id,c.contributor_id)
  WHERE r.id=target AND r.owner_id=(SELECT edenforge.strategy_actor())
  ORDER BY c.handle;
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_request_roster(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_roster(uuid) TO edenforge_runtime;

-- The author's three mutations. Identity, revisions, caps, the daily proposal
-- budget, bounded receipts and recovery fencing all live here; the service
-- decides what a command says and re-implements none of it.
CREATE FUNCTION edenforge.strategy_proposal_command(
  expected_generation uuid, cmd uuid, kind text, target uuid, digest text,
  proposal uuid, expected_revision integer, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text := edenforge.strategy_command_actor(expected_generation);
  observed_at timestamptz := statement_timestamp();
  command_time timestamptz;
  deadline timestamptz;
  fingerprint text;
  receipt edenforge.strategy_commands%ROWTYPE;
  proposal_row edenforge.strategy_proposals%ROWTYPE;
  request edenforge.strategy_requests%ROWTYPE;
  receipt_count integer;
  budget integer;
  assigned integer;
  changed boolean := true;
  requester text;
  new_alias text;
  expected_snapshot integer;
  result jsonb;
BEGIN
  IF cmd IS NULL OR kind IS NULL OR target IS NULL OR proposal IS NULL
     OR substring(cmd::text,15,1)<>'7' OR substring(cmd::text,20,1) NOT IN ('8','9','a','b')
     OR substring(proposal::text,15,1)<>'7' OR substring(proposal::text,20,1) NOT IN ('8','9','a','b')
     OR NOT (kind=ANY(ARRAY['submit','revise','withdraw']))
     OR jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
  -- Every command that shares `strategy_commands` and `strategy_command_counts`
  -- serializes on one lock per account, the same 983049 the merged request
  -- command takes, so a request write, a proposal write and a marker by one
  -- account can never interleave inside the shared receipt inventory.
  PERFORM pg_advisory_xact_lock(hashtextextended(actor,983049));
  command_time := to_timestamp((('x'||substring(replace(cmd::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000);
  deadline := command_time+interval '168 hours';
  -- The link digest is the author's capability for this request, not something
  -- they typed: a link replaced between a submission and its retry must still
  -- replay rather than read as a different command.
  fingerprint := encode(sha256(convert_to(jsonb_build_array(kind,target,proposal,
    expected_revision,input)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM edenforge.strategy_commands
    WHERE owner_id=actor AND command_id=cmd AND expires_at>observed_at;
  IF FOUND THEN
    IF receipt.request_hash<>fingerprint THEN RAISE EXCEPTION 'command-conflict'; END IF;
    RETURN receipt.result;
  END IF;
  IF deadline<=observed_at OR command_time>observed_at+interval '5 minutes' THEN RAISE EXCEPTION 'command-expired'; END IF;

  DELETE FROM edenforge.strategy_commands WHERE owner_id=actor AND expires_at<=observed_at;
  SELECT count(*)::int INTO receipt_count FROM edenforge.strategy_commands WHERE owner_id=actor;
  IF receipt_count>=256 THEN RAISE EXCEPTION 'receipt-capacity'; END IF;

  -- Lock hierarchy, taken in this order by every Strategy mutation:
  --   1. the acting account's own protection (shared), in `strategy_command_actor`;
  --   2. the requester's protection (shared), for a command acting on someone
  --      else's request;
  --   3. the request row;
  --   4. the proposal row.
  -- An account purge takes its account's protection exclusively and only then
  -- removes that account's request rows, so a contributor command that took the
  -- request row before the requester's protection could invert the order
  -- against it. Reading the owner first and taking its protection before the row
  -- is what removes the inversion; the owner is revalidated afterwards because
  -- the read was unlocked.
  SELECT owner_id INTO requester FROM edenforge.strategy_requests
    WHERE id=target AND (kind<>'submit' OR token_digest=digest);
  IF requester IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended(requester,983041));
  END IF;
  IF kind='submit' THEN
    SELECT * INTO request FROM edenforge.strategy_requests
      WHERE id=target AND token_digest=digest FOR UPDATE;
  ELSE
    SELECT * INTO request FROM edenforge.strategy_requests WHERE id=target FOR UPDATE;
    SELECT * INTO proposal_row FROM edenforge.strategy_proposals
      WHERE id=proposal AND request_id=target AND contributor_id=actor FOR UPDATE;
  END IF;
  -- The requester whose protection this transaction holds must still be the
  -- owner of the row it waited for; a request that vanished or changed hands
  -- while queueing is unavailable rather than written to.
  IF request.id IS NOT NULL AND request.owner_id IS DISTINCT FROM requester THEN
    RAISE EXCEPTION 'request-unavailable';
  END IF;

  CASE kind
    WHEN 'submit' THEN
      new_alias := input->>'alias';
      expected_snapshot := (input->>'expectedSnapshotVersion')::integer;
      IF digest IS NULL OR new_alias IS NULL OR expected_snapshot IS NULL
         OR jsonb_typeof(input->'content') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
      IF request.id IS NULL THEN RAISE EXCEPTION 'request-unavailable'; END IF;
      -- Blocking and self-submission are the one deliberately generic refusal,
      -- so a blocked author cannot tell a block from any other refusal.
      IF request.owner_id=actor OR EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
           WHERE b.request_id=target AND b.contributor_id=actor)
         OR EXISTS (SELECT 1 FROM edenforge.account_deletions d
           WHERE d.account_digest=encode(sha256(convert_to(request.owner_id,'UTF8')),'hex'))
        THEN RAISE EXCEPTION 'not-accepting'; END IF;
      IF request.status<>'open' OR request.expires_at<=observed_at THEN RAISE EXCEPTION 'request-closed'; END IF;
      IF request.snapshot_version<>expected_snapshot THEN RAISE EXCEPTION 'snapshot-stale'; END IF;
      IF EXISTS (SELECT 1 FROM edenforge.strategy_proposals WHERE id=proposal) THEN RAISE EXCEPTION 'proposal-exists'; END IF;
      -- The merged P2 primitive owns enrollment, the per-request and
      -- per-contributor caps and the daily proposal budget.
      assigned := edenforge.strategy_submit_proposal(expected_generation,target,digest,
        expected_snapshot,proposal,new_alias,input->'content');
      SELECT * INTO proposal_row FROM edenforge.strategy_proposals WHERE id=proposal;
    WHEN 'revise' THEN
      new_alias := input->>'alias';
      expected_snapshot := (input->>'expectedSnapshotVersion')::integer;
      IF new_alias IS NULL OR expected_snapshot IS NULL
         OR jsonb_typeof(input->'content') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
      IF proposal_row.id IS NULL OR proposal_row.state<>'active' THEN RAISE EXCEPTION 'proposal-unavailable'; END IF;
      IF proposal_row.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'proposal-conflict'; END IF;
      IF EXISTS (SELECT 1 FROM edenforge.strategy_request_blocks b
           WHERE b.request_id=target AND b.contributor_id=actor) THEN RAISE EXCEPTION 'not-accepting'; END IF;
      IF request.status<>'open' OR request.expires_at<=observed_at THEN RAISE EXCEPTION 'request-closed'; END IF;
      IF request.snapshot_version<>expected_snapshot THEN RAISE EXCEPTION 'snapshot-stale'; END IF;
      INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
        VALUES(actor,(observed_at AT TIME ZONE 'UTC')::date,'proposal',1)
        ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
        DO UPDATE SET count=b.count+1 WHERE b.count<20 RETURNING count INTO budget;
      IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;
      -- A previous alias stays visible to the requester for moderation; the
      -- handle it belongs to never changes.
      IF proposal_row.alias IS DISTINCT FROM new_alias THEN
        UPDATE edenforge.strategy_request_contributors
          SET alias_history=(CASE WHEN jsonb_array_length(alias_history)>=3
            THEN alias_history-0 ELSE alias_history END)||jsonb_build_array(proposal_row.alias)
          WHERE request_id=target AND contributor_id=actor;
      END IF;
      -- An edit rebases onto the snapshot it was validated against, and the
      -- author's own content replaces nothing it did not carry.
      UPDATE edenforge.strategy_proposals SET alias=new_alias,content=input->'content',
        snapshot_version=request.snapshot_version,revision=revision+1,updated_at=observed_at
        WHERE id=proposal RETURNING * INTO proposal_row;
    WHEN 'withdraw' THEN
      -- Withdrawal is the author's own privacy action, so a closed, expired or
      -- blocked request never stands in its way.
      IF proposal_row.id IS NULL THEN RAISE EXCEPTION 'proposal-unavailable'; END IF;
      IF proposal_row.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'proposal-conflict'; END IF;
      changed := proposal_row.state='active';
      IF changed THEN
        INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
          VALUES(actor,(observed_at AT TIME ZONE 'UTC')::date,'proposal',1)
          ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
          DO UPDATE SET count=b.count+1 WHERE b.count<20 RETURNING count INTO budget;
        IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;
        -- Irreversible: the content, its videos and its guidance are replaced
        -- by the tombstone the schema permits, and the row stays so accounting
        -- and recovery remain deterministic.
        UPDATE edenforge.strategy_proposals
          SET state='withdrawn',content='{"version":1,"withdrawn":true}'::jsonb,
            revision=revision+1,updated_at=observed_at
          WHERE id=proposal RETURNING * INTO proposal_row;
      END IF;
  END CASE;

  IF assigned IS NULL THEN
    SELECT handle INTO assigned FROM edenforge.strategy_request_contributors
      WHERE request_id=target AND contributor_id=actor;
  END IF;
  result := jsonb_build_object('proposalId',proposal_row.id,'requestId',target,
    'revision',proposal_row.revision,'snapshotVersion',proposal_row.snapshot_version,
    'state',proposal_row.state,'handle',assigned,'changed',changed);
  INSERT INTO edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
    VALUES(actor,cmd,kind,proposal,fingerprint,result,deadline);
  INSERT INTO edenforge.strategy_command_counts(owner_id,receipts) VALUES(actor,receipt_count+1)
    ON CONFLICT(owner_id) DO UPDATE SET receipts=excluded.receipts;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION edenforge.strategy_proposal_command(uuid,uuid,text,uuid,text,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_proposal_command(uuid,uuid,text,uuid,text,uuid,integer,jsonb) TO edenforge_runtime;

-- The requester's two per-proposal markers. Both are target-state idempotent
-- and never regress, so a replayed or reordered marker cannot lose a watermark.
CREATE FUNCTION edenforge.strategy_marker_command(
  expected_generation uuid, cmd uuid, kind text, target uuid, proposal uuid,
  marked_revision integer, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text := edenforge.strategy_command_actor(expected_generation);
  observed_at timestamptz := statement_timestamp();
  command_time timestamptz;
  deadline timestamptz;
  fingerprint text;
  receipt edenforge.strategy_commands%ROWTYPE;
  proposal_row edenforge.strategy_proposals%ROWTYPE;
  receipt_count integer;
  budget integer;
  wanted integer;
  changed boolean := false;
  result jsonb;
BEGIN
  IF cmd IS NULL OR kind IS NULL OR target IS NULL OR proposal IS NULL OR marked_revision IS NULL
     OR substring(cmd::text,15,1)<>'7' OR substring(cmd::text,20,1) NOT IN ('8','9','a','b')
     OR NOT (kind=ANY(ARRAY['seen','save'])) OR marked_revision<1
     OR jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid-input'; END IF;
  -- The same per-account serialization every other command takes, over the
  -- receipt inventory they all share.
  PERFORM pg_advisory_xact_lock(hashtextextended(actor,983049));
  command_time := to_timestamp((('x'||substring(replace(cmd::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000);
  -- A marker is retried within seconds of the read that produced it, never days
  -- later, so its receipt lives a day rather than the week a request or proposal
  -- command needs. Review traffic therefore leaves the shared inventory as it
  -- found it instead of filling it for a week.
  deadline := command_time+interval '24 hours';
  fingerprint := encode(sha256(convert_to(jsonb_build_array(kind,target,proposal,
    marked_revision,input)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM edenforge.strategy_commands
    WHERE owner_id=actor AND command_id=cmd AND expires_at>observed_at;
  IF FOUND THEN
    IF receipt.request_hash<>fingerprint THEN RAISE EXCEPTION 'command-conflict'; END IF;
    RETURN receipt.result;
  END IF;
  IF deadline<=observed_at OR command_time>observed_at+interval '5 minutes' THEN RAISE EXCEPTION 'command-expired'; END IF;

  DELETE FROM edenforge.strategy_commands WHERE owner_id=actor AND expires_at<=observed_at;
  SELECT count(*)::int INTO receipt_count FROM edenforge.strategy_commands WHERE owner_id=actor;
  -- Markers stop at 192 of the 256 receipts an account may hold, so reading and
  -- reviewing can never consume the last of the inventory and starve the
  -- request and proposal commands that still have the full ceiling.
  IF receipt_count>=192 THEN RAISE EXCEPTION 'receipt-capacity'; END IF;

  -- The request row first, then the proposal, the same order every other
  -- command takes them in.
  PERFORM 1 FROM edenforge.strategy_requests WHERE id=target AND owner_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request-unavailable'; END IF;
  SELECT * INTO proposal_row FROM edenforge.strategy_proposals
    WHERE id=proposal AND request_id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'proposal-unavailable'; END IF;

  INSERT INTO edenforge.strategy_write_budget AS b(owner_id,day,kind,count)
    VALUES(actor,(observed_at AT TIME ZONE 'UTC')::date,'marker',1)
    ON CONFLICT ON CONSTRAINT strategy_write_budget_pkey
    DO UPDATE SET count=b.count+1 WHERE b.count<200 RETURNING count INTO budget;
  IF budget IS NULL THEN RAISE EXCEPTION 'quota-exceeded'; END IF;

  -- A marker may only name a revision the proposal has actually reached:
  -- supplying a future number is refused rather than quietly clamped onto the
  -- current revision, which would mark as read something nobody read. It never
  -- moves backwards either, so an out-of-order retry is harmless.
  IF marked_revision>proposal_row.revision THEN RAISE EXCEPTION 'proposal-conflict'; END IF;
  wanted := marked_revision;
  IF kind='seen' THEN
    IF wanted>proposal_row.requester_seen_revision THEN
      UPDATE edenforge.strategy_proposals SET requester_seen_revision=wanted
        WHERE id=proposal RETURNING * INTO proposal_row;
      changed := true;
    END IF;
  ELSE
    IF wanted>coalesce(proposal_row.requester_saved_revision,0) THEN
      UPDATE edenforge.strategy_proposals SET requester_saved_revision=wanted,
        requester_saved_at=observed_at WHERE id=proposal RETURNING * INTO proposal_row;
      changed := true;
    END IF;
  END IF;

  result := jsonb_build_object('proposalId',proposal_row.id,'requestId',target,
    'revision',proposal_row.revision,'seenRevision',proposal_row.requester_seen_revision,
    'savedRevision',proposal_row.requester_saved_revision,
    'savedAt',proposal_row.requester_saved_at,'changed',changed);
  INSERT INTO edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
    VALUES(actor,cmd,kind,proposal,fingerprint,result,deadline);
  INSERT INTO edenforge.strategy_command_counts(owner_id,receipts) VALUES(actor,receipt_count+1)
    ON CONFLICT(owner_id) DO UPDATE SET receipts=excluded.receipts;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION edenforge.strategy_marker_command(uuid,uuid,text,uuid,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_marker_command(uuid,uuid,text,uuid,uuid,integer,jsonb) TO edenforge_runtime;

-- The author's own authorized read of the request they are contributing to.
--
-- Access is derived from their own proposal, never from possession of the
-- original link, so resuming an edit survives a link replacement. It discloses
-- only the snapshot the requester has explicitly published now, and only while
-- the request can still take an edit: no snapshot history, no earlier snapshot,
-- no requester account, no token material and no other contributor's proposal.
-- Being hidden or blocked never changes the answer, so neither can be inferred.
CREATE FUNCTION edenforge.strategy_contribution_snapshot(proposal uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object(
      'proposalId',p.id,'requestId',r.id,'requestTitle',r.title,
      'requestStatus',CASE WHEN r.status='closed' THEN 'closed'
        WHEN r.expires_at<=statement_timestamp() THEN 'expired' ELSE 'open' END,
      'requestExpiresAt',r.expires_at,'requestSnapshotVersion',r.snapshot_version,
      'handle',c.handle,'alias',p.alias,'content',p.content,
      'snapshotVersion',p.snapshot_version,'revision',p.revision,'state',p.state,
      'status',edenforge.strategy_proposal_status(p.id),
      'createdAt',p.created_at,'updatedAt',p.updated_at)
    || CASE WHEN r.status='open' AND r.expires_at>statement_timestamp() AND p.state='active'
      THEN jsonb_build_object('description',r.description,'constraints',r.constraints,
        'videos',r.videos,'snapshot',r.snapshot) ELSE '{}'::jsonb END
  FROM edenforge.strategy_proposals p
  JOIN edenforge.strategy_requests r ON r.id=p.request_id
  JOIN edenforge.strategy_request_contributors c
    ON (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
  WHERE p.contributor_id=(SELECT edenforge.strategy_actor()) AND p.id=proposal
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions d
      WHERE d.account_digest=encode(sha256(convert_to(r.owner_id,'UTF8')),'hex'));
$$;
REVOKE ALL ON FUNCTION edenforge.strategy_contribution_snapshot(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_contribution_snapshot(uuid) TO edenforge_runtime;

-- Every proposal mutation now carries a durable command receipt, so the author
-- side insertion primitive stops being a thing the runtime can reach on its
-- own. It keeps working for `strategy_proposal_command`, which is SECURITY DEFINER and
-- owned by this migration's owner; nothing else may execute it. The merged
-- enrollment primitive it calls was already closed to the runtime this way.
REVOKE EXECUTE ON FUNCTION
  edenforge.strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb)
  FROM edenforge_runtime;

-- Moderation of an identity now names the stable handle rather than the account
-- it stands for. The handle is already covered by the command fingerprint, and
-- resolving it inside the command means the receipt settles first: a replay
-- after a contributor purge or a request deletion returns its original result.
-- Nothing else about the merged command changes, including the fingerprint
-- written before P3 and the result every operation returns.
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
      IF input->>'tokenDigest' IS NULL OR input->>'keyVersion' IS NULL THEN RAISE EXCEPTION 'invalid-input'; END IF;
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
