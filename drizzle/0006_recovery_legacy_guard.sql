-- Older recovery tools can still name the rollback-compatible runtime view, but
-- no owner write may pass through it or discharge an incomplete purge.
CREATE OR REPLACE VIEW edenforge.deleted_accounts WITH (security_invoker = true, security_barrier = true) AS
  SELECT account_digest FROM edenforge.account_deletions
  WHERE (SELECT edenforge.legacy_account_guard())
  OFFSET 0;
