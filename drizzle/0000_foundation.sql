CREATE SCHEMA "edenforge";
--> statement-breakpoint
CREATE TABLE "edenforge"."character_forms" (
	"id" text PRIMARY KEY NOT NULL,
	"identity_id" text NOT NULL,
	"metadata" jsonb NOT NULL,
	CONSTRAINT "form_id_format" CHECK ("edenforge"."character_forms"."id" ~ '^[a-z0-9][a-z0-9-]{0,79}$')
);
--> statement-breakpoint
CREATE TABLE "edenforge"."character_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"alter" boolean NOT NULL,
	"alignment" text,
	CONSTRAINT "identity_id_format" CHECK ("edenforge"."character_identities"."id" ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
	CONSTRAINT "identity_alignment" CHECK ("edenforge"."character_identities"."alignment" IN ('light', 'shadow'))
);
--> statement-breakpoint
CREATE TABLE "edenforge"."collection_forms" (
	"user_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"form_id" text NOT NULL,
	"catalog_form_id" text,
	"owned" boolean NOT NULL,
	"rarity" smallint,
	"stellar" boolean,
	CONSTRAINT "collection_forms_user_id_form_id_pk" PRIMARY KEY("user_id","form_id"),
	CONSTRAINT "collection_form_id_format" CHECK ("edenforge"."collection_forms"."form_id" ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
	CONSTRAINT "collection_form_reference" CHECK ("edenforge"."collection_forms"."catalog_form_id" = "edenforge"."collection_forms"."form_id"),
	CONSTRAINT "collection_form_rarity" CHECK ("edenforge"."collection_forms"."rarity" BETWEEN 2 AND 5),
	CONSTRAINT "collection_form_revision" CHECK ("edenforge"."collection_forms"."revision" > 0),
	CONSTRAINT "collection_form_user" CHECK (length("edenforge"."collection_forms"."user_id") BETWEEN 1 AND 255)
);
--> statement-breakpoint
CREATE TABLE "edenforge"."identity_progress" (
	"user_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"identity_id" text NOT NULL,
	"catalog_identity_id" text,
	"points" smallint NOT NULL,
	CONSTRAINT "identity_progress_user_id_identity_id_pk" PRIMARY KEY("user_id","identity_id"),
	CONSTRAINT "progress_identity_id_format" CHECK ("edenforge"."identity_progress"."identity_id" ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
	CONSTRAINT "progress_identity_reference" CHECK ("edenforge"."identity_progress"."catalog_identity_id" = "edenforge"."identity_progress"."identity_id"),
	CONSTRAINT "progress_points" CHECK ("edenforge"."identity_progress"."points" BETWEEN 0 AND 255),
	CONSTRAINT "progress_revision" CHECK ("edenforge"."identity_progress"."revision" > 0),
	CONSTRAINT "progress_user" CHECK (length("edenforge"."identity_progress"."user_id") BETWEEN 1 AND 255)
);
--> statement-breakpoint
ALTER TABLE "edenforge"."character_forms" ADD CONSTRAINT "character_forms_identity_id_character_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "edenforge"."character_identities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edenforge"."collection_forms" ADD CONSTRAINT "collection_forms_catalog_form_id_character_forms_id_fk" FOREIGN KEY ("catalog_form_id") REFERENCES "edenforge"."character_forms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edenforge"."identity_progress" ADD CONSTRAINT "identity_progress_catalog_identity_id_character_identities_id_fk" FOREIGN KEY ("catalog_identity_id") REFERENCES "edenforge"."character_identities"("id") ON DELETE no action ON UPDATE no action;