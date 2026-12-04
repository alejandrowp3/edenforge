-- Custom SQL migration file, put your code below! --
-- Create the runtime role with SQL so it does not inherit Neon administrative privileges.
-- Set its password separately, after this migration. Never put the password here.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edenforge_runtime') THEN
    CREATE ROLE edenforge_runtime LOGIN NOINHERIT;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'edenforge_runtime'
      AND (NOT rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole
           OR rolcreatedb OR rolinherit OR rolreplication)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member = (SELECT oid FROM pg_roles WHERE rolname = 'edenforge_runtime')
  ) THEN
    RAISE EXCEPTION 'edenforge_runtime must be an unprivileged login without role memberships';
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA edenforge TO edenforge_runtime;
GRANT SELECT ON edenforge.character_identities, edenforge.character_forms TO edenforge_runtime;
--> statement-breakpoint
ALTER TABLE edenforge.collection_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE edenforge.collection_forms FORCE ROW LEVEL SECURITY;
ALTER TABLE edenforge.identity_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE edenforge.identity_progress FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY collection_forms_self ON edenforge.collection_forms TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''))
  WITH CHECK (user_id = nullif(current_setting('edenforge.user_id', true), ''));
CREATE POLICY identity_progress_self ON edenforge.identity_progress TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''))
  WITH CHECK (user_id = nullif(current_setting('edenforge.user_id', true), ''));
--> statement-breakpoint
GRANT SELECT, INSERT ON edenforge.collection_forms, edenforge.identity_progress TO edenforge_runtime;
GRANT UPDATE (catalog_form_id, owned, rarity, stellar, revision, updated_at)
  ON edenforge.collection_forms TO edenforge_runtime;
GRANT UPDATE (catalog_identity_id, points, revision, updated_at)
  ON edenforge.identity_progress TO edenforge_runtime;
