-- A2 remains disabled until lifecycle and v3 recovery are reviewed together.
ALTER TABLE edenforge.team_share_receipt_counts
  DROP CONSTRAINT team_share_receipt_counts_receipts_check,
  ADD CONSTRAINT team_share_receipt_counts_receipts_check CHECK (receipts BETWEEN 0 AND 320);

-- Restrict cleanup at the database boundary: active shares and live receipts cannot be deleted.
DROP POLICY self ON edenforge.team_shares;
CREATE POLICY share_read ON edenforge.team_shares FOR SELECT TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
CREATE POLICY share_insert ON edenforge.team_shares FOR INSERT TO edenforge_runtime
  WITH CHECK (user_id=nullif(current_setting('edenforge.user_id',true),'') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
CREATE POLICY share_revoke ON edenforge.team_shares FOR UPDATE TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'') AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>statement_timestamp()) AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')))
  WITH CHECK (user_id=nullif(current_setting('edenforge.user_id',true),'') AND revoked_at IS NOT NULL AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
CREATE POLICY share_prune ON edenforge.team_shares FOR DELETE TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'') AND (revoked_at IS NOT NULL OR expires_at<=statement_timestamp()) AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
GRANT INSERT (user_id,token_digest,projection,expires_at) ON edenforge.team_shares TO edenforge_runtime;
GRANT UPDATE (revoked_at) ON edenforge.team_shares TO edenforge_runtime;
GRANT DELETE ON edenforge.team_shares TO edenforge_runtime;

DROP POLICY self ON edenforge.team_share_receipts;
CREATE POLICY receipt_read ON edenforge.team_share_receipts FOR SELECT TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
CREATE POLICY receipt_insert ON edenforge.team_share_receipts FOR INSERT TO edenforge_runtime
  WITH CHECK (user_id=nullif(current_setting('edenforge.user_id',true),'') AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
CREATE POLICY receipt_prune ON edenforge.team_share_receipts FOR DELETE TO edenforge_runtime
  USING (user_id=nullif(current_setting('edenforge.user_id',true),'') AND expires_at<=clock_timestamp() AND to_timestamp((('x'||substring(replace(command_id::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000)+interval '7 days'<=clock_timestamp() AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE singleton AND state IN ('disabled','ready')));
GRANT INSERT, DELETE ON edenforge.team_share_receipts TO edenforge_runtime;
GRANT INSERT ON edenforge.team_share_receipt_counts TO edenforge_runtime;
GRANT UPDATE (receipts) ON edenforge.team_share_receipt_counts TO edenforge_runtime;

-- Internal two-step lookup: the caller acquires recovery/account/share locks between
-- statements and resolves in a fresh READ COMMITTED snapshot. Neither function is a route.
CREATE FUNCTION edenforge.team_share_owner(digest text) RETURNS text
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.user_id FROM edenforge.team_shares s
  WHERE digest ~ '^[a-f0-9]{64}$' AND s.token_digest=digest
    AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>statement_timestamp())
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions d WHERE d.account_digest=encode(sha256(convert_to(s.user_id,'UTF8')),'hex'))
    AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control c WHERE c.singleton AND c.state IN ('disabled','ready'));
$$;
CREATE FUNCTION edenforge.resolve_team_share(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('projection',s.projection,'expiresAt',s.expires_at) FROM edenforge.team_shares s
  WHERE digest ~ '^[a-f0-9]{64}$' AND s.token_digest=digest
    AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>statement_timestamp())
    AND NOT EXISTS (SELECT 1 FROM edenforge.account_deletions d WHERE d.account_digest=encode(sha256(convert_to(s.user_id,'UTF8')),'hex'))
    AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control c WHERE c.singleton AND c.state IN ('disabled','ready'));
$$;
REVOKE ALL ON FUNCTION edenforge.team_share_owner(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION edenforge.resolve_team_share(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.team_share_owner(text) TO edenforge_runtime;
GRANT EXECUTE ON FUNCTION edenforge.resolve_team_share(text) TO edenforge_runtime;
