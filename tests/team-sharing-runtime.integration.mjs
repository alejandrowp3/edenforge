// Adapted from .playwright-cli/f6-rollback-runtime.mjs and tests/cloud-api.integration.ts.
// Runs the actual approved Next.js checkout with real development Auth and disposable databases.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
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

const owner = new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL);
const runtime = new URL(process.env.EDENFORGE_TEST_DATABASE_URL);
const auth = new URL(process.env.EDENFORGE_TEST_AUTH_URL);
assert.ok(
  process.env.EDENFORGE_SPIKE_DEV_HOST &&
    process.env.EDENFORGE_SPIKE_DEV_DATABASE,
);
assert.equal(owner.hostname, process.env.EDENFORGE_SPIKE_DEV_HOST);
assert.equal(owner.pathname, "/" + process.env.EDENFORGE_SPIKE_DEV_DATABASE);
assert.equal(runtime.pathname, owner.pathname);
assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
assert.equal(auth.hostname.replace(".neonauth.", "."), owner.hostname);
assert.ok(auth.pathname.startsWith(owner.pathname + "/"));
const checkout = resolve(process.env.EDENFORGE_SPIKE_RUNTIME_CHECKOUT ?? "");
const sha = spawnSync("git", ["rev-parse", "HEAD"], {
  cwd: checkout,
  encoding: "utf8",
});
assert.equal(sha.status, 0);
assert.equal(sha.stdout.trim(), "2c00177f60d0919880f85a35e2b54f12ee7298b4");
const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
const suffix = randomBytes(6).toString("hex"),
  names = [],
  handles = [],
  accounts = [];
const migrationDir = await mkdtemp(join(tmpdir(), "edenforge-a1-runtime-"));
await mkdir(join(migrationDir, "meta"));
const journal = JSON.parse(
  await readFile("drizzle/meta/_journal.json", "utf8"),
);
journal.entries = journal.entries.filter((entry) => entry.idx <= 9);
await writeFile(
  join(migrationDir, "meta", "_journal.json"),
  JSON.stringify(journal),
);
for (const entry of journal.entries)
  await copyFile(
    join("drizzle", entry.tag + ".sql"),
    join(migrationDir, entry.tag + ".sql"),
  );
const origin = "http://localhost:3341",
  secret = randomBytes(32).toString("hex");
let server;
function issue() {
  const h = Date.now().toString(16).padStart(12, "0");
  return h.slice(0, 8) + "-" + h.slice(8) + "-7" + randomUUID().slice(15);
}
async function createDb(label, barrier) {
  const name = "edenforge_a1_runtime_" + label + "_" + suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  names.push(name);
  const a = new URL(owner),
    r = new URL(runtime);
  a.pathname = "/" + name;
  r.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = a.href;
  const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  handles.push(admin);
  await migrate(admin.db, {
    migrationsFolder: migrationDir,
    migrationsSchema: "edenforge_migrations",
  });
  await seedCatalog(admin.db);
  if (barrier)
    await migrate(admin.db, {
      migrationsFolder: "drizzle",
      migrationsSchema: "edenforge_migrations",
    });
  return {
    name,
    admin,
    endpoint: r.href,
    control: barrier ? "cloud_team_control_backing" : "cloud_team_control",
  };
}
async function account() {
  const name = "EdenForge checkpoint " + suffix,
    email = "checkpoint-" + randomUUID() + "@example.com";
  const password = randomBytes(24).toString("hex");
  const response = await fetch(
    auth.href.replace(/\/$/, "") + "/sign-up/email",
    {
      method: "POST",
      headers: { Origin: auth.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    },
  );
  assert.equal(response.status, 200, "development Auth sign-up");
  const { user } = await response.json();
  accounts.push({ id: user.id, name, email });
  const cookie = response.headers
    .getSetCookie()
    .find((x) => /\.session_token=/.test(x))
    ?.split(";")[0];
  assert.ok(cookie, "development Auth session cookie");
  return { id: user.id, cookie };
}
async function start(db, gate, appCheckout = checkout) {
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    EDENFORGE_DATABASE_URL: db.endpoint,
    NEON_AUTH_BASE_URL: auth.href,
    NEON_AUTH_COOKIE_SECRET: secret,
    NEON_AUTH_APP_ORIGIN: origin,
    ...(gate ? { EDENFORGE_CLOUD_TEAMS_DEVELOPMENT: "1" } : {}),
  };
  server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "dev",
      "--webpack",
      "--hostname",
      "localhost",
      "--port",
      "3341",
    ],
    { cwd: appCheckout, env, stdio: "ignore" },
  );
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null)
      throw Error("Approved runtime exited before readiness");
    try {
      await fetch(origin + "/api/auth/session", {
        signal: AbortSignal.timeout(2500),
      });
      return;
    } catch {
      await wait(250);
    }
  }
  throw Error("Approved runtime did not become ready");
}
function stop() {
  if (server) {
    if (process.platform === "win32")
      spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    else server.kill();
    server = undefined;
  }
}
function request(user, path, body) {
  return fetch(origin + "/api/" + path, {
    headers: {
      ...(user ? { Cookie: user.cookie, "X-EdenForge-Account": user.id } : {}),
      Origin: origin,
      "Content-Type": "application/json",
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
}
async function status(user, path, body, expected) {
  const r = await request(user, path, body);
  assert.equal(r.status, expected, path + " unexpected status");
  return r;
}
async function control(db, state) {
  await db.admin.db.execute(
    sql`update edenforge.${sql.identifier(db.control)} set state=${state}`,
  );
}
async function exercise(db, a, b) {
  const out = {};
  await start(db, true);
  try {
    await status(null, "collection", null, 401);
    await status(a, "collection", null, 200);
    await status(b, "collection", null, 200);
    const saved = await status(
      a,
      "collection",
      {
        mutationId: randomUUID(),
        revision: 0,
        operation: {
          kind: "patch",
          patch: { forms: { aldo: { owned: true } }, points: { aldo: 7 } },
        },
      },
      200,
    );
    assert.equal((await saved.json()).revision, 1);
    const readA = await (await status(a, "collection", null, 200)).json();
    const readB = await (await status(b, "collection", null, 200)).json();
    assert.equal(readA.revision, 1);
    assert.equal(readA.collection.points.aldo, 7);
    assert.equal(readB.revision, 0);
    const mismatch = await fetch(origin + "/api/collection", {
      headers: { Cookie: a.cookie, "X-EdenForge-Account": b.id },
    });
    assert.equal(mismatch.status, 403);
    const privacy = { stellar: false, rarity: false, points: true };
    const preview = await (
      await status(
        a,
        "shares",
        { action: "preview", revision: 1, privacy },
        200,
      )
    ).json();
    const shared = await (
      await status(
        a,
        "shares",
        {
          action: "create",
          revision: 1,
          privacy,
          review: preview.review,
          expiration: "never",
        },
        201,
      )
    ).json();
    const token = new URL(shared.url).hash.slice(3);
    await status(null, "shares/resolve", { token }, 200);
    await status(a, "teams", null, 503);
    out.disabled = true;
    await control(db, "ready");
    const library = await (await status(a, "teams", null, 200)).json();
    const other = await (await status(b, "teams", null, 200)).json();
    assert.equal(other.teams.length, 0);
    const send = (user, operation) =>
      request(user, "teams", {
        generation: library.generation,
        commandId: issue(),
        operation,
      });
    let r = await send(a, { kind: "create", name: "synthetic runtime team" });
    assert.equal(r.status, 200);
    const team = (await r.json()).teams[0];
    let readTeam = (await (await status(a, "teams", null, 200)).json()).teams;
    assert.equal(readTeam.length, 1);
    assert.equal(readTeam[0].revision, 1);
    r = await send(a, {
      kind: "edit",
      teamId: team.teamId,
      revision: 1,
      edit: { kind: "details", details: { name: "synthetic updated" } },
    });
    assert.equal(r.status, 200);
    readTeam = (await (await status(a, "teams", null, 200)).json()).teams;
    assert.equal(readTeam[0].revision, 2);
    assert.equal(readTeam[0].team.name, "synthetic updated");
    r = await send(a, {
      kind: "edit",
      teamId: team.teamId,
      revision: 1,
      edit: { kind: "details", details: { name: "stale" } },
    });
    assert.equal(r.status, 409);
    assert.equal(
      (await (await status(b, "teams", null, 200)).json()).teams.length,
      0,
    );
    r = await send(b, { kind: "delete", teamId: team.teamId, revision: 2 });
    assert.notEqual(r.status, 200);
    r = await send(a, { kind: "delete", teamId: team.teamId, revision: 2 });
    assert.equal(r.status, 200);
    assert.equal(
      (await (await status(a, "teams", null, 200)).json()).teams.length,
      0,
    );
    await status(a, "shares", { action: "revoke", id: shared.id }, 200);
    await status(null, "shares/resolve", { token }, 404);
    const shared2 = await (
      await status(
        a,
        "shares",
        {
          action: "create",
          revision: 1,
          privacy,
          review: preview.review,
          expiration: "never",
        },
        201,
      )
    ).json();
    const token2 = new URL(shared2.url).hash.slice(3);
    await status(null, "shares/resolve", { token: token2 }, 200);
    out.ready = true;
    stop();
    await start(db, false);
    await status(a, "teams", null, 503);
    await status(a, "collection", null, 200);
    out.gateDisabled = true;
    stop();
    await start(db, true);
    await status(a, "teams", null, 200);
    out.runtimeRestart = true;
    const blockedWrite = () => ({
      mutationId: randomUUID(),
      revision: 1,
      operation: { kind: "patch", patch: { forms: {}, points: { aldo: 8 } } },
    });
    await control(db, "restore-blocked");
    await status(a, "collection", null, 503);
    await status(a, "collection", blockedWrite(), 503);
    await status(a, "teams", null, 503);
    await status(null, "shares/resolve", { token: token2 }, 404);
    out.restoreBlocked = true;
    await control(db, "disabled");
    await status(a, "collection", null, 200);
    await status(null, "shares/resolve", { token: token2 }, 200);
    await control(db, "fenced");
    await status(a, "collection", null, 503);
    await status(a, "collection", blockedWrite(), 503);
    await status(a, "teams", null, 503);
    await status(null, "shares/resolve", { token: token2 }, 404);
    out.fenced = true;
    return out;
  } finally {
    stop();
  }
}
try {
  const a = await account(),
    b = await account();
  const controlDb = await createDb("v2", false),
    experimental = await createDb("view", true);
  const before = await exercise(controlDb, a, b);
  const after = await exercise(experimental, a, b);
  assert.deepEqual(after, before);
  console.log(
    JSON.stringify({
      runtimeSha: sha.stdout.trim(),
      realDevelopmentAuth: true,
      v2: before,
      experimental: after,
    }),
  );
} finally {
  stop();
  const closed = await Promise.allSettled(handles.map((x) => x.close()));
  let cleanup = false;
  for (const name of names.reverse())
    try {
      await root.db.execute(
        sql`drop database ${sql.identifier(name)} with (force)`,
      );
    } catch {
      cleanup = true;
    }
  for (const a of accounts)
    try {
      await root.db.transaction(async (tx) => {
        const rows = await tx.execute(
          sql`delete from neon_auth."user" where id=${a.id} and name=${a.name} and email=${a.email} returning id`,
        );
        if (rows.rows.length !== 1)
          throw Error("synthetic Auth identity cleanup mismatch");
      });
    } catch {
      cleanup = true;
    }
  await root.close();
  await rm(migrationDir, { recursive: true, force: true });
  if (cleanup || closed.some((x) => x.status === "rejected"))
    throw Error("Synthetic cleanup incomplete; inspect development resources");
}
