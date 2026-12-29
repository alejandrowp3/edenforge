import assert from "node:assert/strict";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  writeProgress,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { strategyBackupTables } from "../src/server/db/strategy-recovery-data.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  deriveRequestToken,
  requestReview,
  requestTokenDigest,
} from "../src/server/strategy-requests/crypto.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyCode,
  strategyOverview,
  strategyRequestDetail,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { runContributorCommand } from "../src/server/strategy-requests/contributor.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import type { PublicTeam } from "../src/features/team-sharing/projection.ts";

type Db = ReturnType<typeof openDatabase>["db"];

/**
 * The code the client is actually shown, through the shipped mapping, so the
 * evidence is about the response rather than about an internal message.
 */
function failureCode(error: unknown): string {
  const mapped = strategyCode(error);
  if (mapped) return mapped[0];
  if (error instanceof Error)
    return error.cause ? failureCode(error.cause) : error.message;
  return String(error);
}
async function refuses(work: Promise<unknown>, code: string) {
  const outcome = await work.then(
    () => "(it succeeded)",
    (error: unknown) => failureCode(error),
  );
  assert.equal(outcome, code);
}

const origin = "https://edenforge.example";
const key = () => randomBytes(32).toString("base64url");
const keys = { 1: key(), 2: key(), 3: key() };
/** The keyring requests are made under. */
const ring = parseKeyring(
  JSON.stringify({ current: 2, keys: { 1: keys[1], 2: keys[2] } }),
);
/** The same ring after a rotation: version 2 still present, 3 current. */
const rotated = parseKeyring(JSON.stringify({ current: 3, keys }));
/** A ring the requests' own version has left entirely. */
const withoutOriginal = parseKeyring(
  JSON.stringify({ current: 3, keys: { 3: keys[3] } }),
);

/** A UUIDv7 whose time component is `offsetMs` from now. */
function commandId(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const commandTime = (id: string) =>
  Number.parseInt(id.slice(0, 13).replace("-", ""), 16);
const requestId = () => commandId();
const metadata = {
  title: "Synthetic P3 request",
  description: "Synthetic description for the P3 correction rehearsal.",
  constraints: ["No healers"],
};

test("P3 requester corrections on a disposable Neon Development database", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  // Before anything is provisioned: the authorized EdenForge-QA project, the
  // server's own attestation and this harness's disposable marker. See
  // scripts/disposable-qa/guard.ts.
  await verifyDisposableQaTarget(process.env, "strategy-p3");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");
  assert.equal(runtimeUrl.pathname, ownerUrl.pathname);

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_p3_" + suffix;
  const run = async (db: Db, statement: ReturnType<typeof sql>) => {
    try {
      return (await db.execute(statement)).rows;
    } catch (error) {
      throw new Error(failureCode(error), { cause: error });
    }
  };
  await run(root.db, sql`create database ${sql.identifier(name)}`);
  const admin = new URL(ownerUrl);
  const player = new URL(runtimeUrl);
  admin.pathname = player.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 24);

  // One development server for the whole rehearsal, reading the same database
  // as it is migrated and changed underneath, so every HTTP answer below is the
  // real route over the real schema of that moment.
  // A port of this rehearsal's own: other sessions on this machine have their
  // own development servers, and none of them are disturbed.
  const port = await (async () => {
    for (
      let candidate = 3400 + Math.floor(Math.random() * 400);
      ;
      candidate++
    ) {
      const free = await new Promise<boolean>((done) => {
        const probe = createServer();
        probe.once("error", () => done(false));
        probe.listen(candidate, "127.0.0.1", () =>
          probe.close(() => done(true)),
        );
      });
      if (free) return candidate;
    }
  })();
  const app = `http://127.0.0.1:${port}`;
  const logPath = join(tmpdir(), `edenforge-p3-${suffix}.log`);
  const logFile = openSync(logPath, "a");
  const server = spawn(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      stdio: ["ignore", logFile, logFile],
      shell: process.platform === "win32",
      env: {
        ...process.env,
        EDENFORGE_DATABASE_URL: player.href,
        EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT: "1",
        EDENFORGE_TEAM_SHARE_KEYRING: JSON.stringify({ current: 2, keys }),
        NEXT_TELEMETRY_DISABLED: "1",
      } as NodeJS.ProcessEnv,
    },
  );
  t.after(async () => {
    if (process.platform === "win32" && server.pid)
      spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    else server.kill();
    if (server.exitCode === null)
      await new Promise((done) => server.once("exit", done));
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
    await Promise.all([owner.close(), runtime.close()]);
    await run(
      root.db,
      sql`select pg_terminate_backend(pid,5000) from pg_stat_activity
        where datname like ${name + "%"}`,
    ).catch(() => []);
    for (const database of [name + "_clone", name])
      await run(
        root.db,
        sql`drop database if exists ${sql.identifier(database)}`,
      );
    await root.close();
  });

  const resolveHttp = async (token: string) => {
    const response = await fetch(app + "/api/strategy-requests/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: app },
      body: JSON.stringify({ token }),
    });
    const text = await response.text();
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        `the resolver answered ${response.status} with ${text.slice(0, 120)} // server log: ${readFileSync(logPath, "utf8").slice(-600)}`,
      );
    }
    return {
      status: response.status,
      body,
      privacy: {
        store: response.headers.get("Cache-Control"),
        referrer: response.headers.get("Referrer-Policy"),
        robots: response.headers.get("X-Robots-Tag"),
      },
    };
  };
  const privacy = {
    store: "private, no-store",
    referrer: "no-referrer",
    robots: "noindex, nofollow",
  };
  const unavailableInstallation = { error: "strategy-requests-unavailable" };
  const unavailableLink = { error: "request-unavailable" };
  const syntheticToken = () => randomBytes(24).toString("base64url");

  // Wait for the server, which at this point serves an empty database.
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      const probe = await resolveHttp(syntheticToken());
      if (probe.status === 503 || probe.status === 404) break;
    } catch {
      await new Promise((done) => setTimeout(done, 500));
    }
  }

  /** Migrate only as far as one journal entry, to rehearse a real schema. */
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  async function migrateTo(last: number) {
    const folder = join(tmpdir(), `edenforge-p3-${suffix}-${last}`);
    mkdirSync(join(folder, "meta"), { recursive: true });
    const entries = journal.entries.filter((entry) => entry.idx <= last);
    writeFileSync(
      join(folder, "meta", "_journal.json"),
      JSON.stringify({ ...journal, entries }),
    );
    for (const entry of entries)
      copyFileSync(
        join("drizzle", entry.tag + ".sql"),
        join(folder, entry.tag + ".sql"),
      );
    await migrate(owner.db, {
      migrationsFolder: folder,
      migrationsSchema: "edenforge_migrations",
    });
  }

  /** A control-row write, which only the capability-4 maintenance tools may make. */
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });

  /** The transaction every protected call runs in, as the route's wrapper builds it. */
  const as = <T>(
    account: string,
    work: (tx: CollectionTransaction) => Promise<T>,
  ) =>
    withCollectionSession(
      async () => ({ user: { id: account } }),
      (tx) => work(tx),
      runtime.db,
    );

  const requester = "p3-requester-" + suffix;
  const other = "p3-other-" + suffix;
  const contributor = "p3-contributor-" + suffix;
  const budgetAccount = "p3-budget-" + suffix;

  // ======================================================= a real S3 schema
  // Everything before the Strategy Requests foundation: capability 3, with no
  // strategy tables, functions or activation column in the database at all.
  await migrateTo(12);
  await seedCatalog(owner.db);
  const [s3] = await run(
    owner.db,
    sql`select schema_capability, recovery_capability,
      to_regclass('edenforge.strategy_requests') is null as no_tables,
      to_regprocedure('edenforge.resolve_strategy_request(text)') is null as no_resolver
    from edenforge.cloud_team_control_backing`,
  );
  assert.deepEqual(s3, {
    schema_capability: 3,
    recovery_capability: 3,
    no_tables: true,
    no_resolver: true,
  });
  await refuses(
    as(requester, (tx) => strategyOverview(tx, requester)),
    "strategy-requests-unavailable",
  );
  await refuses(
    as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "create",
          requestId: requestId(),
          source: "cloud",
          disclosure: { stellar: true, rarity: true, points: true },
          expiresInDays: 7,
        },
        ring,
      ),
    ),
    "strategy-requests-unavailable",
  );
  await refuses(
    as(requester, (tx) => resolveStrategyRequest(tx, syntheticToken())),
    "strategy-requests-unavailable",
  );
  const s3Http = await resolveHttp(syntheticToken());
  assert.equal(s3Http.status, 503);
  assert.deepEqual(s3Http.body, unavailableInstallation);
  assert.deepEqual(s3Http.privacy, privacy);
  for (const path of [
    "/api/strategy-requests",
    "/api/strategy-requests/" + randomUUID(),
  ]) {
    const response = await fetch(app + path, { headers: { Origin: app } });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "session-expired" });
    assert.equal(response.headers.get("Cache-Control"), privacy.store);
  }
  t.diagnostic(
    "F30-3: on a real capability-3 schema every requester call and the public resolver fail closed with their stable codes, with no undefined column or missing function",
  );

  // ================================================ capability 4, unactivated
  await migrateTo(13);
  await refuses(
    as(requester, (tx) => strategyOverview(tx, requester)),
    "strategy-requests-unavailable",
  );
  const beforeActivation = await resolveHttp(syntheticToken());
  assert.equal(beforeActivation.status, 503);
  assert.deepEqual(beforeActivation.body, unavailableInstallation);

  // Activation is the one-way operator step proven in the P2 rehearsal; here it
  // is a fixture, so the service can be exercised on an activated installation.
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"a".repeat(40)} where singleton`,
  );
  const [control] = await run(
    owner.db,
    sql`select generation from edenforge.cloud_team_control_backing`,
  );
  const generation = String(control.generation);

  // ------------------------------- the command function as 0013 shipped it
  // The P2 contract still holds before 0014 touches it: receipts replay, a
  // different input under one identity conflicts, the recovery generation is
  // enforced, and there is no delete.
  const legacy = requestId();
  const legacyCommand = {
    generation,
    commandId: commandId(),
    kind: "create",
    input: {
      title: "Before 0014",
      description: "Created against the function 0013 shipped.",
      constraints: [],
      videos: [],
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      keyVersion: 2,
      linkNamespace: randomUUID(),
      tokenDigest: requestTokenDigest(syntheticToken()),
      snapshot: {
        version: 1,
        disclosure: { stellar: false, rarity: false, points: false },
        forms: [],
      },
    } as Record<string, unknown>,
  };
  const callCommand = (
    account: string,
    command: typeof legacyCommand,
    expectedRevision: number | null = null,
  ) =>
    as(account, async (tx) => {
      const rows = (
        await tx.execute(
          sql`select edenforge.strategy_request_command(${command.generation}::uuid,
            ${command.commandId}::uuid, ${command.kind}, ${legacy}::uuid,
            ${expectedRevision}::integer, ${JSON.stringify(command.input)}::jsonb) as result`,
        )
      ).rows;
      return rows[0].result as Record<string, unknown>;
    }).catch((error: unknown) => {
      throw new Error(failureCode(error), { cause: error });
    });
  const legacyResult = await callCommand(requester, legacyCommand);
  assert.equal(legacyResult.revision, 1);
  assert.deepEqual(await callCommand(requester, legacyCommand), legacyResult);
  await refuses(
    callCommand(requester, {
      ...legacyCommand,
      input: { ...legacyCommand.input, title: "Different" },
    }),
    "command-conflict",
  );
  await refuses(
    callCommand(requester, {
      ...legacyCommand,
      commandId: commandId(),
      generation: randomUUID(),
    }),
    "stale-generation",
  );
  await refuses(
    callCommand(
      requester,
      { ...legacyCommand, commandId: commandId(), kind: "delete", input: {} },
      1,
    ),
    "invalid-input",
  );
  t.diagnostic(
    "0014 regression: at 0013 receipts replay, a changed input conflicts, the recovery generation is enforced, and delete does not exist",
  );

  // ===================================================== 0013 to 0014
  await migrateTo(14);
  const [upgraded] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${legacy}::uuid) as kept,
      (select count(*)::int from edenforge.strategy_commands
        where command_id=${legacyCommand.commandId}::uuid) as receipts`,
  );
  assert.deepEqual(upgraded, { kept: 1, receipts: 1 });
  // The same identity still replays its original result across the migration,
  // and a changed input under it still conflicts.
  assert.deepEqual(await callCommand(requester, legacyCommand), legacyResult);
  await refuses(
    callCommand(requester, {
      ...legacyCommand,
      input: { ...legacyCommand.input, title: "Different" },
    }),
    "command-conflict",
  );
  // Delete exists now, and its tombstone is written with the removal.
  const removed = await callCommand(
    requester,
    { ...legacyCommand, commandId: commandId(), kind: "delete", input: {} },
    1,
  );
  assert.equal(removed.deleted, true);
  const [tombstoned] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${legacy}::uuid) as rows,
      (select count(*)::int from edenforge.strategy_request_deletions
        where request_digest=encode(sha256(convert_to(${legacy},'UTF8')),'hex')) as tombstones`,
  );
  assert.deepEqual(tombstoned, { rows: 0, tombstones: 1 });
  // Recovery carries deleted identities. The tombstone table is part of the
  // backup set, and carrying exactly what a backup holds into a fresh,
  // separately migrated installation still spends the identity there.
  assert.ok(
    (strategyBackupTables as readonly string[]).includes(
      "strategy_request_deletions",
    ),
  );
  const cloneName = name + "_clone";
  await run(root.db, sql`create database ${sql.identifier(cloneName)}`);
  const cloneAdmin = new URL(admin);
  const clonePlayer = new URL(player);
  cloneAdmin.pathname = clonePlayer.pathname = "/" + cloneName;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = cloneAdmin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = clonePlayer.href;
  const cloneOwner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const cloneRuntime = openDatabase("EDENFORGE_TEST_DATABASE_URL");
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  await migrateTo(14);
  await migrate(cloneOwner.db, {
    migrationsFolder: join(tmpdir(), `edenforge-p3-${suffix}-14`),
    migrationsSchema: "edenforge_migrations",
  });
  const [dumped] = await run(
    owner.db,
    sql`select coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) as rows
      from edenforge.strategy_request_deletions d`,
  );
  await cloneOwner.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
    );
    await tx.execute(
      sql`insert into edenforge.strategy_request_deletions
      select * from jsonb_populate_recordset(null::edenforge.strategy_request_deletions,
        ${JSON.stringify(dumped.rows)}::jsonb)`,
    );
  });
  await cloneOwner.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
    );
    await tx.execute(
      sql`update edenforge.cloud_team_control_backing
        set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
          strategy_activation_generation=generation,
          strategy_activation_release=${"b".repeat(40)} where singleton`,
    );
  });
  const [cloneControl] = await run(
    cloneOwner.db,
    sql`select generation from edenforge.cloud_team_control_backing`,
  );
  const restoredIdentity = await withCollectionSession(
    async () => ({ user: { id: requester } }),
    async (tx) =>
      (
        await tx.execute(
          sql`select edenforge.strategy_request_command(${String(cloneControl.generation)}::uuid,
            ${commandId()}::uuid, 'create', ${legacy}::uuid, null::integer,
            ${JSON.stringify(legacyCommand.input)}::jsonb) as result`,
        )
      ).rows[0].result,
    cloneRuntime.db,
  ).then(
    () => "(it succeeded)",
    (error: unknown) => failureCode(error),
  );
  assert.equal(restoredIdentity, "request-exists");
  await Promise.all([cloneOwner.close(), cloneRuntime.close()]);
  t.diagnostic(
    "0014 regression: migrating 0013 to 0014 keeps existing requests and receipts, preserves replay and conflict, adds delete with its tombstone, and a deleted identity carried into a freshly migrated installation, exactly as the recovery backup set holds it, is still spent there",
  );

  // A restore-blocked installation refuses as an unactivated one does. Fencing
  // is one-way, so it is proven at the end of this suite.
  await maintain(
    sql`update edenforge.cloud_team_control set state='restore-blocked'`,
  );
  await refuses(
    as(requester, (tx) => strategyOverview(tx, requester)),
    "strategy-requests-unavailable",
  );
  const blockedHttp = await resolveHttp(syntheticToken());
  assert.equal(blockedHttp.status, 503);
  assert.deepEqual(blockedHttp.body, unavailableInstallation);
  await maintain(sql`update edenforge.cloud_team_control set state='ready'`);
  t.diagnostic(
    "F30-3: capability 3, an unactivated capability 4 and a restore-blocked installation all refuse identically, over the service and over HTTP",
  );

  // The service from here on is the shipped one, on the schema it ships with.
  await migrateTo(17);

  // ============================================== snapshots and disclosure
  const forms = (
    await run(
      owner.db,
      sql`select id, identity_id from edenforge.character_forms order by id limit 4`,
    )
  ).map((row) => ({ id: String(row.id), identity: String(row.identity_id) }));
  assert.equal(forms.length, 4);
  await as(requester, (tx) =>
    writeProgress(tx, requester, {
      forms: {
        [forms[0].id]: { owned: true, stellar: true, rarity: 5 },
        [forms[1].id]: { owned: true, stellar: false, rarity: 3 },
        // Not owned, so it can never reach a snapshot in any disclosure.
        [forms[2].id]: { owned: false },
      },
      points: { [forms[0].identity]: 120 },
    }),
  );

  const first = requestId();
  const empty = { assignment: null };
  const currentTeam: PublicTeam = {
    version: 1,
    name: "Synthetic team",
    // A character the owner did not record as owned still belongs to their team.
    slots: [
      { assignment: { formId: forms[2].id, notes: "Synthetic note" } },
      empty,
      empty,
      empty,
      empty,
      empty,
    ],
    sidekicks: { main: null, sub: null },
  };
  const preview = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "create",
        requestId: first,
        source: "cloud",
        disclosure: { stellar: true, rarity: false, points: true },
        expiresInDays: 30,
        team: currentTeam,
        characters: "owned",
      },
      ring,
    ),
  );
  assert.equal(preview.generation, generation);
  assert.deepEqual(
    preview.snapshot.forms.map((form) => form.formId).sort(),
    [forms[0].id, forms[1].id].sort(),
  );
  const previewed = preview.snapshot.forms.find(
    (form) => form.formId === forms[0].id,
  )!;
  assert.equal(previewed.awakened, true);
  assert.equal(previewed.rarity, null);
  assert.equal(previewed.points, 120);
  assert.equal(preview.snapshotVersion, 1);
  assert.equal(preview.sourceRevision, 0);

  // The owner's collection changes after the review. Confirmation still commits
  // exactly what was reviewed: nothing republishes the current collection.
  await as(requester, (tx) =>
    writeProgress(tx, requester, {
      forms: { [forms[3].id]: { owned: true, stellar: true, rarity: 4 } },
      points: {},
    }),
  );
  const namespace = randomUUID();
  const createCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "create" as const,
      requestId: first,
      metadata,
      disclosure: preview.disclosure,
      snapshot: preview.snapshot,
      expiresAt: preview.expiresAt,
      review: preview.review,
      linkNamespace: namespace,
    },
  };
  const created = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, createCommand, ring),
  );
  assert.equal(created.requestId, first);
  assert.equal(created.revision, 1);
  assert.equal(created.snapshotVersion, 1);
  // F30-2: a command result carries identifiers and revisions, never a link.
  assert.deepEqual(Object.keys(created).sort(), [
    "commandId",
    "deleted",
    "generation",
    "linkGeneration",
    "requestId",
    "revision",
    "snapshotVersion",
  ]);
  const link = await as(requester, (tx) =>
    strategyRequestLink(tx, requester, first, origin, ring),
  );
  const firstToken = readRequestToken(new URL(link.url).hash)!;
  const detail = await as(requester, (tx) =>
    strategyRequestDetail(tx, requester, first, ring),
  );
  assert.deepEqual(
    detail.snapshot.forms.map((form) => form.formId).sort(),
    [forms[0].id, forms[1].id].sort(),
  );
  assert.equal(detail.status, "open");
  assert.equal(detail.keyVersionAvailable, true);
  assert.deepEqual(detail.snapshot.team, currentTeam);
  assert.equal(detail.snapshot.characters, "owned");
  // Whoever says nothing about it takes teams from people without an account.
  assert.equal(detail.acceptGuests, true);

  // F30-4: a review is bound to its owner, its request, its version, its
  // contents and the recovery generation that produced it.
  const foreign = randomUUID();
  for (const operation of [
    {
      label: "a tampered snapshot",
      snapshot: {
        ...preview.snapshot,
        forms: preview.snapshot.forms.slice(0, 1),
      },
      review: preview.review,
    },
    {
      label: "another request",
      snapshot: preview.snapshot,
      review: preview.review,
    },
    {
      label: "an edited review",
      snapshot: preview.snapshot,
      review: "1." + "b".repeat(64),
    },
    {
      label: "a preview signed before a restoration",
      snapshot: preview.snapshot,
      review: requestReview(
        ring,
        foreign,
        requester,
        first,
        1,
        preview.disclosure,
        preview.snapshot,
        preview.expiresAt,
      ),
    },
  ]) {
    assert.ok(operation.label.length > 0);
    await refuses(
      as(requester, (tx) =>
        runStrategyCommand(
          tx,
          requester,
          {
            generation,
            commandId: commandId(),
            operation: {
              ...createCommand.operation,
              requestId: requestId(),
              snapshot: operation.snapshot,
              review: operation.review,
              linkNamespace: randomUUID(),
            },
          },
          ring,
        ),
      ),
      "stale-review",
    );
  }
  // Another account cannot confirm a review issued to this one.
  await refuses(
    as(other, (tx) =>
      runStrategyCommand(
        tx,
        other,
        {
          generation,
          commandId: commandId(),
          operation: {
            ...createCommand.operation,
            requestId: requestId(),
            linkNamespace: randomUUID(),
          },
        },
        ring,
      ),
    ),
    "stale-review",
  );
  t.diagnostic(
    "F30-4: only owned forms leave the collection, undisclosed values stay unknown, and a tampered, cross-request, cross-account or pre-restoration review is refused even when the client supplies the current generation",
  );

  // ----------------------------------------------- refresh, narrowing, widening
  const refreshPreview = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "refresh",
        requestId: first,
        source: "cloud",
        disclosure: { stellar: false, rarity: false, points: false },
        expectedSnapshotVersion: 1,
      },
      ring,
    ),
  );
  assert.equal(refreshPreview.snapshotVersion, 2);
  assert.ok(
    refreshPreview.snapshot.forms.every(
      (form) =>
        form.awakened === null && form.rarity === null && form.points === null,
    ),
  );
  assert.equal(refreshPreview.snapshot.forms.length, 3);
  // Refreshing the collection says nothing about the team, so it stays.
  assert.deepEqual(refreshPreview.snapshot.team, currentTeam);
  assert.equal(refreshPreview.snapshot.characters, "owned");
  const refreshed = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "refresh",
          requestId: first,
          expectedRevision: 1,
          expectedSnapshotVersion: 1,
          disclosure: refreshPreview.disclosure,
          snapshot: refreshPreview.snapshot,
          expiresAt: refreshPreview.expiresAt,
          review: refreshPreview.review,
        },
      },
      ring,
    ),
  );
  assert.equal(refreshed.snapshotVersion, 2);
  assert.equal(refreshed.revision, 2);
  await refuses(
    as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "refresh",
          requestId: first,
          source: "cloud",
          disclosure: { stellar: true, rarity: true, points: true },
          expectedSnapshotVersion: 1,
        },
        ring,
      ),
    ),
    "snapshot-stale",
  );
  const widened = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "refresh",
        requestId: first,
        source: "cloud",
        disclosure: { stellar: true, rarity: true, points: true },
        expectedSnapshotVersion: 2,
        team: null,
        characters: "any",
      },
      ring,
    ),
  );
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "refresh",
          requestId: first,
          expectedRevision: 2,
          expectedSnapshotVersion: 2,
          disclosure: widened.disclosure,
          snapshot: widened.snapshot,
          expiresAt: widened.expiresAt,
          review: widened.review,
        },
      },
      ring,
    ),
  );
  const afterRefresh = await as(requester, (tx) =>
    strategyRequestDetail(tx, requester, first, ring),
  );
  assert.equal(afterRefresh.snapshotVersion, 3);
  assert.equal("team" in afterRefresh.snapshot, false);
  assert.equal(afterRefresh.snapshot.characters, "any");
  assert.deepEqual(
    afterRefresh.snapshotHistory.map((entry) => entry.version),
    [1, 2],
  );
  for (const entry of afterRefresh.snapshotHistory)
    assert.deepEqual(Object.keys(entry).sort(), [
      "at",
      "disclosure",
      "forms",
      "version",
    ]);
  assert.deepEqual(afterRefresh.snapshotHistory[1].disclosure, {
    stellar: false,
    rarity: false,
    points: false,
  });
  t.diagnostic(
    "B: refresh narrows and widens disclosure explicitly, a stale preview is refused, and history keeps metadata only",
  );

  // ------------------------------------------------- guest-published snapshots
  const guestRequest = requestId();
  const guestPreview = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "create",
        requestId: guestRequest,
        source: "guest-published",
        disclosure: { stellar: true, rarity: true, points: false },
        expiresInDays: 7,
        collection: {
          forms: {
            [forms[2].id]: { owned: true, stellar: false, rarity: 2 },
            [forms[3].id]: { owned: false, stellar: true },
          },
          points: { [forms[2].identity]: 44 },
        },
      },
      ring,
    ),
  );
  assert.deepEqual(
    guestPreview.snapshot.forms.map((form) => form.formId),
    [forms[2].id],
  );
  assert.equal(guestPreview.snapshot.forms[0].rarity, 2);
  assert.equal(guestPreview.snapshot.forms[0].points, null);
  assert.equal(guestPreview.sourceRevision, null);
  await refuses(
    as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "create",
          requestId: requestId(),
          source: "guest-published",
          disclosure: { stellar: true, rarity: true, points: true },
          expiresInDays: 7,
          collection: { forms: { "not a form": { owned: "yes" } } },
        },
        ring,
      ),
    ),
    "invalid-input",
  );
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "create",
          requestId: guestRequest,
          metadata: { title: "Guest source", description: "From a guest." },
          disclosure: guestPreview.disclosure,
          snapshot: guestPreview.snapshot,
          expiresAt: guestPreview.expiresAt,
          review: guestPreview.review,
          linkNamespace: randomUUID(),
        },
      },
      ring,
    ),
  );
  const guestToken = readRequestToken(
    new URL(
      (
        await as(requester, (tx) =>
          strategyRequestLink(tx, requester, guestRequest, origin, ring),
        )
      ).url,
    ).hash,
  )!;
  t.diagnostic(
    "B: a published guest collection is projected under the same rules, and an invalid one is refused",
  );

  // ============================================ F30-2: replay independence
  // Twenty identical commands, with every attempt accounted for.
  const raceId = requestId();
  const racePreview = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "create",
        requestId: raceId,
        source: "cloud",
        disclosure: { stellar: true, rarity: true, points: true },
        expiresInDays: 7,
      },
      ring,
    ),
  );
  const raceCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "create" as const,
      requestId: raceId,
      metadata: { title: "Concurrent", description: "One write only." },
      disclosure: racePreview.disclosure,
      snapshot: racePreview.snapshot,
      expiresAt: racePreview.expiresAt,
      review: racePreview.review,
      linkNamespace: randomUUID(),
    },
  };
  const attempts = 20;
  const racers = await Promise.all(
    Array.from({ length: attempts }, () =>
      as(requester, (tx) =>
        runStrategyCommand(tx, requester, raceCommand, ring),
      ).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, code: failureCode(error) }),
      ),
    ),
  );
  const settled = racers.flatMap((entry) => (entry.ok ? [entry.value] : []));
  // Every attempt is accounted for: all of them settled, on one result.
  assert.deepEqual(
    racers.flatMap((entry) => (entry.ok ? [] : [entry.code])),
    [],
  );
  assert.equal(settled.length, attempts);
  for (const value of settled) assert.deepEqual(value, settled[0]);
  const [counted] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${raceId}::uuid) as rows,
      (select count(*)::int from edenforge.strategy_commands
        where command_id=${raceCommand.commandId}::uuid) as receipts,
      (select coalesce(sum(count),0)::int from edenforge.strategy_write_budget
        where owner_id=${requester} and kind='request') as charged`,
  );
  assert.equal(counted.rows, 1);
  assert.equal(counted.receipts, 1);
  // Seven confirmed writes so far for this owner, counting the two the 0014
  // regression made, and each charged exactly once.
  assert.equal(counted.charged, 7);

  // The original result survives later mutations and a changed input conflicts.
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "edit",
          requestId: raceId,
          expectedRevision: 1,
          metadata: { title: "Edited", description: "Changed after the fact." },
        },
      },
      ring,
    ),
  );
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, raceCommand, ring),
    ),
    settled[0],
  );
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          ...raceCommand,
          operation: {
            ...raceCommand.operation,
            metadata: { title: "Different", description: "Different input." },
          },
        },
        ring,
      ),
    ),
    "command-conflict",
  );

  // A create replays identically after a rotation, and after its own key
  // version has left the keyring: neither is client input.
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, raceCommand, rotated),
    ),
    settled[0],
  );
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, raceCommand, withoutOriginal),
    ),
    settled[0],
  );
  // The stored link is still the original one: no replay resent a new token.
  const [stored] = await run(
    owner.db,
    sql`select key_version, token_digest from edenforge.strategy_requests
      where id=${raceId}::uuid`,
  );
  assert.equal(stored.key_version, 2);
  assert.equal(
    stored.token_digest,
    requestTokenDigest(
      deriveRequestToken(
        ring,
        2,
        requester,
        raceId,
        1,
        raceCommand.operation.linkNamespace,
      ),
    ),
  );
  t.diagnostic(
    "F30-2: twenty identical commands all settle on one result with one write, one receipt and one quota unit, and a create replays unchanged after a rotation and after losing its own key version",
  );

  // The daily write budget is proven on its own account below; this one has
  // spent its ten writes, so the rehearsal moves it to the next day.
  await maintain(
    sql`delete from edenforge.strategy_write_budget where owner_id=${requester}`,
  );

  // ------------------------------------------------- expiry and identity
  // F30-1: an expiry chosen in days is derived from the command's own identity,
  // so a delayed retry fingerprints identically instead of conflicting.
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: { kind: "close", requestId: raceId, expectedRevision: 2 },
      },
      ring,
    ),
  );
  const reopenCommand = {
    generation,
    commandId: commandId(-2 * 60 * 60 * 1000),
    operation: {
      kind: "reopen" as const,
      requestId: raceId,
      expectedRevision: 3,
      expiresInDays: 30 as const,
    },
  };
  const reopened = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, reopenCommand, ring),
  );
  const [reopenRow] = await run(
    owner.db,
    sql`select expires_at from edenforge.strategy_requests where id=${raceId}::uuid`,
  );
  // Derived from the command's own timestamp, two hours ago, not from now.
  assert.equal(
    new Date(String(reopenRow.expires_at)).getTime(),
    commandTime(reopenCommand.commandId) + 30 * 86_400_000,
  );
  // A delayed identical retry replays rather than conflicting.
  await new Promise((done) => setTimeout(done, 1200));
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, reopenCommand, ring),
    ),
    reopened,
  );
  const extendCommand = {
    generation,
    commandId: commandId(-60 * 60 * 1000),
    operation: {
      kind: "extend" as const,
      requestId: raceId,
      expectedRevision: 4,
      expiresInDays: 90 as const,
    },
  };
  const extended = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, extendCommand, ring),
  );
  await new Promise((done) => setTimeout(done, 1200));
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, extendCommand, ring),
    ),
    extended,
  );
  // Concurrent duplicates of that same extend settle on one result too.
  const duplicates = await Promise.all(
    Array.from({ length: 8 }, () =>
      as(requester, (tx) =>
        runStrategyCommand(tx, requester, extendCommand, ring),
      ).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, code: failureCode(error) }),
      ),
    ),
  );
  assert.deepEqual(
    duplicates.flatMap((entry) => (entry.ok ? [] : [entry.code])),
    [],
  );
  for (const entry of duplicates)
    if (entry.ok) assert.deepEqual(entry.value, extended);
  // A different expiry under the same identity is a different client command.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          ...extendCommand,
          operation: { ...extendCommand.operation, expiresInDays: 30 },
        },
        ring,
      ),
    ),
    "command-conflict",
  );
  // And the approved rules still hold: an expiry may not be shortened.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "extend",
            requestId: raceId,
            expectedRevision: 5,
            expiresInDays: 7,
          },
        },
        ring,
      ),
    ),
    "expiry-shortened",
  );
  t.diagnostic(
    "F30-1: reopen and extend derive their expiry from the command's own identity, so delayed and concurrent identical retries replay, a changed expiry conflicts, and the approved expiry rules are unchanged",
  );

  // ----------------------------------------------- links, replacement, replay
  const openLink = await resolveHttp(firstToken);
  assert.equal(openLink.status, 200);
  assert.equal(openLink.body.status, "open");
  assert.deepEqual(openLink.privacy, privacy);
  assert.ok(!JSON.stringify(openLink.body).includes(requester));
  const replaceCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "replace" as const,
      requestId: first,
      expectedRevision: 3,
      expectedLinkGeneration: 1,
    },
  };
  const replaced = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, replaceCommand, ring),
  );
  assert.equal(replaced.linkGeneration, 2);
  assert.equal(replaced.requestId, first);
  const secondToken = readRequestToken(
    new URL(
      (
        await as(requester, (tx) =>
          strategyRequestLink(tx, requester, first, origin, ring),
        )
      ).url,
    ).hash,
  )!;
  assert.notEqual(secondToken, firstToken);
  const retired = await resolveHttp(firstToken);
  assert.equal(retired.status, 404);
  assert.deepEqual(retired.body, unavailableLink);
  assert.equal((await resolveHttp(secondToken)).status, 200);

  // A second replacement, then a replay of the first: the original result, and
  // the live link is the newest one, never a superseded token.
  const thirdGeneration = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "replace",
          requestId: first,
          expectedRevision: 4,
          expectedLinkGeneration: 2,
        },
      },
      ring,
    ),
  );
  assert.equal(thirdGeneration.linkGeneration, 3);
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, replaceCommand, ring),
    ),
    replaced,
  );
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, replaceCommand, rotated),
    ),
    replaced,
  );
  const liveLink = await as(requester, (tx) =>
    strategyRequestLink(tx, requester, first, origin, ring),
  );
  assert.equal(liveLink.linkGeneration, 3);
  const thirdToken = readRequestToken(new URL(liveLink.url).hash)!;
  assert.equal((await resolveHttp(thirdToken)).status, 200);
  assert.equal((await resolveHttp(secondToken)).status, 404);

  // A replacement that expects an older generation is refused outright, and
  // nothing of it is stored: the digest a replacement derives belongs to the
  // generation that command produces, never to one the row has moved past.
  const [beforeStale] = await run(
    owner.db,
    sql`select key_version, token_digest, link_generation
      from edenforge.strategy_requests where id=${first}`,
  );
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "replace",
            requestId: first,
            expectedRevision: thirdGeneration.revision,
            expectedLinkGeneration: 2,
          },
        },
        ring,
      ),
    ),
    "link-conflict",
  );
  const [afterStale] = await run(
    owner.db,
    sql`select key_version, token_digest, link_generation
      from edenforge.strategy_requests where id=${first}`,
  );
  assert.deepEqual(afterStale, beforeStale);
  assert.equal((await resolveHttp(thirdToken)).status, 200);

  // The owner-only link is the way to the current link after a rotation, and a
  // key version that has left the keyring is reported rather than guessed.
  assert.equal(
    (
      await as(requester, (tx) =>
        strategyRequestLink(tx, requester, first, origin, rotated),
      )
    ).url,
    liveLink.url,
  );
  await refuses(
    as(requester, (tx) =>
      strategyRequestLink(tx, requester, first, origin, withoutOriginal),
    ),
    "link-unavailable",
  );
  assert.equal(
    (
      await as(requester, (tx) =>
        strategyRequestDetail(tx, requester, first, withoutOriginal),
      )
    ).keyVersionAvailable,
    false,
  );
  await refuses(
    as(other, (tx) => strategyRequestLink(tx, other, first, origin, ring)),
    "request-unavailable",
  );
  t.diagnostic(
    "F30-2: a replace replays its original result after another replacement and after a rotation, the live link is always the newest, and only the owner can obtain it",
  );

  // ---------------------------------------------------- closed and expired
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: { kind: "close", requestId: first, expectedRevision: 5 },
      },
      ring,
    ),
  );
  const closed = await resolveHttp(thirdToken);
  assert.equal(closed.status, 200);
  assert.deepEqual(closed.body, { title: metadata.title, status: "closed" });
  assert.deepEqual(closed.privacy, privacy);

  // Expiry only ever moves forward, so reaching an expired request takes the
  // one sanctioned path: the restore-blocked maintenance window.
  await owner.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
    );
    await tx.execute(sql`set local edenforge.restore_v3 = 'on'`);
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='restore-blocked'`,
    );
    await tx.execute(
      sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 day'
        where id=${guestRequest}::uuid`,
    );
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='ready'`,
    );
  });
  const expired = await resolveHttp(guestToken);
  assert.equal(expired.status, 200);
  assert.deepEqual(expired.body, { title: "Guest source", status: "expired" });

  // ------------------------------------------------------- unread and reads
  const unreadRequest = await (async () => {
    const id = requestId();
    const made = await as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "create",
          requestId: id,
          source: "cloud",
          disclosure: { stellar: true, rarity: true, points: true },
          expiresInDays: 7,
        },
        ring,
      ),
    );
    await as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "create",
            requestId: id,
            metadata: { title: "Unread", description: "Counts proposals." },
            disclosure: made.disclosure,
            snapshot: made.snapshot,
            expiresAt: made.expiresAt,
            review: made.review,
            linkNamespace: randomUUID(),
          },
        },
        ring,
      ),
    );
    const url = (
      await as(requester, (tx) =>
        strategyRequestLink(tx, requester, id, origin, ring),
      )
    ).url;
    return { id, token: readRequestToken(new URL(url).hash)! };
  })();
  await as(contributor, (tx) =>
    runContributorCommand(tx, contributor, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: unreadRequest.id,
        proposalId: requestId(),
        token: unreadRequest.token,
        expectedSnapshotVersion: 1,
        alias: "Synthetic alias",
        content: {
          version: 1,
          team: {
            version: 1,
            name: "Synthetic proposal",
            slots: [empty, empty, empty, empty, empty, empty],
            sidekicks: { main: null, sub: null },
          },
        },
      },
    }),
  );
  const overview = await as(requester, (tx) => strategyOverview(tx, requester));
  const unreadEntry = overview.requests.find(
    (entry) => entry.id === unreadRequest.id,
  )!;
  assert.equal(unreadEntry.proposals, 1);
  assert.equal(unreadEntry.unread, 1);
  assert.equal(overview.unread, 1);
  assert.equal(overview.generation, generation);

  // ----------------------------------------------------------- isolation
  assert.deepEqual(
    (await as(other, (tx) => strategyOverview(tx, other))).requests,
    [],
  );
  await refuses(
    as(other, (tx) => strategyRequestDetail(tx, other, first, ring)),
    "request-unavailable",
  );
  for (const kind of ["close", "delete", "replace"] as const)
    await refuses(
      as(other, (tx) =>
        runStrategyCommand(
          tx,
          other,
          {
            generation,
            commandId: commandId(),
            operation:
              kind === "replace"
                ? {
                    kind,
                    requestId: first,
                    expectedRevision: 6,
                    expectedLinkGeneration: 3,
                  }
                : { kind, requestId: first, expectedRevision: 6 },
          },
          ring,
        ),
      ),
      "request-unavailable",
    );
  await refuses(
    as(contributor, (tx) =>
      strategyRequestDetail(tx, contributor, unreadRequest.id, ring),
    ),
    "request-unavailable",
  );
  t.diagnostic(
    "F: a second requester and a contributor see nothing of another account's requests, through every read and every command",
  );

  // ------------------------------------------------------------ deletion
  // The daily write budget is proven on its own account below; this one has
  // spent its ten writes, so the rehearsal moves it to the next day.
  await maintain(
    sql`delete from edenforge.strategy_write_budget where owner_id=${requester}`,
  );
  const deleteCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "delete" as const,
      requestId: first,
      expectedRevision: 6,
    },
  };
  const deleted = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, deleteCommand, ring),
  );
  assert.equal(deleted.deleted, true);
  const [after] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${first}::uuid) as rows,
      (select count(*)::int from edenforge.strategy_request_deletions
        where request_digest=encode(sha256(convert_to(${first},'UTF8')),'hex')) as tombstones`,
  );
  assert.deepEqual(after, { rows: 0, tombstones: 1 });
  const goneHttp = await resolveHttp(thirdToken);
  assert.equal(goneHttp.status, 404);
  assert.deepEqual(goneHttp.body, unavailableLink);
  await refuses(
    as(requester, (tx) => strategyRequestDetail(tx, requester, first, ring)),
    "request-unavailable",
  );
  // F30-2: the delete replays, and so does a replace of a request that is gone.
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, deleteCommand, ring),
    ),
    deleted,
  );
  assert.deepEqual(
    await as(requester, (tx) =>
      runStrategyCommand(tx, requester, replaceCommand, ring),
    ),
    replaced,
  );
  // The tombstone spends the identity for good.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: { ...createCommand.operation },
        },
        ring,
      ),
    ),
    "request-exists",
  );
  t.diagnostic(
    "F30-2: deletion removes the request with its tombstone, and a replace or a delete of a request that is gone still replays its own original result",
  );

  // -------------------------------------------------- quotas and open limits
  await as(budgetAccount, (tx) =>
    writeProgress(tx, budgetAccount, {
      forms: { [forms[0].id]: { owned: true } },
      points: {},
    }),
  );
  const makeRequest = async (account: string) => {
    const id = requestId();
    const made = await as(account, (tx) =>
      previewStrategySnapshot(
        tx,
        account,
        {
          kind: "create",
          requestId: id,
          source: "cloud",
          disclosure: { stellar: false, rarity: false, points: false },
          expiresInDays: 7,
        },
        ring,
      ),
    );
    return as(account, (tx) =>
      runStrategyCommand(
        tx,
        account,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "create",
            requestId: id,
            metadata: { title: "Budgeted", description: "Counts against it." },
            disclosure: made.disclosure,
            snapshot: made.snapshot,
            expiresAt: made.expiresAt,
            review: made.review,
            linkNamespace: randomUUID(),
          },
        },
        ring,
      ),
    );
  };
  for (let index = 0; index < 5; index++) await makeRequest(budgetAccount);
  await refuses(makeRequest(budgetAccount), "limit-reached");
  const [budgetRow] = await run(
    owner.db,
    sql`select count from edenforge.strategy_write_budget
      where owner_id=${budgetAccount} and kind='request'`,
  );
  assert.ok(Number(budgetRow.count) >= 5);
  await maintain(
    sql`update edenforge.strategy_write_budget set count=10
      where owner_id=${budgetAccount} and kind='request'`,
  );
  const [spent] = await run(
    owner.db,
    sql`select id,revision from edenforge.strategy_requests
      where owner_id=${budgetAccount} limit 1`,
  );
  await refuses(
    as(budgetAccount, (tx) =>
      runStrategyCommand(
        tx,
        budgetAccount,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "edit",
            requestId: String(spent.id),
            expectedRevision: Number(spent.revision),
            metadata: { title: "Over budget", description: "Refused." },
          },
        },
        ring,
      ),
    ),
    "quota-exceeded",
  );
  t.diagnostic(
    "F: the open-request limit and the daily write budget are enforced by the database and surfaced unchanged",
  );

  // ------------------------------------------- a deleted account's links
  await purgeAccount(owner.db, requester);
  const purged = await resolveHttp(unreadRequest.token);
  assert.equal(purged.status, 404);
  assert.deepEqual(purged.body, unavailableLink);
  // An unknown link is the same answer as a deleted requester's.
  const unknown = await resolveHttp(syntheticToken());
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, unavailableLink);
  t.diagnostic(
    "F30-3: over real HTTP an open, closed and expired link each answer with their own state, while a replaced, deleted, deleted-requester and unknown link are one identical 404, all no-store and none naming the owner",
  );

  // ----------------------------------------------------------------- fencing
  // Last, because a fenced source never reopens.
  await maintain(sql`update edenforge.cloud_team_control set state='fenced'`);
  await refuses(
    as(other, (tx) => strategyOverview(tx, other)),
    "strategy-requests-unavailable",
  );
  const fenced = await resolveHttp(guestToken);
  assert.equal(fenced.status, 503);
  assert.deepEqual(fenced.body, unavailableInstallation);
  const [survived] = await run(
    owner.db,
    sql`select count(*)::int as requests from edenforge.strategy_requests`,
  );
  assert.ok(Number(survived.requests) >= 5);
  t.diagnostic(
    "F30-3: a fenced installation refuses every requester operation and every link with the installation-wide code, and leaves the stored requests intact",
  );
});
