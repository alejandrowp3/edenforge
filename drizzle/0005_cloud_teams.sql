CREATE TABLE edenforge.cloud_team_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  state text NOT NULL DEFAULT 'disabled' CHECK (state IN ('disabled','ready','fenced','restore-blocked')),
  source_id uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO edenforge.cloud_team_control DEFAULT VALUES;
CREATE TABLE edenforge.teams (
  user_id text NOT NULL,
  team_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  team jsonb NOT NULL CHECK (jsonb_typeof(team) = 'object' AND team ? 'id' AND team->>'id' = team_id::text AND team->'version' = '1'::jsonb AND octet_length(team::text) <= 81920),
  origin text CHECK (origin IS NULL OR origin ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, team_id)
);
CREATE INDEX teams_order ON edenforge.teams (user_id, updated_at DESC, team_id);
CREATE TABLE edenforge.team_receipts (
  user_id text NOT NULL,
  command_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 8192),
  PRIMARY KEY (user_id, command_id)
);
CREATE INDEX team_receipt_expiry ON edenforge.team_receipts (user_id, expires_at);
CREATE TABLE edenforge.team_receipt_counts (
  user_id text PRIMARY KEY,
  receipts integer NOT NULL CHECK (receipts BETWEEN 0 AND 256)
);
CREATE TABLE edenforge.team_deletions (
  user_id text NOT NULL,
  team_id uuid NOT NULL,
  origin text CHECK (origin IS NULL OR origin ~ '^[a-f0-9]{64}$'),
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, team_id)
);
CREATE INDEX team_deleted_origin ON edenforge.team_deletions (user_id, origin) WHERE origin IS NOT NULL;
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['teams','team_receipts','team_receipt_counts','team_deletions'] LOOP
    EXECUTE format('ALTER TABLE edenforge.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE edenforge.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY self ON edenforge.%I TO edenforge_runtime USING (user_id = nullif(current_setting(''edenforge.user_id'', true), '''')) WITH CHECK (user_id = nullif(current_setting(''edenforge.user_id'', true), ''''))', relation);
    EXECUTE format('CREATE POLICY recovery_owner ON edenforge.%I TO %I USING (true) WITH CHECK (true)', relation, current_user);
    EXECUTE format('REVOKE ALL ON edenforge.%I FROM PUBLIC, edenforge_runtime', relation);
  END LOOP;
END $$;
REVOKE ALL ON edenforge.cloud_team_control FROM PUBLIC, edenforge_runtime;
GRANT SELECT ON edenforge.cloud_team_control TO edenforge_runtime;
GRANT SELECT, INSERT, DELETE ON edenforge.teams TO edenforge_runtime;
GRANT UPDATE (revision, team, updated_at) ON edenforge.teams TO edenforge_runtime;
GRANT SELECT, INSERT, DELETE ON edenforge.team_receipts TO edenforge_runtime;
GRANT SELECT, INSERT ON edenforge.team_receipt_counts TO edenforge_runtime;
GRANT UPDATE (receipts) ON edenforge.team_receipt_counts TO edenforge_runtime;
GRANT SELECT, INSERT ON edenforge.team_deletions TO edenforge_runtime;

-- Exclude obsolete owner tooling while keeping the old runtime's account guard usable.
ALTER TABLE edenforge.deleted_accounts RENAME TO account_deletions;
CREATE FUNCTION edenforge.legacy_account_guard() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF current_user <> 'edenforge_runtime' THEN
    RAISE EXCEPTION 'Use the current EdenForge recovery and purge tools';
  END IF;
  IF EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE state IN ('fenced','restore-blocked')) THEN
    RAISE EXCEPTION 'EdenForge recovery fence is closed';
  END IF;
  RETURN true;
END $$;
CREATE VIEW edenforge.deleted_accounts WITH (security_invoker = true, security_barrier = true) AS
  SELECT account_digest FROM edenforge.account_deletions
  WHERE (SELECT edenforge.legacy_account_guard());
GRANT SELECT ON edenforge.deleted_accounts TO edenforge_runtime;
CREATE FUNCTION edenforge.recovery_write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE current_state text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(983042);
  SELECT state INTO current_state FROM edenforge.cloud_team_control;
  IF current_state = 'fenced' OR (current_state = 'restore-blocked' AND
    (current_user = 'edenforge_runtime' OR current_setting('edenforge.restore_v2', true) IS DISTINCT FROM 'on')) THEN
    RAISE EXCEPTION 'EdenForge recovery fence is closed';
  END IF;
  RETURN NULL;
END $$;
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['collection_forms','identity_progress','collection_revisions','collection_shares','account_deletions','teams','team_deletions','team_receipts','team_receipt_counts'] LOOP
    EXECUTE format('CREATE TRIGGER recovery_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON edenforge.%I FOR EACH STATEMENT EXECUTE FUNCTION edenforge.recovery_write_guard()', relation);
  END LOOP;
END $$;
CREATE FUNCTION edenforge.keep_source_fenced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.state = 'fenced' THEN RAISE EXCEPTION 'A fenced recovery source cannot reopen'; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'The recovery control row cannot be deleted'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_source_fenced BEFORE UPDATE OR DELETE ON edenforge.cloud_team_control
FOR EACH ROW EXECUTE FUNCTION edenforge.keep_source_fenced();

CREATE OR REPLACE FUNCTION edenforge.resolve_collection_share_with_privacy(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT snapshot || jsonb_build_object('privacy', privacy) FROM edenforge.collection_shares
  WHERE token_digest = digest AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > statement_timestamp())
    AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE state IN ('disabled','ready'));
$$;
