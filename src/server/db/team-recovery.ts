import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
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
  version: z.literal(2),
  source: z.uuid(),
  endpoint: digest,
  generation: z.uuid(),
  createdAt: z.iso.datetime(),
  fenced: z.literal(true),
  deleted: z.array(digest),
  teams: z.array(mark),
  active: z.array(z.uuid()),
});
const dumpSchema = z.strictObject({
  version: z.literal(2),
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
    .update("edenforge-fenced-recovery-v2:")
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

export async function backupCloudDatabase(
  db: Db,
  key: Buffer,
  endpoint: string,
) {
  const backup = await db.transaction(
    async (tx) => {
      const [meta] = (
        await tx.execute(
          sql`select source_id as source,generation,state,clock_timestamp() as now from edenforge.cloud_team_control`,
        )
      ).rows;
      if (
        !meta ||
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
      verifyReceipts(dump);
      return dumpSchema.parse({
        version: 2,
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
export async function fenceAndExportCloudLedger(
  db: Db,
  key: Buffer,
  endpoint: string,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const [meta] = (
      await tx.execute(
        sql`select state,source_id,generation from edenforge.cloud_team_control`,
      )
    ).rows;
    if (!meta || !["disabled", "ready", "fenced"].includes(String(meta.state)))
      throw new Error("This is not a complete recovery source");
    if (meta.state !== "fenced")
      await tx.execute(
        sql`update edenforge.cloud_team_control set state='fenced'`,
      );
    const [row] = (
      await tx.execute(sql`
      select clock_timestamp() as now,
      (select coalesce(jsonb_agg(account_digest),'[]'::jsonb) from edenforge.account_deletions) as deleted,
      (select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from edenforge.team_deletions t) as teams,
      (select coalesce(jsonb_agg(id),'[]'::jsonb) from edenforge.collection_shares where revoked_at is null) as active
    `)
    ).rows;
    const ledger = ledgerSchema.parse({
      version: 2,
      source: meta.source_id,
      endpoint: recoveryEndpoint(endpoint),
      generation: meta.generation,
      createdAt: new Date(String(row.now)).toISOString(),
      fenced: true,
      deleted: row.deleted,
      teams: row.teams,
      active: row.active,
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
    await tx.execute(sql`select state, source_id, generation,
    current_database() as database,
    pg_get_userbyid((select relowner from pg_class
      where oid='edenforge.cloud_team_control'::regclass))=current_user as owner
    from edenforge.cloud_team_control where singleton`)
  ).rows;
  const [target] = rows;
  if (
    rows.length !== 1 ||
    target.database !== expected.database ||
    target.source_id !== expected.sourceId ||
    target.owner !== true
  )
    throw new Error(
      "Recovery target identity or migration owner does not match",
    );
  return target;
}

export async function restoreCloudDatabase(
  db: Db,
  expected: RestoreTarget,
  loadArtifacts: () => Promise<{ encrypted: string; signed: string }>,
  key: Buffer,
) {
  // Commit the closed boundary before invoking any external read.
  const preparedGeneration = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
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
  const backup = dumpSchema.parse(decryptBackup(encrypted, key));
  const envelope = z
    .strictObject({ body: z.string(), signature: digest })
    .parse(decryptBackup(signed, key));
  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, "hex"),
      Buffer.from(signature(envelope.body, key), "hex"),
    )
  )
    throw new Error("Invalid recovery fence signature");
  const ledger = ledgerSchema.parse(JSON.parse(envelope.body));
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
  verifyReceipts(backup.dump);
  const active = new Set(ledger.active);
  const teamRows = backup.dump.teams.map((row) => teamRow.parse(row));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
    const target = await targetControl(tx, expected);
    if (
      target.state !== "restore-blocked" ||
      target.generation !== preparedGeneration ||
      target.source_id === backup.source
    )
      throw new Error("Invalid recovery target");
    await requireEmpty(tx);
    await tx.execute(sql`select set_config('edenforge.restore_v2','on',true)`);
    for (const table of tables) {
      const ref = reference(table);
      let rows: unknown[];
      if (table === "account_deletions")
        rows = [...deletedAccounts].map((account_digest) => ({
          account_digest,
        }));
      else if (table === "team_deletions") rows = [...deletedTeams.values()];
      // Rotation rejects every old command. Carrying old receipts forward would consume capacity.
      else if (table === "team_receipts" || table === "team_receipt_counts")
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
            table === "collection_shares" &&
            !active.has(String("id" in row ? row.id : undefined)) &&
            "revoked_at" in row &&
            row.revoked_at === null
              ? { ...row, revoked_at: ledger.createdAt }
              : row,
          );
      await tx.execute(
        sql`insert into ${ref} select * from jsonb_populate_recordset(null::${ref},${JSON.stringify(rows)}::jsonb)`,
      );
    }
    for (const table of [...cloudAccountTables, ...collectionTables]) {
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

export async function hasCloudRecovery(db: Db) {
  const [row] = (
    await db.execute(
      sql`select to_regclass('edenforge.cloud_team_control') is not null as cloud,
        (to_regclass('edenforge.account_deletions') is not null or
         to_regclass('edenforge.teams') is not null) as cloud_layout`,
    )
  ).rows;
  if (!row.cloud && row.cloud_layout)
    throw new Error(
      "Cloud recovery control is missing on a Cloud-capable schema",
    );
  return row.cloud === true;
}
