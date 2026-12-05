import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { purgeAccount } from "./account-lifecycle.ts";
import type { openDatabase } from "./connection.ts";

type Db = ReturnType<typeof openDatabase>["db"];

// Parents first. These hold every player-owned row. Managed Auth identities and the
// catalog are NOT part of the application backup.
export const recoveryTables = [
  "deleted_accounts",
  "collection_revisions",
  "collection_forms",
  "identity_progress",
  "collection_shares",
] as const;
export type Dump = Record<(typeof recoveryTables)[number], unknown[]>;

const ref = (name: string) => sql.raw(`edenforge.${name}`);
const digestOf = (account: string) =>
  createHash("sha256").update(account).digest("hex");

export function readKey(encoded = process.env.EDENFORGE_BACKUP_KEY) {
  const key = Buffer.from(encoded ?? "", "base64");
  if (key.length !== 32)
    throw new Error("Set EDENFORGE_BACKUP_KEY to 32 random bytes in base64.");
  return key;
}

export function sealBackup(value: unknown, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value)),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

export function decryptBackup(text: string, key: Buffer): unknown {
  const file = JSON.parse(text);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(file.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(file.tag, "base64"));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(file.data, "base64")),
      decipher.final(),
    ]).toString(),
  );
}

export function openBackup(text: string, key: Buffer) {
  const body = decryptBackup(text, key);
  const parsed = z
    .object({
      createdAt: z.iso.datetime(),
      dump: z.object(
        Object.fromEntries(
          recoveryTables.map((table) => [table, z.array(z.unknown())]),
        ) as Record<(typeof recoveryTables)[number], z.ZodArray<z.ZodUnknown>>,
      ),
    })
    .safeParse(body);
  if (!parsed.success) throw new Error("The backup is malformed.");
  return parsed.data as { createdAt: string; dump: Dump };
}

const ledgerBody = z.strictObject({
  v: z.literal(1),
  createdAt: z.iso.datetime(),
  /** One-way digests of accounts that were deleted. */
  deleted: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(1_000_000),
  /** Every share that is active now. A restored link outside this list is revoked. */
  active: z.array(z.uuid()).max(1_000_000),
});
export type Ledger = z.infer<typeof ledgerBody>;

const sign = (body: Ledger, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-recovery-ledger-v1")
    .update(JSON.stringify(body))
    .digest("hex");

export function sealLedger(body: Ledger, key: Buffer) {
  return JSON.stringify({ ...body, signature: sign(body, key) });
}

/** Rejects malformed, forged, future-dated or stale ledgers before any data is touched. */
export function validateLedger(
  text: string,
  key: Buffer,
  backupCreatedAt: string,
  now = Date.now(),
): Ledger {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("The recovery ledger is not valid JSON.");
  }
  const signature =
    typeof raw === "object" && raw && "signature" in raw
      ? String((raw as { signature: unknown }).signature)
      : "";
  const { signature: _removed, ...rest } = (raw ?? {}) as Record<
    string,
    unknown
  >;
  void _removed;
  const parsed = ledgerBody.safeParse(rest);
  if (!parsed.success || !/^[a-f0-9]{64}$/.test(signature))
    throw new Error("The recovery ledger is malformed.");
  const expected = Buffer.from(sign(parsed.data, key), "hex");
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    throw new Error("The recovery ledger signature is invalid.");
  const created = Date.parse(parsed.data.createdAt);
  if (created > now + 5 * 60_000)
    throw new Error("The recovery ledger is dated in the future.");
  if (created < Date.parse(backupCreatedAt))
    throw new Error(
      "The recovery ledger is older than the backup. Export a fresh ledger.",
    );
  return parsed.data;
}

/** Consistent snapshot: one read-only repeatable-read transaction for every table. */
export async function backupDatabase(db: Db) {
  return db.transaction(
    async (tx) => {
      const [clock] = (await tx.execute(sql`select clock_timestamp() as now`))
        .rows;
      const dump = {} as Dump;
      for (const table of recoveryTables)
        dump[table] = (
          await tx.execute(
            sql`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${ref(table)} t`,
          )
        ).rows[0].rows as unknown[];
      return {
        createdAt: new Date(clock.now as string).toISOString(),
        dump,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function exportLedger(db: Db): Promise<Ledger> {
  return db.transaction(
    async (tx) => {
      const [row] = (
        await tx.execute(sql`select clock_timestamp() as now,
        (select coalesce(jsonb_agg(account_digest), '[]'::jsonb) from edenforge.deleted_accounts) as deleted,
        (select coalesce(jsonb_agg(id), '[]'::jsonb) from edenforge.collection_shares where revoked_at is null) as active`)
      ).rows;
      return {
        v: 1 as const,
        createdAt: new Date(row.now as string).toISOString(),
        deleted: row.deleted as string[],
        active: row.active as string[],
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/**
 * Everything happens in one transaction: a failure at any step, including the final
 * verification, rolls the database back to empty. Nothing is visible until commit.
 */
export async function restoreDatabase(
  db: Db,
  dump: Dump,
  ledger: Ledger,
  hooks: { afterReplay?: () => Promise<void> | void } = {},
) {
  return db.transaction(async (tx) => {
    for (const table of recoveryTables) {
      const [found] = (
        await tx.execute(
          sql`select exists(select 1 from ${ref(table)}) as found`,
        )
      ).rows;
      if (found.found)
        throw new Error(`Refusing to restore into non-empty ${table}.`);
    }
    for (const table of recoveryTables)
      await tx.execute(
        sql`insert into ${ref(table)} select * from jsonb_populate_recordset(null::${ref(table)}, ${JSON.stringify(dump[table])}::jsonb)`,
      );

    const deleted = new Set(ledger.deleted);
    const accounts = (
      await tx.execute(sql`select distinct user_id from (
      select user_id from edenforge.collection_forms union select user_id from edenforge.identity_progress
      union select user_id from edenforge.collection_revisions union select user_id from edenforge.collection_shares) u`)
    ).rows as { user_id: string }[];
    let purged = 0;
    for (const { user_id } of accounts)
      if (deleted.has(digestOf(user_id))) {
        await purgeAccount(tx as unknown as Db, user_id);
        purged++;
      }
    // Tombstones with no surviving rows must still block stale sessions.
    for (const digest of deleted)
      await tx.execute(
        sql`insert into edenforge.deleted_accounts (account_digest) values (${digest}) on conflict do nothing`,
      );
    // Fail closed: a restored link that is not active in the ledger stays dead. This also
    // covers links that were revoked and then pruned from the live table.
    const revoked = await tx.execute(
      sql`update edenforge.collection_shares set revoked_at = statement_timestamp()
        where revoked_at is null
        and not (id = any(select jsonb_array_elements_text(${JSON.stringify(ledger.active)}::jsonb)::uuid))
        returning id`,
    );
    await hooks.afterReplay?.();

    const leaked = (
      await tx.execute(sql`select
      (select count(*) from (select user_id from edenforge.collection_forms union select user_id from edenforge.identity_progress
        union select user_id from edenforge.collection_revisions union select user_id from edenforge.collection_shares) u
        where encode(sha256(convert_to(user_id,'UTF8')),'hex') = any(select jsonb_array_elements_text(${JSON.stringify(ledger.deleted)}::jsonb))) as accounts,
      (select count(*) from edenforge.collection_shares where revoked_at is null
        and not (id = any(select jsonb_array_elements_text(${JSON.stringify(ledger.active)}::jsonb)::uuid))) as links,
      (select count(*) from jsonb_array_elements_text(${JSON.stringify(ledger.deleted)}::jsonb) d
        where d not in (select account_digest from edenforge.deleted_accounts)) as tombstones`)
    ).rows[0];
    if (
      Number(leaked.accounts) ||
      Number(leaked.links) ||
      Number(leaked.tombstones)
    )
      throw new Error("Recovery verification failed; nothing was restored.");
    return { accountsPurged: purged, linksRevoked: revoked.rows.length };
  });
}
