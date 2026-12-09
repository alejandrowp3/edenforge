import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { initializeRecoveryCustody } from "../src/server/db/recovery-custody.ts";
import { decryptBackup, sealBackup } from "../src/server/db/recovery.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import {
  mutateCloudCollection,
  readCloudCollection,
} from "../src/server/db/cloud.ts";
import { manageShare } from "../src/server/db/shares.ts";
import { mutateTeams } from "../src/server/db/teams.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
} from "../src/server/team-sharing/service.ts";
import { shareCommandExpiration } from "../src/features/team-sharing/commands.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import { restoreSharingDatabase } from "../src/server/db/sharing-recovery.ts";

const uuid7 = () => {
  const t = Date.now().toString(16).padStart(12, "0");
  return t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
};
test(
  "v3 recovery preserves post-backup deletions and revocations in disposable Neon",
  { timeout: 240000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(runtime.pathname, owner.pathname);
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const names: string[] = [];
    const handles: ReturnType<typeof openDatabase>[] = [];
    const suffix = randomBytes(5).toString("hex");
    const key = randomBytes(32);
    const temporary = await mkdtemp(join(tmpdir(), "edenforge-a3-"));
    const backupFile = join(temporary, "backup");
    const ledgerFile = join(temporary, "ledger");
    const custodyFile = join(temporary, "custody");
    // This suite proves v3 semantics, where the fenced ledger records deletions
    // taken after the backup. A capability-4 cut must describe its own backup
    // exactly (§9), so the suite stays on the S3 schema; v3 restore onto an S4
    // target is covered by the P2 rehearsal.
    const schemaThree = join(temporary, "s3");
    await mkdir(join(schemaThree, "meta"), { recursive: true });
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8"),
    ) as { entries: { idx: number; tag: string }[] };
    journal.entries = journal.entries.filter((entry) => entry.idx <= 12);
    await writeFile(
      join(schemaThree, "meta", "_journal.json"),
      JSON.stringify(journal),
    );
    for (const entry of journal.entries)
      await cp(
        join("drizzle", entry.tag + ".sql"),
        join(schemaThree, entry.tag + ".sql"),
      );
    const cli = (name: string, args: string[]) => {
      const endpoint = new URL(owner);
      endpoint.pathname = "/" + name;
      return spawnSync(
        process.execPath,
        ["--conditions=react-server", ...args],
        {
          env: {
            ...process.env,
            EDENFORGE_MIGRATION_DATABASE_URL: endpoint.href,
            EDENFORGE_RECOVERY_CUSTODY_FILE: custodyFile,
            EDENFORGE_BACKUP_KEY: key.toString("base64"),
          },
          encoding: "utf8",
          timeout: 30000,
        },
      );
    };
    const ring = parseKeyring(
      JSON.stringify({
        current: 1,
        keys: { "1": randomBytes(32).toString("base64url") },
      }),
    );
    process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
    const create = async (label: string) => {
      const name = "edenforge_a3_" + label + "_" + suffix;
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      names.push(name);
      const a = new URL(owner),
        r = new URL(runtime);
      a.pathname = "/" + name;
      r.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = a.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = r.href;
      const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL"),
        app = openDatabase("EDENFORGE_TEST_DATABASE_URL", 4);
      handles.push(admin, app);
      await migrate(admin.db, {
        migrationsFolder: schemaThree,
        migrationsSchema: "edenforge_migrations",
      });
      await seedCatalog(admin.db);
      return {
        name,
        admin,
        app,
        endpoint: "postgresql://" + owner.host + "/" + name,
      };
    };
    const session = <T>(
      db: ReturnType<typeof openDatabase>["db"],
      user: string,
      work: Parameters<typeof withCollectionSession<T>>[1],
    ) => withCollectionSession(async () => ({ user: { id: user } }), work, db);
    try {
      const source = await create("source"),
        target = await create("target");
      const sourceControl = (
        await source.admin.db.execute(
          sql`select generation,source_id from edenforge.cloud_team_control_backing where singleton`,
        )
      ).rows[0];
      await initializeRecoveryCustody(
        custodyFile,
        String(sourceControl.source_id),
        key,
      );
      const generation = String(sourceControl.generation);
      await source.admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='ready'`,
      );
      for (const user of ["synthetic-survivor", "synthetic-purged"])
        await session(source.app.db, user, (tx, id) =>
          mutateCloudCollection(tx, id, {
            revision: 0,
            mutationId: randomUUID(),
            operation: {
              kind: "patch",
              patch: { forms: { aldo: { owned: true } }, points: { aldo: 7 } },
            },
          }),
        );
      const privacy = { stellar: false, rarity: false, points: true };
      const collectionShare = await session(
        source.app.db,
        "synthetic-survivor",
        async (tx, id) => {
          const preview = await manageShare(
            tx,
            id,
            { action: "preview", revision: 1, privacy },
            "http://localhost:3000",
          );
          return manageShare(
            tx,
            id,
            {
              action: "create",
              revision: 1,
              privacy,
              review: (preview.body as { review: string }).review,
              expiration: "never",
            },
            "http://localhost:3000",
          );
        },
      );
      assert.equal(collectionShare.status, 201);
      const collectionToken = new URL(
        (collectionShare.body as { url: string }).url,
      ).hash.slice(3);
      const collectionDigest = createHash("sha256")
        .update(collectionToken)
        .digest("hex");
      const revokedCollection = await session(
        source.app.db,
        "synthetic-survivor",
        async (tx, id) => {
          const preview = await manageShare(
            tx,
            id,
            { action: "preview", revision: 1, privacy },
            "http://localhost:3000",
          );
          return manageShare(
            tx,
            id,
            {
              action: "create",
              revision: 1,
              privacy,
              review: (preview.body as { review: string }).review,
              expiration: "never",
            },
            "http://localhost:3000",
          );
        },
      );
      assert.equal(revokedCollection.status, 201);
      const revokedCollectionToken = new URL(
        (revokedCollection.body as { url: string }).url,
      ).hash.slice(3);
      const revokedCollectionDigest = createHash("sha256")
        .update(revokedCollectionToken)
        .digest("hex");
      const team = await session(
        source.app.db,
        "synthetic-survivor",
        (tx, id) =>
          mutateTeams(tx, id, {
            generation,
            commandId: uuid7(),
            operation: { kind: "create", name: "Synthetic" },
          }),
      );
      const teamId = team.teams![0].teamId;
      const projection = {
        version: 1,
        name: "Synthetic",
        slots: Array.from({ length: 6 }, () => ({ assignment: null })),
        sidekicks: { main: null, sub: null },
      };
      const publish = (user: string) =>
        session(source.app.db, user, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              generation,
              commandId: uuid7(),
              operation: { kind: "create-guest", expiration: "30", projection },
            },
            ring,
          ),
        );
      const kept = await publish("synthetic-survivor"),
        revoked = await publish("synthetic-survivor"),
        purged = await publish("synthetic-purged");
      const sourceExpiry = (
        await source.admin.db.execute(
          sql`select expires_at from edenforge.team_shares where id=${kept.shareId}::uuid`,
        )
      ).rows[0].expires_at;
      const start = performance.now();
      const backupRun = cli(source.name, [
        "scripts/recovery.ts",
        "backup",
        backupFile,
      ]);
      assert.equal(backupRun.status, 0);
      const backup = await readFile(backupFile, "utf8");
      const backupMs = performance.now() - start;
      await session(source.app.db, "synthetic-survivor", (tx, id) =>
        mutateTeamShare(
          tx,
          id,
          {
            generation,
            commandId: uuid7(),
            operation: { kind: "revoke", shareId: revoked.shareId },
          },
          ring,
        ),
      );
      await session(source.app.db, "synthetic-survivor", (tx, id) =>
        mutateTeams(tx, id, {
          generation,
          commandId: uuid7(),
          operation: { kind: "delete", teamId, revision: 1 },
        }),
      );
      const collectionRevoke = await session(
        source.app.db,
        "synthetic-survivor",
        (tx, id) =>
          manageShare(
            tx,
            id,
            {
              action: "revoke",
              id: (revokedCollection.body as { id: string }).id,
            },
            "http://localhost:3000",
          ),
      );
      assert.equal(collectionRevoke.status, 200);
      const purgeRun = cli(source.name, [
        "scripts/database.ts",
        "purge-account",
        "synthetic-purged",
        owner.hostname,
        source.name,
      ]);
      assert.equal(purgeRun.status, 0);
      const fenceRun = cli(source.name, [
        "scripts/recovery.ts",
        "fence-ledger",
        ledgerFile,
        owner.hostname,
      ]);
      assert.equal(fenceRun.status, 0);
      const ledger = await readFile(ledgerFile, "utf8");
      const targetId = String(
        (
          await target.admin.db.execute(
            sql`select source_id from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].source_id,
      );
      const missingRun = cli(target.name, [
        "scripts/recovery.ts",
        "restore",
        join(temporary, "missing"),
        ledgerFile,
        owner.hostname,
        target.name,
        targetId,
      ]);
      assert.equal(missingRun.status, 1);
      await assert.rejects(
        restoreSharingDatabase(
          target.admin.db,
          { database: target.name, sourceId: targetId },
          async () => ({ encrypted: "{}", signed: ledger }),
          key,
        ),
      );
      assert.equal(
        (
          await target.admin.db.execute(
            sql`select state from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].state,
        "restore-blocked",
      );
      // An old restore_v2 marker cannot authorize writes while v3 recovery is blocked.
      await assert.rejects(
        target.admin.db.transaction(async (tx) => {
          await tx.execute(
            sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true),set_config('edenforge.restore_v2','on',true)`,
          );
          await tx.execute(
            sql`insert into edenforge.account_deletions(account_digest) values (repeat('a',64))`,
          );
        }),
      );
      const ledgerEnvelope = decryptBackup(ledger, key) as {
        body: string;
        signature: string;
      };
      const forgedLedger = sealBackup(
        { ...ledgerEnvelope, signature: "0".repeat(64) },
        key,
      );
      await assert.rejects(
        restoreSharingDatabase(
          target.admin.db,
          { database: target.name, sourceId: targetId },
          async () => ({ encrypted: backup, signed: forgedLedger }),
          key,
        ),
        /signature/,
      );
      const decodedBackup = decryptBackup(backup, key) as Record<
        string,
        unknown
      >;
      const wrongVersion = sealBackup({ ...decodedBackup, version: 2 }, key);
      await assert.rejects(
        restoreSharingDatabase(
          target.admin.db,
          { database: target.name, sourceId: targetId },
          async () => ({ encrypted: wrongVersion, signed: ledger }),
          key,
        ),
      );
      const altered = JSON.parse(backup) as { data: string };
      altered.data =
        (altered.data[0] === "A" ? "B" : "A") + altered.data.slice(1);
      await assert.rejects(
        restoreSharingDatabase(
          target.admin.db,
          { database: target.name, sourceId: targetId },
          async () => ({ encrypted: JSON.stringify(altered), signed: ledger }),
          key,
        ),
      );
      await assert.rejects(
        restoreSharingDatabase(
          target.admin.db,
          { database: target.name, sourceId: targetId },
          async () => ({ encrypted: backup, signed: backup }),
          key,
        ),
      );
      assert.equal(
        (
          await target.admin.db.execute(
            sql`select state from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].state,
        "restore-blocked",
      );
      const restoreStart = performance.now();
      const restoredRun = cli(target.name, [
        "scripts/recovery.ts",
        "restore",
        backupFile,
        ledgerFile,
        owner.hostname,
        target.name,
        targetId,
      ]);
      assert.equal(restoredRun.status, 0, restoredRun.stderr);
      const restoreMs = performance.now() - restoreStart;
      assert.ok(
        await target.app.db.transaction((tx) =>
          resolveTeamShare(tx, kept.token!),
        ),
      );
      assert.equal(
        await target.app.db.transaction((tx) =>
          resolveTeamShare(tx, revoked.token!),
        ),
        null,
      );
      assert.equal(
        await target.app.db.transaction((tx) =>
          resolveTeamShare(tx, purged.token!),
        ),
        null,
      );
      assert.equal(
        String(
          (
            await target.admin.db.execute(
              sql`select expires_at from edenforge.team_shares where id=${kept.shareId}::uuid`,
            )
          ).rows[0].expires_at,
        ),
        String(sourceExpiry),
      );
      assert.equal(
        (
          await session(target.app.db, "synthetic-survivor", (tx, id) =>
            readCloudCollection(tx, id),
          )
        ).revision,
        1,
      );
      assert.ok(
        (
          await target.app.db.execute(
            sql`select edenforge.resolve_collection_share_with_privacy(${collectionDigest}) as value`,
          )
        ).rows[0].value,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.teams where team_id=${teamId}::uuid`,
            )
          ).rows[0].n,
        ),
        0,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.team_share_receipts`,
            )
          ).rows[0].n,
        ),
        0,
      );
      const restored = (
        await target.admin.db.execute(
          sql`select generation,state from edenforge.cloud_team_control_backing where singleton`,
        )
      ).rows[0];
      assert.notEqual(restored.generation, generation);
      assert.equal(restored.state, "disabled");
      assert.equal(
        (
          await target.app.db.execute(
            sql`select edenforge.resolve_collection_share_with_privacy(${revokedCollectionDigest}) as value`,
          )
        ).rows[0].value,
        null,
      );
      const sampleId = "01956a95-1880-7000-8000-000000000000";
      for (const zone of ["UTC", "America/New_York", "Australia/Sydney"]) {
        const row = await target.admin.db.transaction(async (tx) => {
          await tx.execute(sql`select set_config('TimeZone',${zone},true)`);
          return (
            await tx.execute(
              sql`select round(extract(epoch from (to_timestamp((('x'||substring(replace(${sampleId}::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000)+interval '168 hours'))*1000) as deadline`,
            )
          ).rows[0];
        });
        assert.equal(Number(row.deadline), shareCommandExpiration(sampleId));
      }
      const resolutionStart = performance.now();
      assert.ok(
        await target.app.db.transaction((tx) =>
          resolveTeamShare(tx, kept.token!),
        ),
      );
      const resolutionMs = performance.now() - resolutionStart;
      const storage = (
        await target.admin.db.execute(
          sql`select pg_total_relation_size('edenforge.team_shares')+pg_total_relation_size('edenforge.collection_shares') as bytes`,
        )
      ).rows[0].bytes;
      const dst = await target.admin.db.transaction(async (tx) => {
        await tx.execute(sql`set local timezone='America/New_York'`);
        return (
          await tx.execute(
            sql`select extract(epoch from (to_timestamp(1741480200)+interval '168 hours')-to_timestamp(1741480200))*1000 as elapsed`,
          )
        ).rows[0];
      });
      assert.equal(Number(dst.elapsed), 7 * 24 * 60 * 60 * 1000);
      console.log(
        JSON.stringify({
          backupBytes: Buffer.byteLength(backup),
          ledgerBytes: Buffer.byteLength(ledger),
          backupMs: Math.round(backupMs),
          restoreMs: Math.round(restoreMs),
          resolutionMs: Math.round(resolutionMs),
          shareStorageBytes: Number(storage),
        }),
      );
    } finally {
      await Promise.allSettled(handles.map((x) => x.close()));
      try {
        for (const name of names)
          await root.db.execute(
            sql`drop database ${sql.identifier(name)} with (force)`,
          );
      } finally {
        await root.close();
        await rm(temporary, { recursive: true, force: true });
      }
    }
  },
);
