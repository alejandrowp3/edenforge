import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createTeam } from "../src/features/team-builder/operations.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
} from "../src/server/team-sharing/service.ts";
import {
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  restoreSharingDatabase,
} from "../src/server/db/sharing-recovery.ts";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";

test(
  "v2 to v3 transition preserves data and rejects incompatible recovery",
  { timeout: 300_000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    // The runtime connection writes in the transition rehearsal: it must be the same Development endpoint.
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(runtime.pathname, "/edenforge_test");
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const temp = await mkdtemp(join(tmpdir(), "edenforge-a1-restore-"));
    const names: string[] = [];
    const handles: ReturnType<typeof openDatabase>[] = [];
    const key = randomBytes(32).toString("base64");
    try {
      const fullJournal = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      ) as { entries: { idx: number; tag: string }[] };
      // This suite is the v2 to v3 transition, so its targets stop at the S3
      // schema. Migrating them to S4 would make it a capability test instead,
      // which the P2 rehearsal covers.
      const schemaThree = join(temp, "s3");
      await mkdir(join(schemaThree, "meta"), { recursive: true });
      await writeFile(
        join(schemaThree, "meta", "_journal.json"),
        JSON.stringify({
          ...fullJournal,
          entries: fullJournal.entries.filter((entry) => entry.idx <= 12),
        }),
      );
      for (const entry of fullJournal.entries.filter((e) => e.idx <= 12))
        await copyFile(
          join("drizzle", entry.tag + ".sql"),
          join(schemaThree, entry.tag + ".sql"),
        );
      const journal = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      );
      journal.entries = journal.entries.filter(
        (entry: { idx: number }) => entry.idx <= 9,
      );
      await mkdir(join(temp, "meta"));
      await writeFile(
        join(temp, "meta", "_journal.json"),
        JSON.stringify(journal),
      );
      for (const entry of journal.entries)
        await copyFile(
          join("drizzle", entry.tag + ".sql"),
          join(temp, entry.tag + ".sql"),
        );
      const create = async (label: string, migrateA1: boolean) => {
        const name =
          "edenforge_a1_restore_" +
          label +
          "_" +
          randomBytes(6).toString("hex");
        await root.db.execute(sql`create database ${sql.identifier(name)}`);
        names.push(name);
        const endpoint = new URL(owner);
        endpoint.pathname = "/" + name;
        process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = endpoint.href;
        const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
        handles.push(admin);
        await migrate(admin.db, {
          migrationsFolder: temp,
          migrationsSchema: "edenforge_migrations",
        });
        const sourceId = String(
          (
            await admin.db.execute(
              sql`select source_id from edenforge.cloud_team_control`,
            )
          ).rows[0].source_id,
        );
        if (migrateA1)
          await migrate(admin.db, {
            migrationsFolder: schemaThree,
            migrationsSchema: "edenforge_migrations",
          });
        return { name, endpoint, admin, sourceId };
      };
      const source = await create("source", false);
      const legacy = await create("legacy", false);
      const target = await create("target", true);
      const user = "synthetic-transition";
      const doomed = "synthetic-transition-deleted";
      const doomedDigest = createHash("sha256").update(doomed).digest("hex");
      const teamId = randomUUID(),
        deletedTeamId = randomUUID();
      const team = createTeam(teamId, "Surviving team");
      const privacy = { stellar: true, rarity: true, points: true };
      const snapshot = {
        version: 1,
        collection: { forms: { aldo: { owned: true } }, points: {} },
      };
      const activeDigest = "b".repeat(64),
        revokedDigest = "c".repeat(64);
      await source.admin.db.execute(
        sql`insert into edenforge.account_deletions(account_digest) values (${"a".repeat(64)})`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.collection_forms(user_id,form_id,owned) values (${user},'aldo',true)`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.collection_revisions(user_id,revision) values (${user},3)`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.teams(user_id,team_id,revision,team) values (${user},${teamId}::uuid,2,${JSON.stringify(team)}::jsonb)`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.team_deletions(user_id,team_id) values (${user},${deletedTeamId}::uuid)`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.collection_shares(user_id,token_digest,snapshot,privacy,revision,expires_at) values (${user},${activeDigest},${JSON.stringify(snapshot)}::jsonb,${JSON.stringify(privacy)}::jsonb,3,clock_timestamp()+interval '30 days')`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.collection_shares(user_id,token_digest,snapshot,privacy,revision,revoked_at) values (${user},${revokedDigest},${JSON.stringify(snapshot)}::jsonb,${JSON.stringify(privacy)}::jsonb,3,clock_timestamp())`,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.collection_forms(user_id,form_id,owned) values (${doomed},'aldo',true)`,
      );
      const backup = join(temp, "backup");
      const ledger = join(temp, "ledger");
      const historical = process.env.EDENFORGE_HISTORICAL_CHECKOUT;
      assert.ok(
        historical,
        "Set EDENFORGE_HISTORICAL_CHECKOUT to the approved runtime checkout",
      );
      const revision = spawnSync("git", ["rev-parse", "HEAD"], {
        cwd: historical,
        encoding: "utf8",
      });
      assert.equal(revision.status, 0);
      assert.equal(
        revision.stdout.trim(),
        "2c00177f60d0919880f85a35e2b54f12ee7298b4",
      );
      assert.equal(
        spawnSync("git", ["diff", "--quiet"], { cwd: historical }).status,
        0,
      );
      assert.equal(
        spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: historical })
          .status,
        0,
      );
      const run = (
        db: typeof source,
        args: string[],
        code: number,
        diagnostic: RegExp,
      ) => {
        const env = {
          NODE_ENV: "test" as const,
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          EDENFORGE_MIGRATION_DATABASE_URL: db.endpoint.href,
          EDENFORGE_BACKUP_KEY: key,
        };
        const result = spawnSync(
          process.execPath,
          ["--conditions=react-server", ...args],
          { cwd: historical, env, encoding: "utf8", timeout: 30_000 },
        );
        assert.equal(result.error, undefined);
        assert.equal(result.signal, null);
        assert.equal(result.status, code);
        assert.equal(diagnostic.test(result.stdout + result.stderr), true);
      };
      run(
        source,
        ["scripts/recovery.ts", "backup", backup],
        0,
        /Encrypted Cloud-capable backup written/,
      );
      await source.admin.db.execute(
        sql`insert into edenforge.account_deletions(account_digest) values (${doomedDigest})`,
      );
      run(
        source,
        ["scripts/recovery.ts", "fence-ledger", ledger, owner.hostname],
        0,
        /Source fenced/,
      );
      run(
        legacy,
        [
          "scripts/recovery.ts",
          "restore",
          backup,
          ledger,
          owner.hostname,
          legacy.name,
          legacy.sourceId,
        ],
        0,
        /Restored with a verified recovery fence/,
      );
      assert.equal(
        (
          await legacy.admin.db.execute(
            sql`select count(*)::int as n from edenforge.account_deletions where account_digest=${"a".repeat(64)}`,
          )
        ).rows[0].n,
        1,
      );
      const before = (
        await target.admin.db.execute(
          sql`select singleton,generation,state,source_id,schema_capability from edenforge.cloud_team_control_backing`,
        )
      ).rows;
      run(
        target,
        [
          "scripts/recovery.ts",
          "restore",
          backup,
          ledger,
          owner.hostname,
          target.name,
          target.sourceId,
        ],
        1,
        /Use compatible Team Sharing maintenance tools/,
      );
      assert.deepEqual(
        (
          await target.admin.db.execute(
            sql`select singleton,generation,state,source_id,schema_capability from edenforge.cloud_team_control_backing`,
          )
        ).rows,
        before,
      );
      for (const table of [
        "collection_forms",
        "identity_progress",
        "collection_revisions",
        "collection_shares",
        "account_deletions",
        "teams",
        "team_deletions",
        "team_receipts",
        "team_receipt_counts",
        "team_shares",
        "team_share_receipts",
        "team_share_receipt_counts",
      ]) {
        const rows = await target.admin.db.execute(
          sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
        );
        assert.equal(rows.rows[0].n, 0);
      }
      // Upgrade the verified v2 restore in place, then exercise v3 backup and restore.
      const pre = (
        await legacy.admin.db.execute(
          sql`select revision from edenforge.collection_revisions where user_id=${user}`,
        )
      ).rows[0];
      assert.equal(Number(pre.revision), 3);
      const originalExpiry = (
        await legacy.admin.db.execute(
          sql`select expires_at from edenforge.collection_shares where token_digest=${activeDigest}`,
        )
      ).rows[0].expires_at;
      await migrate(legacy.admin.db, {
        migrationsFolder: schemaThree,
        migrationsSchema: "edenforge_migrations",
      });
      assert.equal(
        Number(
          (
            await legacy.admin.db.execute(
              sql`select revision from edenforge.teams where user_id=${user} and team_id=${teamId}::uuid`,
            )
          ).rows[0].revision,
        ),
        2,
      );
      assert.equal(
        Number(
          (
            await legacy.admin.db.execute(
              sql`select count(*) as n from edenforge.team_deletions where team_id=${deletedTeamId}::uuid`,
            )
          ).rows[0].n,
        ),
        1,
      );
      const runtimeUrl = new URL(runtime.href);
      runtimeUrl.pathname = "/" + legacy.name;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
      const app = openDatabase("EDENFORGE_TEST_DATABASE_URL");
      handles.push(app);
      const oldCollection = await import(
        pathToFileURL(join(historical, "src/server/db/collection.ts")).href
      );
      const oldCloud = await import(
        pathToFileURL(join(historical, "src/server/db/cloud.ts")).href
      );
      const oldSnapshot = await oldCollection.withCollectionSession(
        async () => ({ user: { id: user } }),
        oldCloud.readCloudCollection,
        app.db,
      );
      assert.equal(oldSnapshot.revision, 3);
      assert.equal(oldSnapshot.collection.forms.aldo.owned, true);
      const rollbackWrite = await oldCollection.withCollectionSession(
        async () => ({ user: { id: "synthetic-rollback" } }),
        (tx: unknown, id: string) =>
          oldCloud.mutateCloudCollection(tx, id, {
            revision: 0,
            mutationId: randomUUID(),
            operation: {
              kind: "patch",
              patch: { forms: { aldo: { owned: true } }, points: {} },
            },
          }),
        app.db,
      );
      assert.equal(rollbackWrite.snapshot.revision, 1);
      const generation = String(
        (
          await legacy.admin.db.execute(
            sql`select generation from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].generation,
      );
      const ring = parseKeyring(
        JSON.stringify({
          current: 1,
          keys: { "1": randomBytes(32).toString("base64url") },
        }),
      );
      const t = Date.now().toString(16).padStart(12, "0");
      const commandId =
        t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
      const command = {
        generation,
        commandId,
        operation: {
          kind: "create-guest" as const,
          expiration: "30" as const,
          projection: {
            version: 1 as const,
            name: "Transition",
            slots: Array.from({ length: 6 }, () => ({ assignment: null })),
            sidekicks: { main: null, sub: null },
          },
        },
      };
      const published = await withCollectionSession(
        async () => ({ user: { id: user } }),
        (tx, id) => mutateTeamShare(tx, id, command, ring),
        app.db,
      );
      assert.ok(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, published.token!),
        ),
      );
      const shareExpiry = (
        await legacy.admin.db.execute(
          sql`select expires_at from edenforge.team_shares where id=${published.shareId}::uuid`,
        )
      ).rows[0].expires_at;
      const secret = Buffer.from(key, "base64");
      const v3backup = await backupSharingDatabase(
        legacy.admin.db,
        secret,
        legacy.endpoint.href,
      );
      const v3ledger = await fenceAndExportSharingLedger(
        legacy.admin.db,
        secret,
        legacy.endpoint.href,
      );
      await restoreSharingDatabase(
        target.admin.db,
        { database: target.name, sourceId: target.sourceId },
        async () => ({ encrypted: v3backup, signed: v3ledger }),
        secret,
        {
          loadCustody: async () => ({
            source: legacy.sourceId,
            activatedAt: null,
            activationGeneration: null,
            activationRelease: null,
            latest: null,
            checkpoints: [],
            cutSequence: 0,
            issued: [],
          }),
        },
      );
      const restored = (
        await target.admin.db.execute(
          sql`select generation,state from edenforge.cloud_team_control_backing where singleton`,
        )
      ).rows[0];
      assert.notEqual(String(restored.generation), generation);
      assert.equal(restored.state, "disabled");
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select revision from edenforge.collection_revisions where user_id=${user}`,
            )
          ).rows[0].revision,
        ),
        3,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.account_deletions where account_digest=${"a".repeat(64)}`,
            )
          ).rows[0].n,
        ),
        1,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.team_deletions where team_id=${deletedTeamId}::uuid`,
            )
          ).rows[0].n,
        ),
        1,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select revision from edenforge.teams where team_id=${teamId}::uuid`,
            )
          ).rows[0].revision,
        ),
        2,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.collection_forms where user_id=${doomed}`,
            )
          ).rows[0].n,
        ),
        0,
      );
      assert.equal(
        Number(
          (
            await target.admin.db.execute(
              sql`select count(*) as n from edenforge.account_deletions where account_digest=${doomedDigest}`,
            )
          ).rows[0].n,
        ),
        1,
      );
      const restoredShareExpiry = (
        await target.admin.db.execute(
          sql`select expires_at from edenforge.team_shares where id=${published.shareId}::uuid`,
        )
      ).rows[0].expires_at;
      assert.equal(
        new Date(String(restoredShareExpiry)).toISOString(),
        new Date(String(shareExpiry)).toISOString(),
      );
      const shares = (
        await target.admin.db.execute(
          sql`select token_digest,revoked_at,expires_at from edenforge.collection_shares where user_id=${user}`,
        )
      ).rows;
      assert.equal(
        shares.find((x) => x.token_digest === revokedDigest)?.revoked_at !=
          null,
        true,
      );
      assert.equal(
        new Date(
          String(
            shares.find((x) => x.token_digest === activeDigest)?.expires_at,
          ),
        ).toISOString(),
        new Date(String(originalExpiry)).toISOString(),
      );
      const restoredUrl = new URL(runtimeUrl);
      restoredUrl.pathname = "/" + target.name;
      process.env.EDENFORGE_TEST_DATABASE_URL = restoredUrl.href;
      const restoredApp = openDatabase("EDENFORGE_TEST_DATABASE_URL");
      handles.push(restoredApp);
      const resolved = await restoredApp.db.execute(
        sql`select edenforge.resolve_collection_share_with_privacy(${activeDigest}) as active, edenforge.resolve_collection_share_with_privacy(${revokedDigest}) as revoked`,
      );
      assert.ok(resolved.rows[0].active);
      assert.equal(resolved.rows[0].revoked, null);
      assert.ok(
        await restoredApp.db.transaction((tx) =>
          resolveTeamShare(tx, published.token!),
        ),
      );
      await assert.rejects(
        withCollectionSession(
          async () => ({ user: { id: user } }),
          (tx, id) => mutateTeamShare(tx, id, command, ring),
          restoredApp.db,
        ),
        /stale-generation/,
      );
    } finally {
      const closed = await Promise.allSettled(
        handles.map((handle) => handle.close()),
      );
      let failed = false;
      try {
        for (const name of names.reverse())
          try {
            await root.db.execute(
              sql`drop database ${sql.identifier(name)} with (force)`,
            );
          } catch {
            failed = true;
          }
      } finally {
        await root.close();
        await rm(temp, { recursive: true, force: true });
      }
      if (failed || closed.some((item) => item.status === "rejected"))
        throw new Error("Disposable database cleanup incomplete");
    }
  },
);
