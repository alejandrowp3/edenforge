// Real-HTTP rehearsal of the public request page against the real resolver and a real database.
//
//   node --conditions=react-server --env-file=<qa.env> tests/browser/run-strategy-public-rehearsal.ts [port]
//
// Needs a production build (`next build`) and, in the env file, EDENFORGE_TEST_MIGRATION_DATABASE_URL (owner, direct),
// EDENFORGE_TEST_DATABASE_URL (edenforge_runtime, pooled), EDENFORGE_P6_DISPOSABLE_COMPUTE and EDENFORGE_P6_PROJECT.
// It creates ONE disposable database on that compute, migrates it through the whole journal, creates synthetic requests
// through the shipped P3 service, starts two servers it owns (feature on, feature off), drives Chromium against them
// with tests/browser/strategy-public-rehearsal.mjs, and drops the database. Synthetic data only.
//
// Managed Auth is not configured, so nothing here signs in or weakens it: the page renders as a guest and the account
// provider is absent. This is evidence for the resolver and the public states, not for sign-in (see the mocked suite).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../../src/server/db/connection.ts";
import { seedCatalog } from "../../src/server/db/catalog.ts";
import {
  withCollectionSession,
  writeProgress,
  type CollectionTransaction,
} from "../../src/server/db/collection.ts";
import { parseKeyring } from "../../src/server/team-sharing/crypto.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyRequestLink,
} from "../../src/server/strategy-requests/service.ts";
import { readRequestToken } from "../../src/features/strategy-requests/api.ts";

const originalProject = "icy-silence-96249265";
const labProject = "long-union-30560157";
const persistent = ["ep-winter-silence-bbjm78g3", "ep-round-water-bbcg0p0g", "ep-frosty-haze-bbzs6l71"];
const owner = new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank");
const runtimeUrl = new URL(process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
const compute = process.env.EDENFORGE_P6_DISPOSABLE_COMPUTE ?? "";
const project = process.env.EDENFORGE_P6_PROJECT ?? "";
assert.match(owner.hostname, /^ep-[a-z0-9-]+\.c-\d+\.us-east-1\.aws\.neon\.tech$/);
assert.equal(owner.hostname.split(".")[0], compute, "the owner host must be the declared disposable compute");
assert.ok(!persistent.includes(compute), "refusing a persistent EdenForge endpoint");
assert.ok(project && ![originalProject, labProject].includes(project), "refusing the original EdenForge and Lab projects");
assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), owner.hostname);
assert.equal(decodeURIComponent(runtimeUrl.username), "edenforge_runtime");
assert.equal(owner.pathname, "/edenforge_test");

type Db = ReturnType<typeof openDatabase>["db"];
const rows = async (db: Db, statement: ReturnType<typeof sql>) =>
  (await db.execute(statement)).rows as Record<string, unknown>[];

const suffix = randomBytes(5).toString("hex");
const name = "edenforge_p6_" + suffix;
const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
// The server itself must report the declared project and endpoint before anything is created.
const [attest] = await rows(
  root.db,
  sql`select current_setting('neon.project_id', true) project, current_setting('neon.endpoint_id', true) endpoint`,
);
assert.equal(attest.project, project, "the server reports a different project");
assert.equal(attest.endpoint, compute, "the server reports a different endpoint");

const servers: { stop: () => void }[] = [];
let status = 1;
let dbOwner: ReturnType<typeof openDatabase> | undefined;
let dbRuntime: ReturnType<typeof openDatabase> | undefined;
async function freePort(from: number) {
  for (let candidate = from; candidate < from + 200; candidate++) {
    const free = await new Promise<boolean>((done) => {
      const probe = createServer();
      probe.once("error", () => done(false));
      probe.listen(candidate, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (free) return candidate;
  }
  throw new Error("no free port");
}
try {
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  const adminUrl = new URL(owner);
  const playerUrl = new URL(runtimeUrl);
  adminUrl.pathname = playerUrl.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = adminUrl.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = playerUrl.href;
  dbOwner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  dbRuntime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 12);
  const ownerDb = dbOwner.db;
  const runtimeDb = dbRuntime.db;

  await migrate(ownerDb, { migrationsFolder: "drizzle", migrationsSchema: "edenforge_migrations" });
  await seedCatalog(ownerDb);
  const maintain = (statement: ReturnType<typeof sql>) =>
    ownerDb.transaction(async (tx) => {
      await tx.execute(sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`);
      return (await tx.execute(statement)).rows;
    });
  // Activation is the one-way operator step proven in the P2 rehearsal; here it is a fixture.
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation, strategy_activation_release=${"a".repeat(40)} where singleton`,
  );
  const [control] = await rows(ownerDb, sql`select generation from edenforge.cloud_team_control_backing`);
  const generation = String(control.generation);

  const keys = { 1: randomBytes(32).toString("base64url"), 2: randomBytes(32).toString("base64url") };
  const keyring = JSON.stringify({ current: 2, keys });
  const ring = parseKeyring(keyring);
  const origin = "https://edenforge.example";
  const as = <T,>(account: string, work: (tx: CollectionTransaction) => Promise<T>) =>
    withCollectionSession(async () => ({ user: { id: account } }), (tx) => work(tx), runtimeDb);

  const commandId = () => {
    const stamp = Date.now().toString(16).padStart(12, "0");
    return stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15);
  };
  const requester = "p6-requester-" + suffix;
  const formRows = (await rows(ownerDb, sql`select id, identity_id from edenforge.character_forms order by id limit 60`)).map((r) => ({
    id: String(r.id),
    identity: String(r.identity_id),
  }));
  assert.ok(formRows.length >= 40);
  await as(requester, (tx) =>
    writeProgress(tx, requester, {
      forms: Object.fromEntries(
        formRows.slice(0, 40).map((f, i) => [f.id, { owned: true, stellar: i % 3 === 0, rarity: 2 + (i % 4) }]),
      ),
      points: Object.fromEntries(formRows.slice(0, 40).map((f, i) => [f.identity, (i * 7) % 200])),
    }),
  );

    async function create(title: string, extra: { videos?: unknown[]; constraints?: string[]; disclosure?: { stellar: boolean; rarity: boolean; points: boolean } } = {}) {
    const id = commandId();
    const preview = await as(requester, (tx) =>
      previewStrategySnapshot(tx, requester, {
        kind: "create",
        requestId: id,
        source: "cloud",
        disclosure: extra.disclosure ?? { stellar: true, rarity: true, points: false },
        expiresInDays: 30,
      }, ring),
    );
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "create",
          requestId: id,
          metadata: {
            title,
            description: "Synthetic request for the P6 real-HTTP rehearsal.\n\nNo healer, two enrages.",
            constraints: extra.constraints ?? ["No healer in the formation", "Under 25 turns"],
            videos: (extra.videos as never) ?? [],
          },
          disclosure: preview.disclosure,
          snapshot: preview.snapshot,
          expiresAt: preview.expiresAt,
          review: preview.review,
          linkNamespace: randomUUID(),
        },
      }, ring),
    );
    const link = await as(requester, (tx) => strategyRequestLink(tx, requester, id, origin, ring));
    return { id, token: readRequestToken(new URL(link.url).hash)!, forms: preview.snapshot.forms.length };
  }
  const command = (id: string, operation: Record<string, unknown>) =>
    as(requester, (tx) =>
      runStrategyCommand(tx, requester, { generation, commandId: commandId(), operation: { requestId: id, ...operation } as never }, ring),
    );

  const open = await create("Beat the Corrupted Guardian without healing", {
    videos: [{ id: "dQw4w9WgXcQ", start: 75, note: "How the first phase should look" }, { id: "9bZkp7q19f0" }],
  });
  const closed = await create("A request its author closed");
  await command(closed.id, { kind: "close", expectedRevision: 1 });
  const expired = await create("A request that reached its end date");
  await ownerDb.transaction(async (tx) => {
    await tx.execute(sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`);
    await tx.execute(sql`set local edenforge.restore_v3 = 'on'`);
    await tx.execute(sql`update edenforge.cloud_team_control set state='restore-blocked'`);
    await tx.execute(sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 day' where id=${expired.id}::uuid`);
    await tx.execute(sql`update edenforge.cloud_team_control set state='ready'`);
  });
  const replaced = await create("A request whose link was replaced");
  await command(replaced.id, { kind: "replace", expectedRevision: 1, expectedLinkGeneration: 1 });
  const fresh = readRequestToken(
    new URL((await as(requester, (tx) => strategyRequestLink(tx, requester, replaced.id, origin, ring))).url).hash,
  )!;
  const deleted = await create("A request that was deleted");
  await command(deleted.id, { kind: "delete", expectedRevision: 1 });
  const hidden = await create("Nothing disclosed", { disclosure: { stellar: false, rarity: false, points: false } });

  const fixtures = {
    open: { token: open.token, forms: open.forms, title: "Beat the Corrupted Guardian without healing" },
    closed: { token: closed.token, title: "A request its author closed" },
    expired: { token: expired.token, title: "A request that reached its end date" },
    replacedOld: { token: replaced.token },
    replacedNew: { token: fresh, title: "A request whose link was replaced" },
    deleted: { token: deleted.token },
    hidden: { token: hidden.token, forms: hidden.forms },
    unknown: { token: randomBytes(24).toString("base64url") },
  };
  const dir = join(tmpdir(), "edenforge-p6-rehearsal-" + suffix);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "fixtures.json"), JSON.stringify(fixtures));

  // Two servers this process owns: the feature on, and the feature off (the installation-wide refusal).
  const serverEnv = {
    ...process.env,
    EDENFORGE_DATABASE_URL: playerUrl.href,
    EDENFORGE_TEAM_SHARE_KEYRING: keyring,
    NEXT_TELEMETRY_DISABLED: "1",
  } as NodeJS.ProcessEnv;
  delete serverEnv.EDENFORGE_TEST_MIGRATION_DATABASE_URL;
  delete serverEnv.EDENFORGE_TEST_DATABASE_URL;
  const start = (port: number, extra: Record<string, string>) => {
    const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
      stdio: "ignore",
      env: { ...serverEnv, ...extra },
    });
    servers.push({
      stop: () => {
        if (child.pid && process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        else child.kill();
      },
    });
  };
  const onPort = await freePort(Number(process.argv[2] ?? 3481));
  const offPort = await freePort(onPort + 1);
  start(onPort, { EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT: "1" });
  start(offPort, {});
  for (const port of [onPort, offPort]) {
    let ready = false;
    for (let i = 0; i < 90 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      ready = await fetch(`http://127.0.0.1:${port}/r`).then((r) => r.status === 200, () => false);
    }
    assert.ok(ready, `server on ${port} did not start (is there a production build?)`);
  }
  const run = spawnSync(
    process.execPath,
    ["tests/browser/strategy-public-rehearsal.mjs", `http://127.0.0.1:${onPort}`, `http://127.0.0.1:${offPort}`, join(dir, "fixtures.json")],
    { stdio: "inherit" },
  );
  status = run.status ?? 1;
} finally {
  for (const server of servers) server.stop();
  await Promise.allSettled([dbOwner?.close(), dbRuntime?.close()]);
  await new Promise((r) => setTimeout(r, 1500));
  await root.db.execute(sql`select pg_terminate_backend(pid, 5000) from pg_stat_activity where datname = ${name}`).catch(() => undefined);
  await root.db.execute(sql`drop database if exists ${sql.identifier(name)}`).catch((e) => console.log("drop failed", String(e).slice(0, 100)));
  const [left] = await rows(root.db, sql`select count(*)::int n from pg_database where datname = ${name}`).catch(() => [{ n: "?" }]);
  console.log(`disposable database dropped: ${left.n === 0}`);
  await root.close();
}
process.exit(status);
