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
-- TEST ONLY: a stand-in for the sign-in provider's user table, in its own database so no other suite sees it. No
-- migration creates this schema or writes to it; in Production neon_auth belongs to the provider. It has its own
-- owner, and the database owner only gets to read it. SET without INHERIT lets the admin-overview suite add rows.
CREATE ROLE neon_auth_standin NOLOGIN;
GRANT neon_auth_standin TO neondb_owner WITH INHERIT FALSE, SET TRUE;
CREATE DATABASE edenforge_admin_test OWNER neondb_owner;
\connect edenforge_admin_test
CREATE SCHEMA neon_auth AUTHORIZATION neon_auth_standin;
SET ROLE neon_auth_standin;
CREATE TABLE neon_auth."user" (
  id uuid PRIMARY KEY,
  "createdAt" timestamptz NOT NULL,
  email text NOT NULL,
  name text NOT NULL
);
GRANT USAGE ON SCHEMA neon_auth TO neondb_owner;
GRANT SELECT ON neon_auth."user" TO neondb_owner;
RESET ROLE;
