CREATE TABLE "edenforge"."deleted_accounts" (
	"account_digest" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE edenforge.deleted_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY deleted_account_self ON edenforge.deleted_accounts FOR SELECT TO edenforge_runtime
  USING (account_digest = encode(sha256(convert_to(nullif(current_setting('edenforge.user_id', true), ''), 'UTF8')), 'hex'));
REVOKE ALL ON edenforge.deleted_accounts FROM PUBLIC, edenforge_runtime;
GRANT SELECT (account_digest) ON edenforge.deleted_accounts TO edenforge_runtime;
--> statement-breakpoint
-- FORCE RLS stays enabled. The migration owner can purge only the explicitly selected account.
CREATE POLICY collection_forms_owner_purge ON edenforge.collection_forms FOR ALL TO CURRENT_USER
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''));
CREATE POLICY identity_progress_owner_purge ON edenforge.identity_progress FOR ALL TO CURRENT_USER
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''));
CREATE POLICY collection_revisions_owner_purge ON edenforge.collection_revisions FOR ALL TO CURRENT_USER
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''));
--> statement-breakpoint
CREATE FUNCTION edenforge.resolve_collection_share_with_privacy(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT snapshot || jsonb_build_object('privacy', privacy) FROM edenforge.collection_shares
  WHERE token_digest = digest AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > statement_timestamp());
$$;
REVOKE ALL ON FUNCTION edenforge.resolve_collection_share_with_privacy(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.resolve_collection_share_with_privacy(text) TO edenforge_runtime;
