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

export const accountDeletions = edenforge
  .table("account_deletions", {
    accountDigest: text("account_digest").primaryKey(),
  })
  .enableRLS();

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

export const cloudTeamControl = edenforge.table(
  "cloud_team_control",
  {
    singleton: boolean().primaryKey().default(true),
    generation: uuid().notNull().defaultRandom(),
    state: text().notNull().default("disabled"),
    sourceId: uuid("source_id").notNull().defaultRandom(),
  },
  (t) => [
    check("cloud_team_control_singleton_check", sql`${t.singleton}`),
    check(
      "cloud_team_control_state_check",
      sql`${t.state} in ('disabled','ready','fenced','restore-blocked')`,
    ),
  ],
);

export const cloudTeams = edenforge
  .table(
    "teams",
    {
      userId: text("user_id").notNull(),
      teamId: uuid("team_id").notNull(),
      revision: integer().notNull(),
      team: jsonb().notNull(),
      origin: text(),
      updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .default(sql`clock_timestamp()`),
    },
    (t) => [
      primaryKey({ name: "teams_pkey", columns: [t.userId, t.teamId] }),
      index("teams_order").on(t.userId, t.updatedAt.desc(), t.teamId),
      check("teams_revision_check", sql`${t.revision}>0`),
      check(
        "teams_team_check",
        sql`jsonb_typeof(${t.team})='object' and ${t.team} ?& ARRAY['id','version','slots','sidekicks'] and jsonb_typeof(${t.team}->'id')='string' and ${t.team}->>'id'=${t.teamId}::text and ${t.team}->'version'='1'::jsonb and case when jsonb_typeof(${t.team}->'slots')='array' then jsonb_array_length(${t.team}->'slots')=6 else false end and jsonb_typeof(${t.team}->'sidekicks')='object' and octet_length(${t.team}::text)<=81920`,
      ),
      check(
        "teams_origin_check",
        sql`${t.origin} is null or ${t.origin} ~ '^[a-f0-9]{64}$'`,
      ),
    ],
  )
  .enableRLS();

export const cloudTeamReceipts = edenforge
  .table(
    "team_receipts",
    {
      userId: text("user_id").notNull(),
      commandId: uuid("command_id").notNull(),
      requestHash: text("request_hash").notNull(),
      expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
      result: jsonb().notNull(),
    },
    (t) => [
      primaryKey({
        name: "team_receipts_pkey",
        columns: [t.userId, t.commandId],
      }),
      index("team_receipt_expiry").on(t.userId, t.expiresAt),
      check(
        "team_receipts_request_hash_check",
        sql`${t.requestHash} ~ '^[a-f0-9]{64}$'`,
      ),
      check(
        "team_receipts_result_check",
        sql`jsonb_typeof(${t.result})='object' and octet_length(${t.result}::text)<=8192`,
      ),
    ],
  )
  .enableRLS();

export const cloudTeamReceiptCounts = edenforge
  .table(
    "team_receipt_counts",
    {
      userId: text("user_id").primaryKey(),
      receipts: integer().notNull(),
    },
    (t) => [
      check(
        "team_receipt_counts_receipts_check",
        sql`${t.receipts} between 0 and 306`,
      ),
    ],
  )
  .enableRLS();

export const cloudTeamDeletions = edenforge
  .table(
    "team_deletions",
    {
      userId: text("user_id").notNull(),
      teamId: uuid("team_id").notNull(),
      origin: text(),
      deletedAt: timestamp("deleted_at", { withTimezone: true })
        .notNull()
        .default(sql`clock_timestamp()`),
    },
    (t) => [
      primaryKey({
        name: "team_deletions_pkey",
        columns: [t.userId, t.teamId],
      }),
      index("team_deleted_origin")
        .on(t.userId, t.origin)
        .where(sql`${t.origin} is not null`),
      check(
        "team_deletions_origin_check",
        sql`${t.origin} is null or ${t.origin} ~ '^[a-f0-9]{64}$'`,
      ),
    ],
  )
  .enableRLS();
