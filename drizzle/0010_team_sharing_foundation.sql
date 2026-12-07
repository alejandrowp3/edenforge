-- A1 is development-only until A2/A3 and v3 recovery are complete.
-- Drizzle executes this migration inside one transaction.
SELECT pg_advisory_xact_lock(983042);
DO $$
DECLARE control_state text;
BEGIN
  IF (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Migration requires the existing control owner';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='edenforge.cloud_team_control'::regclass
             AND attname='schema_capability' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Unexpected prior capability';
  END IF;
  SELECT state INTO control_state FROM edenforge.cloud_team_control WHERE singleton FOR UPDATE;
  IF NOT FOUND OR control_state NOT IN ('disabled','ready') THEN
    RAISE EXCEPTION 'Recovery state does not permit capability transition';
  END IF;
END $$;

ALTER TABLE edenforge.cloud_team_control RENAME TO cloud_team_control_backing;
ALTER TABLE edenforge.cloud_team_control_backing
  ADD COLUMN schema_capability integer NOT NULL DEFAULT 3 CHECK (schema_capability = 3);
CREATE FUNCTION edenforge.team_share_capability_guard() RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing WHERE singleton AND schema_capability=3) THEN
    RAISE EXCEPTION 'Recovery capability is unavailable';
  END IF;
  IF session_user <> 'edenforge_runtime' AND (
    session_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass))
    OR current_setting('edenforge.maintenance_capability',true) IS DISTINCT FROM 'team-sharing-v3'
  ) THEN
    RAISE EXCEPTION 'Use compatible Team Sharing maintenance tools';
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION edenforge.team_share_capability_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.team_share_capability_guard() TO edenforge_runtime;
CREATE VIEW edenforge.cloud_team_control WITH (security_barrier=true) AS
  SELECT singleton,generation,state,source_id FROM edenforge.cloud_team_control_backing
  WHERE edenforge.team_share_capability_guard();
REVOKE ALL ON edenforge.cloud_team_control FROM PUBLIC, edenforge_runtime;
GRANT SELECT ON edenforge.cloud_team_control TO edenforge_runtime;

-- These structures cannot be written by the runtime until the A2 lifecycle is implemented.
-- All byte and receipt ceilings are provisional defensive bounds, not approved quotas.
CREATE TABLE edenforge.team_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 255),
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  projection jsonb NOT NULL CHECK (
    (jsonb_typeof(projection)='object' AND projection->'version'='1'::jsonb
    AND jsonb_typeof(projection->'name')='string'
    AND length(projection->>'name') BETWEEN 1 AND 120
    AND CASE WHEN jsonb_typeof(projection->'slots')='array'
      THEN jsonb_array_length(projection->'slots')=6 ELSE false END
    AND jsonb_typeof(projection->'sidekicks')='object'
    AND octet_length(projection::text)<=81920) IS TRUE
  ),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at IS NULL OR expires_at > created_at),
  CONSTRAINT team_shares_revocation CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX team_shares_owner_order ON edenforge.team_shares(user_id,created_at DESC,id);
CREATE TABLE edenforge.team_share_receipts (
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 255),
  command_id uuid NOT NULL CHECK (substring(command_id::text from 15 for 1)='7' AND substring(command_id::text from 20 for 1) IN ('8','9','a','b')),
  generation uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  operation text NOT NULL CHECK (operation IN ('create','revoke')),
  share_id uuid NOT NULL,
  key_version smallint CHECK (key_version IS NULL OR key_version > 0),
  CHECK ((operation='create' AND key_version IS NOT NULL) OR (operation='revoke' AND key_version IS NULL)),
  PRIMARY KEY(user_id,command_id)
);
CREATE INDEX team_share_receipts_expiry ON edenforge.team_share_receipts(user_id,expires_at);
CREATE TABLE edenforge.team_share_receipt_counts (
  user_id text PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 255),
  receipts integer NOT NULL CHECK (receipts BETWEEN 0 AND 256)
);
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['team_shares','team_share_receipts','team_share_receipt_counts'] LOOP
    EXECUTE format('ALTER TABLE edenforge.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE edenforge.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY self ON edenforge.%I TO edenforge_runtime USING (user_id = nullif(current_setting(''edenforge.user_id'', true), '''') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN (''disabled'',''ready''))) WITH CHECK (user_id = nullif(current_setting(''edenforge.user_id'', true), '''') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN (''disabled'',''ready'')))',relation);
    EXECUTE format('CREATE POLICY recovery_owner ON edenforge.%I TO %I USING (true) WITH CHECK (true)',relation,current_user);
    EXECUTE format('REVOKE ALL ON edenforge.%I FROM PUBLIC, edenforge_runtime',relation);
    EXECUTE format('GRANT SELECT ON edenforge.%I TO edenforge_runtime',relation);
    EXECUTE format('CREATE TRIGGER recovery_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON edenforge.%I FOR EACH STATEMENT EXECUTE FUNCTION edenforge.recovery_write_guard()',relation);
  END LOOP;
END $$;
