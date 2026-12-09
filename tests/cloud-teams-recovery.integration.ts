import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile, copyFile, readFile, rm } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import {
  mutateCloudCollection,
  readCloudCollection,
} from "../src/server/db/cloud.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { manageShare } from "../src/server/db/shares.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { readTeams, mutateTeams } from "../src/server/db/teams.ts";
import {
  backupCloudDatabase,
  fenceAndExportCloudLedger,
} from "../src/server/db/team-recovery.ts";
import {
  backupDatabase,
  decryptBackup,
  exportLedger,
  openBackup,
  restoreDatabase,
  sealBackup,
  sealLedger,
  validateLedger,
} from "../src/server/db/recovery.ts";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import { createTeam } from "../src/features/team-builder/operations.ts";

test(
  "rehearse fenced Cloud recovery and explicit pre-feature restore in disposable development databases",
  { timeout: 240_000 },
  async () => {
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8"),
    );
    assert.equal(
      journal.entries.at(-1).idx,
      9,
      "v2 recovery requires the historical runtime and migrations through 0009",
    );
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const names: string[] = [];
    const handles: ReturnType<typeof openDatabase>[] = [];
    const key = randomBytes(32),
      suffix = randomBytes(5).toString("hex");
    process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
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
        name,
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
    const mutate = (revision: number, points: number) => ({
      revision,
      mutationId: randomUUID(),
      operation: {
        kind: "patch" as const,
        patch: { forms: { aldo: { owned: true } }, points: { aldo: points } },
      },
    });
    const keeper = "synthetic-keeper";
    const victim = "synthetic-purge";
    const resolve = async (
      db: ReturnType<typeof openDatabase>["db"],
      token: string,
    ) => {
      const digest = createHash("sha256").update(token).digest("hex");
      return (
        await db.execute(sql`select edenforge.resolve_collection_share(${digest}) as legacy,
        edenforge.resolve_collection_share_with_privacy(${digest}) as current`)
      ).rows[0];
    };
    try {
      const source = await create("source"),
        target = await create("target");
      await Promise.all([
        seedCatalog(source.admin.db),
        seedCatalog(target.admin.db),
      ]);
      await mkdir(temp + "/meta", { recursive: true });
      const controlId = async (db: typeof root.db) =>
        String(
          (
            await db.execute(
              sql`select source_id from edenforge.cloud_team_control`,
            )
          ).rows[0].source_id,
        );
      const cli = async (
        destination: typeof target,
        backupFile: string,
        ledgerFile: string,
        overrides: { host?: string; name?: string; id?: string } = {},
      ) => {
        const endpoint = new URL(owner);
        endpoint.pathname = "/" + destination.name;
        const id = overrides.id ?? (await controlId(destination.admin.db));
        const run = spawnSync(
          process.execPath,
          [
            "--conditions=react-server",
            "scripts/recovery.ts",
            "restore",
            backupFile,
            ledgerFile,
            overrides.host ?? owner.hostname,
            overrides.name ?? destination.name,
            id,
          ],
          {
            env: {
              ...process.env,
              EDENFORGE_MIGRATION_DATABASE_URL: endpoint.href,
              EDENFORGE_BACKUP_KEY: key.toString("base64"),
            },
            encoding: "utf8",
            timeout: 35_000,
          },
        );
        assert.ifError(run.error);
        return run;
      };
      for (const [user, points] of [
        [keeper, 0],
        [victim, 22],
      ] as const) {
        const saved = await session(source.runtime.db, user, (tx, id) =>
          mutateCloudCollection(tx, id, mutate(0, points)),
        );
        assert.equal(saved.snapshot.revision, 1);
      }
      const privacy = { stellar: false, rarity: false, points: true };
      const shareOrigin = "http://localhost:3000";
      const share = (user: string) =>
        session(source.runtime.db, user, async (tx, id) => {
          const preview = await manageShare(
            tx,
            id,
            { action: "preview", revision: 1, privacy },
            shareOrigin,
          );
          const review = (preview.body as { review: string }).review;
          const created = await manageShare(
            tx,
            id,
            {
              action: "create",
              revision: 1,
              privacy,
              review,
              expiration: "never",
            },
            shareOrigin,
          );
          assert.equal(created.status, 201);
          const { id: shareId, url } = created.body as {
            id: string;
            url: string;
          };
          return { id: shareId, token: new URL(url).hash.slice(3) };
        });
      const activeShare = await share(keeper);
      const revokedShare = await share(keeper);
      const purgedShare = await share(victim);
      assert.ok((await resolve(source.runtime.db, activeShare.token)).current);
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
      for (let ownerIndex = 0; ownerIndex < 5; ownerIndex++) {
        await send("synthetic-volume-" + ownerIndex, {
          kind: "copy-guest",
          libraryId: "large-recovery",
          teams: Array.from({ length: 50 }, (_, index) => {
            const team = createTeam(
              "volume-" + index,
              "Recovery volume " + index,
            );
            team.strategyNotes = ("Synthetic long plan " + index + " ")
              .repeat(180)
              .slice(0, 3900);
            team.slots = team.slots.map((slot, position) => ({
              ...slot,
              assignment: {
                id: "hist-" + position,
                formId: "historical-" + position,
                notes: "Synthetic assignment notes. ".repeat(26),
              },
            })) as typeof team.slots;
            return { revision: 1, team };
          }),
        });
      }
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
      await session(source.runtime.db, keeper, (tx, id) =>
        manageShare(
          tx,
          id,
          { action: "revoke", id: revokedShare.id },
          shareOrigin,
        ),
      );
      await send("synthetic-keeper", {
        kind: "delete",
        teamId: gone.teams![0].teamId,
        revision: 1,
      });
      await purgeAccount(source.admin.db, "synthetic-purge");
      // Simulate source loss: the restore caller has only the old artifacts.
      await writeFile(temp + "/backup", backup, { mode: 0o600 });
      await writeFile(temp + "/prior", prior, { mode: 0o600 });
      await writeFile(temp + "/malformed", "not a backup");
      const state = async (db: typeof root.db) =>
        (await db.execute(sql`select state from edenforge.cloud_team_control`))
          .rows[0]?.state;
      for (const override of [
        { host: "different.neon.tech" },
        { name: "different" },
        { id: randomUUID() },
      ]) {
        assert.notEqual(
          (await cli(target, temp + "/missing", temp + "/prior", override))
            .status,
          0,
        );
        assert.equal(await state(target.admin.db), "disabled");
      }
      assert.notEqual(
        (await cli(source, temp + "/missing", temp + "/prior")).status,
        0,
      );
      assert.equal(await state(source.admin.db), "ready");
      for (const [file, ledger] of [
        ["missing", "prior"],
        ["backup", "missing"],
        ["meta", "prior"],
        ["malformed", "prior"],
        ["backup", "prior"],
      ]) {
        assert.notEqual(
          (await cli(target, temp + "/" + file, temp + "/" + ledger)).status,
          0,
        );
        assert.equal(await state(target.admin.db), "restore-blocked");
      }
      await assert.rejects(
        session(target.runtime.db, "synthetic-keeper", readTeams),
      );
      const privateBlocked = async (db: typeof root.db, token: string) => {
        await assert.rejects(session(db, keeper, readCloudCollection));
        await assert.rejects(
          session(db, keeper, (tx, id) =>
            mutateCloudCollection(tx, id, mutate(0, 24)),
          ),
        );
        assert.deepEqual(await resolve(db, token), {
          legacy: null,
          current: null,
        });
      };
      await privateBlocked(target.runtime.db, activeShare.token);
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
      await privateBlocked(source.runtime.db, activeShare.token);
      await writeFile(temp + "/fenced", fenced, { mode: 0o600 });
      const contents = decryptBackup(fenced, key) as { body: string };
      await writeFile(
        temp + "/forged",
        sealBackup({ ...contents, signature: "0".repeat(64) }, key),
        { mode: 0o600 },
      );
      assert.notEqual(
        (await cli(target, temp + "/backup", temp + "/forged")).status,
        0,
      );
      assert.equal(await state(target.admin.db), "restore-blocked");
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
      const completed = await cli(target, temp + "/backup", temp + "/fenced");
      assert.equal(completed.status, 0, completed.stderr);
      const restoreMs = Math.round(performance.now() - before);
      const [restored] = (
        await target.admin.db.execute(
          sql`select state,generation,(select array_agg(team_id) from edenforge.teams where user_id=${keeper}) as ids,
            (select count(*)::int from edenforge.teams where user_id like 'synthetic-volume-%') as volume,
            (select count(*)::int from edenforge.team_deletions) as deletes,
            (select count(*)::int from edenforge.account_deletions) as purges from edenforge.cloud_team_control`,
        )
      ).rows;
      assert.deepEqual(restored.ids, [keep.teams![0].teamId]);
      assert.equal(restored.volume, 250);
      assert.equal(restored.deletes, 1);
      assert.equal(restored.purges, 1);
      assert.equal(restored.state, "disabled");
      assert.notEqual(restored.generation, generation);
      assert.notEqual(
        (await cli(target, temp + "/missing", temp + "/fenced")).status,
        0,
      );
      assert.equal(await state(target.admin.db), "disabled");
      const surviving = await session(
        target.runtime.db,
        keeper,
        readCloudCollection,
      );
      assert.equal(surviving.revision, 1);
      assert.deepEqual(surviving.collection, {
        forms: { aldo: { owned: true } },
        points: { aldo: 0 },
      });
      assert.equal(
        (
          await session(target.runtime.db, keeper, (tx, id) =>
            mutateCloudCollection(tx, id, mutate(1, 24)),
          )
        ).snapshot.revision,
        2,
      );
      await assert.rejects(
        session(target.runtime.db, victim, readCloudCollection),
      );
      assert.ok((await resolve(target.runtime.db, activeShare.token)).current);
      assert.ok((await resolve(target.runtime.db, activeShare.token)).legacy);
      for (const link of [revokedShare, purgedShare])
        assert.deepEqual(await resolve(target.runtime.db, link.token), {
          legacy: null,
          current: null,
        });
      const [receipts] = (
        await target.admin.db.execute(
          sql`select count(*)::int as rows from edenforge.team_receipts`,
        )
      ).rows;
      assert.equal(receipts.rows, 0);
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
      await target.admin.db.execute(
        sql`alter table edenforge.cloud_team_control drop constraint cloud_team_control_state_check`,
      );
      await target.admin.db.execute(
        sql`update edenforge.cloud_team_control set state='invalid-test-state'`,
      );
      await privateBlocked(target.runtime.db, activeShare.token);
      await target.admin.db.execute(sql`truncate edenforge.cloud_team_control`);
      await privateBlocked(target.runtime.db, activeShare.token);
      console.log(
        JSON.stringify({
          backupBytes: Buffer.byteLength(backup),
          backupMs,
          restoreMs,
          restoredVolumeTeams: restored.volume,
          missingFenceBlocked: true,
          postBackupTeamAndAccountDeletionsFenced: true,
          cliArtifactFailuresFenced: true,
          collectionAndHostedSharesVerified: true,
          invalidOrMissingControlBlocked: true,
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
      for (const file of ["backup", "prior", "malformed", "fenced", "forged"])
        await rm(temp + "/" + file, { force: true });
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
