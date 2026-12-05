import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile, copyFile, readFile, rm } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { readTeams, mutateTeams } from "../src/server/db/teams.ts";
import {
  backupCloudDatabase,
  fenceAndExportCloudLedger,
  restoreCloudDatabase,
} from "../src/server/db/team-recovery.ts";
import {
  backupDatabase,
  exportLedger,
  openBackup,
  restoreDatabase,
  sealBackup,
  sealLedger,
  validateLedger,
} from "../src/server/db/recovery.ts";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";

test(
  "rehearse fenced Cloud recovery and explicit pre-feature restore in disposable development databases",
  { timeout: 240_000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.ok(owner.hostname.startsWith("ep-round-water-bbcg0p0g."));
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const names: string[] = [];
    const handles: ReturnType<typeof openDatabase>[] = [];
    const key = randomBytes(32),
      suffix = randomBytes(5).toString("hex");
    const temp = ".playwright-cli/cloud-recovery-" + suffix;
    function connect(name: string, isOwner: boolean) {
      const address = new URL(isOwner ? owner : runtime);
      address.pathname = "/" + name;
      const variable = isOwner
        ? "EDENFORGE_TEST_MIGRATION_DATABASE_URL"
        : "EDENFORGE_TEST_DATABASE_URL";
      process.env[variable] = address.href;
      const connection = openDatabase(variable);
      handles.push(connection);
      return connection;
    }
    async function create(label: string, folder = "drizzle") {
      const name = "edenforge_team_" + label + "_" + suffix;
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      names.push(name);
      const admin = connect(name, true);
      await migrate(admin.db, {
        migrationsFolder: folder,
        migrationsSchema: "edenforge_migrations",
      });
      return {
        admin,
        runtime: connect(name, false),
        endpoint: "postgresql://" + owner.host + "/" + name,
      };
    }
    const session = <T>(
      database: ReturnType<typeof openDatabase>["db"],
      user: string,
      work: Parameters<typeof withCollectionSession<T>>[1],
    ) =>
      withCollectionSession(
        async () => ({ user: { id: user } }),
        work,
        database,
      );
    const issue = () => {
      const h = Date.now().toString(16).padStart(12, "0");
      return h.slice(0, 8) + "-" + h.slice(8) + "-7" + randomUUID().slice(15);
    };
    try {
      const source = await create("source"),
        target = await create("target");
      const [control] = (
        await source.admin.db.execute(
          sql`update edenforge.cloud_team_control set state='ready' returning generation`,
        )
      ).rows;
      const generation = String(control.generation);
      const send = (user: string, operation: object) =>
        session(source.runtime.db, user, (tx, id) =>
          mutateTeams(
            tx,
            id,
            teamCommandSchema.parse({
              generation,
              commandId: issue(),
              operation,
            }),
          ),
        );
      const keep = await send("synthetic-keeper", {
        kind: "create",
        name: "Keep",
      });
      const gone = await send("synthetic-keeper", {
        kind: "create",
        name: "Delete after backup",
      });
      await send("synthetic-purge", {
        kind: "create",
        name: "Purge after backup",
      });
      const prior = sealLedger(
        { v: 1, createdAt: new Date().toISOString(), deleted: [], active: [] },
        key,
      );
      const start = performance.now();
      const backup = await backupCloudDatabase(
        source.admin.db,
        key,
        source.endpoint,
      );
      const backupMs = Math.round(performance.now() - start);
      await send("synthetic-keeper", {
        kind: "delete",
        teamId: gone.teams![0].teamId,
        revision: 1,
      });
      await purgeAccount(source.admin.db, "synthetic-purge");
      // Simulate source loss: the restore caller has only the old artifacts.
      await assert.rejects(
        restoreCloudDatabase(target.admin.db, backup, prior, key),
      );
      await assert.rejects(
        session(target.runtime.db, "synthetic-keeper", readTeams),
      );
      const [blocked] = (
        await target.admin.db.execute(
          sql`select state,(select count(*)::int from edenforge.teams) as teams from edenforge.cloud_team_control`,
        )
      ).rows;
      assert.deepEqual(blocked, { state: "restore-blocked", teams: 0 });
      const fenced = await fenceAndExportCloudLedger(
        source.admin.db,
        key,
        source.endpoint,
      );
      await assert.rejects(
        send("synthetic-keeper", { kind: "create", name: "Blocked" }),
      );
      await assert.rejects(purgeAccount(source.admin.db, "synthetic-keeper"));
      await assert.rejects(
        source.admin.db.execute(
          sql`update edenforge.cloud_team_control set state='ready'`,
        ),
      );
      await assert.rejects(
        source.admin.db.execute(
          sql`select count(*) from edenforge.deleted_accounts`,
        ),
      );
      const before = performance.now();
      await restoreCloudDatabase(target.admin.db, backup, fenced, key);
      const restoreMs = Math.round(performance.now() - before);
      const [restored] = (
        await target.admin.db.execute(
          sql`select state,generation,(select array_agg(team_id) from edenforge.teams) as ids,(select count(*)::int from edenforge.team_deletions) as deletes,(select count(*)::int from edenforge.account_deletions) as purges from edenforge.cloud_team_control`,
        )
      ).rows;
      assert.deepEqual(restored.ids, [keep.teams![0].teamId]);
      assert.equal(restored.deletes, 1);
      assert.equal(restored.purges, 1);
      assert.equal(restored.state, "disabled");
      assert.notEqual(restored.generation, generation);
      await assert.rejects(
        session(target.runtime.db, "synthetic-purge", readTeams),
      );

      await mkdir(temp + "/meta", { recursive: true });
      const journal = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      );
      journal.entries = journal.entries.filter(
        (entry: { idx: number }) => entry.idx < 5,
      );
      await writeFile(temp + "/meta/_journal.json", JSON.stringify(journal));
      for (const entry of journal.entries)
        await copyFile(
          "drizzle/" + entry.tag + ".sql",
          temp + "/" + entry.tag + ".sql",
        );
      const legacy = await create("legacy", temp);
      const old = await backupDatabase(legacy.admin.db);
      const legacyArtifact = openBackup(sealBackup(old, key), key);
      const legacyLedger = validateLedger(
        sealLedger(await exportLedger(legacy.admin.db), key),
        key,
        legacyArtifact.createdAt,
      );
      await restoreDatabase(legacy.admin.db, legacyArtifact.dump, legacyLedger);
      console.log(
        JSON.stringify({
          backupBytes: Buffer.byteLength(backup),
          backupMs,
          restoreMs,
          missingFenceBlocked: true,
          postBackupTeamAndAccountDeletionsFenced: true,
          legacyRestore: true,
        }),
      );
    } finally {
      await Promise.all(handles.map((connection) => connection.close()));
      for (const name of names)
        await root.db.execute(
          sql`drop database ${sql.identifier(name)} with (force)`,
        );
      await root.close();
      // Remove only the generated, bounded migration copy.
      const journal = await readFile(temp + "/meta/_journal.json", "utf8").then(
        JSON.parse,
        () => null,
      );
      if (journal) {
        for (const entry of journal.entries)
          await rm(temp + "/" + entry.tag + ".sql", { force: true });
        await rm(temp + "/meta/_journal.json", { force: true });
      }
    }
  },
);
