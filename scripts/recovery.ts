// Encrypted logical backup, restore and deletion ledger for player data.
//   backup <file>            EDENFORGE_MIGRATION_DATABASE_URL -> AES-256-GCM file
//   ledger <file>            Export deleted-account digests and revoked share IDs (no player data)
//   restore <file> [ledger]  Load into a migrated, EMPTY database, then replay the ledger
// EDENFORGE_BACKUP_KEY is 32 random bytes, base64. Keep it and the files outside Git and Vercel.
// The catalog is not backed up: run db:migrate and db:seed first.
import assert from "node:assert/strict";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { openDatabase } from "../src/server/db/connection.ts";

// Parents first. These hold every player-owned row.
const tables = [
  "deleted_accounts",
  "collection_revisions",
  "collection_forms",
  "identity_progress",
  "collection_shares",
] as const;
type Dump = Record<(typeof tables)[number], unknown[]>;

function key() {
  const raw = Buffer.from(process.env.EDENFORGE_BACKUP_KEY ?? "", "base64");
  assert.equal(
    raw.length,
    32,
    "Set EDENFORGE_BACKUP_KEY to 32 random bytes in base64.",
  );
  return raw;
}
const seal = (value: unknown) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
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
};
const open = (text: string) => {
  const file = JSON.parse(text);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(file.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(file.tag, "base64"));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(file.data, "base64")),
      decipher.final(),
    ]).toString(),
  );
};

const [action, file, ledgerFile] = process.argv.slice(2);
assert.ok(
  ["backup", "ledger", "restore"].includes(action) && file,
  "Usage: recovery.ts backup|ledger|restore <file> [ledger]",
);
const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
const ref = (name: string) => sql.raw(`edenforge.${name}`);
try {
  if (action === "backup") {
    const dump = {} as Dump;
    for (const table of tables)
      dump[table] = (
        await db.execute(
          sql`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from ${ref(table)} t`,
        )
      ).rows[0].rows as unknown[];
    await writeFile(file, seal({ createdAt: new Date().toISOString(), dump }), {
      mode: 0o600,
    });
    console.log(
      "Encrypted backup written:",
      Object.fromEntries(tables.map((t) => [t, dump[t].length])),
    );
  } else if (action === "ledger") {
    const [row] = (
      await db.execute(sql`select
      (select coalesce(jsonb_agg(account_digest), '[]'::jsonb) from edenforge.deleted_accounts) as deleted,
      (select coalesce(jsonb_agg(id), '[]'::jsonb) from edenforge.collection_shares where revoked_at is not null) as revoked`)
    ).rows;
    await writeFile(
      file,
      JSON.stringify({
        createdAt: new Date().toISOString(),
        deleted: row.deleted,
        revoked: row.revoked,
      }),
      { mode: 0o600 },
    );
    console.log("Ledger written:", {
      deleted: (row.deleted as unknown[]).length,
      revoked: (row.revoked as unknown[]).length,
    });
  } else {
    for (const table of tables) {
      const [found] = (
        await db.execute(
          sql`select exists(select 1 from ${ref(table)}) as found`,
        )
      ).rows;
      assert.ok(!found.found, `Refusing to restore into non-empty ${table}.`);
    }
    const { dump } = open(await readFile(file, "utf8")) as { dump: Dump };
    await db.transaction(async (tx) => {
      for (const table of tables)
        await tx.execute(
          sql`insert into ${ref(table)} select * from jsonb_populate_recordset(null::${ref(table)}, ${JSON.stringify(dump[table])}::jsonb)`,
        );
    });
    console.log(
      "Restored:",
      Object.fromEntries(tables.map((t) => [t, dump[t].length])),
    );
    if (ledgerFile) {
      // Deletions and revocations made after the backup must win over the restored rows.
      const ledger = JSON.parse(await readFile(ledgerFile, "utf8")) as {
        deleted: string[];
        revoked: string[];
      };
      const deleted = new Set(ledger.deleted);
      const accounts = (
        await db.execute(sql`select distinct user_id from (
        select user_id from edenforge.collection_forms union select user_id from edenforge.identity_progress
        union select user_id from edenforge.collection_revisions union select user_id from edenforge.collection_shares) u`)
      ).rows as { user_id: string }[];
      let purged = 0;
      for (const { user_id } of accounts)
        if (deleted.has(createHash("sha256").update(user_id).digest("hex"))) {
          await purgeAccount(db, user_id);
          purged++;
        }
      // Tombstones with no surviving rows still have to block stale sessions.
      for (const digest of deleted)
        await db.execute(
          sql`insert into edenforge.deleted_accounts (account_digest) values (${digest}) on conflict do nothing`,
        );
      const revoked =
        await db.execute(sql`update edenforge.collection_shares set revoked_at = statement_timestamp()
        where revoked_at is null and id = any(select jsonb_array_elements_text(${JSON.stringify(ledger.revoked)}::jsonb)::uuid) returning id`);
      console.log("Ledger replayed:", {
        accountsPurged: purged,
        sharesRevoked: revoked.rows.length,
      });
    }
  }
} finally {
  await close();
}
