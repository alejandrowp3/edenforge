-- Drizzle applies this migration in one transaction.
-- P3 adds the requester's own delete. It reuses the merged command function so
-- receipts, quotas, revisions, limits and recovery fencing stay in one place.
-- It also makes a command's identity independent of the clock and of the
-- keyring: an expiry may be given in days and is derived from the command's own
-- timestamp, and the key version and token digest the server derives are kept
-- out of the fingerprint, so a delayed or post-rotation retry of the same
-- client command replays instead of conflicting. Everything else about
-- capability 4, including every existing input shape, is unchanged.
SELECT pg_advisory_xact_lock(983042);
DO $$
BEGIN
  PERFORM 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('disabled','ready')
      AND schema_capability=4 AND recovery_capability=4 FOR UPDATE;
  IF NOT FOUND OR current_user <> session_user OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Strategy Requests delete requires the eligible capability-4 migration owner';
  END IF;
END $$;

ALTER TABLE edenforge.strategy_commands
  DROP CONSTRAINT strategy_commands_operation_check,
  ADD CONSTRAINT strategy_commands_operation_check CHECK (operation IN
    ('create','edit','refresh','replace','extend','close','reopen','hide','restore','block','unblock','delete'));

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

-- The runtime may ask whether this installation serves Strategy Requests at
-- all, so an unavailable installation and an unavailable link can be told apart
-- in the answer. It says nothing about any account or request.
GRANT EXECUTE ON FUNCTION edenforge.strategy_enabled() TO edenforge_runtime;

REVOKE ALL ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.strategy_request_command(uuid,uuid,text,uuid,integer,jsonb) TO edenforge_runtime;
