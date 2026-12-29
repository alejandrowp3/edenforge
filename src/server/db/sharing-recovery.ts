import "server-only";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { collectionSchema } from "../../features/collection/model.ts";
import { stableId } from "../../features/catalog/schema.ts";
import { publicTeamSchema } from "../../features/team-sharing/projection.ts";
import { shareCommandExpiration } from "../../features/team-sharing/commands.ts";
import { teamSchema } from "../../features/team-builder/model.ts";
import { cloudAccountTables, teamFenceLock } from "./account-lifecycle.ts";
import type { openDatabase } from "./connection.ts";
import { decryptBackup, recoveryTables, sealBackup } from "./recovery.ts";
import type { CollectionTransaction } from "./collection.ts";

import { isBridgeCapability, strategyCapability } from "./capability.ts";
import { canonicalJson, type Keyring } from "../team-sharing/crypto.ts";
import {
  deriveRequestToken,
  requestTokenDigest,
} from "../strategy-requests/crypto.ts";
import {
  classifyCheckpoint,
  type RecoveryCustody,
} from "./recovery-custody.ts";
import {
  cutDigest,
  strategyBackupTables,
  strategyInventory,
  strategyRows,
  strategyTables,
  strategyCutInventory,
  verifyStrategyRows,
  type StrategyRows,
} from "./strategy-recovery-data.ts";

type Db = ReturnType<typeof openDatabase>["db"];
const collectionTables = recoveryTables.filter(
  (table) => table !== "deleted_accounts",
);
const tables = [
  "account_deletions",
  ...collectionTables,
  ...cloudAccountTables,
  "team_shares",
  "team_share_receipts",
  "team_share_receipt_counts",
] as const;
const reference = (
  table: (typeof tables)[number] | (typeof strategyTables)[number],
) => sql`edenforge.${sql.identifier(table)}`;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const owner = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const mark = z.strictObject({
  user_id: owner,
  team_id: z.uuid(),
  origin: digest.nullable(),
  deleted_at: z.iso.datetime({ offset: true }),
});
const teamRow = z
  .strictObject({
    user_id: owner,
    team_id: z.uuid(),
    revision: z.number().int().min(1),
    team: teamSchema,
    origin: digest.nullable(),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .refine((row) => row.team_id === row.team.id);
const ledgerSchema = z.strictObject({
  version: z.literal(3),
  capability: z.literal(3),
  source: z.uuid(),
  endpoint: digest,
  generation: z.uuid(),
  createdAt: z.iso.datetime(),
  fenced: z.literal(true),
  deleted: z.array(digest),
  teams: z.array(mark),
  active: z.array(z.uuid()),
  activeTeamShares: z.array(z.uuid()),
});
const dumpSchema = z.strictObject({
  version: z.literal(3),
  capability: z.literal(3),
  source: z.uuid(),
  endpoint: digest,
  generation: z.uuid(),
  createdAt: z.iso.datetime(),
  dump: z.strictObject(
    Object.fromEntries(
      tables.map((table) => [
        table,
        z.array(z.record(z.string(), z.unknown())),
      ]),
    ) as Record<
      (typeof tables)[number],
      z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>>
    >,
  ),
});
/**
 * Activation provenance travels with every v4 artifact (§19.1): who activated
 * (the lineage), when, which recovery generation was current at the time, and
 * the release the activation ran from. The whole object is inside the signed
 * ledger body, so none of it can be edited without breaking the signature.
 */
const releaseSha = z.string().regex(/^[a-f0-9]{40}$/);
const activationSchema = z.strictObject({
  lineage: z.uuid(),
  activatedAt: z.iso.datetime().nullable(),
  generation: z.uuid().nullable(),
  release: releaseSha.nullable(),
});
/**
 * The cut identity the source was carrying when this capture was taken (§19.2).
 * It is issued against the live source before the capture and written into its
 * control row, so it travels inside the clone's own data: generating artifacts
 * from an old clone later cannot change it, and the control row refuses a newer
 * identity unless the source is open and the sequence moves forward.
 */
const cutSchema = z
  .strictObject({
    sequence: z.number().int().positive(),
    nonce: z.uuid(),
    issuedAt: z.iso.datetime(),
  })
  .nullable();
const v4Backup = dumpSchema.extend({
  version: z.literal(4),
  capability: z.literal(4),
  activation: activationSchema,
  cut: cutSchema,
  strategy: strategyRows,
});
const v4Ledger = ledgerSchema.extend({
  version: z.literal(4),
  capability: z.literal(4),
  activation: activationSchema,
  cut: cutSchema,
  strategy: strategyInventory,
  digest,
});
const backupVersions = z.discriminatedUnion("version", [dumpSchema, v4Backup]);
const ledgerVersions = z.discriminatedUnion("version", [
  ledgerSchema,
  v4Ledger,
]);

const hash = (id: string) => createHash("sha256").update(id).digest("hex");
const signature = (body: string, key: Buffer, version: 3 | 4) =>
  createHmac("sha256", key)
    .update(`edenforge-fenced-recovery-v${version}:`)
    .update(body)
    .digest("hex");

function recoveryEndpoint(value: string) {
  const endpoint = new URL(value);
  if (
    !endpoint.hostname.endsWith(".neon.tech") ||
    endpoint.hostname.includes("-pooler.")
  )
    throw new Error("A verified direct Neon recovery endpoint is required");
  return hash(endpoint.hostname + endpoint.pathname);
}

function verifyReceipts(dump: z.infer<typeof dumpSchema>["dump"]) {
  const counts = new Map<string, number>();
  for (const row of dump.team_receipts) {
    const id = owner.parse(row.user_id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const row of dump.team_receipt_counts) {
    const id = owner.parse(row.user_id);
    if ((counts.get(id) ?? 0) !== row.receipts)
      throw new Error("Receipt inventory mismatch");
    counts.delete(id);
  }
  if (counts.size) throw new Error("Missing receipt inventory");
}

const shareRow = z.strictObject({
  id: z.uuid(),
  user_id: owner,
  token_digest: digest,
  projection: publicTeamSchema,
  created_at: z.iso.datetime({ offset: true }),
  expires_at: z.iso.datetime({ offset: true }).nullable(),
  revoked_at: z.iso.datetime({ offset: true }).nullable(),
});
const iso = z.iso.datetime({ offset: true });
const collectionShareRow = z.strictObject({
  id: z.uuid(),
  user_id: owner,
  token_digest: digest,
  snapshot: collectionSchema,
  privacy: z.strictObject({
    stellar: z.boolean(),
    rarity: z.boolean(),
    points: z.boolean(),
  }),
  revision: z.number().int().nonnegative(),
  created_at: iso,
  expires_at: iso.nullable(),
  revoked_at: iso.nullable(),
});
const receiptRow = z.strictObject({
  user_id: owner,
  command_id: z.uuidv7(),
  generation: z.uuid(),
  request_hash: digest,
  expires_at: iso,
  operation: z.enum(["create", "revoke"]),
  share_id: z.uuid(),
  key_version: z.number().int().positive().max(32767).nullable(),
});
const countRow = z.strictObject({
  user_id: owner,
  receipts: z.number().int().min(0).max(320),
});
const teamResult = z
  .strictObject({
    teams: z
      .array(
        z.strictObject({
          teamId: z.uuid(),
          revision: z.number().int().positive(),
          sourceId: z.string().optional(),
        }),
      )
      .optional(),
    deleted: z.uuid().optional(),
    // Save to my teams (P9b) records whether the copy was new or already held.
    copy: z.enum(["created", "existing"]).optional(),
  })
  .refine((r) => Boolean(r.teams) !== Boolean(r.deleted))
  .refine((r) => !r.copy || Boolean(r.teams));
const teamReceiptRow = z.strictObject({
  user_id: owner,
  command_id: z.uuidv7(),
  request_hash: digest,
  expires_at: iso,
  result: teamResult,
});
const strictRows = {
  account_deletions: z.strictObject({ account_digest: digest }),
  collection_revisions: z.strictObject({
    user_id: owner,
    revision: z.number().int().nonnegative(),
    last_mutation: z.uuid().nullable(),
    last_digest: digest.nullable(),
  }),
  collection_forms: z.strictObject({
    user_id: owner,
    form_id: stableId,
    catalog_form_id: stableId.nullable(),
    owned: z.boolean(),
    rarity: z.number().int().min(2).max(5).nullable(),
    stellar: z.boolean().nullable(),
    revision: z.number().int().positive(),
    updated_at: iso,
  }),
  identity_progress: z.strictObject({
    user_id: owner,
    identity_id: stableId,
    catalog_identity_id: stableId.nullable(),
    points: z.number().int().min(0).max(255),
    revision: z.number().int().positive(),
    updated_at: iso,
  }),
  collection_shares: collectionShareRow,
  teams: teamRow,
  team_deletions: mark,
  team_receipts: teamReceiptRow,
  team_receipt_counts: z.strictObject({
    user_id: owner,
    receipts: z.number().int().min(0).max(306),
  }),
  team_shares: shareRow,
  team_share_receipts: receiptRow,
  team_share_receipt_counts: countRow,
} as const;
function verifyStrictRows(dump: z.infer<typeof dumpSchema>["dump"]) {
  const primary: Record<(typeof tables)[number], string[]> = {
    account_deletions: ["account_digest"],
    collection_revisions: ["user_id"],
    collection_forms: ["user_id", "form_id"],
    identity_progress: ["user_id", "identity_id"],
    collection_shares: ["id"],
    teams: ["user_id", "team_id"],
    team_deletions: ["user_id", "team_id"],
    team_receipts: ["user_id", "command_id"],
    team_receipt_counts: ["user_id"],
    team_shares: ["id"],
    team_share_receipts: ["user_id", "command_id"],
    team_share_receipt_counts: ["user_id"],
  };
  for (const table of tables) {
    const seen = new Set<string>();
    for (const row of dump[table]) {
      strictRows[table].parse(row);
      const key = JSON.stringify(primary[table].map((field) => row[field]));
      if (seen.has(key)) throw new Error("Duplicate recovery record");
      seen.add(key);
      if (
        table === "team_receipts" &&
        new Date(String(row.expires_at)).getTime() !==
          shareCommandExpiration(String(row.command_id))
      )
        throw new Error("Invalid Cloud Team receipt deadline");
    }
  }
}
function openEnvelope(text: string, key: Buffer): unknown {
  const envelope = z
    .strictObject({
      v: z.literal(1),
      iv: z.base64(),
      tag: z.base64(),
      data: z.base64(),
    })
    .parse(JSON.parse(text));
  if (
    Buffer.from(envelope.iv, "base64").length !== 12 ||
    Buffer.from(envelope.tag, "base64").length !== 16
  )
    throw new Error("Invalid encrypted artifact");
  return decryptBackup(text, key);
}
function verifyShareInventory(
  dump: z.infer<typeof dumpSchema>["dump"],
  generation: string,
) {
  const counts = new Map<string, number>();
  const ids = new Set<string>(),
    tokens = new Set<string>();
  for (const raw of dump.team_shares) {
    const row = shareRow.parse(raw);
    if (ids.has(row.id) || tokens.has(row.token_digest))
      throw new Error("Duplicate Team share");
    ids.add(row.id);
    tokens.add(row.token_digest);
    if (
      (row.expires_at !== null &&
        Date.parse(row.expires_at) <= Date.parse(row.created_at)) ||
      (row.revoked_at !== null &&
        Date.parse(row.revoked_at) < Date.parse(row.created_at))
    )
      throw new Error("Invalid Team share lifecycle");
  }
  for (const row of dump.team_share_receipts) {
    const id = owner.parse(row.user_id);
    const command = z.uuidv7().parse(row.command_id);
    if (
      z.uuid().parse(row.generation) !== generation ||
      new Date(String(row.expires_at)).getTime() !==
        shareCommandExpiration(command) ||
      !digest.safeParse(row.request_hash).success ||
      !z.uuid().safeParse(row.share_id).success ||
      !(
        (row.operation === "create" &&
          Number.isInteger(row.key_version) &&
          Number(row.key_version) > 0) ||
        (row.operation === "revoke" && row.key_version === null)
      )
    )
      throw new Error("Invalid Team share receipt");
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const row of dump.team_share_receipt_counts) {
    const id = owner.parse(row.user_id);
    if (
      !Number.isInteger(row.receipts) ||
      row.receipts !== (counts.get(id) ?? 0) ||
      Number(row.receipts) > 320
    )
      throw new Error("Team share receipt inventory mismatch");
    counts.delete(id);
  }
  if (counts.size) throw new Error("Missing Team share receipt inventory");
}

async function selectControl(tx: CollectionTransaction) {
  const [row] = (
    await tx.execute(sql`
    select b.source_id as source, b.source_id, b.generation, b.state,
      b.schema_capability, b.recovery_capability,
      to_jsonb(b)->>'strategy_lineage_id' as lineage,
      to_jsonb(b)->>'strategy_requests_activated_at' as activated_at,
      to_jsonb(b)->>'strategy_activation_generation' as activation_generation,
      to_jsonb(b)->>'strategy_activation_release' as activation_release,
      coalesce((to_jsonb(b)->>'strategy_rotation_pending')::boolean,false) as rotation_pending,
      (to_jsonb(b)->>'strategy_cut_sequence')::bigint as cut_sequence,
      to_jsonb(b)->>'strategy_cut_nonce' as cut_nonce,
      to_jsonb(b)->>'strategy_cut_issued_at' as cut_issued_at,
      pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user
        and current_user=session_user as owner,
      clock_timestamp() as now, current_database() as database
    from edenforge.cloud_team_control_backing b where singleton
  `)
  ).rows;
  if (
    !row ||
    row.owner !== true ||
    !isBridgeCapability(row.recovery_capability) ||
    row.schema_capability !== row.recovery_capability
  )
    throw new Error("Recovery capability or migration owner does not match");
  return {
    source: z.uuid().parse(row.source),
    source_id: z.uuid().parse(row.source_id),
    generation: z.uuid().parse(row.generation),
    state: String(row.state),
    capability: row.recovery_capability,
    lineage: z.uuid().nullable().parse(row.lineage),
    activated_at: z.string().nullable().parse(row.activated_at),
    activation_generation: z.uuid().nullable().parse(row.activation_generation),
    activation_release: releaseSha.nullable().parse(row.activation_release),
    rotation_pending: row.rotation_pending === true,
    cut_sequence: z.coerce
      .number()
      .int()
      .positive()
      .nullable()
      .parse(row.cut_sequence ?? null),
    cut_nonce: z.uuid().nullable().parse(row.cut_nonce),
    cut_issued_at: z.string().nullable().parse(row.cut_issued_at),
    now: row.now,
    database: String(row.database),
  };
}

async function setMaintenance(tx: CollectionTransaction) {
  const meta = await selectControl(tx);
  await tx.execute(sql`select set_config('edenforge.maintenance_capability',
    ${meta.capability === strategyCapability ? "strategy-requests-v4" : "team-sharing-v3"},true)`);
  return meta;
}

/**
 * The provenance an artifact carries is the agreement between two independent
 * authorities: the database's own immutable columns and the off-database signed
 * custody record. Every field must match, so neither side can be edited alone.
 */
function cutActivation(
  meta: Awaited<ReturnType<typeof selectControl>>,
  custody?: RecoveryCustody,
) {
  const activatedAt = meta.activated_at
    ? new Date(String(meta.activated_at)).toISOString()
    : null;
  const lineage = meta.lineage ?? meta.source;
  if (
    !custody ||
    custody.source !== lineage ||
    custody.activatedAt !== activatedAt ||
    custody.activationGeneration !== meta.activation_generation ||
    custody.activationRelease !== meta.activation_release
  )
    throw new Error(
      "Recovery custody does not match the source lineage and activation",
    );
  return {
    lineage: custody.source,
    activatedAt,
    generation: custody.activationGeneration,
    release: custody.activationRelease,
  };
}

/** The identity the source was carrying when this capture was taken. */
function cutIdentity(meta: Awaited<ReturnType<typeof selectControl>>) {
  return meta.cut_sequence === null ||
    meta.cut_nonce === null ||
    meta.cut_issued_at === null
    ? null
    : {
        sequence: meta.cut_sequence,
        nonce: meta.cut_nonce,
        issuedAt: new Date(String(meta.cut_issued_at)).toISOString(),
      };
}

/**
 * Issue the next cut identity against this source and stamp it on the control
 * row, in one maintenance transaction.
 *
 * This is the first step of the supported capture workflow: issue, then take
 * the quiet isolated clone, then back up and fence it. The database refuses the
 * stamp unless the source is open and the sequence moves forward, so a fenced
 * copy cannot be given a newer identity.
 */
export async function issueSharingCut(
  db: Db,
  expected: RestoreTarget,
  issue: (origin: {
    source: string;
    generation: string;
  }) => Promise<{ sequence: number; nonce: string; issuedAt: string }>,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const meta = await setMaintenance(tx);
    await targetControl(tx, expected);
    if (meta.capability !== strategyCapability)
      throw new Error("Cut identities need the capability-4 schema");
    if (meta.state !== "disabled" && meta.state !== "ready")
      throw new Error(
        "Only an open recovery source can be issued a cut identity",
      );
    if (meta.rotation_pending)
      throw new Error("Finish link rotation before issuing a cut identity");
    const identity = await issue({
      source: meta.lineage ?? meta.source,
      generation: meta.generation,
    });
    await tx.execute(sql`update edenforge.cloud_team_control_backing
      set strategy_cut_sequence=${identity.sequence},
        strategy_cut_nonce=${identity.nonce}::uuid,
        strategy_cut_issued_at=${identity.issuedAt}::timestamptz
      where singleton`);
    return identity;
  });
}

async function readStrategy(
  tx: CollectionTransaction,
  activated: boolean,
  deleted: Set<string>,
) {
  const data: Record<string, unknown> = {};
  for (const table of strategyBackupTables) {
    const [row] = (
      await tx.execute(
        sql`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${reference(table)} t`,
      )
    ).rows;
    data[table] = row.rows;
  }
  const validated = strategyRows.parse(data);
  verifyStrategyRows(validated, activated, deleted);
  return validated;
}

export async function recoveryCustodySource(db: Db, expected: RestoreTarget) {
  return db.transaction(async (tx) => {
    const target = await targetControl(tx, expected);
    if (
      target.lineage ||
      target.activated_at ||
      !["disabled", "ready"].includes(String(target.state))
    )
      throw new Error(
        "Custody initialization requires an original pre-activation installation",
      );
    return String(target.source);
  });
}

/**
 * Activation is irreversible and its provenance is permanent (§19.1).
 *
 * The off-database authority advances first: `record` writes the signed custody
 * entry, and only then are the columns set. An activation interrupted between
 * the two is safe to retry, because `record` returns the same provenance and
 * the columns are written to the same values; a retry that would change them is
 * refused here, and by the trigger in migration 0013 if it ever got this far.
 */
export async function activateStrategyRequests(
  db: Db,
  expected: RestoreTarget,
  record: (lineage: string, generation: string) => Promise<RecoveryCustody>,
) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const target = await targetControl(tx, expected);
    if (
      target.capability !== strategyCapability ||
      !["disabled", "ready"].includes(target.state)
    )
      throw new Error("Activation requires an eligible capability-4 source");
    const lineage = String(target.lineage ?? target.source);
    const generation = String(target.generation);
    const custody = await record(lineage, generation);
    if (
      custody.source !== lineage ||
      !custody.activatedAt ||
      !custody.activationGeneration ||
      !custody.activationRelease
    )
      throw new Error("Activation custody was not recorded");
    if (custody.activationGeneration !== generation)
      throw new Error("Activation custody records another recovery generation");
    if (
      (target.activated_at &&
        new Date(String(target.activated_at)).toISOString() !==
          custody.activatedAt) ||
      (target.activation_generation &&
        target.activation_generation !== custody.activationGeneration) ||
      (target.activation_release &&
        target.activation_release !== custody.activationRelease)
    )
      throw new Error("Activation custody does not match the database");
    await tx.execute(sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=${lineage}::uuid,
        strategy_requests_activated_at=${custody.activatedAt}::timestamptz,
        strategy_activation_generation=${custody.activationGeneration}::uuid,
        strategy_activation_release=${custody.activationRelease} where singleton`);
  });
}

export async function rotateStrategyAfterRestore(
  db: Db,
  expected: RestoreTarget,
  custody: RecoveryCustody,
  ring: Keyring,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const target = await targetControl(tx, expected);
    if (
      target.capability !== strategyCapability ||
      target.state !== "restore-blocked" ||
      target.rotation_pending !== true ||
      !cutActivation(target, custody).activatedAt
    )
      throw new Error("No authorized older-cut rotation is pending");
    await tx.execute(sql`select set_config('edenforge.restore_v3','on',true)`);
    const namespace = randomUUID();
    const rows = (
      await tx.execute(sql`
      select id,owner_id,link_generation from edenforge.strategy_requests
    `)
    ).rows;
    for (const row of rows) {
      const generation = Number(row.link_generation) + 1;
      const tokenDigest = requestTokenDigest(
        deriveRequestToken(
          ring,
          ring.current,
          String(row.owner_id),
          String(row.id),
          generation,
          namespace,
        ),
      );
      await tx.execute(sql`update edenforge.strategy_requests set
        link_generation=${generation},link_namespace=${namespace}::uuid,
        key_version=${ring.current},token_digest=${tokenDigest},revision=revision+1
        where id=${String(row.id)}::uuid`);
    }
    await tx.execute(sql`update edenforge.cloud_team_control_backing
      set state='disabled',strategy_rotation_pending=false where singleton`);
    return rows.length;
  });
}

export async function backupSharingDatabase(
  db: Db,
  key: Buffer,
  endpoint: string,
  custody?: RecoveryCustody,
) {
  const backup = await db.transaction(
    async (tx) => {
      const meta = await setMaintenance(tx);
      if (!["disabled", "ready", "fenced"].includes(String(meta.state)))
        throw new Error("Cannot back up an unresolved recovery source");
      const dump = {} as z.infer<typeof dumpSchema>["dump"];
      for (const table of tables) {
        const [row] = (
          await tx.execute(
            sql`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${reference(table)} t`,
          )
        ).rows;
        dump[table] = row.rows as (typeof dump)[typeof table];
      }
      verifyStrictRows(dump);
      verifyReceipts(dump);
      verifyShareInventory(dump, String(meta.generation));
      const common = {
        version: meta.capability,
        capability: meta.capability,
        source: meta.source,
        endpoint: recoveryEndpoint(endpoint),
        generation: meta.generation,
        createdAt: new Date(String(meta.now)).toISOString(),
        dump,
      };
      if (meta.capability !== strategyCapability)
        return dumpSchema.parse(common);
      const activation = cutActivation(meta, custody);
      const cut = cutIdentity(meta);
      const strategy = await readStrategy(
        tx,
        !!activation.activatedAt,
        new Set(
          dump.account_deletions.map((row) => digest.parse(row.account_digest)),
        ),
      );
      return v4Backup.parse({ ...common, activation, cut, strategy });
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return sealBackup(backup, key);
}

/** A source is retired permanently. Its ledger can be kept independently of that database. */
export async function fenceAndExportSharingLedger(
  db: Db,
  key: Buffer,
  endpoint: string,
  custody?: RecoveryCustody,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const meta = await setMaintenance(tx);
    if (!["disabled", "ready", "fenced"].includes(String(meta.state)))
      throw new Error("This is not a complete recovery source");
    const current = {} as z.infer<typeof dumpSchema>["dump"];
    for (const table of tables) {
      const row = (
        await tx.execute(
          sql`select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) as rows from ${reference(table)} t`,
        )
      ).rows[0];
      current[table] = row.rows as (typeof current)[typeof table];
    }
    verifyStrictRows(current);
    verifyReceipts(current);
    verifyShareInventory(current, String(meta.generation));
    if (meta.state !== "fenced")
      await tx.execute(
        sql`update edenforge.cloud_team_control set state='fenced'`,
      );
    const [row] = (
      await tx.execute(sql`
      select clock_timestamp() as now,
      (select coalesce(jsonb_agg(account_digest),'[]'::jsonb) from edenforge.account_deletions) as deleted,
      (select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from edenforge.team_deletions t) as teams,
      (select coalesce(jsonb_agg(id),'[]'::jsonb) from edenforge.collection_shares where revoked_at is null) as active,
      (select coalesce(jsonb_agg(id),'[]'::jsonb) from edenforge.team_shares where revoked_at is null) as active_team_shares
    `)
    ).rows;
    const common = {
      version: meta.capability,
      capability: meta.capability,
      source: meta.source_id,
      endpoint: recoveryEndpoint(endpoint),
      generation: meta.generation,
      createdAt: new Date(String(row.now)).toISOString(),
      fenced: true,
      deleted: row.deleted,
      teams: row.teams,
      active: row.active,
      activeTeamShares: row.active_team_shares,
    };
    const ledger =
      meta.capability === strategyCapability
        ? await (async () => {
            const activation = cutActivation(meta, custody);
            const strategy = await readStrategy(
              tx,
              !!activation.activatedAt,
              new Set(
                current.account_deletions.map((row) =>
                  digest.parse(row.account_digest),
                ),
              ),
            );
            return v4Ledger.parse({
              ...common,
              activation,
              cut: cutIdentity(meta),
              strategy: strategyCutInventory(strategy),
              digest: cutDigest({ ...current, ...strategy }),
            });
          })()
        : ledgerSchema.parse(common);
    const body = JSON.stringify(ledger);
    return sealBackup(
      { body, signature: signature(body, key, ledger.version) },
      key,
    );
  });
}

async function requireEmpty(tx: CollectionTransaction, capability: 3 | 4) {
  for (const table of capability === strategyCapability
    ? [...tables, ...strategyTables]
    : tables) {
    const [row] = (
      await tx.execute(
        sql`select exists(select 1 from ${reference(table)}) as found`,
      )
    ).rows;
    if (row.found)
      throw new Error("Refusing to restore over existing player data");
  }
  // Administrator records are never part of a backup, so any the target already
  // holds would keep their authority over the restored data. Refused, never
  // deleted. The table is absent before migration 0016.
  const [administration] = (
    await tx.execute(
      sql`select to_regclass('edenforge.administrators') is not null as present`,
    )
  ).rows;
  if (!administration.present) return;
  const [held] = (
    await tx.execute(
      sql`select exists(select 1 from edenforge.administrators) as found`,
    )
  ).rows;
  if (held.found)
    throw new Error(
      "Refusing to restore into a target that holds administrator records",
    );
}

export type RestoreTarget = { database: string; sourceId: string };

async function targetControl(
  tx: CollectionTransaction,
  expected: RestoreTarget,
) {
  const target = await setMaintenance(tx);
  if (
    target.database !== expected.database ||
    target.source_id !== expected.sourceId
  )
    throw new Error("Recovery target identity does not match");
  return target;
}

/**
 * Open a backup and ledger pair and prove they belong together, returning the
 * digests that identify the pair. The digests are over exactly what was written
 * to disk: the sealed backup text and the signed ledger body.
 */
function openPair(
  artifacts: { encrypted: string; signed: string },
  key: Buffer,
) {
  const backup = backupVersions.parse(openEnvelope(artifacts.encrypted, key));
  const envelope = z
    .strictObject({ body: z.string(), signature: digest })
    .parse(openEnvelope(artifacts.signed, key));
  const ledger = ledgerVersions.parse(JSON.parse(envelope.body));
  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, "hex"),
      Buffer.from(signature(envelope.body, key, ledger.version), "hex"),
    )
  )
    throw new Error("Invalid recovery fence signature");
  if (backup.version !== ledger.version)
    throw new Error("Recovery version mismatch");
  return {
    backup,
    ledger,
    backupDigest: createHash("sha256")
      .update(artifacts.encrypted)
      .digest("hex"),
    ledgerDigest: createHash("sha256").update(envelope.body).digest("hex"),
  };
}

/**
 * Everything a pair must satisfy on its own, before anything is done with it.
 *
 * Restore and checkpoint registration ask exactly the same questions here, so
 * the authority can never name a pair that restore would later reject, and a
 * pair that restore accepts has been checked as thoroughly as one that advanced
 * the record (F24-3b). Target state is deliberately not part of this: it is the
 * caller's to check.
 */
function verifyCutPair(
  pair: ReturnType<typeof openPair>,
  custody: RecoveryCustody | undefined,
) {
  const { backup, ledger } = pair;
  if (
    ledger.source !== backup.source ||
    ledger.endpoint !== backup.endpoint ||
    ledger.generation !== backup.generation ||
    Date.parse(ledger.createdAt) < Date.parse(backup.createdAt) ||
    Date.parse(ledger.createdAt) > Date.now() + 300_000
  )
    throw new Error("No complete fence for this backup source and generation");
  for (const values of [ledger.deleted, ledger.active, ledger.activeTeamShares])
    if (new Set(values).size !== values.length)
      throw new Error("Duplicate recovery ledger entry");
  const teamKeys = ledger.teams.map((row) =>
    JSON.stringify([row.user_id, row.team_id]),
  );
  if (new Set(teamKeys).size !== teamKeys.length)
    throw new Error("Duplicate recovery ledger entry");
  if (custody && backup.version === 3 && custody.source !== backup.source)
    throw new Error(
      "Recovery lineage does not match the pre-activation artifact",
    );
  if (backup.version === 4 && ledger.version === 4) {
    if (
      !custody ||
      backup.activation.lineage !== custody.source ||
      backup.activation.activatedAt !== custody.activatedAt ||
      backup.activation.generation !== custody.activationGeneration ||
      backup.activation.release !== custody.activationRelease ||
      canonicalJson(ledger.activation) !== canonicalJson(backup.activation)
    )
      throw new Error("Recovery activation or lineage mismatch");
    // Both artifacts must name the same capture. A ledger exported later than
    // its backup still describes the capture the clone was taken at.
    if (canonicalJson(ledger.cut) !== canonicalJson(backup.cut))
      throw new Error("Recovery cut identity mismatch");
    verifyStrategyRows(
      backup.strategy,
      !!custody.activatedAt,
      new Set(
        backup.dump.account_deletions.map((row) =>
          digest.parse(row.account_digest),
        ),
      ),
    );
    if (
      ledger.digest !== cutDigest({ ...backup.dump, ...backup.strategy }) ||
      canonicalJson(ledger.strategy) !==
        canonicalJson(strategyCutInventory(backup.strategy))
    )
      throw new Error("Recovery cut inventory mismatch");
    const equalSet = (left: string[], right: string[]) =>
      canonicalJson([...left].sort()) === canonicalJson([...right].sort());
    if (
      !equalSet(
        ledger.deleted,
        backup.dump.account_deletions.map((row) => String(row.account_digest)),
      ) ||
      !equalSet(
        ledger.teams.map(canonicalJson),
        backup.dump.team_deletions.map(canonicalJson),
      ) ||
      !equalSet(
        ledger.active,
        backup.dump.collection_shares
          .filter((row) => row.revoked_at === null)
          .map((row) => String(row.id)),
      ) ||
      !equalSet(
        ledger.activeTeamShares,
        backup.dump.team_shares
          .filter((row) => row.revoked_at === null)
          .map((row) => String(row.id)),
      )
    )
      throw new Error("Legacy inventory differs at the v4 recovery cut");
  }
  verifyStrictRows(backup.dump);
  verifyReceipts(backup.dump);
  verifyShareInventory(backup.dump, backup.generation);
  return {
    version: ledger.version,
    backupDigest: pair.backupDigest,
    ledgerDigest: pair.ledgerDigest,
    cut: backup.version === 4 ? backup.cut : null,
    cutAt: ledger.createdAt,
    // The lineage, not the database the cut was taken from: a quiet clone has
    // its own source id, while the installation custody speaks for is the one
    // inside the signed activation.
    source: backup.version === 4 ? backup.activation.lineage : backup.source,
    generation: backup.generation,
  };
}

/**
 * Verify a pair well enough to make it the authoritative latest checkpoint.
 *
 * This is the step that must succeed before `recordCheckpoint` advances the
 * custody record, so the authority only ever names a pair that has been proven
 * to open, to be signed, to describe its own contents and to belong to this
 * installation. It returns the authenticated cut time the record orders by.
 */
export function verifySharingCheckpoint(
  artifacts: { encrypted: string; signed: string },
  key: Buffer,
  custody: RecoveryCustody,
) {
  const pair = openPair(artifacts, key);
  if (pair.backup.version !== strategyCapability)
    throw new Error("Only an activated v4 cut can become a checkpoint");
  const verified = verifyCutPair(pair, custody);
  if (!verified.cut)
    throw new Error(
      "This capture carries no issued cut identity; issue one before taking the cut",
    );
  return {
    ...verified,
    sequence: verified.cut.sequence,
    nonce: verified.cut.nonce,
  };
}

export async function restoreSharingDatabase(
  db: Db,
  expected: RestoreTarget,
  loadArtifacts: () => Promise<{ encrypted: string; signed: string }>,
  key: Buffer,
  options?: { loadCustody: () => Promise<RecoveryCustody>; rotate?: boolean },
) {
  // Commit the closed boundary before invoking any external read.
  const prepared = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const target = await targetControl(tx, expected);
    if (
      target.rotation_pending ||
      (target.state !== "disabled" && target.state !== "restore-blocked")
    )
      throw new Error("Use an empty, disabled restore target");
    await requireEmpty(tx, target.capability);
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='restore-blocked' where singleton`,
    );
    return target;
  });
  const pair = openPair(await loadArtifacts(), key);
  const { backup, ledger, backupDigest, ledgerDigest } = pair;
  const custody = options ? await options.loadCustody() : undefined;
  if (
    !custody ||
    (backup.version === strategyCapability &&
      prepared.capability !== strategyCapability) ||
    (backup.version === 3 && (custody?.activatedAt || prepared.activated_at))
  )
    throw new Error("Recovery custody or artifact capability mismatch");
  // The pair answers for itself first, through the same checks that let a pair
  // become a checkpoint; only the target's own provenance is compared here.
  verifyCutPair(pair, custody);
  if (
    backup.version === 4 &&
    ((prepared.lineage && prepared.lineage !== custody.source) ||
      (prepared.activated_at &&
        new Date(String(prepared.activated_at)).toISOString() !==
          custody.activatedAt) ||
      (prepared.activation_generation &&
        prepared.activation_generation !== custody.activationGeneration) ||
      (prepared.activation_release &&
        prepared.activation_release !== custody.activationRelease))
  )
    throw new Error("Recovery activation or lineage mismatch");
  if (
    options?.rotate &&
    (backup.version !== 4 || !backup.activation.activatedAt)
  )
    throw new Error("Older-cut rotation requires an activated v4 pair");
  /**
   * Whether this cut is the latest one is decided by the authoritative custody
   * record, never by the operator remembering a flag (F24-3). `options.rotate`
   * is the operator's *authorization* to restore an older cut; it does not and
   * cannot make an older cut look current.
   *
   * A v3 pair predates the checkpoint record and keeps its prior behaviour; a
   * v4 pair whose standing cannot be established fails closed.
   */
  let olderCut = options?.rotate === true;
  if (backup.version === strategyCapability && custody) {
    const standing = classifyCheckpoint(custody, {
      ledgerDigest,
      backupDigest,
    });
    if (standing.standing === "unknown")
      throw new Error(
        "Recovery checkpoint is not in the authoritative record; refusing to restore",
      );
    olderCut = standing.standing === "older";
    if (olderCut && options?.rotate !== true)
      throw new Error(
        "This cut is older than the latest verified checkpoint; authorize it explicitly",
      );
    if (!olderCut && options?.rotate === true)
      throw new Error(
        "This cut is the latest verified checkpoint; older-cut authorization does not apply",
      );
  }
  const deletedAccounts = new Set([
    ...backup.dump.account_deletions.map((row) =>
      digest.parse(row.account_digest),
    ),
    ...ledger.deleted,
  ]);
  const deletedTeams = new Map(
    [
      ...backup.dump.team_deletions.map((row) => mark.parse(row)),
      ...ledger.teams,
    ]
      .filter((row) => !deletedAccounts.has(hash(row.user_id)))
      .map((row) => [JSON.stringify([row.user_id, row.team_id]), row]),
  );
  const active = new Set(ledger.active);
  const activeTeamShares = new Set(ledger.activeTeamShares);
  const teamRows = backup.dump.teams.map((row) => teamRow.parse(row));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const target = await targetControl(tx, expected);
    if (
      target.state !== "restore-blocked" ||
      target.generation !== prepared.generation ||
      target.capability !== prepared.capability ||
      target.rotation_pending === true ||
      target.source_id === backup.source
    )
      throw new Error("Invalid recovery target");
    await requireEmpty(tx, target.capability);
    await tx.execute(sql`select set_config('edenforge.restore_v3','on',true)`);
    for (const table of tables) {
      const ref = reference(table);
      let rows: unknown[];
      if (backup.version === 4) {
        if (
          [
            "team_receipts",
            "team_receipt_counts",
            "team_share_receipts",
            "team_share_receipt_counts",
          ].includes(table)
        )
          continue;
        rows = backup.dump[table];
      } else if (table === "account_deletions")
        rows = [...deletedAccounts].map((account_digest) => ({
          account_digest,
        }));
      else if (table === "team_deletions") rows = [...deletedTeams.values()];
      // Rotation rejects every old command. Carrying old receipts forward would consume capacity.
      else if (
        table === "team_receipts" ||
        table === "team_receipt_counts" ||
        table === "team_share_receipts" ||
        table === "team_share_receipt_counts"
      )
        continue;
      else
        rows = (table === "teams" ? teamRows : backup.dump[table])
          .filter(
            (row) =>
              !deletedAccounts.has(hash(owner.parse(row.user_id))) &&
              (table !== "teams" ||
                !deletedTeams.has(JSON.stringify([row.user_id, row.team_id]))),
          )
          .map((row) =>
            (table === "collection_shares" || table === "team_shares") &&
            !(table === "team_shares" ? activeTeamShares : active).has(
              String("id" in row ? row.id : undefined),
            ) &&
            "revoked_at" in row &&
            row.revoked_at === null
              ? { ...row, revoked_at: ledger.createdAt }
              : row,
          );
      await tx.execute(
        sql`insert into ${ref} select * from jsonb_populate_recordset(null::${ref},${JSON.stringify(rows)}::jsonb)`,
      );
    }
    for (const table of [
      ...cloudAccountTables,
      ...collectionTables,
      "team_shares",
      "team_share_receipts",
      "team_share_receipt_counts",
    ] as const) {
      const [row] = (
        await tx.execute(
          sql`select exists(select 1 from ${reference(table)} t join edenforge.account_deletions d on d.account_digest=encode(sha256(convert_to(t.user_id,'UTF8')),'hex')) as found`,
        )
      ).rows;
      if (row.found) throw new Error("Deleted account survived restore");
    }
    const [resurrected] = (
      await tx.execute(
        sql`select exists(select 1 from edenforge.teams join edenforge.team_deletions using(user_id,team_id)) as found`,
      )
    ).rows;
    if (resurrected.found) throw new Error("Deleted team survived restore");
    if (backup.version === 4) {
      // A backup from before 0017 has no answer about guests; the column's own
      // default is the one the live installation gave those same requests.
      const strategy: StrategyRows = {
        ...backup.strategy,
        strategy_requests: backup.strategy.strategy_requests.map((row) => ({
          accept_guests: true,
          ...row,
        })),
      };
      for (const table of strategyBackupTables) {
        const ref = reference(table);
        await tx.execute(sql`insert into ${ref}
          select * from jsonb_populate_recordset(null::${ref},${JSON.stringify(strategy[table])}::jsonb)`);
      }
      const restored = await readStrategy(
        tx,
        !!backup.activation.activatedAt,
        deletedAccounts,
      );
      if (cutDigest(restored) !== cutDigest(strategy))
        throw new Error("Restored strategy cut differs");
    }
    if (target.capability === strategyCapability) {
      // The target's recovery generation is new, but activation provenance is
      // the lineage's and carries across restoration unchanged.
      await tx.execute(sql`update edenforge.cloud_team_control_backing set
        state=${olderCut ? "restore-blocked" : "disabled"},
        generation=gen_random_uuid(),strategy_lineage_id=${custody!.source}::uuid,
        strategy_requests_activated_at=${custody!.activatedAt}::timestamptz,
        strategy_activation_generation=${custody!.activationGeneration}::uuid,
        strategy_activation_release=${custody!.activationRelease},
        strategy_rotation_pending=${olderCut} where singleton`);
    } else {
      await tx.execute(
        sql`update edenforge.cloud_team_control set state='disabled',generation=gen_random_uuid()`,
      );
    }
  });
}

export async function hasSharingRecovery(db: Db) {
  const rows = (
    await db.execute(
      sql`select to_regclass('edenforge.team_shares') is not null as sharing, exists(select 1 from pg_attribute where attrelid=to_regclass('edenforge.cloud_team_control_backing') and attname='recovery_capability' and not attisdropped) as recovery`,
    )
  ).rows;
  if (rows.length !== 1) throw new Error("Recovery capability unavailable");
  if (rows[0].sharing && !rows[0].recovery)
    throw new Error("Team Sharing recovery v3 is not installed");
  if (!rows[0].sharing && rows[0].recovery)
    throw new Error("Inconsistent recovery capability");
  return rows[0].sharing === true;
}
