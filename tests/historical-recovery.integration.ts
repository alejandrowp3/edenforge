import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";

function historical(name: string, sha: string, last: number) {
  const cwd = process.env[name];
  assert.ok(cwd, `Set ${name} to the isolated historical checkout`);
  const git = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(git.status, 0);
  assert.equal(git.stdout.trim(), sha);
  for (const args of [
    ["diff", "--quiet"],
    ["diff", "--cached", "--quiet"],
  ])
    assert.equal(spawnSync("git", args, { cwd }).status, 0);
  const journal = JSON.parse(
    requireRead(join(cwd, "drizzle/meta/_journal.json")),
  );
  assert.equal(journal.entries.at(-1).idx, last);
  return cwd;
}
import { readFileSync } from "node:fs";
const requireRead = (path: string) => readFileSync(path, "utf8");
function run(cwd: string, file: string, env: NodeJS.ProcessEnv) {
  const childEnv = { ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--test", file],
    {
      cwd,
      env: childEnv,
      encoding: "utf8",
      timeout: 300000,
    },
  );
  assert.ifError(result.error);
  if (result.status !== 0)
    throw new Error(
      `Historical test failed (${result.status}):\n${result.stdout}\n${result.stderr}`,
    );
  assert.match(result.stdout, /fail 0/);
  assert.match(result.stdout, /skipped 0/);
  return result.stdout;
}

test(
  "historical v1 and v2 recovery use their own verified schema and runtime",
  { timeout: 600000 },
  async () => {
    const v1 = historical(
      "EDENFORGE_V1_CHECKOUT",
      "259c5d8ccc08a60ed5b229fe93241f3ac3fa5b3c",
      4,
    );
    const v2 = historical(
      "EDENFORGE_HISTORICAL_CHECKOUT",
      "2c00177f60d0919880f85a35e2b54f12ee7298b4",
      9,
    );
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    const ownerRoot = owner.href;
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const name = `edenforge_historical_${randomBytes(6).toString("hex")}`;
    let made = false;
    try {
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      made = true;
      owner.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = owner.href;
      const target = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      try {
        await migrate(target.db, {
          migrationsFolder: join(v1, "drizzle"),
          migrationsSchema: "edenforge_migrations",
        });
        const seed = await import(
          pathToFileURL(join(v1, "src/server/db/catalog.ts")).href
        );
        await seed.seedCatalog(target.db);
        const versions = await target.db.execute(
          sql`select count(*)::int as n from edenforge_migrations.__drizzle_migrations`,
        );
        assert.equal(Number(versions.rows[0].n), 5);
      } finally {
        await target.close();
      }
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        EDENFORGE_RECOVERY_TEST_DATABASE_URL: owner.href,
        EDENFORGE_RECOVERY_TEST_CONFIRM: "disposable",
      };
      delete env.EDENFORGE_TEST_MIGRATION_DATABASE_URL;
      console.log(run(v1, "tests/recovery.integration.ts", env));
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerRoot;
      console.log(
        run(v2, "tests/cloud-teams-recovery.integration.ts", {
          ...process.env,
        }),
      );
    } finally {
      if (made)
        await root.db.execute(
          sql`drop database ${sql.identifier(name)} with (force)`,
        );
      await root.close();
    }
  },
);
