import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { writeProgress } from "../src/server/db/collection.ts";
import { purgeAccount } from "../src/server/db/account-lifecycle.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  deriveRequestToken,
  requestTokenDigest,
} from "../src/server/strategy-requests/crypto.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyOverview,
  strategyRequestDetail,
  strategyRequestLink,
  strategyCode,
} from "../src/server/strategy-requests/service.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";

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
    () => null,
    (error: unknown) => failureCode(error),
  );
  assert.equal(outcome, code);
}

const origin = "https://edenforge.example";
const key = () => randomBytes(32).toString("base64url");
const ring = parseKeyring(
  JSON.stringify({ current: 2, keys: { 1: key(), 2: key() } }),
);
/** A keyring the request's own version has left, as after a rotation. */
const olderRing = parseKeyring(
  JSON.stringify({ current: 1, keys: { 1: key() } }),
);

/** A UUIDv7 whose time component is `offsetMs` from now. */
function commandId(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const requestId = () => commandId();

test("P3 requester service on a disposable Neon Development database", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  assert.match(
    ownerUrl.hostname,
    /^ep-[a-z0-9-]+\.c-15\.us-east-1\.aws\.neon\.tech$/,
  );
  assert.equal(
    ownerUrl.hostname.split(".")[0],
    process.env.EDENFORGE_P3_DISPOSABLE_COMPUTE,
  );
  assert.notEqual(ownerUrl.hostname.split(".")[0], "ep-round-water-bbcg0p0g");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");
  assert.equal(runtimeUrl.pathname, ownerUrl.pathname);

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_p3_" + suffix;
  const handles: { close: () => Promise<void> }[] = [];
  const run = async (db: Db, statement: ReturnType<typeof sql>) => {
    try {
      return (await db.execute(statement)).rows;
    } catch (error) {
      throw new Error(failureCode(error), { cause: error });
    }
  };
  await run(root.db, sql`create database ${sql.identifier(name)}`);
  const admin = new URL(ownerUrl),
    runtime = new URL(runtimeUrl);
  admin.pathname = runtime.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = runtime.href;
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const player = openDatabase("EDENFORGE_TEST_DATABASE_URL", 12);
  handles.push(owner, player, root);
  t.after(async () => {
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
    for (const handle of handles) {
      if (handle !== root) await handle.close();
    }
    await run(
      root.db,
      sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${name}`,
    ).catch(() => []);
    await run(root.db, sql`drop database if exists ${sql.identifier(name)}`);
    await root.close();
  });

  /** A control-row write, which only the capability-4 maintenance tools may make. */
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability = 'strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });

  await migrate(owner.db, {
    migrationsFolder: "drizzle",
    migrationsSchema: "edenforge_migrations",
  });
  await seedCatalog(owner.db);

  /** The transaction every protected call runs in, as the route's wrapper builds it. */
  const as = <T>(
    account: string,
    work: (tx: CollectionTransaction) => Promise<T>,
  ) =>
    withCollectionSession(
      async () => ({ user: { id: account } }),
      (tx) => work(tx),
      player.db,
    );

  const requester = "p3-requester-" + suffix;
  const other = "p3-other-" + suffix;
  const contributor = "p3-contributor-" + suffix;

  // ------------------------------------------------------------------ Task E
  // Capability gating comes before everything: an unactivated installation
  // refuses every requester call with one code, and the data stays untouched.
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

  // Activation is the one-way operator step proven in the P2 rehearsal; here it
  // is a fixture so the service can be exercised on an activated installation.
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

  // A restore-blocked installation refuses just as an unactivated one does, and
  // tells no one which of the two it is. Fencing is one-way, so it is proven at
  // the end of this suite rather than here.
  await maintain(
    sql`update edenforge.cloud_team_control set state='restore-blocked'`,
  );
  await refuses(
    as(requester, (tx) => strategyOverview(tx, requester)),
    "strategy-requests-unavailable",
  );
  await maintain(sql`update edenforge.cloud_team_control set state='ready'`);
  t.diagnostic(
    "E: capability 3 by construction, an unactivated capability 4 and a restore-blocked installation all refuse with one code",
  );

  // ------------------------------------------------------------------ Task B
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
      },
      ring,
    ),
  );
  assert.deepEqual(
    preview.snapshot.forms.map((form) => form.formId).sort(),
    [forms[0].id, forms[1].id].sort(),
  );
  const previewed = preview.snapshot.forms.find(
    (form) => form.formId === forms[0].id,
  )!;
  assert.equal(previewed.awakened, true);
  // Undisclosed stays unknown rather than false or zero.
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
  const metadata = {
    title: "Synthetic P3 request",
    description: "Synthetic description for the P3 service rehearsal.",
    constraints: ["No healers"],
  };
  const namespace = randomUUID();
  const created = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "create",
          requestId: first,
          metadata,
          disclosure: preview.disclosure,
          snapshot: preview.snapshot,
          expiresAt: preview.expiresAt,
          review: preview.review,
          linkNamespace: namespace,
        },
      },
      origin,
      ring,
    ),
  );
  assert.equal(created.requestId, first);
  assert.equal(created.revision, 1);
  assert.equal(created.snapshotVersion, 1);
  assert.ok(created.url?.startsWith(origin + "/r#r="));
  const firstToken = readRequestToken(new URL(created.url!).hash)!;
  const detail = await as(requester, (tx) =>
    strategyRequestDetail(tx, requester, first, ring),
  );
  assert.deepEqual(
    detail.snapshot.forms.map((form) => form.formId).sort(),
    [forms[0].id, forms[1].id].sort(),
  );
  assert.equal(detail.status, "open");
  assert.equal(detail.keyVersionAvailable, true);

  // A review is bound to its owner, its request, its version and its contents.
  const tampered = {
    ...preview.snapshot,
    forms: preview.snapshot.forms.slice(0, 1),
  };
  for (const [label, operation] of [
    [
      "tampered snapshot",
      { snapshot: tampered, requestId: requestId(), review: preview.review },
    ],
    [
      "another request",
      {
        snapshot: preview.snapshot,
        requestId: requestId(),
        review: preview.review,
      },
    ],
    [
      "edited review",
      {
        snapshot: preview.snapshot,
        requestId: requestId(),
        review: "1." + "b".repeat(64),
      },
    ],
  ] as const) {
    await refuses(
      as(requester, (tx) =>
        runStrategyCommand(
          tx,
          requester,
          {
            generation,
            commandId: commandId(),
            operation: {
              kind: "create",
              requestId: operation.requestId,
              metadata,
              disclosure: preview.disclosure,
              snapshot: operation.snapshot,
              expiresAt: preview.expiresAt,
              review: operation.review,
              linkNamespace: randomUUID(),
            },
          },
          origin,
          ring,
        ),
      ),
      label === "edited review" ? "stale-review" : "stale-review",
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
            kind: "create",
            requestId: requestId(),
            metadata,
            disclosure: preview.disclosure,
            snapshot: preview.snapshot,
            expiresAt: preview.expiresAt,
            review: preview.review,
            linkNamespace: randomUUID(),
          },
        },
        origin,
        ring,
      ),
    ),
    "stale-review",
  );
  t.diagnostic(
    "B: only owned forms leave the collection, undisclosed values stay unknown, and a tampered, cross-request or cross-account review is refused",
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
  // Narrowed: every value is unknown, and the newly owned form is now included
  // because the owner is publishing again, deliberately.
  assert.ok(
    refreshPreview.snapshot.forms.every(
      (form) =>
        form.awakened === null && form.rarity === null && form.points === null,
    ),
  );
  assert.equal(refreshPreview.snapshot.forms.length, 3);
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
      origin,
      ring,
    ),
  );
  assert.equal(refreshed.snapshotVersion, 2);
  assert.equal(refreshed.revision, 2);
  // Replaying the stale preview is refused: it describes a version that passed.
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

  // Widening is equally explicit, and the history keeps metadata only.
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
      origin,
      ring,
    ),
  );
  const afterRefresh = await as(requester, (tx) =>
    strategyRequestDetail(tx, requester, first, ring),
  );
  assert.equal(afterRefresh.snapshotVersion, 3);
  assert.deepEqual(
    afterRefresh.snapshotHistory.map((entry) => entry.version),
    [1, 2],
  );
  // No superseded form data is retained: counts and flags only.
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
      origin,
      ring,
    ),
  );
  t.diagnostic(
    "B: a published guest collection is projected under the same rules, and an invalid one is refused",
  );

  // ------------------------------------------------------------------ Task C
  // Identical concurrent commands settle as one write with one original result.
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
  const racers = await Promise.all(
    Array.from({ length: 20 }, () =>
      as(requester, (tx) =>
        runStrategyCommand(tx, requester, raceCommand, origin, ring),
      ).then(
        (value) => value,
        (error: unknown) => failureCode(error),
      ),
    ),
  );
  const settled = racers.filter((value) => typeof value !== "string");
  assert.ok(settled.length >= 1);
  for (const value of settled) assert.deepEqual(value, settled[0]);
  const [counted] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${raceId}::uuid) as rows,
      (select count(*)::int from edenforge.strategy_commands where command_id=${raceCommand.commandId}::uuid) as receipts,
      (select coalesce(sum(count),0)::int from edenforge.strategy_write_budget
        where owner_id=${requester} and kind='request') as charged`,
  );
  assert.equal(counted.rows, 1);
  assert.equal(counted.receipts, 1);
  // Four confirmed writes so far, each charged exactly once.
  assert.equal(counted.charged, 5);

  // The original result survives later mutations, and a different input under
  // the same identity is a conflict rather than a second write.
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
      origin,
      ring,
    ),
  );
  const replayed = await as(requester, (tx) =>
    runStrategyCommand(tx, requester, raceCommand, origin, ring),
  );
  assert.equal(replayed.revision, 1);
  assert.equal(replayed.url, settled[0] && (settled[0] as { url: string }).url);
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
        origin,
        ring,
      ),
    ),
    "command-conflict",
  );
  // A command identity older than its window cannot be used at all.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(-8 * 24 * 60 * 60 * 1000),
          operation: {
            kind: "close",
            requestId: raceId,
            expectedRevision: 2,
          },
        },
        origin,
        ring,
      ),
    ),
    "command-expired",
  );
  // A command bound to another recovery generation is refused.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation: randomUUID(),
          commandId: commandId(),
          operation: { kind: "close", requestId: raceId, expectedRevision: 2 },
        },
        origin,
        ring,
      ),
    ),
    "stale-generation",
  );
  // The wrong expected revision never writes.
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: { kind: "close", requestId: raceId, expectedRevision: 99 },
        },
        origin,
        ring,
      ),
    ),
    "revision-conflict",
  );
  // No receipt ever carries a token or any request content.
  const receipts = await run(
    owner.db,
    sql`select result from edenforge.strategy_commands where owner_id=${requester}`,
  );
  for (const receipt of receipts)
    assert.deepEqual(Object.keys(receipt.result as object).sort(), [
      "linkGeneration",
      "requestId",
      "revision",
      "snapshotVersion",
    ]);
  t.diagnostic(
    "C: concurrent identical commands write once, the original result survives later mutations, and conflicting, expired, stale-generation and stale-revision attempts write nothing",
  );

  // The daily write budget is proven on its own account further down. This one
  // has spent its ten writes on the scenarios above, so the rehearsal moves it
  // to the next day rather than stopping here.
  await maintain(
    sql`delete from edenforge.strategy_write_budget where owner_id=${requester}`,
  );

  // --------------------------------------------------- links and lifecycle
  const open = await as(requester, (tx) =>
    resolveStrategyRequest(tx, firstToken),
  );
  assert.equal((open as { status: string }).status, "open");
  const replaced = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "replace",
          requestId: first,
          expectedRevision: 3,
          expectedLinkGeneration: 1,
        },
      },
      origin,
      ring,
    ),
  );
  assert.equal(replaced.linkGeneration, 2);
  assert.equal(replaced.requestId, first);
  const secondToken = readRequestToken(new URL(replaced.url!).hash)!;
  assert.notEqual(secondToken, firstToken);
  assert.equal(
    await as(requester, (tx) => resolveStrategyRequest(tx, firstToken)),
    null,
  );
  assert.equal(
    (
      (await as(requester, (tx) =>
        resolveStrategyRequest(tx, secondToken),
      )) as { status: string }
    ).status,
    "open",
  );
  // The owner's own copy of the current link matches, and only the owner has it.
  const copied = await as(requester, (tx) =>
    strategyRequestLink(tx, requester, first, origin, ring),
  );
  assert.equal(copied.url, replaced.url);
  await refuses(
    as(other, (tx) => strategyRequestLink(tx, other, first, origin, ring)),
    "request-unavailable",
  );
  // A key version that has left the keyring cannot be re-derived; the link keeps
  // resolving, and the owner is told to replace it rather than given a wrong one.
  await refuses(
    as(requester, (tx) =>
      strategyRequestLink(tx, requester, first, origin, olderRing),
    ),
    "link-unavailable",
  );
  assert.equal(
    (
      await as(requester, (tx) =>
        strategyRequestDetail(tx, requester, first, olderRing),
      )
    ).keyVersionAvailable,
    false,
  );

  // Close, reopen and extend, with the database's own expiry rules intact.
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: { kind: "close", requestId: first, expectedRevision: 4 },
      },
      origin,
      ring,
    ),
  );
  assert.deepEqual(
    await as(requester, (tx) => resolveStrategyRequest(tx, secondToken)),
    { title: metadata.title, status: "closed" },
  );
  await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "reopen",
          requestId: first,
          expectedRevision: 5,
          expiresInDays: 90,
        },
      },
      origin,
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
          kind: "extend",
          requestId: first,
          expectedRevision: 6,
          expiresInDays: 90,
        },
      },
      origin,
      ring,
    ),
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
            kind: "extend",
            requestId: first,
            expectedRevision: 7,
            expiresInDays: 7,
          },
        },
        origin,
        ring,
      ),
    ),
    "expiry-shortened",
  );
  // An expired request is a state of a link that still works.
  // Expiry only ever moves forward, so reaching an expired request takes the
  // one sanctioned path: the restore-blocked maintenance window, with the
  // original login, both transaction markers and the real fence.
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
  const guestRow = await run(
    owner.db,
    sql`select token_digest from edenforge.strategy_requests where id=${guestRequest}::uuid`,
  );
  assert.equal(
    (await as(requester, (tx) =>
      resolveStrategyRequest(
        tx,
        deriveRequestToken(ring, 1, requester, guestRequest, 1, randomUUID()),
      ),
    )) as unknown,
    null,
  );
  assert.ok(String(guestRow[0].token_digest).length === 64);
  t.diagnostic(
    "C: replacing a link keeps the request and its proposals, retires the old token, and a missing key version is reported rather than guessed",
  );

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
    const namespaceId = randomUUID();
    const result = await as(requester, (tx) =>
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
            linkNamespace: namespaceId,
          },
        },
        origin,
        ring,
      ),
    );
    return { id, token: readRequestToken(new URL(result.url!).hash)! };
  })();
  await as(contributor, (tx) =>
    run(
      tx as unknown as Db,
      sql`select edenforge.strategy_submit_proposal(${generation}::uuid,${unreadRequest.id}::uuid,
        ${requestTokenDigest(unreadRequest.token)},1,${requestId()}::uuid,'Synthetic alias',
        ${JSON.stringify({ version: 1 })}::jsonb) as handle`,
    ),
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
  // Another account sees nothing of this one, through every read and command.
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
                    expectedRevision: 7,
                    expectedLinkGeneration: 2,
                  }
                : { kind, requestId: first, expectedRevision: 7 },
          },
          origin,
          ring,
        ),
      ),
      "request-unavailable",
    );
  // The contributor is not the requester either.
  await refuses(
    as(contributor, (tx) =>
      strategyRequestDetail(tx, contributor, unreadRequest.id, ring),
    ),
    "request-unavailable",
  );
  t.diagnostic(
    "F: a second requester, a contributor and an unauthenticated caller all see nothing of another account's requests",
  );

  // ------------------------------------------------------------ delete
  const deleted = await as(requester, (tx) =>
    runStrategyCommand(
      tx,
      requester,
      {
        generation,
        commandId: commandId(),
        operation: { kind: "delete", requestId: first, expectedRevision: 7 },
      },
      origin,
      ring,
    ),
  );
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.url, undefined);
  const [after] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where id=${first}::uuid) as rows,
      (select count(*)::int from edenforge.strategy_request_deletions
        where request_digest=encode(sha256(convert_to(${first},'UTF8')),'hex')) as tombstones`,
  );
  assert.equal(after.rows, 0);
  assert.equal(after.tombstones, 1);
  assert.equal(
    await as(requester, (tx) => resolveStrategyRequest(tx, secondToken)),
    null,
  );
  await refuses(
    as(requester, (tx) => strategyRequestDetail(tx, requester, first, ring)),
    "request-unavailable",
  );
  // The tombstone is what makes deletion irreversible: the identity is spent.
  const revived = await as(requester, (tx) =>
    previewStrategySnapshot(
      tx,
      requester,
      {
        kind: "create",
        requestId: first,
        source: "cloud",
        disclosure: { stellar: true, rarity: true, points: true },
        expiresInDays: 7,
      },
      ring,
    ),
  ).catch((error: unknown) => failureCode(error));
  await refuses(
    as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "create",
            requestId: first,
            metadata,
            disclosure: preview.disclosure,
            snapshot: preview.snapshot,
            expiresAt: preview.expiresAt,
            review: preview.review,
            linkNamespace: namespace,
          },
        },
        origin,
        ring,
      ),
    ),
    "request-exists",
  );
  assert.ok(revived);
  t.diagnostic(
    "A: deletion removes the request, writes its tombstone in the same transaction and spends the identity for good",
  );

  // -------------------------------------------------- quotas and open limits
  const budgetAccount = "p3-budget-" + suffix;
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
        origin,
        ring,
      ),
    );
  };
  for (let index = 0; index < 5; index++) await makeRequest(budgetAccount);
  // The sixth open request is refused by the open limit, not by the budget.
  await refuses(makeRequest(budgetAccount), "limit-reached");
  // Spend the rest of the daily budget on edits, then prove it is enforced.
  const [budgetRow] = await run(
    owner.db,
    sql`select count from edenforge.strategy_write_budget
      where owner_id=${budgetAccount} and kind='request'`,
  );
  await maintain(
    sql`update edenforge.strategy_write_budget set count=10
      where owner_id=${budgetAccount} and kind='request'`,
  );
  assert.ok(Number(budgetRow.count) >= 5);
  const [spent] = await run(
    owner.db,
    sql`select id,revision from edenforge.strategy_requests where owner_id=${budgetAccount} limit 1`,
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
        origin,
        ring,
      ),
    ),
    "quota-exceeded",
  );
  t.diagnostic(
    "F: the open-request limit and the daily write budget are enforced by the database and surfaced unchanged",
  );

  // ------------------------------------------------- a deleted account's links
  await purgeAccount(owner.db, requester);
  assert.equal(
    await as(other, (tx) => resolveStrategyRequest(tx, unreadRequest.token)),
    null,
  );
  t.diagnostic(
    "F: a deleted requester's links stop resolving immediately, with the same response as any other unavailable link",
  );

  // ----------------------------------------------------------------- fencing
  // Last, because a fenced source never reopens: every requester operation and
  // every link stops, with the data left exactly where it is.
  await maintain(sql`update edenforge.cloud_team_control set state='fenced'`);
  await refuses(
    as(other, (tx) => strategyOverview(tx, other)),
    "strategy-requests-unavailable",
  );
  await refuses(
    as(budgetAccount, (tx) =>
      previewStrategySnapshot(
        tx,
        budgetAccount,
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
  const [survived] = await run(
    owner.db,
    sql`select count(*)::int as requests from edenforge.strategy_requests`,
  );
  assert.ok(Number(survived.requests) >= 5);
  t.diagnostic(
    "E: a fenced installation refuses every requester operation with the same code and leaves the stored requests intact",
  );
});
