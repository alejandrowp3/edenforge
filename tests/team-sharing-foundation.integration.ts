import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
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
import { seedCatalog } from "../src/server/db/catalog.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { manageShare } from "../src/server/db/shares.ts";
import { mutateTeams, readTeams } from "../src/server/db/teams.ts";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import {
  mutateCloudCollection,
  readCloudCollection,
} from "../src/server/db/cloud.ts";

test(
  "A1 migration protects existing data and rejects legacy maintenance",
  { timeout: 180_000 },
  async () => {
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
    assert.equal(runtime.pathname, owner.pathname);
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const name = "edenforge_a1_" + randomBytes(6).toString("hex");
    const temp = await mkdtemp(join(tmpdir(), "edenforge-a1-"));
    let created = false;
    let admin: ReturnType<typeof openDatabase> | undefined;
    let app: ReturnType<typeof openDatabase> | undefined;
    try {
      const journal = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      );
      const a1 = join(temp, "a1");
      const a1Journal = {
        ...journal,
        entries: journal.entries.filter(
          (entry: { idx: number }) => entry.idx <= 10,
        ),
      };
      await mkdir(join(a1, "meta"), { recursive: true });
      await writeFile(
        join(a1, "meta", "_journal.json"),
        JSON.stringify(a1Journal),
      );
      for (const entry of a1Journal.entries)
        await copyFile(
          join("drizzle", entry.tag + ".sql"),
          join(a1, entry.tag + ".sql"),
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
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      created = true;
      owner.pathname = "/" + name;
      runtime.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = owner.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtime.href;
      admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      app = openDatabase("EDENFORGE_TEST_DATABASE_URL");
      await migrate(admin.db, {
        migrationsFolder: temp,
        migrationsSchema: "edenforge_migrations",
      });
      await seedCatalog(admin.db);
      const account = "synthetic-a1-account";
      const session = <T>(
        user: string,
        fn: Parameters<typeof withCollectionSession<T>>[1],
      ) =>
        withCollectionSession(
          async () => ({ user: { id: user } }),
          fn,
          app!.db,
        );
      const saved = await session(account, (tx, id) =>
        mutateCloudCollection(tx, id, {
          revision: 0,
          mutationId: randomUUID(),
          operation: {
            kind: "patch",
            patch: { forms: { aldo: { owned: true } }, points: { aldo: 7 } },
          },
        }),
      );
      assert.equal(saved.snapshot.revision, 1);
      process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
      const privacy = { stellar: false, rarity: false, points: true };
      const share = await session(account, async (tx, id) => {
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
      });
      assert.equal(share.status, 201);
      const token = new URL((share.body as { url: string }).url).hash.slice(3);
      const digest = createHash("sha256").update(token).digest("hex");
      const controlReady = await admin.db.execute(
        sql`update edenforge.cloud_team_control set state='ready' returning generation`,
      );
      const stamp = Date.now().toString(16).padStart(12, "0");
      const commandId =
        stamp.slice(0, 8) +
        "-" +
        stamp.slice(8) +
        "-7" +
        randomUUID().slice(15);
      const team = await session(account, (tx, id) =>
        mutateTeams(
          tx,
          id,
          teamCommandSchema.parse({
            generation: controlReady.rows[0].generation,
            commandId,
            operation: { kind: "create", name: "Synthetic A1" },
          }),
        ),
      );
      assert.equal(team.teams?.length, 1);
      const teamsBefore = await session(account, (tx, id) => readTeams(tx, id));
      const before = await session(account, (tx, id) =>
        readCloudCollection(tx, id),
      );
      const causedBy = (message: string) => (error: unknown) => {
        let current = error;
        while (current instanceof Error) {
          if (current.message.includes(message)) return true;
          current = current.cause;
        }
        return false;
      };
      const tables = [
        "collection_forms",
        "identity_progress",
        "collection_revisions",
        "collection_shares",
        "account_deletions",
        "teams",
        "team_deletions",
        "team_receipts",
        "team_receipt_counts",
      ];
      const snapshot = async () => {
        const values: Record<string, unknown> = {};
        for (const table of tables)
          values[table] = (
            await admin!.db.execute(
              sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) as rows from edenforge.${sql.identifier(table)} t`,
            )
          ).rows[0].rows;
        return values;
      };
      const prior = await snapshot();
      const originalControl = (
        await admin.db.execute(
          sql`select singleton,generation,state,source_id from edenforge.cloud_team_control`,
        )
      ).rows;
      await admin.db.execute(
        sql`update edenforge.cloud_team_control set state='restore-blocked'`,
      );
      await assert.rejects(
        migrate(admin.db, {
          migrationsFolder: a1,
          migrationsSchema: "edenforge_migrations",
        }),
        causedBy("Recovery state does not permit capability transition"),
      );
      assert.equal(
        (
          await admin.db.execute(
            sql`select state from edenforge.cloud_team_control`,
          )
        ).rows[0].state,
        "restore-blocked",
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control set state='ready'`,
      );
      const migration = await readFile(
        "drizzle/0010_team_sharing_foundation.sql",
        "utf8",
      );
      await assert.rejects(
        admin.db.transaction(async (tx) => {
          await tx.execute(
            sql`update edenforge.cloud_team_control set state='fenced'`,
          );
          await tx.execute(sql.raw(migration));
        }),
        causedBy("Recovery state does not permit capability transition"),
      );
      assert.equal(
        (
          await admin.db.execute(
            sql`select state from edenforge.cloud_team_control`,
          )
        ).rows[0].state,
        "ready",
      );
      await assert.rejects(
        admin.db.transaction(async (tx) => {
          await tx.execute(sql`truncate edenforge.cloud_team_control`);
          await tx.execute(sql.raw(migration));
        }),
        causedBy("Recovery state does not permit capability transition"),
      );
      assert.equal(
        (
          await admin.db.execute(
            sql`select count(*)::int as n from edenforge.cloud_team_control`,
          )
        ).rows[0].n,
        1,
      );
      await assert.rejects(
        admin.db.transaction(async (tx) => {
          await tx.execute(sql.raw(migration));
          throw new Error("deliberate rollback");
        }),
        /deliberate rollback/,
      );
      assert.equal(
        (
          await admin.db.execute(
            sql`select to_regclass('edenforge.team_shares') is null as missing`,
          )
        ).rows[0].missing,
        true,
      );
      await migrate(admin.db, {
        migrationsFolder: a1,
        migrationsSchema: "edenforge_migrations",
      });
      assert.deepEqual(
        await session(account, (tx, id) => readCloudCollection(tx, id)),
        before,
      );
      assert.deepEqual(await snapshot(), prior);
      assert.deepEqual(
        (
          await admin.db.execute(
            sql`select singleton,generation,state,source_id from edenforge.cloud_team_control_backing`,
          )
        ).rows,
        originalControl,
      );
      assert.deepEqual(
        await session(account, (tx, id) => readTeams(tx, id)),
        teamsBefore,
      );
      const resolved = await app.db.execute(
        sql`select edenforge.resolve_collection_share_with_privacy(${digest}) as snapshot`,
      );
      assert.ok(resolved.rows[0].snapshot);
      const control = await admin.db.execute(
        sql`select schema_capability from edenforge.cloud_team_control_backing`,
      );
      assert.equal(control.rows[0].schema_capability, 3);
      await assert.rejects(
        admin.db.execute(sql`select * from edenforge.cloud_team_control`),
      );
      const key = randomBytes(32).toString("base64");
      const env = {
        NODE_ENV: "test" as const,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        EDENFORGE_MIGRATION_DATABASE_URL: owner.href,
        EDENFORGE_BACKUP_KEY: key,
      };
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
      for (const args of [
        ["scripts/recovery.ts", "backup", join(temp, "backup")],
        [
          "scripts/recovery.ts",
          "fence-ledger",
          join(temp, "ledger"),
          owner.hostname,
        ],
        ["scripts/database.ts", "purge-account", account, owner.hostname, name],
        [
          "scripts/recovery.ts",
          "restore",
          join(temp, "missing"),
          join(temp, "missing-ledger"),
          owner.hostname,
          name,
          String(originalControl[0].source_id),
        ],
      ]) {
        const result: SpawnSyncReturns<string> = spawnSync(
          process.execPath,
          ["--conditions=react-server", ...args],
          { cwd: historical, env, encoding: "utf8", timeout: 30_000 },
        );
        assert.equal(result.error, undefined);
        assert.equal(result.signal, null);
        assert.equal(result.status, 1);
        if (args[0].includes("recovery"))
          assert.equal(
            /Use compatible Team Sharing maintenance tools/.test(result.stderr),
            true,
          );
      }
      assert.deepEqual(
        await session(account, (tx, id) => readCloudCollection(tx, id)),
        before,
      );
      assert.deepEqual(await snapshot(), prior);
      await assert.rejects(
        purgeAccount(admin.db, account),
        causedBy("Use compatible Team Sharing maintenance tools"),
      );
      await assert.rejects(readFile(join(temp, "backup")));
      await assert.rejects(readFile(join(temp, "ledger")));
      const validProjection = {
        version: 1,
        name: "Synthetic",
        slots: Array.from({ length: 6 }, () => ({ assignment: null })),
        sidekicks: { main: null, sub: null },
      };
      const omit = (key: string) =>
        Object.fromEntries(
          Object.entries(validProjection).filter(([name]) => name !== key),
        );
      const invalidProjections = [
        {},
        omit("version"),
        { ...validProjection, version: 2 },
        { ...validProjection, version: null },
        omit("name"),
        { ...validProjection, name: 42 },
        { ...validProjection, name: null },
        omit("slots"),
        { ...validProjection, slots: null },
        { ...validProjection, slots: "wrong" },
        { ...validProjection, slots: validProjection.slots.slice(0, 5) },
        {
          ...validProjection,
          slots: [...validProjection.slots, { assignment: null }],
        },
        omit("sidekicks"),
        { ...validProjection, sidekicks: null },
        { ...validProjection, sidekicks: "wrong" },
        { ...validProjection, strategyNotes: "x".repeat(81_920) },
      ];
      for (const invalid of invalidProjections) {
        await assert.rejects(
          admin.db.transaction(async (tx) => {
            await tx.execute(
              sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
            );
            await tx.execute(
              sql`insert into edenforge.team_shares(user_id,token_digest,projection) values (${account}, ${"c".repeat(64)}, ${JSON.stringify(invalid)}::jsonb)`,
            );
          }),
          (error) => {
            let cause: unknown = error;
            while (cause instanceof Error) {
              if ((cause as Error & { code?: string }).code === "23514")
                return true;
              cause = cause.cause;
            }
            return false;
          },
        );
      }
      const fixture = JSON.stringify({
        version: 1,
        name: "Synthetic",
        slots: Array.from({ length: 6 }, () => ({ assignment: null })),
        sidekicks: { main: null, sub: null },
      });
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
        );
        const shares = await tx.execute(
          sql`insert into edenforge.team_shares(user_id,token_digest,projection) values (${account}, ${"a".repeat(64)}, ${fixture}::jsonb) returning id`,
        );
        const now = Date.now().toString(16).padStart(12, "0");
        const command =
          now.slice(0, 8) + "-" + now.slice(8) + "-7" + randomUUID().slice(15);
        await tx.execute(
          sql`insert into edenforge.team_share_receipts(user_id,command_id,generation,request_hash,expires_at,operation,share_id,key_version) values (${account}, ${command}, ${originalControl[0].generation}, ${"b".repeat(64)}, to_timestamp((('x'||substring(replace(${command}::text,'-',''),1,12))::bit(48)::bigint)::double precision/1000)+interval '7 days', 'create', ${shares.rows[0].id}, 1)`,
        );
        await tx.execute(
          sql`insert into edenforge.team_share_receipt_counts(user_id,receipts) values (${account}, 1)`,
        );
      });
      const visible = async (user: string) =>
        session(user, (tx) =>
          tx.execute(sql`select id from edenforge.team_shares`),
        );
      assert.equal((await visible(account)).rows.length, 1);
      assert.equal((await visible("synthetic-other-account")).rows.length, 0);
      const receipts = async (user: string) =>
        session(user, (tx) =>
          tx.execute(sql`select command_id from edenforge.team_share_receipts`),
        );
      assert.equal((await receipts(account)).rows.length, 1);
      assert.equal((await receipts("synthetic-other-account")).rows.length, 0);
      for (const table of [
        "team_shares",
        "team_share_receipts",
        "team_share_receipt_counts",
      ]) {
        const permissions: { rows: Record<string, unknown>[] } = await app.db
          .execute(sql`select
          has_table_privilege(current_user, ${"edenforge." + table}, 'SELECT') as can_select,
          has_table_privilege(current_user, ${"edenforge." + table}, 'INSERT') as can_insert,
          has_table_privilege(current_user, ${"edenforge." + table}, 'UPDATE') as can_update,
          has_table_privilege(current_user, ${"edenforge." + table}, 'DELETE') as can_delete,
          has_table_privilege(current_user, ${"edenforge." + table}, 'TRUNCATE') as can_truncate`);
        assert.deepEqual(permissions.rows[0], {
          can_select: true,
          can_insert: false,
          can_update: false,
          can_delete: false,
          can_truncate: false,
        });
        const withoutAccount: { rows: Record<string, unknown>[] } =
          await app.db.execute(
            sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
          );
        assert.equal(withoutAccount.rows[0].n, 0);
        const own = await session(account, (tx) =>
          tx.execute(
            sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
          ),
        );
        const other = await session("synthetic-other-account", (tx) =>
          tx.execute(
            sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
          ),
        );
        assert.equal(own.rows[0].n, 1);
        assert.equal(other.rows[0].n, 0);
      }
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='restore-blocked'`,
      );
      await app.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.user_id', ${account}, true)`,
        );
        for (const table of [
          "team_shares",
          "team_share_receipts",
          "team_share_receipt_counts",
        ]) {
          const rows = await tx.execute(
            sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
          );
          assert.equal(rows.rows[0].n, 0);
        }
      });
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='ready'`,
      );
      await assert.rejects(
        session(account, (tx) =>
          tx.execute(
            sql`insert into edenforge.team_shares(user_id,token_digest,projection) values (${account}, ${"b".repeat(64)}, ${fixture}::jsonb)`,
          ),
        ),
      );
      await assert.rejects(
        app.db.execute(
          sql`update edenforge.cloud_team_control set state='ready'`,
        ),
      );
      const publicGrants = await admin.db.execute(sql`select count(*)::int as n
      from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.oid in ('edenforge.team_shares'::regclass,'edenforge.team_share_receipts'::regclass,'edenforge.team_share_receipt_counts'::regclass,'edenforge.cloud_team_control'::regclass) and a.grantee=0`);
      assert.equal(publicGrants.rows[0].n, 0);
      const publicFunction = await admin.db.execute(sql`select exists(
      select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid='edenforge.team_share_capability_guard()'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') as granted`);
      assert.equal(publicFunction.rows[0].granted, false);
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='fenced'`,
      );
      await app.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.user_id', ${account}, true)`,
        );
        for (const table of [
          "team_shares",
          "team_share_receipts",
          "team_share_receipt_counts",
        ]) {
          const rows = await tx.execute(
            sql`select count(*)::int as n from edenforge.${sql.identifier(table)}`,
          );
          assert.equal(rows.rows[0].n, 0);
        }
      });
      await assert.rejects(
        admin.db.execute(
          sql`update edenforge.cloud_team_control_backing set state='disabled'`,
        ),
      );
      await admin.db.execute(
        sql`truncate edenforge.cloud_team_control_backing`,
      );
      await assert.rejects(
        session(account, (tx, id) => readCloudCollection(tx, id)),
      );
    } finally {
      await Promise.allSettled([app?.close(), admin?.close()]);
      try {
        if (created)
          await root.db.execute(
            sql`drop database ${sql.identifier(name)} with (force)`,
          );
      } finally {
        await root.close();
        await rm(temp, { recursive: true, force: true });
      }
    }
  },
);
