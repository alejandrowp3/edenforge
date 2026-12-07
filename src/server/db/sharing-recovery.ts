import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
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
const reference = (table: (typeof tables)[number]) =>
  sql`edenforge.${sql.identifier(table)}`;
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
const hash = (id: string) => createHash("sha256").update(id).digest("hex");
const signature = (body: string, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-fenced-recovery-v3:")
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
  })
  .refine((r) => Boolean(r.teams) !== Boolean(r.deleted));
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
function openV3(text: string, key: Buffer): unknown {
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

export async function backupSharingDatabase(
  db: Db,
  key: Buffer,
  endpoint: string,
) {
  const backup = await db.transaction(
    async (tx) => {
      await tx.execute(
        sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
      );
      const [meta] = (
        await tx.execute(
          sql`select c.source_id as source,c.generation,c.state,b.recovery_capability,(pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user and current_user=session_user) as owner,clock_timestamp() as now from edenforge.cloud_team_control c join edenforge.cloud_team_control_backing b using(singleton)`,
        )
      ).rows;
      if (
        !meta ||
        meta.recovery_capability !== 3 ||
        meta.owner !== true ||
        !["disabled", "ready", "fenced"].includes(String(meta.state))
      )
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
      return dumpSchema.parse({
        version: 3,
        capability: 3,
        source: meta.source,
        endpoint: recoveryEndpoint(endpoint),
        generation: meta.generation,
        createdAt: new Date(String(meta.now)).toISOString(),
        dump,
      });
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
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
    );
    const [meta] = (
      await tx.execute(
        sql`select c.state,c.source_id,c.generation,b.recovery_capability,(pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user and current_user=session_user) as owner from edenforge.cloud_team_control c join edenforge.cloud_team_control_backing b using(singleton)`,
      )
    ).rows;
    if (
      !meta ||
      meta.recovery_capability !== 3 ||
      meta.owner !== true ||
      !["disabled", "ready", "fenced"].includes(String(meta.state))
    )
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
    const ledger = ledgerSchema.parse({
      version: 3,
      capability: 3,
      source: meta.source_id,
      endpoint: recoveryEndpoint(endpoint),
      generation: meta.generation,
      createdAt: new Date(String(row.now)).toISOString(),
      fenced: true,
      deleted: row.deleted,
      teams: row.teams,
      active: row.active,
      activeTeamShares: row.active_team_shares,
    });
    const body = JSON.stringify(ledger);
    return sealBackup({ body, signature: signature(body, key) }, key);
  });
}

async function requireEmpty(tx: CollectionTransaction) {
  for (const table of tables) {
    const [row] = (
      await tx.execute(
        sql`select exists(select 1 from ${reference(table)}) as found`,
      )
    ).rows;
    if (row.found)
      throw new Error("Refusing to restore over existing player data");
  }
}

export type RestoreTarget = { database: string; sourceId: string };

async function targetControl(
  tx: CollectionTransaction,
  expected: RestoreTarget,
) {
  const rows = (
    await tx.execute(sql`select c.state, c.source_id, c.generation,b.recovery_capability,
    current_database() as database,
    pg_get_userbyid((select relowner from pg_class
      where oid='edenforge.cloud_team_control'::regclass))=current_user and current_user=session_user as owner
    from edenforge.cloud_team_control c join edenforge.cloud_team_control_backing b using(singleton) where c.singleton`)
  ).rows;
  const [target] = rows;
  if (
    rows.length !== 1 ||
    target.recovery_capability !== 3 ||
    target.database !== expected.database ||
    target.source_id !== expected.sourceId ||
    target.owner !== true
  )
    throw new Error(
      "Recovery target identity or migration owner does not match",
    );
  return target;
}

export async function restoreSharingDatabase(
  db: Db,
  expected: RestoreTarget,
  loadArtifacts: () => Promise<{ encrypted: string; signed: string }>,
  key: Buffer,
) {
  // Commit the closed boundary before invoking any external read.
  const preparedGeneration = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
    );
    const target = await targetControl(tx, expected);
    if (target.state !== "disabled" && target.state !== "restore-blocked")
      throw new Error("Use an empty, disabled restore target");
    await requireEmpty(tx);
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='restore-blocked' where singleton`,
    );
    return target.generation;
  });
  const { encrypted, signed } = await loadArtifacts();
  const backup = dumpSchema.parse(openV3(encrypted, key));
  const envelope = z
    .strictObject({ body: z.string(), signature: digest })
    .parse(openV3(signed, key));
  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, "hex"),
      Buffer.from(signature(envelope.body, key), "hex"),
    )
  )
    throw new Error("Invalid recovery fence signature");
  const ledger = ledgerSchema.parse(JSON.parse(envelope.body));
  for (const values of [ledger.deleted, ledger.active, ledger.activeTeamShares])
    if (new Set(values).size !== values.length)
      throw new Error("Duplicate recovery ledger entry");
  const teamKeys = ledger.teams.map((row) =>
    JSON.stringify([row.user_id, row.team_id]),
  );
  if (new Set(teamKeys).size !== teamKeys.length)
    throw new Error("Duplicate recovery ledger entry");
  if (
    ledger.source !== backup.source ||
    ledger.endpoint !== backup.endpoint ||
    ledger.generation !== backup.generation ||
    Date.parse(ledger.createdAt) < Date.parse(backup.createdAt) ||
    Date.parse(ledger.createdAt) > Date.now() + 300_000
  )
    throw new Error("No complete fence for this backup source and generation");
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
  verifyStrictRows(backup.dump);
  verifyReceipts(backup.dump);
  verifyShareInventory(backup.dump, backup.generation);
  const active = new Set(ledger.active);
  const activeTeamShares = new Set(ledger.activeTeamShares);
  const teamRows = backup.dump.teams.map((row) => teamRow.parse(row));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
    );
    const target = await targetControl(tx, expected);
    if (
      target.state !== "restore-blocked" ||
      target.generation !== preparedGeneration ||
      target.source_id === backup.source
    )
      throw new Error("Invalid recovery target");
    await requireEmpty(tx);
    await tx.execute(sql`select set_config('edenforge.restore_v3','on',true)`);
    for (const table of tables) {
      const ref = reference(table);
      let rows: unknown[];
      if (table === "account_deletions")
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
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='disabled',generation=gen_random_uuid()`,
    );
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
