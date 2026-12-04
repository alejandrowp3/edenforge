import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  index,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { Form } from "../../features/catalog/schema.ts";
import type { Collection } from "../../features/collection/model.ts";
import type { SharePrivacy } from "../../features/collection/hosted-share.ts";

export const edenforge = pgSchema("edenforge");
const stableIdPattern = sql.raw("'^[a-z0-9][a-z0-9-]{0,79}$'");

export const deletedAccounts = edenforge.table("deleted_accounts", {
  accountDigest: text("account_digest").primaryKey(),
});

export const collectionShares = edenforge.table(
  "collection_shares",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    tokenDigest: text("token_digest").notNull().unique(),
    snapshot: jsonb().$type<{ version: 1; collection: Collection }>().notNull(),
    privacy: jsonb().$type<SharePrivacy>().notNull(),
    revision: integer().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("collection_share_owner_created").on(t.userId, t.createdAt),
    check("collection_share_digest", sql`${t.tokenDigest} ~ '^[a-f0-9]{64}$'`),
    check("collection_share_revision", sql`${t.revision} >= 0`),
    check("collection_share_owner", sql`length(${t.userId}) BETWEEN 1 AND 255`),
    check("collection_share_expiration", sql`${t.expiresAt} > ${t.createdAt}`),
    check("collection_share_revocation", sql`${t.revokedAt} >= ${t.createdAt}`),
    check(
      "collection_share_size",
      sql`octet_length(${t.snapshot}::text) <= 524288`,
    ),
  ],
);

export const characterIdentities = edenforge.table(
  "character_identities",
  {
    id: text().primaryKey(),
    alter: boolean().notNull(),
    alignment: text().$type<Form["lightShadow"]>(),
  },
  (t) => [
    check("identity_id_format", sql`${t.id} ~ ${stableIdPattern}`),
    check("identity_alignment", sql`${t.alignment} IN ('light', 'shadow')`),
  ],
);

export const characterForms = edenforge.table(
  "character_forms",
  {
    id: text().primaryKey(),
    identityId: text("identity_id")
      .notNull()
      .references(() => characterIdentities.id),
    metadata: jsonb().$type<Omit<Form, "id" | "identityId">>().notNull(),
  },
  (t) => [check("form_id_format", sql`${t.id} ~ ${stableIdPattern}`)],
);

const playerColumns = () => ({
  userId: text("user_id").notNull(),
  revision: integer().notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const collectionRevisions = edenforge.table(
  "collection_revisions",
  {
    userId: text("user_id").primaryKey(),
    revision: integer().notNull().default(0),
    lastMutation: uuid("last_mutation"),
    lastDigest: text("last_digest"),
  },
  (t) => [check("collection_revision_nonnegative", sql`${t.revision} >= 0`)],
);

export const collectionForms = edenforge.table(
  "collection_forms",
  {
    ...playerColumns(),
    formId: text("form_id").notNull(),
    catalogFormId: text("catalog_form_id").references(() => characterForms.id),
    owned: boolean().notNull(),
    rarity: smallint(),
    stellar: boolean(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.formId] }),
    check("collection_form_id_format", sql`${t.formId} ~ ${stableIdPattern}`),
    check("collection_form_reference", sql`${t.catalogFormId} = ${t.formId}`),
    check("collection_form_rarity", sql`${t.rarity} BETWEEN 2 AND 5`),
    check("collection_form_revision", sql`${t.revision} > 0`),
    check("collection_form_user", sql`length(${t.userId}) BETWEEN 1 AND 255`),
  ],
);

export const identityProgress = edenforge.table(
  "identity_progress",
  {
    ...playerColumns(),
    identityId: text("identity_id").notNull(),
    catalogIdentityId: text("catalog_identity_id").references(
      () => characterIdentities.id,
    ),
    points: smallint().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.identityId] }),
    check(
      "progress_identity_id_format",
      sql`${t.identityId} ~ ${stableIdPattern}`,
    ),
    check(
      "progress_identity_reference",
      sql`${t.catalogIdentityId} = ${t.identityId}`,
    ),
    check("progress_points", sql`${t.points} BETWEEN 0 AND 255`),
    check("progress_revision", sql`${t.revision} > 0`),
    check("progress_user", sql`length(${t.userId}) BETWEEN 1 AND 255`),
  ],
);
