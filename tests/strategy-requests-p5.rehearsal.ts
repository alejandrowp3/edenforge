/**
 * P5 requester rehearsal against a real Postgres.
 *
 * This is deliberately narrow: it exercises only the server behaviour the
 * requester workspace depends on, against the real merged P3 service functions
 * and the real schema, on a disposable Development branch. It is not a second
 * copy of the P3 suite, it does not touch Production or persistent Development
 * data, and it does not exercise Managed Auth, which stays a pre-enablement
 * gate.
 *
 *   pnpm test:strategy-p5-rehearsal
 *
 * with EDENFORGE_P5_LAB_DATABASE_URL in .env.p5-lab.local pointing at a branch
 * of EdenForge-QA (project rapid-dream-09531232), which is where functional
 * database tests belong. The host assertion below keeps every run inside that
 * laboratory estate and away from the EdenForge project itself. The branch this
 * was first run on, p5-requester-rehearsal in EdenForge-Lab, has been deleted;
 * create a fresh disposable branch to run it again.
 */
import assert from "node:assert/strict";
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
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyCode,
  strategyRequestDetail,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import {
  canRetryCommand,
  reopenNeedsDuration,
  extendMovesForward,
  sameCommandInput,
} from "../src/features/strategy-requests/commands.ts";

type Db = ReturnType<typeof openDatabase>["db"];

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
const ring = parseKeyring(JSON.stringify({ current: 1, keys: { 1: key() } }));

/** A UUIDv7 whose time component is `offsetMs` from now. */
function commandId(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const requestId = () => commandId();
const metadata = {
  title: "Synthetic P5 rehearsal request",
  description: "Synthetic description written by the P5 rehearsal.",
  constraints: ["No healers"],
};
const day = 86_400_000;

// Retired: the EdenForge-Lab project was deleted on 2026-12-14.
test.skip("P5 requester assumptions on an isolated lab database", async (t) => {
  const url = new URL(
    process.env.EDENFORGE_P5_LAB_DATABASE_URL ?? "about:blank",
  );
  // The lab project only. c-15 is the real EdenForge project, which this
  // rehearsal must never reach.
  assert.match(
    url.hostname,
    /^ep-[a-z0-9-]+\.c-11\.us-east-1\.aws\.neon\.tech$/,
    "the rehearsal only runs against the laboratory estate, never EdenForge",
  );
  // The owner connects directly; the runtime role connects pooled, exactly as
  // the application does.
  const direct = new URL(url);
  direct.hostname = direct.hostname.replace("-pooler.", ".");
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = direct.href;

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_p5_" + suffix;
  const run = async (db: Db, statement: ReturnType<typeof sql>) => {
    try {
      return (await db.execute(statement)).rows;
    } catch (error) {
      throw new Error(failureCode(error), { cause: error });
    }
  };
  await run(root.db, sql`create database ${sql.identifier(name)}`);
  const scoped = new URL(direct);
  scoped.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = scoped.href;
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");

  // Opened further down, once the unprivileged login exists; the hook below is
  // registered first so the database is dropped whatever happens after it.
  const opened: { runtime?: { close: () => Promise<void> } } = {};
  t.after(async () => {
    await Promise.all([
      owner.close(),
      opened.runtime?.close() ?? Promise.resolve(),
    ]);
    await run(
      root.db,
      sql`select pg_terminate_backend(pid,5000) from pg_stat_activity
        where datname=${name}`,
    ).catch(() => []);
    await run(root.db, sql`drop database if exists ${sql.identifier(name)}`);
    await root.close();
  });

  await migrate(owner.db, {
    migrationsFolder: "drizzle",
    migrationsSchema: "edenforge_migrations",
  });
  await seedCatalog(owner.db);

  // The unprivileged login the migrations create needs a password of its own
  // for this disposable database, which is thrown away with it.
  const secret = randomBytes(18).toString("base64url");
  await run(
    owner.db,
    sql`alter role edenforge_runtime with login password ${sql.raw(`'${secret}'`)}`,
  );
  const player = new URL(url);
  player.pathname = "/" + name;
  player.username = "edenforge_runtime";
  player.password = secret;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 8);
  opened.runtime = runtime;

  const as = <T>(
    account: string,
    work: (tx: CollectionTransaction) => Promise<T>,
  ) =>
    withCollectionSession(
      async () => ({ user: { id: account } }),
      (tx) => work(tx),
      runtime.db,
    );
  /**
   * Moves a request's end date into the past, which only the passage of time
   * does in a real installation: the guard that refuses it is a correct
   * production rule, so it is stepped around only here, on a disposable
   * database, to reach a state the workspace must handle.
   */
  const backdate = async (id: string, iso: string) => {
    await maintain(
      sql`alter table edenforge.strategy_requests disable trigger strategy_expiry_guard`,
    );
    try {
      await maintain(
        sql`update edenforge.strategy_requests set expires_at=${iso}::timestamptz
          where id=${id}::uuid`,
      );
    } finally {
      await maintain(
        sql`alter table edenforge.strategy_requests enable trigger strategy_expiry_guard`,
      );
    }
  };
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });

  // Activate the installation, as a maintenance tool with capability 4 does.
  await maintain(sql`update edenforge.cloud_team_control set state='ready'`);
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id,
        strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"a".repeat(40)} where singleton`,
  );

  const requester = "p5-requester-" + suffix;
  /**
   * The daily write budget is a real P3 protection, proven by the P3 suite.
   * This rehearsal walks through more lifecycle states than a day's budget
   * allows, so it moves the account to a fresh day between sections.
   */
  const freshDay = () =>
    maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${requester}`,
    );
  const forms = (
    await run(
      owner.db,
      sql`select id, identity_id from edenforge.character_forms order by id limit 3`,
    )
  ).map((row) => ({ id: String(row.id), identity: String(row.identity_id) }));
  await as(requester, (tx) =>
    writeProgress(tx, requester, {
      forms: {
        [forms[0].id]: { owned: true, stellar: true, rarity: 5 },
        [forms[1].id]: { owned: true, stellar: false, rarity: 3 },
      },
      points: { [forms[0].identity]: 120 },
    }),
  );

  const open = async (days: 7 | 30) => {
    const id = requestId();
    const preview = await as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "create",
          requestId: id,
          source: "cloud",
          disclosure: { stellar: true, rarity: false, points: true },
          expiresInDays: days,
        },
        ring,
      ),
    );
    const command = {
      generation: preview.generation,
      commandId: commandId(),
      operation: {
        kind: "create" as const,
        requestId: id,
        metadata,
        disclosure: preview.disclosure,
        snapshot: preview.snapshot,
        expiresAt: preview.expiresAt,
        review: preview.review,
        linkNamespace: randomUUID(),
      },
    };
    const result = await as(requester, (tx) =>
      runStrategyCommand(tx, requester, command, ring),
    );
    return { id, command, result, generation: preview.generation };
  };
  const rowOf = async (id: string) =>
    (
      await run(
        owner.db,
        sql`select status, expires_at, revision from edenforge.strategy_requests
          where id=${id}::uuid`,
      )
    )[0];
  const counted = async (id: string) =>
    Number(
      (
        await run(
          owner.db,
          sql`select count(*)::int as n from edenforge.strategy_requests
            where id=${id}::uuid`,
        )
      )[0].n,
    );

  // ============================================ F31-1 command identity
  const first = await open(30);
  assert.equal(first.result.revision, 1);
  assert.equal(await counted(first.id), 1);

  // The exact command, sent again — what the workspace replays after a dropped
  // response — returns the original result and writes nothing more.
  const replayed = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, first.command, ring),
  );
  assert.deepEqual(replayed, first.result);
  assert.equal(await counted(first.id), 1);
  assert.ok(
    sameCommandInput(first.command.operation, first.command.operation),
    "the client's comparison agrees that the replayed payload is unchanged",
  );

  // Changed input under the same identity is refused, which is why the
  // workspace mints a new identity instead of editing a held command.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          ...first.command,
          operation: {
            ...first.command.operation,
            metadata: { ...metadata, title: "A different title" },
          },
        },
        ring,
      ),
    ),
    "command-conflict",
  );
  assert.equal(
    sameCommandInput(first.command.operation, {
      ...first.command.operation,
      metadata: { ...metadata, title: "A different title" },
    }),
    false,
    "and the client sees the same difference before sending anything",
  );

  // The client's retry window matches the identity the server would accept.
  assert.equal(canRetryCommand(first.command.commandId), true);
  assert.equal(canRetryCommand(commandId(-169 * 60 * 60 * 1000)), false);

  await freshDay();
  // ============================================ F31-3 revision binding
  const stale = await as(requester, (tx) =>
    strategyRequestDetail(tx, requester, first.id, ring),
  );
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: first.generation,
        commandId: commandId(),
        operation: {
          kind: "edit",
          requestId: first.id,
          expectedRevision: stale.revision,
          metadata: { ...metadata, title: "Edited elsewhere" },
        },
      },
      ring,
    ),
  );
  // A draft bound to the revision the owner reviewed is refused once the
  // request has moved on, rather than overwriting the newer version.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation: first.generation,
          commandId: commandId(),
          operation: {
            kind: "edit",
            requestId: first.id,
            expectedRevision: stale.revision,
            metadata: { ...metadata, title: "From the stale draft" },
          },
        },
        ring,
      ),
    ),
    "revision-conflict",
  );

  await freshDay();
  // ============================================ F31-4 closed and expired
  // A request closed before its end date: reopen may keep the current date.
  const closable = await open(30);
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: closable.generation,
        commandId: commandId(),
        operation: {
          kind: "close",
          requestId: closable.id,
          expectedRevision: 1,
        },
      },
      ring,
    ),
  );
  const beforeExpiry = await rowOf(closable.id);
  assert.equal(beforeExpiry.status, "closed");
  assert.equal(
    reopenNeedsDuration(
      new Date(String(beforeExpiry.expires_at)).toISOString(),
    ),
    false,
    "the workspace offers to keep the current end date",
  );
  const keptDate = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: closable.generation,
        commandId: commandId(),
        operation: {
          kind: "reopen",
          requestId: closable.id,
          expectedRevision: 2,
        },
      },
      ring,
    ),
  );
  assert.equal(keptDate.requestId, closable.id);
  const reopenedRow = await rowOf(closable.id);
  assert.equal(reopenedRow.status, "open");
  assert.equal(
    new Date(String(reopenedRow.expires_at)).getTime(),
    new Date(String(beforeExpiry.expires_at)).getTime(),
    "reopening before the end date left the date alone",
  );

  // A request closed after its end date has passed: the stored date can no
  // longer be kept, and P3 refuses a reopen that does not carry a new one.
  await freshDay();
  const lapsed = await open(7);
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: lapsed.generation,
        commandId: commandId(),
        operation: { kind: "close", requestId: lapsed.id, expectedRevision: 1 },
      },
      ring,
    ),
  );
  const past = new Date(Date.now() - 3 * day).toISOString();
  await backdate(lapsed.id, past);
  assert.equal(
    reopenNeedsDuration(past),
    true,
    "the workspace asks for a new end date exactly here",
  );
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation: lapsed.generation,
          commandId: commandId(),
          operation: {
            kind: "reopen",
            requestId: lapsed.id,
            expectedRevision: 2,
          },
        },
        ring,
      ),
    ),
    "expiry-required",
  );
  const withDuration = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: lapsed.generation,
        commandId: commandId(),
        operation: {
          kind: "reopen",
          requestId: lapsed.id,
          expectedRevision: 2,
          expiresInDays: 30,
        },
      },
      ring,
    ),
  );
  assert.equal(withDuration.requestId, lapsed.id);
  assert.equal((await rowOf(lapsed.id)).status, "open");

  // An open request whose end date has passed: extending makes it effectively
  // open again, and a duration that does not move the date forward is refused.
  await freshDay();
  const elapsed = await open(30);
  const back = new Date(Date.now() - 2 * day).toISOString();
  await backdate(elapsed.id, back);
  assert.equal((await rowOf(elapsed.id)).status, "open");
  assert.equal(
    extendMovesForward(7, back),
    true,
    "every offered duration moves a passed end date forward",
  );
  const extended = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: elapsed.generation,
        commandId: commandId(),
        operation: {
          kind: "extend",
          requestId: elapsed.id,
          expectedRevision: 1,
          expiresInDays: 7,
        },
      },
      ring,
    ),
  );
  assert.equal(extended.requestId, elapsed.id);
  const extendedRow = await rowOf(elapsed.id);
  assert.equal(extendedRow.status, "open");
  assert.ok(
    new Date(String(extendedRow.expires_at)).getTime() > Date.now(),
    "an extension brought the request back within its end date",
  );
  // A duration that lands on or before the current end date is refused, which
  // is why the workspace stops offering those durations at all.
  await freshDay();
  // The reopened request above still ends about thirty days out, so a seven-day
  // extension would move its end date backwards.
  const far = new Date(String(reopenedRow.expires_at)).toISOString();
  assert.equal(extendMovesForward(7, far), false);
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation: closable.generation,
          commandId: commandId(),
          operation: {
            kind: "extend",
            requestId: closable.id,
            expectedRevision: 3,
            expiresInDays: 7,
          },
        },
        ring,
      ),
    ),
    "expiry-shortened",
  );

  await freshDay();
  // ========================= F31-4 wording: a replaced token is unavailable
  const replaceable = await open(30);
  const link = await as(requester, (tx) =>
    strategyRequestLink(tx, requester, replaceable.id, origin, ring),
  );
  const oldToken = readRequestToken(new URL(link.url).hash);
  assert.ok(oldToken, "the link carries a token");
  const resolve = (token: string) =>
    as(requester, (tx) => resolveStrategyRequest(tx, token));
  assert.notEqual(
    await resolve(oldToken),
    null,
    "the first address resolves before it is replaced",
  );
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation: replaceable.generation,
        commandId: commandId(),
        operation: {
          kind: "replace",
          requestId: replaceable.id,
          expectedRevision: 1,
          expectedLinkGeneration: 1,
        },
      },
      ring,
    ),
  );
  // The replaced address resolves to nothing — the visitor is told the request
  // is not available — while the request itself is still open. That is the
  // distinction the replacement confirmation now states.
  assert.equal(
    await resolve(oldToken),
    null,
    "the replaced address no longer resolves",
  );
  assert.equal(
    (await rowOf(replaceable.id)).status,
    "open",
    "and the request did not close: only its address changed",
  );
  const fresh = await as(requester, (tx) =>
    strategyRequestLink(tx, requester, replaceable.id, origin, ring),
  );
  const newToken = readRequestToken(new URL(fresh.url).hash);
  assert.ok(newToken);
  assert.notEqual(newToken, oldToken);
  assert.notEqual(await resolve(newToken), null, "and the new address works");
});
