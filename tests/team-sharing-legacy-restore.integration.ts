import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
  "A1 rejects authentic v2 restore without opening an empty target",
  { timeout: 180_000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.ok(owner.hostname.startsWith("ep-round-water-bbcg0p0g."));
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const temp = await mkdtemp(join(tmpdir(), "edenforge-a1-restore-"));
    const names: string[] = [];
    const handles: ReturnType<typeof openDatabase>[] = [];
    const key = randomBytes(32).toString("base64");
    try {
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
            migrationsFolder: "drizzle",
            migrationsSchema: "edenforge_migrations",
          });
        return { name, endpoint, admin, sourceId };
      };
      const source = await create("source", false);
      const legacy = await create("legacy", false);
      const target = await create("target", true);
      await source.admin.db.execute(
        sql`insert into edenforge.account_deletions(account_digest) values (${"a".repeat(64)})`,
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
            sql`select count(*)::int as n from edenforge.account_deletions`,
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
