CREATE OR REPLACE FUNCTION edenforge.legacy_account_guard() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF current_user <> 'edenforge_runtime' THEN
    RAISE EXCEPTION 'Use the current EdenForge recovery and purge tools';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM edenforge.cloud_team_control
    WHERE singleton AND state IN ('disabled','ready')
  ) THEN
    RAISE EXCEPTION 'EdenForge recovery fence is closed';
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION edenforge.recovery_write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE current_state text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(983042);
  SELECT state INTO current_state FROM edenforge.cloud_team_control WHERE singleton;
  IF current_state IN ('disabled','ready') OR (
    current_state = 'restore-blocked'
    AND current_user <> 'edenforge_runtime'
    AND current_setting('edenforge.restore_v2', true) = 'on'
  ) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'EdenForge recovery fence is closed';
END $$;
