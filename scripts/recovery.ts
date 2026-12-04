// Encrypted logical backup, restore and recovery ledger for player data.
//   backup <file>            consistent snapshot -> AES-256-GCM file
//   ledger <file>            signed deletion/active-link ledger (no player data)
//   restore <backup> <ledger>  ledger is REQUIRED; everything is applied in one transaction
// EDENFORGE_BACKUP_KEY is 32 random bytes, base64. Keep it and the files outside Git and Vercel.
// Managed Auth identities and the catalog are not included: run db:migrate and db:seed first.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { openDatabase } from "../src/server/db/connection.ts";
import {
  backupDatabase,
  exportLedger,
  openBackup,
  readKey,
  recoveryTables,
  restoreDatabase,
  sealBackup,
  sealLedger,
  validateLedger,
} from "../src/server/db/recovery.ts";

const [action, file, ledgerFile] = process.argv.slice(2);
assert.ok(
  (action === "restore" ? ledgerFile : file) &&
    ["backup", "ledger", "restore"].includes(action),
  "Usage: recovery.ts backup <file> | ledger <file> | restore <backup> <ledger>",
);
const key = readKey();
const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
try {
  if (action === "backup") {
    const backup = await backupDatabase(db);
    await writeFile(file, sealBackup(backup, key), { mode: 0o600 });
    console.log(
      "Encrypted backup written at",
      backup.createdAt,
      Object.fromEntries(recoveryTables.map((t) => [t, backup.dump[t].length])),
    );
  } else if (action === "ledger") {
    const ledger = await exportLedger(db);
    await writeFile(file, sealLedger(ledger, key), { mode: 0o600 });
    console.log("Signed ledger written at", ledger.createdAt, {
      deleted: ledger.deleted.length,
      active: ledger.active.length,
    });
  } else {
    const backup = openBackup(await readFile(file, "utf8"), key);
    const ledger = validateLedger(
      await readFile(ledgerFile, "utf8"),
      key,
      backup.createdAt,
    );
    console.log("Restored:", await restoreDatabase(db, backup.dump, ledger));
  }
} finally {
  await close();
}
