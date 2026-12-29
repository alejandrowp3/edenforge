import { sql } from "drizzle-orm";
import {
  bigint,
  date,
  foreignKey,
  unique,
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
import type { PublicTeam } from "../../features/team-sharing/projection.ts";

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

export const cloudTeamControlBacking = edenforge.table(
  "cloud_team_control_backing",
  {
    singleton: boolean().primaryKey().default(true),
    generation: uuid().notNull().defaultRandom(),
    state: text().notNull().default("disabled"),
    sourceId: uuid("source_id").notNull().defaultRandom(),
    schemaCapability: integer("schema_capability").notNull().default(4),
    recoveryCapability: integer("recovery_capability").notNull().default(4),
    strategyLineageId: uuid("strategy_lineage_id"),
    strategyRequestsActivatedAt: timestamp("strategy_requests_activated_at", {
      withTimezone: true,
    }),
    strategyActivationGeneration: uuid("strategy_activation_generation"),
    strategyActivationRelease: text("strategy_activation_release"),
    strategyCutSequence: bigint("strategy_cut_sequence", { mode: "number" }),
    strategyCutNonce: uuid("strategy_cut_nonce"),
    strategyCutIssuedAt: timestamp("strategy_cut_issued_at", {
      withTimezone: true,
    }),
    strategyRotationPending: boolean("strategy_rotation_pending")
      .notNull()
      .default(false),
  },
  (t) => [
    check("cloud_team_control_singleton_check", sql`${t.singleton}`),
    check(
      "cloud_team_control_backing_recovery_capability_check",
      sql`${t.recoveryCapability} = 4`,
    ),
    check(
      "cloud_team_control_backing_schema_capability_check",
      sql`${t.schemaCapability} = 4`,
    ),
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

export const cloudTeamControl = edenforge
  .view("cloud_team_control", {
    singleton: boolean().notNull(),
    generation: uuid().notNull(),
    state: text().notNull(),
    sourceId: uuid("source_id").notNull(),
  })
  .existing();

export const teamShares = edenforge
  .table(
    "team_shares",
    {
      id: uuid().primaryKey().defaultRandom(),
      userId: text("user_id").notNull(),
      tokenDigest: text("token_digest").notNull().unique(),
      projection: jsonb().$type<PublicTeam>().notNull(),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`clock_timestamp()`),
      expiresAt: timestamp("expires_at", { withTimezone: true }),
      revokedAt: timestamp("revoked_at", { withTimezone: true }),
    },
    (t) => [
      index("team_shares_owner_order").on(t.userId, t.createdAt.desc(), t.id),
      check(
        "team_shares_user_id_check",
        sql`length(${t.userId}) BETWEEN 1 AND 255`,
      ),
      check(
        "team_shares_token_digest_check",
        sql`${t.tokenDigest} ~ '^[a-f0-9]{64}$'`,
      ),
      check(
        "team_shares_projection_check",
        sql`(jsonb_typeof(${t.projection})='object' AND ${t.projection}->'version'='1'::jsonb AND jsonb_typeof(${t.projection}->'name')='string' AND length(${t.projection}->>'name') BETWEEN 1 AND 120 AND CASE WHEN jsonb_typeof(${t.projection}->'slots')='array' THEN jsonb_array_length(${t.projection}->'slots')=6 ELSE false END AND jsonb_typeof(${t.projection}->'sidekicks')='object' AND octet_length(${t.projection}::text)<=81920) IS TRUE`,
      ),
      check(
        "team_shares_check",
        sql`${t.expiresAt} IS NULL OR ${t.expiresAt} > ${t.createdAt}`,
      ),
      check(
        "team_shares_revocation",
        sql`${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.createdAt}`,
      ),
    ],
  )
  .enableRLS();

export const teamShareReceipts = edenforge
  .table(
    "team_share_receipts",
    {
      userId: text("user_id").notNull(),
      commandId: uuid("command_id").notNull(),
      generation: uuid().notNull(),
      requestHash: text("request_hash").notNull(),
      expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
      operation: text().notNull(),
      shareId: uuid("share_id").notNull(),
      keyVersion: smallint("key_version"),
    },
    (t) => [
      primaryKey({ columns: [t.userId, t.commandId] }),
      index("team_share_receipts_expiry").on(t.userId, t.expiresAt),
      check(
        "team_share_receipts_user_id_check",
        sql`length(${t.userId}) BETWEEN 1 AND 255`,
      ),
      check(
        "team_share_receipts_request_hash_check",
        sql`${t.requestHash} ~ '^[a-f0-9]{64}$'`,
      ),
      check(
        "team_share_receipts_command_id_check",
        sql`substring(${t.commandId}::text from 15 for 1)='7' AND substring(${t.commandId}::text from 20 for 1) IN ('8','9','a','b')`,
      ),
      check(
        "team_share_receipts_operation_check",
        sql`${t.operation} IN ('create','revoke')`,
      ),
      check(
        "team_share_receipts_key_version_check",
        sql`${t.keyVersion} IS NULL OR ${t.keyVersion} > 0`,
      ),
      check(
        "team_share_receipts_check",
        sql`(${t.operation}='create' AND ${t.keyVersion} IS NOT NULL) OR (${t.operation}='revoke' AND ${t.keyVersion} IS NULL)`,
      ),
    ],
  )
  .enableRLS();

export const teamShareReceiptCounts = edenforge
  .table(
    "team_share_receipt_counts",
    {
      userId: text("user_id").primaryKey(),
      receipts: integer().notNull(),
    },
    (t) => [
      check(
        "team_share_receipt_counts_user_id_check",
        sql`length(${t.userId}) BETWEEN 1 AND 255`,
      ),
      check(
        "team_share_receipt_counts_receipts_check",
        sql`${t.receipts} BETWEEN 0 AND 320`,
      ),
    ],
  )
  .enableRLS();

export const strategyRequests = edenforge
  .table(
    "strategy_requests",
    {
      id: uuid().primaryKey(),
      ownerId: text("owner_id").notNull(),
      title: text().notNull(),
      description: text().notNull(),
      constraints: jsonb()
        .notNull()
        .default(sql`'[]'::jsonb`),
      videos: jsonb()
        .notNull()
        .default(sql`'[]'::jsonb`),
      status: text().notNull().default("open"),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
      updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
      closedAt: timestamp("closed_at", { withTimezone: true }),
      expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
      linkGeneration: integer("link_generation").notNull().default(1),
      linkNamespace: uuid("link_namespace").notNull().defaultRandom(),
      keyVersion: smallint("key_version").notNull(),
      tokenDigest: text("token_digest").notNull().unique(),
      snapshot: jsonb().notNull(),
      snapshotVersion: integer("snapshot_version").notNull().default(1),
      snapshotRefreshedAt: timestamp("snapshot_refreshed_at", {
        withTimezone: true,
      })
        .notNull()
        .default(sql`statement_timestamp()`),
      snapshotHistory: jsonb("snapshot_history")
        .notNull()
        .default(sql`'[]'::jsonb`),
      revision: integer().notNull().default(1),
      nextHandle: integer("next_handle").notNull().default(1),
      acceptGuests: boolean("accept_guests").notNull().default(true),
    },
    (t) => [
      index("strategy_requests_owner_order").on(t.ownerId, t.createdAt.desc()),
    ],
  )
  .enableRLS();

export const strategyRequestContributors = edenforge
  .table(
    "strategy_request_contributors",
    {
      requestId: uuid("request_id")
        .notNull()
        .references(() => strategyRequests.id, { onDelete: "cascade" }),
      contributorId: text("contributor_id").notNull(),
      handle: integer().notNull(),
      aliasHistory: jsonb("alias_history")
        .notNull()
        .default(sql`'[]'::jsonb`),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
    },
    (t) => [
      primaryKey({ columns: [t.requestId, t.contributorId] }),
      unique().on(t.requestId, t.handle),
      index("strategy_request_contributors_account").on(t.contributorId),
    ],
  )
  .enableRLS();

export const strategyProposals = edenforge
  .table(
    "strategy_proposals",
    {
      id: uuid().primaryKey(),
      requestId: uuid("request_id").notNull(),
      contributorId: text("contributor_id").notNull(),
      alias: text().notNull(),
      content: jsonb().notNull(),
      snapshotVersion: integer("snapshot_version").notNull(),
      revision: integer().notNull().default(1),
      state: text().notNull().default("active"),
      hidden: boolean().notNull().default(false),
      requesterSeenRevision: integer("requester_seen_revision")
        .notNull()
        .default(0),
      requesterSavedAt: timestamp("requester_saved_at", { withTimezone: true }),
      requesterSavedRevision: integer("requester_saved_revision"),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
      updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
    },
    (t) => [
      foreignKey({
        columns: [t.requestId, t.contributorId],
        foreignColumns: [
          strategyRequestContributors.requestId,
          strategyRequestContributors.contributorId,
        ],
      }).onDelete("cascade"),
      index("strategy_proposals_request_state").on(
        t.requestId,
        t.state,
        t.hidden,
      ),
      index("strategy_proposals_contributor_order").on(
        t.contributorId,
        t.updatedAt.desc(),
      ),
      index("strategy_proposals_unread")
        .on(t.requestId)
        .where(
          sql`${t.state}='active' AND NOT ${t.hidden} AND ${t.revision}>${t.requesterSeenRevision}`,
        ),
    ],
  )
  .enableRLS();

export const strategyRequestBlocks = edenforge
  .table(
    "strategy_request_blocks",
    {
      requestId: uuid("request_id").notNull(),
      contributorId: text("contributor_id").notNull(),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
    },
    (t) => [
      primaryKey({ columns: [t.requestId, t.contributorId] }),
      foreignKey({
        columns: [t.requestId, t.contributorId],
        foreignColumns: [
          strategyRequestContributors.requestId,
          strategyRequestContributors.contributorId,
        ],
      }).onDelete("cascade"),
      index("strategy_request_blocks_account").on(t.contributorId),
    ],
  )
  .enableRLS();

export const strategyRequestDeletions = edenforge
  .table("strategy_request_deletions", {
    requestDigest: text("request_digest").primaryKey(),
    deletedAt: timestamp("deleted_at", { withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp()`),
  })
  .enableRLS();

export const strategyCommands = edenforge
  .table(
    "strategy_commands",
    {
      ownerId: text("owner_id").notNull(),
      commandId: uuid("command_id").notNull(),
      operation: text().notNull(),
      subjectId: uuid("subject_id").notNull(),
      requestHash: text("request_hash").notNull(),
      result: jsonb().notNull(),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .default(sql`statement_timestamp()`),
      expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.ownerId, t.commandId] }),
      index("strategy_commands_expiry").on(t.expiresAt),
    ],
  )
  .enableRLS();

export const strategyCommandCounts = edenforge
  .table("strategy_command_counts", {
    ownerId: text("owner_id").primaryKey(),
    receipts: integer().notNull(),
  })
  .enableRLS();

export const strategyWriteBudget = edenforge
  .table(
    "strategy_write_budget",
    {
      ownerId: text("owner_id").notNull(),
      day: date().notNull(),
      kind: text().notNull(),
      count: integer().notNull(),
    },
    (t) => [primaryKey({ columns: [t.ownerId, t.day, t.kind] })],
  )
  .enableRLS();
