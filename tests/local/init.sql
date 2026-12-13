-- Mirrors the attributes of Neon's database owner that the suites rely on: not a superuser, but able to create
-- databases and roles and to bypass row-level security. The runtime role is created by migration 0001 itself.
CREATE ROLE neondb_owner LOGIN PASSWORD 'local-only' NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS;
CREATE DATABASE edenforge_test OWNER neondb_owner;
CREATE DATABASE edenforge_recovery OWNER neondb_owner;
