-- Mirrors the attributes of Neon's database owner that the suites rely on: not a superuser, but able to create
-- databases and roles and to bypass row-level security. The runtime role is created by migration 0001 itself.
CREATE ROLE neondb_owner LOGIN PASSWORD 'local-only' NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS;
CREATE DATABASE edenforge_test OWNER neondb_owner;
CREATE DATABASE edenforge_recovery OWNER neondb_owner;
-- As neon_superuser gives Neon's owner. Without it DROP DATABASE ... WITH (FORCE) fails whenever a background process
-- happens to be in the database.
GRANT pg_signal_backend TO neondb_owner;
-- Also from neon_superuser: the concurrency suites watch other sessions wait.
GRANT pg_monitor TO neondb_owner;
-- What the disposable test mode looks for (scripts/disposable-qa/guard.ts).
COMMENT ON DATABASE edenforge_test IS 'edenforge-disposable-postgres';
