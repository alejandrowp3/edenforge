CREATE TABLE "edenforge"."collection_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"token_digest" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"privacy" jsonb NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "collection_shares_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "collection_share_digest" CHECK ("edenforge"."collection_shares"."token_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "collection_share_revision" CHECK ("edenforge"."collection_shares"."revision" >= 0),
	CONSTRAINT "collection_share_owner" CHECK (length("edenforge"."collection_shares"."user_id") BETWEEN 1 AND 255),
	CONSTRAINT "collection_share_expiration" CHECK ("edenforge"."collection_shares"."expires_at" > "edenforge"."collection_shares"."created_at"),
	CONSTRAINT "collection_share_revocation" CHECK ("edenforge"."collection_shares"."revoked_at" >= "edenforge"."collection_shares"."created_at"),
	CONSTRAINT "collection_share_size" CHECK (octet_length("edenforge"."collection_shares"."snapshot"::text) <= 524288)
);
--> statement-breakpoint
CREATE INDEX "collection_share_owner_created" ON "edenforge"."collection_shares" USING btree ("user_id","created_at");
--> statement-breakpoint
-- The table-owning migration role owns the fixed resolver below. The runtime
-- is subject to RLS and can neither read payloads directly nor change them.
ALTER TABLE edenforge.collection_shares ENABLE ROW LEVEL SECURITY;
CREATE POLICY shares_read_self ON edenforge.collection_shares FOR SELECT TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''));
CREATE POLICY shares_insert_self ON edenforge.collection_shares FOR INSERT TO edenforge_runtime
  WITH CHECK (user_id = nullif(current_setting('edenforge.user_id', true), '') AND revoked_at IS NULL);
CREATE POLICY shares_revoke_self ON edenforge.collection_shares FOR UPDATE TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), '') AND revoked_at IS NULL)
  WITH CHECK (user_id = nullif(current_setting('edenforge.user_id', true), '') AND revoked_at IS NOT NULL);
CREATE POLICY shares_prune_self ON edenforge.collection_shares FOR DELETE TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), '')
    AND (revoked_at IS NOT NULL OR expires_at <= statement_timestamp()));
REVOKE ALL ON edenforge.collection_shares FROM PUBLIC, edenforge_runtime;
GRANT SELECT (id, user_id, created_at, expires_at, revoked_at),
  INSERT (user_id, token_digest, snapshot, privacy, revision, expires_at),
  UPDATE (revoked_at), DELETE ON edenforge.collection_shares TO edenforge_runtime;
--> statement-breakpoint
CREATE FUNCTION edenforge.resolve_collection_share(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT snapshot FROM edenforge.collection_shares
  WHERE token_digest = digest AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > statement_timestamp());
$$;
REVOKE ALL ON FUNCTION edenforge.resolve_collection_share(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edenforge.resolve_collection_share(text) TO edenforge_runtime;
