CREATE TABLE "edenforge"."collection_revisions" (
	"user_id" text PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"last_mutation" uuid,
	"last_digest" text,
	CONSTRAINT "collection_revision_nonnegative" CHECK ("edenforge"."collection_revisions"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE edenforge.collection_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE edenforge.collection_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY collection_revision_self ON edenforge.collection_revisions TO edenforge_runtime
  USING (user_id = nullif(current_setting('edenforge.user_id', true), ''))
  WITH CHECK (user_id = nullif(current_setting('edenforge.user_id', true), ''));
--> statement-breakpoint
GRANT SELECT, INSERT ON edenforge.collection_revisions TO edenforge_runtime;
GRANT UPDATE (revision, last_mutation, last_digest) ON edenforge.collection_revisions TO edenforge_runtime;
GRANT DELETE ON edenforge.collection_forms, edenforge.identity_progress TO edenforge_runtime;
