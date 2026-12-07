SELECT pg_advisory_xact_lock(983042);
DO $$ DECLARE current_state text; current_capability integer; BEGIN
  SELECT state,schema_capability INTO current_state,current_capability FROM edenforge.cloud_team_control_backing WHERE singleton FOR UPDATE;
  IF NOT FOUND OR current_capability <> 3 OR current_state NOT IN ('disabled','ready') OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass) <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Recovery capability transition requires an eligible owner and source';
  END IF;
END $$;
ALTER TABLE edenforge.cloud_team_control_backing ADD COLUMN recovery_capability integer NOT NULL DEFAULT 3 CHECK (recovery_capability=3);
-- A3: the legacy restore marker cannot admit writes after Team Sharing exists.
CREATE OR REPLACE FUNCTION edenforge.recovery_write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE current_state text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(983042);
  SELECT state INTO current_state FROM edenforge.cloud_team_control;
  IF current_state IS NULL OR current_state = 'fenced' OR
     (current_state = 'restore-blocked' AND
       (current_user = 'edenforge_runtime' OR
        current_setting('edenforge.maintenance_capability', true) IS DISTINCT FROM 'team-sharing-v3' OR
        current_setting('edenforge.restore_v3', true) IS DISTINCT FROM 'on')) THEN
    RAISE EXCEPTION 'EdenForge recovery fence is closed';
  END IF;
  RETURN NULL;
END $$;

-- UUIDv7 deadlines are absolute durations, independent of session TimeZone/DST.
DROP POLICY receipt_prune ON edenforge.team_share_receipts;
CREATE POLICY receipt_prune ON edenforge.team_share_receipts FOR DELETE TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'')
    AND expires_at<=clock_timestamp()
    AND to_timestamp((('x'||substring(replace(command_id::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000)+interval '168 hours'<=clock_timestamp()
    AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
