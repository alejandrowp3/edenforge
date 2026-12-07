// Encrypted logical backup, restore and recovery ledger for player data.
//   backup <file>            consistent snapshot -> AES-256-GCM file
//   ledger <file>            signed deletion/active-link ledger (no player data)
//   restore <backup> <ledger> <target-host> <target-db> <target-id>
// EDENFORGE_BACKUP_KEY is 32 random bytes, base64. Keep it and the files outside Git and Vercel.
// Managed Auth identities and the catalog are not included: run db:migrate and db:seed first.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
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

import {
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  hasSharingRecovery,
  restoreSharingDatabase,
} from "../src/server/db/sharing-recovery.ts";

const [action, file, ledgerFile, targetHost, targetDb, targetId] =
  process.argv.slice(2);
assert.ok(
  (action === "restore" ? ledgerFile : file) &&
    ["backup", "ledger", "restore", "fence-ledger"].includes(action),
  "Usage: recovery.ts backup <file> | ledger <file> | fence-ledger <file> <direct-host> | restore <backup> <ledger> <target-host> <target-db> <target-id> | restore <backup> <ledger> --pre-feature",
);
const key = readKey();
const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
try {
  const sharing = await hasSharingRecovery(db);
  const cloud = await hasCloudRecovery(db);
  if (sharing) {
    const endpoint = new URL(
      process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
    );
    if (action === "backup") {
      await writeFile(
        file,
        await backupSharingDatabase(db, key, endpoint.href),
        { mode: 0o600, flag: "wx" },
      );
      console.log("Encrypted v3 backup written.");
    } else if (action === "fence-ledger") {
      assert.equal(
        ledgerFile,
        endpoint.hostname,
        "Supply the exact direct source host to permanently fence it.",
      );
      await writeFile(
        file,
        await fenceAndExportSharingLedger(db, key, endpoint.href),
        { mode: 0o600, flag: "wx" },
      );
      console.log("Source fenced; signed v3 ledger written.");
    } else if (action === "restore") {
      const sourceId = z.uuid().parse(targetId).toLowerCase();
      if (
        targetHost !== endpoint.hostname ||
        targetDb !== decodeURIComponent(endpoint.pathname.slice(1))
      )
        throw new Error(
          "Supply the authorized direct host, database and control UUID for restore",
        );
      await restoreSharingDatabase(
        db,
        { database: targetDb, sourceId },
        async () => ({
          encrypted: await readFile(file, "utf8"),
          signed: await readFile(ledgerFile, "utf8"),
        }),
        key,
      );
      console.log(
        "Restored using verified v3 artifacts; Cloud Teams remains disabled.",
      );
    } else
      throw new Error(
        "Team Sharing recovery requires a fenced v3 ledger and backup.",
      );
  } else if (cloud) {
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
    } else if (action === "restore") {
      const endpoint = new URL(
        process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
      );
      const sourceId = z.uuid().parse(targetId).toLowerCase();
      if (
        targetHost !== endpoint.hostname ||
        targetDb !== decodeURIComponent(endpoint.pathname.slice(1))
      )
        throw new Error(
          "Supply the authorized direct host, database and control UUID for restore",
        );
      await restoreCloudDatabase(
        db,
        { database: targetDb, sourceId },
        async () => ({
          encrypted: await readFile(file, "utf8"),
          signed: await readFile(ledgerFile, "utf8"),
        }),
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
      targetHost,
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
