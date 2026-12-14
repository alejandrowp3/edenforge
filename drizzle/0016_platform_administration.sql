-- Drizzle applies this migration in one transaction.
-- A1-R: read-only platform administration (docs/platform-administration-a1r-plan.md). Additive: capability stays 4,
-- and nothing the player runtime uses changes. No row here grants anyone administrative authority.
SELECT pg_advisory_xact_lock(983042);
DO $$
BEGIN
  PERFORM 1 FROM edenforge.cloud_team_control_backing
    WHERE singleton AND state IN ('disabled','ready')
      AND schema_capability=4 AND recovery_capability=4 FOR UPDATE;
  IF NOT FOUND OR current_user <> session_user OR
     (SELECT relowner FROM pg_class WHERE oid='edenforge.cloud_team_control_backing'::regclass)
       <> (SELECT oid FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Platform administration requires the eligible capability-4 migration owner';
  END IF;
END $$;

-- Created with SQL, like the runtime role, so it inherits no provider privileges. Roles belong to the whole cluster,
-- so it may already exist. The password is set by the owner, never here. NOLOGIN is not refused: it is the emergency
-- state, and a migration must neither fail on it nor lift it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edenforge_admin') THEN
    CREATE ROLE edenforge_admin LOGIN NOINHERIT;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'edenforge_admin'
      AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member = (SELECT oid FROM pg_roles WHERE rolname = 'edenforge_admin')
  ) THEN
    RAISE EXCEPTION 'edenforge_admin must be an unprivileged role without role memberships';
  END IF;
END $$;

-- Outside the v4 recovery cut on purpose: a restore leaves it empty, so authority is never restored with the data.
-- Forced row security with no policy: only an owner that bypasses it can read or write, and without that bypass
-- every administrative call fails closed.
CREATE TABLE edenforge.administrators (
  account_id text NOT NULL CHECK (account_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revoked_at timestamptz CHECK (revoked_at >= granted_at)
);
CREATE UNIQUE INDEX administrators_live ON edenforge.administrators (account_id) WHERE revoked_at IS NULL;
ALTER TABLE edenforge.administrators ENABLE ROW LEVEL SECURITY;
ALTER TABLE edenforge.administrators FORCE ROW LEVEL SECURITY;
REVOKE ALL ON edenforge.administrators FROM PUBLIC, edenforge_runtime, edenforge_admin;
CREATE TRIGGER recovery_write_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON edenforge.administrators
  FOR EACH STATEMENT EXECUTE FUNCTION edenforge.recovery_write_guard();

-- Every restore, by this build or an earlier one, starts by moving its target to restore-blocked. A target that holds
-- any administrator record is refused there, so no authority carries over to restored data. Nothing is deleted. Once
-- restore-blocked, the write guard above refuses new records outside the restore, which never writes this table.
CREATE FUNCTION edenforge.refuse_restore_over_administrators() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM edenforge.administrators) THEN
    RAISE EXCEPTION 'Refusing to restore into a target that holds administrator records';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION edenforge.refuse_restore_over_administrators() FROM PUBLIC;
CREATE TRIGGER refuse_restore_over_administrators BEFORE UPDATE ON edenforge.cloud_team_control_backing
  FOR EACH ROW WHEN (NEW.state='restore-blocked' AND OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION edenforge.refuse_restore_over_administrators();

-- The authority check of every privileged call. Every refusal reads the same. The application sets
-- edenforge.admin_actor to '<account id>:<current transaction id>' with set_config(..., true), so a value left at
-- session level by anything else carries another transaction's id and is refused. Compares session_user, never role
-- membership: the migration owner is a member of the roles it creates.
CREATE FUNCTION edenforge.admin_actor() RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  binding text := current_setting('edenforge.admin_actor', true);
  actor text := split_part(coalesce(binding, ''), ':', 1);
BEGIN
  IF session_user <> 'edenforge_admin'
     OR current_setting('transaction_isolation') <> 'read committed'
     OR NOT EXISTS (SELECT 1 FROM edenforge.cloud_team_control_backing
       WHERE singleton AND state='ready' AND schema_capability=4 AND recovery_capability=4)
     OR actor !~ '^[A-Za-z0-9_-]{1,255}$'
     OR binding IS DISTINCT FROM actor || ':' || pg_current_xact_id()::text
     OR NOT EXISTS (SELECT 1 FROM edenforge.administrators WHERE account_id=actor AND revoked_at IS NULL)
     OR EXISTS (SELECT 1 FROM edenforge.account_deletions
       WHERE account_digest=encode(sha256(convert_to(actor,'UTF8')),'hex')) THEN
    RAISE EXCEPTION 'admin-unavailable';
  END IF;
  RETURN actor;
END $$;

-- Whole-installation counts, never anything per account. STABLE, so one statement reads one snapshot. PL/pgSQL, so
-- the provider's user table is looked up when called: ordinary PostgreSQL has no neon_auth schema, and there the
-- registration figures are reported as unavailable instead of as zero. Only id and createdAt are named.
CREATE FUNCTION edenforge.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET "TimeZone"='UTC' AS $$
DECLARE
  observed timestamptz := statement_timestamp();
  utc_today date := (statement_timestamp() AT TIME ZONE 'UTC')::date;
  registrations jsonb;
  collection_links jsonb;
  team_links jsonb;
  requests jsonb;
BEGIN
  PERFORM edenforge.admin_actor();

  BEGIN
    -- Surviving accounts: those the provider still holds, minus those whose application data was purged.
    WITH surviving AS MATERIALIZED (
      SELECT (u."createdAt"::timestamptz AT TIME ZONE 'UTC')::date AS day
      FROM neon_auth."user" u
      WHERE NOT EXISTS (SELECT 1 FROM edenforge.account_deletions d
        WHERE d.account_digest=encode(sha256(convert_to(u.id::text,'UTF8')),'hex'))
    ), totals AS (
      SELECT count(*) AS total, min(day) AS first_day,
        count(*) FILTER (WHERE day = utc_today) AS today,
        count(*) FILTER (WHERE day = utc_today - 1) AS yesterday,
        count(*) FILTER (WHERE day BETWEEN utc_today - 6 AND utc_today) AS last7,
        count(*) FILTER (WHERE day BETWEEN utc_today - 29 AND utc_today) AS last30
      FROM surviving
    )
    SELECT jsonb_build_object(
      'available', true,
      'total', t.total,
      'today', t.today,
      -- Absent, not zero, when nobody had registered by then.
      'yesterday', CASE WHEN t.first_day <= utc_today - 1 THEN t.yesterday END,
      'last7', t.last7,
      'last30', t.last30,
      'daily', coalesce((
        SELECT jsonb_agg(jsonb_build_object('day', to_char(b.day, 'YYYY-MM-DD'),
          'count', (SELECT count(*) FROM surviving s WHERE s.day = b.day)) ORDER BY b.day)
        FROM (SELECT utc_today - n AS day FROM generate_series(0, 29) AS n) b
        WHERE b.day >= t.first_day), '[]'::jsonb))
    INTO registrations FROM totals t;
  EXCEPTION WHEN undefined_table OR undefined_column OR invalid_schema_name OR insufficient_privilege THEN
    registrations := jsonb_build_object('available', false, 'reason', 'user-table-unavailable');
  END;

  SELECT jsonb_build_object(
    'active', count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > observed)),
    'revoked', count(*) FILTER (WHERE revoked_at IS NOT NULL),
    'expired', count(*) FILTER (WHERE revoked_at IS NULL AND expires_at <= observed))
  INTO collection_links FROM edenforge.collection_shares;

  SELECT jsonb_build_object(
    'active', count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > observed)),
    'revoked', count(*) FILTER (WHERE revoked_at IS NOT NULL),
    'expired', count(*) FILTER (WHERE revoked_at IS NULL AND expires_at <= observed))
  INTO team_links FROM edenforge.team_shares;

  -- The precedence the application shows: closed first, then expired, else open.
  SELECT jsonb_build_object(
    'open', count(*) FILTER (WHERE status='open' AND expires_at > observed),
    'closed', count(*) FILTER (WHERE status='closed'),
    'expired', count(*) FILTER (WHERE status='open' AND expires_at <= observed))
  INTO requests FROM edenforge.strategy_requests;

  RETURN jsonb_build_object(
    'version', 1,
    'generatedAt', to_char(observed, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'registrations', registrations,
    -- Revision 0 is only a lock row: publishing a link creates one before anything was saved.
    'cloudCollections', jsonb_build_object('accounts',
      (SELECT count(*) FROM edenforge.collection_revisions WHERE revision > 0)),
    'teams', (SELECT jsonb_build_object('teams', count(*), 'accounts', count(DISTINCT user_id)) FROM edenforge.teams),
    'collectionLinks', collection_links,
    'teamLinks', team_links,
    'strategyRequests', requests,
    -- Hidden is counted across both states, so it overlaps them.
    'proposals', (SELECT jsonb_build_object('total', count(*),
      'active', count(*) FILTER (WHERE state='active'),
      'withdrawn', count(*) FILTER (WHERE state='withdrawn'),
      'hidden', count(*) FILTER (WHERE hidden)) FROM edenforge.strategy_proposals),
    'activePublicLinks', (collection_links->>'active')::bigint + (team_links->>'active')::bigint
      + (requests->>'open')::bigint,
    -- What PostgreSQL reports for this database. Not what the hosting provider meters or bills.
    'database', jsonb_build_object('logicalBytes', pg_database_size(current_database())));
END $$;

REVOKE ALL ON FUNCTION edenforge.admin_actor(), edenforge.admin_overview() FROM PUBLIC;
GRANT USAGE ON SCHEMA edenforge TO edenforge_admin;
GRANT EXECUTE ON FUNCTION edenforge.admin_overview() TO edenforge_admin;
