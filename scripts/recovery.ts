// Encrypted logical backup, restore and recovery ledger for player data.
//   backup <file>            consistent snapshot -> AES-256-GCM file
//   ledger <file>            signed deletion/active-link ledger (no player data)
//   restore <backup> <ledger> <target-host> <target-db> <target-id>
// EDENFORGE_BACKUP_KEY is 32 random bytes, base64. Keep it and the files outside Git and Vercel.
// Managed Auth identities and the catalog are not included: run db:migrate and db:seed first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import {
  initializeRecoveryCustody,
  latestCheckpoint,
  readRecoveryCustody,
  recordActivation,
  recordCheckpoint,
} from "../src/server/db/recovery-custody.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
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
  activateStrategyRequests,
  recoveryCustodySource,
  rotateStrategyAfterRestore,
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  hasSharingRecovery,
  restoreSharingDatabase,
  verifySharingCheckpoint,
} from "../src/server/db/sharing-recovery.ts";

const [action, file, ledgerFile, targetHost, targetDb, targetId, restoreMode] =
  process.argv.slice(2);
assert.ok(
  (["restore", "checkpoint"].includes(action) ? ledgerFile : file) &&
    [
      "backup",
      "ledger",
      "restore",
      "fence-ledger",
      "checkpoint",
      "strategy-requests",
    ].includes(action),
  "Usage: recovery.ts strategy-requests <init-custody|activate|rotate-after-restore> <host> <database> <source-id> | recovery.ts backup <file> | ledger <file> | fence-ledger <file> <direct-host> | checkpoint <backup> <ledger> | restore <backup> <ledger> <target-host> <target-db> <target-id> | restore <backup> <ledger> --pre-feature",
);
const key = readKey();
const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
const custodyFile = process.env.EDENFORGE_RECOVERY_CUSTODY_FILE;
const loadCustody = () => {
  if (!custodyFile)
    throw new Error(
      "The authoritative EDENFORGE_RECOVERY_CUSTODY_FILE is required",
    );
  return readRecoveryCustody(custodyFile, key);
};

/**
 * The release the activation runs from. It is taken from the checkout rather
 * than from a free-text flag, and cross-checked against EDENFORGE_RELEASE_SHA
 * when that is set, so provenance records a real commit.
 *
 * Trust limitation: this binds the activation to the operator's checkout, not
 * to the deployment that is actually serving traffic.
 */
function releaseSha() {
  const declared = process.env.EDENFORGE_RELEASE_SHA;
  let head: string | undefined;
  try {
    head = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    head = undefined;
  }
  const sha = z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .parse(declared ?? head);
  if (declared && head && declared !== head)
    throw new Error("EDENFORGE_RELEASE_SHA does not match the checkout");
  return sha;
}
try {
  const sharing = await hasSharingRecovery(db);
  const cloud = await hasCloudRecovery(db);
  if (sharing) {
    const endpoint = new URL(
      process.env.EDENFORGE_MIGRATION_DATABASE_URL ?? "",
    );
    if (action === "strategy-requests") {
      assert.ok(custodyFile, "Configure EDENFORGE_RECOVERY_CUSTODY_FILE");
      assert.equal(
        ledgerFile,
        endpoint.hostname,
        "Confirm the exact direct source or target host",
      );
      assert.equal(
        targetHost,
        decodeURIComponent(endpoint.pathname.slice(1)),
        "Confirm the database name",
      );
      const expected = {
        database: targetHost,
        sourceId: z.uuid().parse(targetDb),
      };
      if (file === "init-custody")
        await initializeRecoveryCustody(
          custodyFile,
          await recoveryCustodySource(db, expected),
          key,
        );
      else if (file === "activate") {
        const release = releaseSha();
        await activateStrategyRequests(db, expected, (lineage, generation) =>
          recordActivation(custodyFile, lineage, key, {
            activationGeneration: generation,
            activationRelease: release,
          }),
        );
      } else if (file === "rotate-after-restore")
        await rotateStrategyAfterRestore(
          db,
          expected,
          await loadCustody(),
          parseKeyring(process.env.EDENFORGE_TEAM_SHARE_KEYRING ?? ""),
        );
      else throw new Error("Unknown Strategy Requests maintenance command");
      console.log("Strategy Requests maintenance completed.");
    } else if (action === "backup") {
      await writeFile(
        file,
        await backupSharingDatabase(
          db,
          key,
          endpoint.href,
          custodyFile ? await loadCustody() : undefined,
        ),
        { mode: 0o600, flag: "wx" },
      );
      console.log("Encrypted sharing recovery backup written.");
    } else if (action === "checkpoint") {
      // Verify the pair first; only a pair that opens, verifies and describes
      // its own contents may become the authoritative latest checkpoint.
      assert.ok(custodyFile, "Configure EDENFORGE_RECOVERY_CUSTODY_FILE");
      const verified = verifySharingCheckpoint(
        {
          encrypted: await readFile(file, "utf8"),
          signed: await readFile(ledgerFile, "utf8"),
        },
        key,
      );
      const custody = await recordCheckpoint(custodyFile, key, verified);
      console.log(
        `Checkpoint ${latestCheckpoint(custody)?.ordinal} is the latest verified cut.`,
      );
    } else if (action === "fence-ledger") {
      assert.equal(
        ledgerFile,
        endpoint.hostname,
        "Supply the exact direct source host to permanently fence it.",
      );
      await writeFile(
        file,
        await fenceAndExportSharingLedger(
          db,
          key,
          endpoint.href,
          custodyFile ? await loadCustody() : undefined,
        ),
        { mode: 0o600, flag: "wx" },
      );
      console.log("Source fenced; signed sharing recovery ledger written.");
    } else if (action === "restore") {
      const sourceId = z.uuid().parse(targetId).toLowerCase();
      if (
        targetHost !== endpoint.hostname ||
        targetDb !== decodeURIComponent(endpoint.pathname.slice(1))
      )
        throw new Error(
          "Supply the authorized direct host, database and control UUID for restore",
        );
      assert.ok(
        restoreMode === undefined || restoreMode === "--older-cut",
        "Unknown restore mode",
      );
      await restoreSharingDatabase(
        db,
        { database: targetDb, sourceId },
        async () => ({
          encrypted: await readFile(file, "utf8"),
          signed: await readFile(ledgerFile, "utf8"),
        }),
        key,
        { loadCustody, rotate: restoreMode === "--older-cut" },
      );
      console.log(
        restoreMode === "--older-cut"
          ? "Verified cut restored and fenced pending link rotation."
          : "Verified cut restored; Cloud Teams remains disabled.",
      );
    } else
      throw new Error(
        "Team Sharing recovery requires a fenced v3 ledger and backup.",
      );
  } else if (action === "strategy-requests") {
    throw new Error(
      "Strategy Requests maintenance is unavailable for this schema",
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
