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

import {
  backupCloudDatabase,
  fenceAndExportCloudLedger,
  hasCloudRecovery,
  restoreCloudDatabase,
} from "../src/server/db/team-recovery.ts";

const [action, file, ledgerFile, legacy] = process.argv.slice(2);
assert.ok(
  (action === "restore" ? ledgerFile : file) &&
    ["backup", "ledger", "restore", "fence-ledger"].includes(action),
  "Usage: recovery.ts backup <file> | ledger <file> | fence-ledger <file> <direct-host> | restore <backup> <ledger> [--pre-feature]",
);
const key = readKey();
const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
try {
  const cloud = await hasCloudRecovery(db);
  if (cloud) {
    if (action === "backup") {
      await writeFile(
        file,
        await backupCloudDatabase(
          db,
          key,
          process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
        ),
        {
          mode: 0o600,
        },
      );
      console.log("Encrypted Cloud-capable backup written.");
    } else if (action === "fence-ledger") {
      const endpoint = new URL(
        process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
      );
      assert.equal(
        ledgerFile,
        endpoint.hostname,
        "Supply the exact direct source host to permanently fence it.",
      );
      await writeFile(
        file,
        await fenceAndExportCloudLedger(db, key, endpoint.href),
        {
          mode: 0o600,
          flag: "wx",
        },
      );
      console.log(
        "Source fenced. Store the signed ledger independently of the source database.",
      );
    } else if (action === "restore" && legacy === undefined) {
      await restoreCloudDatabase(
        db,
        await readFile(file, "utf8"),
        await readFile(ledgerFile, "utf8"),
        key,
      );
      console.log(
        "Restored with a verified recovery fence. Cloud Teams remains disabled.",
      );
    } else
      throw new Error(
        "Cloud-capable recovery requires a fenced v2 ledger and backup.",
      );
  } else if (action === "fence-ledger") {
    throw new Error("The source does not support the Cloud recovery fence.");
  } else if (action === "backup") {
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
    assert.equal(
      legacy,
      "--pre-feature",
      "Explicitly select pre-feature recovery against a pre-feature target.",
    );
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
