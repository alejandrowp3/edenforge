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
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import {
  AccountDeletedError,
  purgeAccount,
} from "../src/server/db/account-lifecycle.ts";
import { proposalOrigin } from "../src/server/db/teams.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyAcceptsGuests,
  strategyCode,
  strategyOverview,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import {
  runContributorCommand,
  strategyContributionSnapshot,
  strategyContributions,
} from "../src/server/strategy-requests/contributor.ts";
import {
  guestIdentity,
  runGuestCommand,
} from "../src/server/strategy-requests/guest.ts";
import { guestAlias } from "../src/features/strategy-requests/guest-api.ts";
import {
  runReviewCommand,
  strategyRequestContributors,
  strategyRequestProposals,
} from "../src/server/strategy-requests/review.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import type { ContributorCommand } from "../src/features/strategy-requests/contributor-api.ts";
import type { ReviewCommand } from "../src/features/strategy-requests/review-api.ts";

type Db = ReturnType<typeof openDatabase>["db"];

/** The code the client is actually shown, through the shipped mapping. */
function failureCode(error: unknown): string {
  const mapped = strategyCode(error);
  if (mapped) return mapped[0];
  // The session wrapper refuses a deleted account before any Strategy code
  // runs, and the route answers it with its own stable code.
  if (error instanceof AccountDeletedError) return "account-unavailable";
  if (error instanceof Error)
    return error.cause ? failureCode(error.cause) : error.message;
  return String(error);
}
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => "(it succeeded)",
    (error: unknown) => failureCode(error),
  );
async function refuses(work: Promise<unknown>, code: string) {
  assert.equal(await outcome(work), code);
}
/** The failure itself, so the detail the contract promises can be read. */
async function refusal(work: Promise<unknown>) {
  try {
    await work;
    throw new Error("(it succeeded)");
  } catch (error) {
    return error as { code?: string; detail?: Record<string, unknown> };
  }
}

const origin = "https://edenforge.example";
const key = () => randomBytes(32).toString("base64url");
const ring = parseKeyring(
  JSON.stringify({ current: 2, keys: { 1: key(), 2: key() } }),
);

/** A UUIDv7 whose time component is `offsetMs` from now. */
function identity(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const commandId = identity;
const requestId = identity;
const proposalId = identity;

/**
 * An envelope that carries every field the approved contract supports, so an
 * edit that silently dropped one would be visible.
 */
const envelopeFor = (ids: string[], note: string) => ({
  version: 1 as const,
  team: {
    version: 1 as const,
    name: "Synthetic P4 team",
    purpose: "Clear the gate",
    strategyNotes: note,
    slots: [
      { intent: "Opener", assignment: { formId: ids[0], notes: "Lead" } },
      { intent: "Support", assignment: { formId: ids[1] } },
      { assignment: { formId: ids[2], notes: "Hold the line" } },
      { assignment: null },
      { intent: "Reserve", assignment: null },
      { assignment: null },
    ] as [
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
      {
        intent?: string;
        assignment: { formId: string; notes?: string } | null;
      },
    ],
    sidekicks: {
      main: { kind: "catalog" as const, formId: ids[3] },
      sub: {
        kind: "user-defined" as const,
        name: "Field medic",
        style: "Heal",
      },
    },
  },
  guidance: {
    phases: [
      {
        title: "Opening",
        steps: [
          { text: "Advance", turn: 1, actors: [0, 1] },
          { text: "Hold", turn: 1, actors: [2] },
          { anotherForce: true },
        ],
      },
      { steps: [{ text: "Finish", turn: 4 }] },
    ],
  },
  videos: [{ id: "abcdefghijk", start: 65, note: "The opening" }],
});

test("P4 contributor commands and moderation on a disposable Neon Development database", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  // Before anything is provisioned: the authorized EdenForge-QA project, the
  // server's own attestation and this harness's disposable marker. See
  // scripts/disposable-qa/guard.ts.
  await verifyDisposableQaTarget(process.env, "strategy-p4");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");
  assert.equal(runtimeUrl.pathname, ownerUrl.pathname);

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_p4_" + suffix;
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

  // A port of this rehearsal's own: other sessions on this machine have their
  // own development servers, and none of them are disturbed.
  const port = await (async () => {
    for (
      let candidate = 4300 + Math.floor(Math.random() * 400);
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
  const logPath = join(tmpdir(), `edenforge-p4-${suffix}.log`);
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
    await run(root.db, sql`drop database if exists ${sql.identifier(name)}`);
    await root.close();
  });

  const privacy = {
    store: "private, no-store",
    referrer: "no-referrer",
    robots: "noindex, nofollow",
  };
  const http = async (path: string, body?: unknown) => {
    const response = await fetch(app + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: app,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        `${path} answered ${response.status} with ${text.slice(0, 160)} // server log: ${readFileSync(logPath, "utf8").slice(-600)}`,
      );
    }
    return {
      status: response.status,
      body: parsed,
      privacy: {
        store: response.headers.get("Cache-Control"),
        referrer: response.headers.get("Referrer-Policy"),
        robots: response.headers.get("X-Robots-Tag"),
      },
    };
  };

  // Wait for the server, which at this point serves an empty database.
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      const probe = await http("/api/strategy-requests/resolve", {
        token: randomBytes(24).toString("base64url"),
      });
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
    const folder = join(tmpdir(), `edenforge-p4-${suffix}-${last}`);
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

  const requesterA = "p4-requester-a-" + suffix;
  const requesterB = "p4-requester-b-" + suffix;
  const contributorA = "p4-contributor-a-" + suffix;
  const contributorB = "p4-contributor-b-" + suffix;
  const doomed = "p4-deleted-" + suffix;

  const contribute = (account: string, command: ContributorCommand) =>
    as(account, (tx) => runContributorCommand(tx, account, command));
  const review = (account: string, command: ReviewCommand) =>
    as(account, (tx) => runReviewCommand(tx, account, command));
  // Since P9b (F42-3) the saved marker needs evidence that the account copied that revision. A tombstone is
  // that evidence (a deleted copy was still a copy), so these marker checks do not depend on the copy flow,
  // which tests/strategy-requests-p9b.integration.ts covers.
  const recordCopy = (
    account: string,
    requestId: string,
    proposal: string,
    revision: number,
  ) =>
    maintain(
      sql`insert into edenforge.team_deletions(user_id,team_id,origin)
        values (${account},${randomUUID()}::uuid,${proposalOrigin(requestId, proposal, revision)})`,
    );

  // ======================================================= a real S3 schema
  await migrateTo(12);
  await seedCatalog(owner.db);
  const [s3] = await run(
    owner.db,
    sql`select schema_capability,
      to_regprocedure('edenforge.strategy_proposal_command(uuid,uuid,text,uuid,text,uuid,integer,jsonb)') is null as no_author,
      to_regprocedure('edenforge.strategy_marker_command(uuid,uuid,text,uuid,uuid,integer,jsonb)') is null as no_marker
    from edenforge.cloud_team_control_backing`,
  );
  assert.deepEqual(s3, {
    schema_capability: 3,
    no_author: true,
    no_marker: true,
  });
  const anyRequest = requestId();
  for (const work of [
    () => as(contributorA, (tx) => strategyContributions(tx, contributorA)),
    () =>
      as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, anyRequest, "all"),
      ),
    () =>
      as(requesterA, (tx) =>
        strategyRequestContributors(tx, requesterA, anyRequest),
      ),
    () =>
      contribute(contributorA, {
        generation: randomUUID(),
        commandId: commandId(),
        operation: {
          kind: "withdraw",
          requestId: anyRequest,
          proposalId: proposalId(),
          expectedRevision: 1,
        },
      }),
    () =>
      review(requesterA, {
        generation: randomUUID(),
        commandId: commandId(),
        operation: {
          kind: "seen",
          requestId: anyRequest,
          proposalId: proposalId(),
          revision: 1,
        },
      }),
  ])
    await refuses(work(), "strategy-requests-unavailable");
  for (const path of [
    "/api/strategy-requests/contributions",
    `/api/strategy-requests/${anyRequest}/proposals`,
    `/api/strategy-requests/${anyRequest}/contributors`,
  ]) {
    const response = await http(path);
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: "session-expired" });
    assert.deepEqual(response.privacy, privacy);
  }
  t.diagnostic(
    "F: on a real capability-3 schema every contributor and review call fails closed with the installation-wide code, with no missing function reaching the client",
  );

  // ================= capability 4 with the shipped schema, still unactivated
  await migrateTo(17);
  await refuses(
    as(contributorA, (tx) => strategyContributions(tx, contributorA)),
    "strategy-requests-unavailable",
  );
  await refuses(
    as(requesterA, (tx) =>
      strategyRequestProposals(tx, requesterA, anyRequest, "all"),
    ),
    "strategy-requests-unavailable",
  );
  t.diagnostic(
    "F: a migrated but unactivated capability-4 installation refuses the new reads and commands with the same code",
  );

  // ============================================================ activation
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"b".repeat(40)} where singleton`,
  );
  const [control] = await run(
    owner.db,
    sql`select generation from edenforge.cloud_team_control_backing`,
  );
  const generation = String(control.generation);
  const forms = (
    await run(
      owner.db,
      sql`select id from edenforge.character_forms order by id limit 6`,
    )
  ).map((row) => String(row.id));
  assert.equal(forms.length, 6);

  /** A request of `account`, with its link, built the way P3 builds one. */
  async function makeRequest(account: string, title: string) {
    const id = requestId();
    // This rehearsal needs more requests in one day than the requester's own
    // budget allows, so it moves that account to the next day. The budget
    // itself is proven on accounts of its own, below.
    await maintain(
      sql`delete from edenforge.strategy_write_budget
        where owner_id=${account} and kind='request'`,
    );
    const preview = await as(account, (tx) =>
      previewStrategySnapshot(
        tx,
        account,
        {
          kind: "create",
          requestId: id,
          source: "guest-published",
          disclosure: { stellar: true, rarity: true, points: false },
          expiresInDays: 7,
          collection: {
            forms: Object.fromEntries(
              forms.map((form) => [form, { owned: true, stellar: false }]),
            ),
            points: {},
          },
        },
        ring,
      ),
    );
    await as(account, (tx) =>
      runStrategyCommand(
        tx,
        account,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "create",
            requestId: id,
            metadata: { title, description: "Synthetic P4 request." },
            disclosure: preview.disclosure,
            snapshot: preview.snapshot,
            expiresAt: preview.expiresAt,
            review: preview.review,
            linkNamespace: randomUUID(),
          },
        },
        ring,
      ),
    );
    const url = (
      await as(account, (tx) =>
        strategyRequestLink(tx, account, id, origin, ring),
      )
    ).url;
    return { id, token: readRequestToken(new URL(url).hash)! };
  }

  const first = await makeRequest(requesterA, "P4 first request");

  // ===================================================== submit and read back
  const firstProposal = proposalId();
  const firstEnvelope = envelopeFor(forms, "Open with the fast slot.");
  const submitOperation: Extract<
    ContributorCommand["operation"],
    { kind: "submit" }
  > = {
    kind: "submit",
    requestId: first.id,
    proposalId: firstProposal,
    token: first.token,
    expectedSnapshotVersion: 1,
    alias: "Alder",
    content: firstEnvelope,
  };
  const submitCommand: ContributorCommand = {
    generation,
    commandId: commandId(),
    operation: submitOperation,
  };
  const submitted = await contribute(contributorA, submitCommand);
  assert.deepEqual(submitted, {
    generation,
    commandId: submitCommand.commandId,
    requestId: first.id,
    proposalId: firstProposal,
    handle: 1,
    revision: 1,
    snapshotVersion: 1,
    state: "active",
    changed: true,
  });

  const mine = await as(contributorA, (tx) =>
    strategyContributions(tx, contributorA),
  );
  assert.equal(mine.generation, generation);
  assert.equal(mine.contributions.length, 1);
  const [onlyMine] = mine.contributions;
  assert.equal(onlyMine.requestTitle, "P4 first request");
  assert.equal(onlyMine.requestStatus, "open");
  assert.equal(onlyMine.status, "active");
  assert.equal(onlyMine.handle, 1);
  assert.equal(onlyMine.earlierSnapshot, false);
  assert.equal(onlyMine.editable, true);
  // Every supported field survives storage exactly as it was sent.
  assert.deepEqual(onlyMine.content, firstEnvelope);
  // The author's list names no account and no owner at all.
  assert.ok(!JSON.stringify(mine).includes(requesterA));
  assert.ok(!JSON.stringify(mine).includes(contributorA));

  const seenByRequester = await as(requesterA, (tx) =>
    strategyRequestProposals(tx, requesterA, first.id, "all"),
  );
  assert.equal(seenByRequester.proposals.length, 1);
  const [reviewed] = seenByRequester.proposals;
  assert.equal(reviewed.handle, 1);
  assert.equal(reviewed.alias, "Alder");
  assert.equal(reviewed.unread, true);
  assert.equal(reviewed.seenRevision, 0);
  assert.equal(reviewed.savedRevision, null);
  assert.equal(reviewed.savedAt, null);
  assert.equal(reviewed.earlierSnapshot, false);
  assert.deepEqual(reviewed.content, firstEnvelope);
  assert.ok(!JSON.stringify(seenByRequester).includes(contributorA));
  const roster = await as(requesterA, (tx) =>
    strategyRequestContributors(tx, requesterA, first.id),
  );
  assert.deepEqual(
    roster.contributors.map((entry) => [
      entry.handle,
      entry.alias,
      entry.blocked,
    ]),
    [[1, "Alder", false]],
  );
  assert.ok(!JSON.stringify(roster).includes(contributorA));
  t.diagnostic(
    "A, D: a submission stores every supported formation, sidekick, explanation, guidance and video field unchanged, and both read models carry the stable handle and never an account identifier",
  );

  // ======================================== idempotency and command identity
  assert.deepEqual(await contribute(contributorA, submitCommand), submitted);
  await refuses(
    contribute(contributorA, {
      ...submitCommand,
      operation: { ...submitOperation, alias: "Different" },
    }),
    "command-conflict",
  );
  // A command whose own timestamp is outside the replay window is refused, and
  // one from the future is refused as well.
  for (const offset of [-169 * 3_600_000, 10 * 60_000])
    await refuses(
      contribute(contributorA, {
        generation,
        commandId: commandId(offset),
        operation: {
          ...submitOperation,
          proposalId: proposalId(),
        },
      }),
      "command-expired",
    );
  // A command bound to another recovery generation never reaches a receipt.
  await refuses(
    contribute(contributorA, {
      generation: randomUUID(),
      commandId: commandId(),
      operation: { ...submitOperation, proposalId: proposalId() },
    }),
    "stale-generation",
  );
  const [afterReplays] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_proposals where request_id=${first.id}::uuid) as proposals,
      (select count(*)::int from edenforge.strategy_commands where owner_id=${contributorA}) as receipts,
      (select count from edenforge.strategy_write_budget
        where owner_id=${contributorA} and kind='proposal') as budget`,
  );
  assert.deepEqual(afterReplays, { proposals: 1, receipts: 1, budget: 1 });
  t.diagnostic(
    "B: one command identity writes once; a replay returns the original result, a changed input under it conflicts, an out-of-window identity is refused, and the quota is charged exactly once",
  );

  // ============================================= fifty concurrent duplicates
  const stormProposal = proposalId();
  const storm: ContributorCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: first.id,
      proposalId: stormProposal,
      token: first.token,
      expectedSnapshotVersion: 1,
      alias: "Alder",
      content: envelopeFor(forms, "A second idea."),
    },
  };
  const stormResults = await Promise.all(
    Array.from({ length: 20 }, () => outcome(contribute(contributorA, storm))),
  );
  assert.deepEqual(
    [...new Set(stormResults)],
    ["(it succeeded)"],
    "every concurrent duplicate settled as the same success",
  );
  const [afterStorm] = await run(
    owner.db,
    sql`select count(*)::int as proposals from edenforge.strategy_proposals
      where request_id=${first.id}::uuid and contributor_id=${contributorA}`,
  );
  assert.equal(afterStorm.proposals, 2);
  t.diagnostic(
    "B: twenty concurrent copies of one command identity apply once, with every attempt accounted for",
  );

  // ========================================= stale snapshots and revisions
  const refreshPreview = await as(requesterA, (tx) =>
    previewStrategySnapshot(
      tx,
      requesterA,
      {
        kind: "refresh",
        requestId: first.id,
        source: "guest-published",
        disclosure: { stellar: true, rarity: false, points: false },
        expectedSnapshotVersion: 1,
        collection: {
          forms: Object.fromEntries(
            forms.slice(0, 3).map((form) => [form, { owned: true }]),
          ),
          points: {},
        },
      },
      ring,
    ),
  );
  const refreshed = await as(requesterA, (tx) =>
    runStrategyCommand(
      tx,
      requesterA,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "refresh",
          requestId: first.id,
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

  const staleSubmit = await refusal(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: first.id,
        proposalId: proposalId(),
        token: first.token,
        expectedSnapshotVersion: 1,
        alias: "Alder",
        content: envelopeFor(forms, "Built on version one."),
      },
    }),
  );
  assert.equal(staleSubmit.code, "snapshot-stale");
  assert.deepEqual(staleSubmit.detail, { currentVersion: 2 });

  const staleEdit = await refusal(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: first.id,
        proposalId: firstProposal,
        expectedRevision: 1,
        expectedSnapshotVersion: 1,
        alias: "Alder",
        content: envelopeFor(forms, "Rebase me."),
      },
    }),
  );
  assert.equal(staleEdit.code, "snapshot-stale");
  assert.deepEqual(staleEdit.detail, { currentVersion: 2 });

  const staleRevision = await refusal(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: first.id,
        proposalId: firstProposal,
        expectedRevision: 9,
        expectedSnapshotVersion: 2,
        alias: "Alder",
        content: envelopeFor(forms, "Wrong revision."),
      },
    }),
  );
  assert.equal(staleRevision.code, "proposal-conflict");
  assert.deepEqual(staleRevision.detail, { currentRevision: 1 });
  t.diagnostic(
    "A, B: a stale snapshot and a stale proposal revision are two distinct refusals, each carrying the one number the approved contract promises",
  );

  // ======================================================== a rebasing edit
  const editedEnvelope = envelopeFor(forms, "Rebased onto version two.");
  const editCommand: ContributorCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "revise",
      requestId: first.id,
      proposalId: firstProposal,
      expectedRevision: 1,
      expectedSnapshotVersion: 2,
      alias: "Alder of the North",
      content: editedEnvelope,
    },
  };
  const edited = await contribute(contributorA, editCommand);
  assert.equal(edited.revision, 2);
  assert.equal(edited.snapshotVersion, 2);
  assert.equal(edited.handle, 1);
  assert.deepEqual(await contribute(contributorA, editCommand), edited);
  // The original submission still replays its own first result.
  assert.deepEqual(await contribute(contributorA, submitCommand), submitted);

  const afterEdit = await as(contributorA, (tx) =>
    strategyContributions(tx, contributorA),
  );
  const editedMine = afterEdit.contributions.find(
    (entry) => entry.proposalId === firstProposal,
  )!;
  assert.deepEqual(editedMine.content, editedEnvelope);
  assert.equal(editedMine.alias, "Alder of the North");
  assert.equal(editedMine.earlierSnapshot, false);
  const stillEarlier = afterEdit.contributions.find(
    (entry) => entry.proposalId === stormProposal,
  )!;
  assert.equal(stillEarlier.snapshotVersion, 1);
  assert.equal(stillEarlier.earlierSnapshot, true);
  const aliases = await as(requesterA, (tx) =>
    strategyRequestContributors(tx, requesterA, first.id),
  );
  assert.deepEqual(aliases.contributors[0].aliasHistory, ["Alder"]);
  t.diagnostic(
    "A: an edit rebases onto the current snapshot, keeps the handle, records the previous alias for moderation, and leaves an untouched proposal on its earlier snapshot",
  );

  // ===================================================== markers and unread
  const seenCommand: ReviewCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "seen",
      requestId: first.id,
      proposalId: firstProposal,
      revision: 2,
    },
  };
  const marked = await review(requesterA, seenCommand);
  assert.equal(marked.kind, "seen");
  assert.equal("seenRevision" in marked && marked.seenRevision, 2);
  assert.deepEqual(await review(requesterA, seenCommand), marked);
  // A later marker naming an older revision never moves the watermark back.
  const backwardsSeen = await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "seen",
      requestId: first.id,
      proposalId: firstProposal,
      revision: 1,
    },
  });
  assert.equal(
    "seenRevision" in backwardsSeen && backwardsSeen.seenRevision,
    2,
  );
  assert.equal("changed" in backwardsSeen && backwardsSeen.changed, false);
  // A marker naming a revision the proposal has not reached is refused rather
  // than clamped: clamping would mark the current revision as read on the
  // strength of a number nobody read.
  await refuses(
    review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "seen",
        requestId: first.id,
        proposalId: firstProposal,
        revision: 99,
      },
    }),
    "proposal-conflict",
  );
  const [unmoved] = await run(
    owner.db,
    sql`select requester_seen_revision from edenforge.strategy_proposals
      where id=${firstProposal}::uuid`,
  );
  assert.equal(Number(unmoved.requester_seen_revision), 2);
  await recordCopy(requesterA, first.id, firstProposal, 2);
  await recordCopy(requesterA, first.id, firstProposal, 1);
  const savedCommand: ReviewCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "save",
      requestId: first.id,
      proposalId: firstProposal,
      revision: 2,
    },
  };
  const saved = await review(requesterA, savedCommand);
  assert.equal("savedRevision" in saved && saved.savedRevision, 2);
  assert.deepEqual(await review(requesterA, savedCommand), saved);
  const savedAt = "savedAt" in saved ? saved.savedAt : null;
  const backwards = await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "save",
      requestId: first.id,
      proposalId: firstProposal,
      revision: 1,
    },
  });
  assert.equal("savedRevision" in backwards && backwards.savedRevision, 2);
  assert.equal("savedAt" in backwards && backwards.savedAt, savedAt);
  assert.equal("changed" in backwards && backwards.changed, false);

  const read = await as(requesterA, (tx) =>
    strategyRequestProposals(tx, requesterA, first.id, "all"),
  );
  const readFirst = read.proposals.find(
    (entry) => entry.proposalId === firstProposal,
  )!;
  assert.equal(readFirst.unread, false);
  assert.equal(readFirst.seenRevision, 2);
  assert.equal(readFirst.savedRevision, 2);
  assert.ok(readFirst.savedAt);
  const unreadOnly = await as(requesterA, (tx) =>
    strategyRequestProposals(tx, requesterA, first.id, "new"),
  );
  assert.deepEqual(
    unreadOnly.proposals.map((entry) => entry.proposalId),
    [stormProposal],
  );
  // An edit after the watermark makes the proposal unread again; the saved
  // marker stays where it was, because it records a save that did happen and
  // never claims a saved team still exists.
  await contribute(contributorA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "revise",
      requestId: first.id,
      proposalId: firstProposal,
      expectedRevision: 2,
      expectedSnapshotVersion: 2,
      alias: "Alder of the North",
      content: envelopeFor(forms, "An edit after it was read."),
    },
  });
  const afterSecondEdit = (
    await as(requesterA, (tx) =>
      strategyRequestProposals(tx, requesterA, first.id, "all"),
    )
  ).proposals.find((entry) => entry.proposalId === firstProposal)!;
  assert.equal(afterSecondEdit.revision, 3);
  assert.equal(afterSecondEdit.seenRevision, 2);
  assert.equal(afterSecondEdit.unread, true);
  assert.equal(afterSecondEdit.savedRevision, 2);
  t.diagnostic(
    "D: the seen watermark takes the greatest revision and never regresses, the saved marker is monotonic and target-state idempotent, and an edit after a read is unread again while the saved marker stands",
  );

  // ================================================= hide, block, and status
  const hideCommand: ReviewCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "hide",
      requestId: first.id,
      proposalId: firstProposal,
      expectedRevision: 2,
    },
  };
  const hidden = await review(requesterA, hideCommand);
  assert.equal(hidden.kind, "hide");
  assert.deepEqual(await review(requesterA, hideCommand), hidden);
  const hiddenStatus = (
    await as(contributorA, (tx) => strategyContributions(tx, contributorA))
  ).contributions.find((entry) => entry.proposalId === firstProposal)!.status;
  assert.equal(hiddenStatus, "not-shown");
  assert.deepEqual(
    (
      await as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, first.id, "all"),
      )
    ).proposals.map((entry) => entry.proposalId),
    [stormProposal],
  );
  const hiddenList = await as(requesterA, (tx) =>
    strategyRequestProposals(tx, requesterA, first.id, "hidden"),
  );
  assert.deepEqual(
    hiddenList.proposals.map((entry) => [
      entry.proposalId,
      entry.hidden,
      entry.blocked,
    ]),
    [[firstProposal, true, false]],
  );

  // A block reaches every proposal of that identity and gives the author the
  // same single status a hide does, so neither can be told from the other.
  const restored = await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "restore",
      requestId: first.id,
      proposalId: firstProposal,
      expectedRevision: "revision" in hidden ? (hidden.revision as number) : 0,
    },
  });
  const blocked = await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "block",
      requestId: first.id,
      handle: 1,
      expectedRevision: "revision" in restored ? restored.revision : 0,
    },
  });
  const blockedStatuses = (
    await as(contributorA, (tx) => strategyContributions(tx, contributorA))
  ).contributions
    .filter((entry) => entry.requestId === first.id)
    .map((entry) => entry.status);
  assert.deepEqual(blockedStatuses, ["not-shown", "not-shown"]);
  assert.equal(
    hiddenStatus,
    blockedStatuses[0],
    "a hidden proposal and a blocked identity are one status to their author",
  );
  assert.deepEqual(
    (
      await as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, first.id, "all"),
      )
    ).proposals,
    [],
  );
  assert.deepEqual(
    (
      await as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, first.id, "hidden"),
      )
    ).proposals.map((entry) => entry.blocked),
    [true, true],
  );
  const blockedRoster = await as(requesterA, (tx) =>
    strategyRequestContributors(tx, requesterA, first.id),
  );
  assert.equal(blockedRoster.contributors[0].blocked, true);
  assert.ok(blockedRoster.contributors[0].blockedAt);
  assert.ok(!JSON.stringify(blockedRoster).includes(contributorA));

  // While blocked, both of the author's write paths are the one generic
  // refusal, and the block follows the identity rather than the alias.
  await refuses(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: first.id,
        proposalId: proposalId(),
        token: first.token,
        expectedSnapshotVersion: 2,
        alias: "A brand new alias",
        content: envelopeFor(forms, "Blocked."),
      },
    }),
    "not-accepting",
  );
  await refuses(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: first.id,
        proposalId: firstProposal,
        expectedRevision: 3,
        expectedSnapshotVersion: 2,
        alias: "A brand new alias",
        content: envelopeFor(forms, "Blocked."),
      },
    }),
    "not-accepting",
  );
  await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "unblock",
      requestId: first.id,
      handle: 1,
      expectedRevision: "revision" in blocked ? blocked.revision : 0,
    },
  });
  assert.equal(
    (
      await as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, first.id, "all"),
      )
    ).proposals.length,
    2,
  );
  // Moderation names a handle that must exist on this request. The handle is
  // resolved inside the command, after the receipt and the expected revision
  // have settled, so this is the answer a first attempt gets.
  const firstRevision = Number(
    (
      await run(
        owner.db,
        sql`select revision from edenforge.strategy_requests where id=${first.id}::uuid`,
      )
    )[0].revision,
  );
  await refuses(
    review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "block",
        requestId: first.id,
        handle: 99,
        expectedRevision: firstRevision,
      },
    }),
    "contributor-unavailable",
  );
  t.diagnostic(
    "C: hide and block are enforced by the read functions for every filter, a block follows the account rather than the alias, unblocking restores visibility, and the author's derived status is one answer for both",
  );

  // ============================================== withdrawal and tombstones
  const current = (
    await as(contributorA, (tx) => strategyContributions(tx, contributorA))
  ).contributions.find((entry) => entry.proposalId === firstProposal)!;
  const withdrawCommand: ContributorCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "withdraw",
      requestId: first.id,
      proposalId: firstProposal,
      expectedRevision: current.revision,
    },
  };
  const withdrawn = await contribute(contributorA, withdrawCommand);
  assert.equal(withdrawn.state, "withdrawn");
  assert.deepEqual(await contribute(contributorA, withdrawCommand), withdrawn);
  const [tombstone] = await run(
    owner.db,
    sql`select content, state from edenforge.strategy_proposals where id=${firstProposal}::uuid`,
  );
  assert.deepEqual(tombstone, {
    content: { version: 1, withdrawn: true },
    state: "withdrawn",
  });
  // Irreversible: no edit brings the content back, and the original submission
  // and edit both still replay their own first results.
  await refuses(
    contribute(contributorA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: first.id,
        proposalId: firstProposal,
        expectedRevision: withdrawn.revision,
        expectedSnapshotVersion: 2,
        alias: "Alder",
        content: envelopeFor(forms, "Bring it back."),
      },
    }),
    "proposal-unavailable",
  );
  assert.deepEqual(await contribute(contributorA, submitCommand), submitted);
  assert.deepEqual(await contribute(contributorA, editCommand), edited);
  const withdrawnMine = (
    await as(contributorA, (tx) => strategyContributions(tx, contributorA))
  ).contributions.find((entry) => entry.proposalId === firstProposal)!;
  assert.equal(withdrawnMine.status, "withdrawn");
  assert.equal(withdrawnMine.editable, false);
  t.diagnostic(
    "A, B, C: withdrawal is irreversible and replaces the content with the approved tombstone, while the earlier command identities still replay their original results",
  );

  // ================================= caps: three per author, forty per request
  const capped = await makeRequest(requesterA, "P4 capacity request");
  const capAttempts: string[] = [];
  for (let n = 0; n < 4; n++)
    capAttempts.push(
      await outcome(
        contribute(contributorB, {
          generation,
          commandId: commandId(),
          operation: {
            kind: "submit",
            requestId: capped.id,
            proposalId: proposalId(),
            token: capped.token,
            expectedSnapshotVersion: 1,
            alias: "Birch",
            content: envelopeFor(forms, `Attempt ${n}`),
          },
        }),
      ),
    );
  assert.deepEqual(capAttempts, [
    "(it succeeded)",
    "(it succeeded)",
    "(it succeeded)",
    "limit-reached",
  ]);
  // A withdrawal frees one of the three; the fourth then fits.
  const birch = await as(contributorB, (tx) =>
    strategyContributions(tx, contributorB),
  );
  const freed = birch.contributions.find(
    (entry) => entry.requestId === capped.id,
  )!;
  await contribute(contributorB, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "withdraw",
      requestId: capped.id,
      proposalId: freed.proposalId,
      expectedRevision: freed.revision,
    },
  });
  assert.equal(
    await outcome(
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: capped.id,
          proposalId: proposalId(),
          token: capped.token,
          expectedSnapshotVersion: 1,
          alias: "Birch",
          content: envelopeFor(forms, "After a withdrawal"),
        },
      }),
    ),
    "(it succeeded)",
  );
  t.diagnostic(
    "A, F: the per-contributor cap of three active proposals holds, a withdrawn proposal no longer counts against it, and every attempt is accounted for",
  );

  // Forty active proposals on one request, then one more.
  const crowd = Array.from({ length: 13 }, (_, n) => `p4-crowd-${n}-${suffix}`);
  const crowdOutcomes: string[] = [];
  let active = 3;
  for (const account of crowd)
    for (let n = 0; n < 3 && active < 40; n++) {
      crowdOutcomes.push(
        await outcome(
          contribute(account, {
            generation,
            commandId: commandId(),
            operation: {
              kind: "submit",
              requestId: capped.id,
              proposalId: proposalId(),
              token: capped.token,
              expectedSnapshotVersion: 1,
              alias: `Crowd ${active}`,
              content: envelopeFor(forms, `Crowd ${active}`),
            },
          }),
        ),
      );
      active++;
    }
  assert.deepEqual([...new Set(crowdOutcomes)], ["(it succeeded)"]);
  const [full] = await run(
    owner.db,
    sql`select count(*)::int as active from edenforge.strategy_proposals
      where request_id=${capped.id}::uuid and state='active'`,
  );
  assert.equal(full.active, 40);
  await refuses(
    contribute(contributorB, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: capped.id,
        proposalId: proposalId(),
        token: capped.token,
        expectedSnapshotVersion: 1,
        alias: "Birch",
        content: envelopeFor(forms, "One too many"),
      },
    }),
    "limit-reached",
  );
  t.diagnostic(
    "F: forty active proposals fit on one request and the forty-first is refused, with every attempt accounted for",
  );

  // ======================================= concurrent handles stay stable
  const race = await makeRequest(requesterB, "P4 handle race");
  const racers = Array.from({ length: 5 }, (_, n) => `p4-racer-${n}-${suffix}`);
  const raceOutcomes = await Promise.all(
    racers.flatMap((account) =>
      Array.from({ length: 3 }, (_, n) =>
        outcome(
          contribute(account, {
            generation,
            commandId: commandId(),
            operation: {
              kind: "submit",
              requestId: race.id,
              proposalId: proposalId(),
              token: race.token,
              expectedSnapshotVersion: 1,
              alias: `Racer ${account.slice(-20)}`,
              content: envelopeFor(forms, `Racer ${n}`),
            },
          }),
        ),
      ),
    ),
  );
  assert.deepEqual([...new Set(raceOutcomes)], ["(it succeeded)"]);
  const handles = await run(
    owner.db,
    sql`select handle from edenforge.strategy_request_contributors
      where request_id=${race.id}::uuid order by handle`,
  );
  assert.deepEqual(
    handles.map((row) => Number(row.handle)),
    [1, 2, 3, 4, 5],
  );
  const [allocator] = await run(
    owner.db,
    sql`select next_handle from edenforge.strategy_requests where id=${race.id}::uuid`,
  );
  assert.equal(Number(allocator.next_handle), 6);
  const raceRoster = await as(requesterB, (tx) =>
    strategyRequestContributors(tx, requesterB, race.id),
  );
  assert.deepEqual(
    raceRoster.contributors.map((entry) => entry.proposals),
    [3, 3, 3, 3, 3],
  );
  t.diagnostic(
    "F: fifteen concurrent first submissions from five accounts allocate handles exactly one to five, with one row and one stable alias per account",
  );

  // =================================== closed, expired, refreshed and replaced
  const closing = await makeRequest(requesterA, "P4 closing request");
  const closingProposal = proposalId();
  await contribute(contributorB, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: closing.id,
      proposalId: closingProposal,
      token: closing.token,
      expectedSnapshotVersion: 1,
      alias: "Birch",
      content: envelopeFor(forms, "Before the close."),
    },
  });
  await as(requesterA, async (tx) =>
    runStrategyCommand(
      tx,
      requesterA,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "close",
          requestId: closing.id,
          expectedRevision: 1,
        },
      },
      ring,
    ),
  );
  for (const work of [
    () =>
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: closing.id,
          proposalId: proposalId(),
          token: closing.token,
          expectedSnapshotVersion: 1,
          alias: "Birch",
          content: envelopeFor(forms, "After the close."),
        },
      }),
    () =>
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "revise",
          requestId: closing.id,
          proposalId: closingProposal,
          expectedRevision: 1,
          expectedSnapshotVersion: 1,
          alias: "Birch",
          content: envelopeFor(forms, "After the close."),
        },
      }),
  ])
    await refuses(work(), "request-closed");
  const closedMine = (
    await as(contributorB, (tx) => strategyContributions(tx, contributorB))
  ).contributions.find((entry) => entry.proposalId === closingProposal)!;
  assert.equal(closedMine.status, "request-closed");
  assert.equal(closedMine.requestStatus, "closed");
  assert.equal(closedMine.editable, false);
  // Withdrawal is the author's own action and a closed request never blocks it.
  assert.equal(
    await outcome(
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "withdraw",
          requestId: closing.id,
          proposalId: closingProposal,
          expectedRevision: closedMine.revision,
        },
      }),
    ),
    "(it succeeded)",
  );

  // Expiry only ever moves forward, so reaching an expired request takes the
  // one sanctioned path: the restore-blocked maintenance window.
  const expiring = await makeRequest(requesterA, "P4 expiring request");
  const expiringProposal = proposalId();
  await contribute(contributorB, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: expiring.id,
      proposalId: expiringProposal,
      token: expiring.token,
      expectedSnapshotVersion: 1,
      alias: "Birch",
      content: envelopeFor(forms, "Before the expiry."),
    },
  });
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
        where id=${expiring.id}::uuid`,
    );
    await tx.execute(
      sql`update edenforge.cloud_team_control set state='ready'`,
    );
  });
  await refuses(
    contribute(contributorB, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: expiring.id,
        proposalId: expiringProposal,
        expectedRevision: 1,
        expectedSnapshotVersion: 1,
        alias: "Birch",
        content: envelopeFor(forms, "After the expiry."),
      },
    }),
    "request-closed",
  );
  const expiredMine = (
    await as(contributorB, (tx) => strategyContributions(tx, contributorB))
  ).contributions.find((entry) => entry.proposalId === expiringProposal)!;
  assert.equal(expiredMine.status, "request-expired");
  assert.equal(expiredMine.requestStatus, "expired");
  assert.equal(expiredMine.editable, false);

  // A replaced link does not disturb the author's own list or their edits: the
  // list is keyed by account and proposal, never by a link.
  const replaceable = await makeRequest(requesterA, "P4 replaceable request");
  const replaceableProposal = proposalId();
  const replaceableSubmit: ContributorCommand = {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: replaceable.id,
      proposalId: replaceableProposal,
      token: replaceable.token,
      expectedSnapshotVersion: 1,
      alias: "Birch",
      content: envelopeFor(forms, "Before the link was replaced."),
    },
  };
  const beforeReplace = await contribute(contributorB, replaceableSubmit);
  await as(requesterA, async (tx) =>
    runStrategyCommand(
      tx,
      requesterA,
      {
        generation,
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
  // The retry carries the token that has since been retired, and still replays.
  assert.deepEqual(
    await contribute(contributorB, replaceableSubmit),
    beforeReplace,
  );
  // A first submission under the retired token is refused.
  await refuses(
    contribute(contributorB, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: replaceable.id,
        proposalId: proposalId(),
        token: replaceable.token,
        expectedSnapshotVersion: 1,
        alias: "Birch",
        content: envelopeFor(forms, "With the old link."),
      },
    }),
    "request-unavailable",
  );
  assert.equal(
    await outcome(
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "revise",
          requestId: replaceable.id,
          proposalId: replaceableProposal,
          expectedRevision: 1,
          expectedSnapshotVersion: 1,
          alias: "Birch",
          content: envelopeFor(forms, "Edited after the replacement."),
        },
      }),
    ),
    "(it succeeded)",
  );
  t.diagnostic(
    "A, B, F: close, expiry and link replacement each give the author their own stable refusal and status, a retry under a retired token still replays, and an edit needs no link at all",
  );

  // ======================================================= daily budgets
  // Each budget is its own counter, so markers cannot spend an author's
  // writes and an author cannot spend the requester's.
  const budgeted = await makeRequest(requesterA, "P4 budget request");
  const budgetAuthor = "p4-budget-" + suffix;
  const budgetProposal = proposalId();
  await contribute(budgetAuthor, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: budgeted.id,
      proposalId: budgetProposal,
      token: budgeted.token,
      expectedSnapshotVersion: 1,
      alias: "Dogwood",
      content: envelopeFor(forms, "A budgeted proposal."),
    },
  });
  const [spent] = await run(
    owner.db,
    sql`select kind, count from edenforge.strategy_write_budget where owner_id=${budgetAuthor}`,
  );
  assert.deepEqual(spent, { kind: "proposal", count: 1 });
  await maintain(
    sql`update edenforge.strategy_write_budget set count=20
      where owner_id=${budgetAuthor} and kind='proposal'`,
  );
  for (const work of [
    () =>
      contribute(budgetAuthor, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: budgeted.id,
          proposalId: proposalId(),
          token: budgeted.token,
          expectedSnapshotVersion: 1,
          alias: "Dogwood",
          content: envelopeFor(forms, "Past the budget."),
        },
      }),
    () =>
      contribute(budgetAuthor, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "revise",
          requestId: budgeted.id,
          proposalId: budgetProposal,
          expectedRevision: 1,
          expectedSnapshotVersion: 1,
          alias: "Dogwood",
          content: envelopeFor(forms, "Past the budget."),
        },
      }),
    () =>
      contribute(budgetAuthor, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "withdraw",
          requestId: budgeted.id,
          proposalId: budgetProposal,
          expectedRevision: 1,
        },
      }),
  ])
    await refuses(work(), "quota-exceeded");
  // The requester's own marker budget is separate and far larger.
  const budgetMarker = await review(requesterA, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "seen",
      requestId: budgeted.id,
      proposalId: budgetProposal,
      revision: 1,
    },
  });
  assert.equal("seenRevision" in budgetMarker && budgetMarker.seenRevision, 1);
  await maintain(
    sql`update edenforge.strategy_write_budget set count=200
      where owner_id=${requesterA} and kind='marker'`,
  );
  await recordCopy(requesterA, budgeted.id, budgetProposal, 1);
  await refuses(
    review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "save",
        requestId: budgeted.id,
        proposalId: budgetProposal,
        revision: 1,
      },
    }),
    "quota-exceeded",
  );
  await maintain(
    sql`delete from edenforge.strategy_write_budget where owner_id=${requesterA}`,
  );
  t.diagnostic(
    "A, D: the daily proposal budget covers submit, edit and withdraw, and the requester's marker budget is a separate counter with its own ceiling",
  );

  // =========================================================== isolation
  for (const work of [
    () =>
      as(requesterB, (tx) =>
        strategyRequestProposals(tx, requesterB, first.id, "all"),
      ),
    () =>
      as(requesterB, (tx) =>
        strategyRequestProposals(tx, requesterB, first.id, "hidden"),
      ),
    () =>
      as(requesterB, (tx) =>
        strategyRequestContributors(tx, requesterB, first.id),
      ),
    () =>
      as(contributorA, (tx) =>
        strategyRequestProposals(tx, contributorA, first.id, "all"),
      ),
    () =>
      review(requesterB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "hide",
          requestId: first.id,
          proposalId: stormProposal,
          expectedRevision: 1,
        },
      }),
    () =>
      review(requesterB, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "seen",
          requestId: first.id,
          proposalId: stormProposal,
          revision: 1,
        },
      }),
  ])
    await refuses(work(), "request-unavailable");
  // Another author's proposal is not the author's to edit or withdraw.
  for (const kind of ["revise", "withdraw"] as const)
    await refuses(
      contribute(contributorB, {
        generation,
        commandId: commandId(),
        operation:
          kind === "withdraw"
            ? {
                kind,
                requestId: first.id,
                proposalId: stormProposal,
                expectedRevision: 1,
              }
            : {
                kind,
                requestId: first.id,
                proposalId: stormProposal,
                expectedRevision: 1,
                expectedSnapshotVersion: 2,
                alias: "Birch",
                content: envelopeFor(forms, "Not mine."),
              },
      }),
      "proposal-unavailable",
    );
  const otherContributions = await as(contributorB, (tx) =>
    strategyContributions(tx, contributorB),
  );
  assert.ok(
    otherContributions.contributions.every(
      (entry) => entry.requestId !== first.id,
    ),
  );
  // A request of someone else's reads as unavailable through the owner's own
  // detail route too, so a second requester learns nothing.
  assert.equal(
    (await as(requesterB, (tx) => strategyOverview(tx, requesterB))).requests
      .map((entry) => entry.id)
      .includes(first.id),
    false,
  );
  t.diagnostic(
    "F: a second requester, a second author and a contributor each see nothing of another account's proposals, contributors or moderation, through every read and every command",
  );

  // ===================================================== account deletion
  const doomedRequest = await makeRequest(requesterA, "P4 deletion request");
  const doomedProposal = proposalId();
  await contribute(doomed, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: doomedRequest.id,
      proposalId: doomedProposal,
      token: doomedRequest.token,
      expectedSnapshotVersion: 1,
      alias: "Cedar",
      content: envelopeFor(forms, "From an account about to go."),
    },
  });
  await contribute(contributorB, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: doomedRequest.id,
      proposalId: proposalId(),
      token: doomedRequest.token,
      expectedSnapshotVersion: 1,
      alias: "Birch",
      content: envelopeFor(forms, "From an account that stays."),
    },
  });
  await purgeAccount(owner.db, doomed);
  const afterPurge = await as(requesterA, (tx) =>
    strategyRequestProposals(tx, requesterA, doomedRequest.id, "all"),
  );
  assert.deepEqual(
    afterPurge.proposals.map((entry) => entry.handle),
    [2],
  );
  const [purged] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_proposals where contributor_id=${doomed}) as proposals,
      (select count(*)::int from edenforge.strategy_request_contributors where contributor_id=${doomed}) as rows,
      (select count(*)::int from edenforge.strategy_commands where owner_id=${doomed}) as receipts,
      (select next_handle from edenforge.strategy_requests where id=${doomedRequest.id}::uuid) as next_handle`,
  );
  assert.deepEqual(purged, {
    proposals: 0,
    rows: 0,
    receipts: 0,
    next_handle: 3,
  });
  // A deleted account reads nothing and writes nothing.
  await refuses(
    as(doomed, (tx) => strategyContributions(tx, doomed)),
    "account-unavailable",
  );
  await refuses(
    contribute(doomed, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: doomedRequest.id,
        proposalId: proposalId(),
        token: doomedRequest.token,
        expectedSnapshotVersion: 1,
        alias: "Cedar",
        content: envelopeFor(forms, "After deletion."),
      },
    }),
    "account-unavailable",
  );
  // The requester's own deletion takes the request and its proposals with it,
  // and the remaining author is told only that the request is unavailable.
  await purgeAccount(owner.db, requesterB);
  const orphaned = await as(racers[0], (tx) =>
    strategyContributions(tx, racers[0]),
  );
  assert.deepEqual(orphaned.contributions, []);
  const [gone] = await run(
    owner.db,
    sql`select count(*)::int as requests from edenforge.strategy_requests where id=${race.id}::uuid`,
  );
  assert.equal(gone.requests, 0);
  t.diagnostic(
    "F: an author's deletion removes their proposals, contributor rows and receipts without reassigning a handle, and a requester's deletion takes their requests and every proposal on them",
  );

  // ========================== one serialization contract for the receipts
  // Request writes, proposal writes and markers all land in the same
  // `strategy_commands` inventory and the same `strategy_command_counts` row,
  // so they all take the same per-account lock. These rounds mix the three
  // families against one authenticated account and account for every attempt.
  const clearBudget = (account: string) =>
    maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${account}`,
    );
  const receiptState = async (account: string) =>
    (
      await run(
        owner.db,
        sql`select (select count(*)::int from edenforge.strategy_commands where owner_id=${account}) as receipts,
          (select receipts from edenforge.strategy_command_counts where owner_id=${account}) as counted`,
      )
    )[0];
  const requestRevision = async (id: string) =>
    Number(
      (
        await run(
          owner.db,
          sql`select revision from edenforge.strategy_requests where id=${id}::uuid`,
        )
      )[0].revision,
    );
  const proposalRevision = async (id: string) =>
    Number(
      (
        await run(
          owner.db,
          sql`select revision from edenforge.strategy_proposals where id=${id}::uuid`,
        )
      )[0].revision,
    );

  // A requester of its own, because the account above is already at the open
  // request limit this rehearsal has been exercising.
  const hostOwner = "p4-host-owner-" + suffix;
  const lane = "p4-lane-" + suffix;
  const laneGuest = "p4-lane-guest-" + suffix;
  const laneRequest = await makeRequest(lane, "P4 lane request");
  const host = await makeRequest(hostOwner, "P4 host request");
  const laneProposal = proposalId();
  await contribute(lane, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: host.id,
      proposalId: laneProposal,
      token: host.token,
      expectedSnapshotVersion: 1,
      alias: "Lane",
      content: envelopeFor(forms, "A proposal on another account's request."),
    },
  });
  const guestProposal = proposalId();
  await contribute(laneGuest, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: laneRequest.id,
      proposalId: guestProposal,
      token: laneRequest.token,
      expectedSnapshotVersion: 1,
      alias: "Guest",
      content: envelopeFor(forms, "A proposal on the lane request."),
    },
  });

  const laneEdit = (title: string, revision: number, id = commandId()) =>
    as(lane, (tx) =>
      runStrategyCommand(
        tx,
        lane,
        {
          generation,
          commandId: id,
          operation: {
            kind: "edit",
            requestId: laneRequest.id,
            expectedRevision: revision,
            metadata: { title, description: "Synthetic P4 request." },
          },
        },
        ring,
      ),
    );
  const laneRevise = (note: string, revision: number, id = commandId()) =>
    contribute(lane, {
      generation,
      commandId: id,
      operation: {
        kind: "revise",
        requestId: host.id,
        proposalId: laneProposal,
        expectedRevision: revision,
        expectedSnapshotVersion: 1,
        alias: "Lane",
        content: envelopeFor(forms, note),
      },
    });
  const laneMarker = (kind: "seen" | "save", revision: number) =>
    review(lane, {
      generation,
      commandId: commandId(),
      operation: {
        kind,
        requestId: laneRequest.id,
        proposalId: guestProposal,
        revision,
      },
    });

  await recordCopy(lane, laneRequest.id, guestProposal, 1);
  await clearBudget(lane);
  const beforeMixed = await receiptState(lane);
  const mixed = await Promise.all([
    outcome(
      laneEdit(
        "P4 lane request, edited",
        await requestRevision(laneRequest.id),
      ),
    ),
    outcome(laneRevise("Revised while the request was edited.", 1)),
    outcome(laneMarker("seen", 1)),
    outcome(laneMarker("save", 1)),
  ]);
  assert.deepEqual(
    mixed,
    ["(it succeeded)", "(it succeeded)", "(it succeeded)", "(it succeeded)"],
    "a request write, a proposal write and two markers of one account all settled",
  );
  const afterMixed = await receiptState(lane);
  assert.equal(Number(afterMixed.receipts), Number(beforeMixed.receipts) + 4);
  assert.equal(Number(afterMixed.counted), Number(afterMixed.receipts));
  const [mixedBudgets] = await run(
    owner.db,
    sql`select
      coalesce((select count from edenforge.strategy_write_budget where owner_id=${lane} and kind='request'),0) as request,
      coalesce((select count from edenforge.strategy_write_budget where owner_id=${lane} and kind='proposal'),0) as proposal,
      coalesce((select count from edenforge.strategy_write_budget where owner_id=${lane} and kind='marker'),0) as marker`,
  );
  assert.deepEqual(
    {
      request: Number(mixedBudgets.request),
      proposal: Number(mixedBudgets.proposal),
      marker: Number(mixedBudgets.marker),
    },
    { request: 1, proposal: 1, marker: 2 },
    "each family charged its own quota exactly once",
  );

  // One command identity offered to two different families at once. Without a
  // shared lock the loser would reach the receipt primary key; with it, the
  // loser reads the winner's receipt and refuses on the fingerprint instead.
  const crossFamily = commandId();
  const crossOutcomes = await Promise.all([
    outcome(
      laneEdit(
        "P4 lane request, again",
        await requestRevision(laneRequest.id),
        crossFamily,
      ),
    ),
    outcome(laneRevise("Revised under a shared identity.", 2, crossFamily)),
  ]);
  assert.equal(
    crossOutcomes.filter((entry) => entry === "(it succeeded)").length,
    1,
    "exactly one family kept the shared command identity",
  );
  assert.deepEqual(
    crossOutcomes.filter((entry) => entry !== "(it succeeded)"),
    ["command-conflict"],
    "the other was refused as a conflict, never as a duplicate key",
  );
  const [crossReceipt] = await run(
    owner.db,
    sql`select operation from edenforge.strategy_commands
      where owner_id=${lane} and command_id=${crossFamily}::uuid`,
  );
  assert.ok(["edit", "revise"].includes(String(crossReceipt.operation)));
  const afterCross = await receiptState(lane);
  assert.equal(Number(afterCross.receipts), Number(afterMixed.receipts) + 1);
  assert.equal(Number(afterCross.counted), Number(afterCross.receipts));
  t.diagnostic(
    "B: request, proposal and marker commands of one account serialize on a single lock over the shared receipt inventory; a command identity offered to two families applies once and the other is a conflict, with the receipt count and every quota exact",
  );

  // ================================= distinct commands at the capacity edge
  const seedReceipts = async (account: string, total: number) => {
    await maintain(
      sql`delete from edenforge.strategy_commands where owner_id=${account}`,
    );
    if (total > 0)
      await maintain(
        sql`insert into edenforge.strategy_commands
          (owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
        select ${account},
          overlay(overlay(gen_random_uuid()::text placing '7' from 15 for 1)
            placing '8' from 20 for 1)::uuid,
          'close', gen_random_uuid(),
          encode(sha256(convert_to(g::text,'UTF8')),'hex'), '{}'::jsonb,
          statement_timestamp()+interval '100 hours'
        from generate_series(1,${total}) g`,
      );
    await maintain(
      sql`insert into edenforge.strategy_command_counts(owner_id,receipts) values(${account},${total})
        on conflict(owner_id) do update set receipts=excluded.receipts`,
    );
  };

  await clearBudget(lane);
  await seedReceipts(lane, 191);
  await assert.doesNotReject(laneMarker("seen", 1));
  assert.equal(Number((await receiptState(lane)).receipts), 192);
  // Markers stop short of the ceiling, so review traffic can never starve the
  // request and proposal commands, which keep the whole inventory.
  await refuses(laneMarker("save", 1), "receipt-capacity");
  await assert.doesNotReject(
    laneEdit("P4 lane request at 192", await requestRevision(laneRequest.id)),
  );
  assert.equal(Number((await receiptState(lane)).receipts), 193);
  await clearBudget(lane);
  await seedReceipts(lane, 255);
  await assert.doesNotReject(
    laneEdit("P4 lane request at 255", await requestRevision(laneRequest.id)),
  );
  const atCeiling = await receiptState(lane);
  assert.equal(Number(atCeiling.receipts), 256);
  assert.equal(Number(atCeiling.counted), 256);
  for (const work of [
    async () =>
      laneEdit("P4 lane request at 256", await requestRevision(laneRequest.id)),
    async () => laneMarker("seen", 1),
    async () =>
      laneRevise("Past the ceiling.", await proposalRevision(laneProposal)),
  ])
    await refuses(work(), "receipt-capacity");
  assert.equal(Number((await receiptState(lane)).receipts), 256);
  await seedReceipts(lane, 0);
  await clearBudget(lane);
  t.diagnostic(
    "B: a marker is refused once an account holds 192 of its 256 receipts while request and proposal commands keep the full ceiling, and at 256 every family is refused without writing a receipt",
  );

  // ============================================= marker churn, measured
  const churnRounds = 25;
  for (let round = 0; round < churnRounds; round++) {
    const answer = await laneMarker("seen", 1);
    assert.equal(
      "changed" in answer && answer.changed,
      false,
      `round ${round} moved a watermark that was already there`,
    );
  }
  const [churn] = await run(
    owner.db,
    sql`select count(*)::int as receipts,
      max(extract(epoch from (expires_at-created_at)))::int as longest,
      min(extract(epoch from (expires_at-created_at)))::int as shortest
      from edenforge.strategy_commands where owner_id=${lane} and operation='seen'`,
  );
  assert.equal(Number(churn.receipts), churnRounds);
  // A marker receipt lives a day, not the week a request or proposal command
  // needs, so ordinary review traffic leaves the inventory as it found it.
  assert.ok(Number(churn.longest) <= 24 * 3600 + 120);
  assert.ok(Number(churn.shortest) >= 24 * 3600 - 120);
  const [laneWatermark] = await run(
    owner.db,
    sql`select requester_seen_revision from edenforge.strategy_proposals
      where id=${guestProposal}::uuid`,
  );
  assert.equal(Number(laneWatermark.requester_seen_revision), 1);
  t.diagnostic(
    `D: ${churnRounds} repeated reads of an already-seen revision each answered unchanged, left the watermark at 1, and consumed ${churnRounds} receipts that expire in 24 hours rather than 168`,
  );
  await seedReceipts(lane, 0);
  await clearBudget(lane);

  // =================================== the lock hierarchy, held and observed
  // Every Strategy mutation takes the acting account's protection, then the
  // requester's, then the request row, then the proposal row. An account purge
  // takes its account's protection exclusively before it removes that
  // account's requests, so a command that took the row first could invert the
  // order against it. These probes run on a second connection while the
  // command's own transaction is still open, so the locks are still held.
  const hierarchy = await as(lane, async (tx) => {
    await runContributorCommand(tx, lane, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: host.id,
        proposalId: laneProposal,
        expectedRevision: await proposalRevision(laneProposal),
        expectedSnapshotVersion: 1,
        alias: "Lane",
        content: envelopeFor(forms, "Revised while the locks are observed."),
      },
    });
    const probe = async (statement: ReturnType<typeof sql>) =>
      Object.values((await run(owner.db, statement))[0])[0];
    return {
      requesterExclusive: await probe(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${hostOwner},983041)) as held`,
      ),
      requesterShared: await probe(
        sql`select pg_try_advisory_xact_lock_shared(hashtextextended(${hostOwner},983041)) as held`,
      ),
      authorExclusive: await probe(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${lane},983041)) as held`,
      ),
      row: await outcome(
        run(
          owner.db,
          sql`select 1 from edenforge.strategy_requests where id=${host.id}::uuid for update nowait`,
        ),
      ),
    };
  });
  assert.equal(
    hierarchy.requesterExclusive,
    false,
    "the requester's protection was not held while its request row was",
  );
  assert.equal(hierarchy.requesterShared, true);
  assert.equal(hierarchy.authorExclusive, false);
  assert.match(String(hierarchy.row), /lock/);
  t.diagnostic(
    "B: a contributor command holds the author's protection, the requester's protection and the request row at once, in that order, so it can never take the row ahead of the protection a purge acquires first",
  );

  // ============================== contributor commands against a live purge
  // Each round races one real command against a real purge of the account it
  // depends on. Every attempt is accounted for, a deadlock is never one of the
  // answers, and nothing of the purged account survives either way.
  const purgeRaces: {
    label: string;
    outcome: string;
    survivors: Record<string, unknown>;
  }[] = [];
  for (const kind of ["submit", "revise", "withdraw"] as const) {
    const victim = `p4-purged-host-${kind}-` + suffix;
    const racer = `p4-purge-racer-${kind}-` + suffix;
    const target = await makeRequest(victim, `P4 purge race (${kind})`);
    const racerProposal = proposalId();
    if (kind !== "submit")
      await contribute(racer, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: target.id,
          proposalId: racerProposal,
          token: target.token,
          expectedSnapshotVersion: 1,
          alias: "Racer",
          content: envelopeFor(forms, "Before the purge."),
        },
      });
    const command: ContributorCommand =
      kind === "submit"
        ? {
            generation,
            commandId: commandId(),
            operation: {
              kind: "submit",
              requestId: target.id,
              proposalId: racerProposal,
              token: target.token,
              expectedSnapshotVersion: 1,
              alias: "Racer",
              content: envelopeFor(forms, "During the purge."),
            },
          }
        : kind === "revise"
          ? {
              generation,
              commandId: commandId(),
              operation: {
                kind: "revise",
                requestId: target.id,
                proposalId: racerProposal,
                expectedRevision: 1,
                expectedSnapshotVersion: 1,
                alias: "Racer",
                content: envelopeFor(forms, "During the purge."),
              },
            }
          : {
              generation,
              commandId: commandId(),
              operation: {
                kind: "withdraw",
                requestId: target.id,
                proposalId: racerProposal,
                expectedRevision: 1,
              },
            };
    const [raced] = await Promise.all([
      outcome(contribute(racer, command)),
      purgeAccount(owner.db, victim),
    ]);
    const [survivors] = await run(
      owner.db,
      sql`select (select count(*)::int from edenforge.strategy_requests where owner_id=${victim}) as requests,
        (select count(*)::int from edenforge.strategy_proposals where request_id=${target.id}::uuid) as proposals,
        (select count(*)::int from edenforge.strategy_request_contributors where request_id=${target.id}::uuid) as contributors`,
    );
    purgeRaces.push({ label: kind, outcome: raced, survivors });
  }
  for (const race of purgeRaces) {
    assert.ok(
      [
        "(it succeeded)",
        "request-unavailable",
        "not-accepting",
        "proposal-unavailable",
        "request-closed",
      ].includes(race.outcome),
      `${race.label} answered ${race.outcome}`,
    );
    assert.deepEqual(
      {
        requests: Number(race.survivors.requests),
        proposals: Number(race.survivors.proposals),
        contributors: Number(race.survivors.contributors),
      },
      { requests: 0, proposals: 0, contributors: 0 },
      `${race.label} left rows behind for a purged requester`,
    );
  }

  // A contributor purge against moderation of that same contributor.
  const moderatedHost = await makeRequest(hostOwner, "P4 moderation race");
  const leaving = "p4-leaving-" + suffix;
  const leavingProposal = proposalId();
  await contribute(leaving, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "submit",
      requestId: moderatedHost.id,
      proposalId: leavingProposal,
      token: moderatedHost.token,
      expectedSnapshotVersion: 1,
      alias: "Leaving",
      content: envelopeFor(forms, "Before moderation and a purge."),
    },
  });
  const [moderationRace] = await Promise.all([
    outcome(
      review(hostOwner, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "hide",
          requestId: moderatedHost.id,
          proposalId: leavingProposal,
          expectedRevision: await requestRevision(moderatedHost.id),
        },
      }),
    ),
    purgeAccount(owner.db, leaving),
  ]);
  assert.ok(
    ["(it succeeded)", "proposal-unavailable", "revision-conflict"].includes(
      moderationRace,
    ),
    `moderation against a contributor purge answered ${moderationRace}`,
  );
  const [afterModerationRace] = await run(
    owner.db,
    sql`select (select count(*)::int from edenforge.strategy_proposals where contributor_id=${leaving}) as proposals,
      (select count(*)::int from edenforge.strategy_request_contributors where contributor_id=${leaving}) as rows,
      (select count(*)::int from edenforge.strategy_request_blocks where contributor_id=${leaving}) as blocks`,
  );
  assert.deepEqual(
    {
      proposals: Number(afterModerationRace.proposals),
      rows: Number(afterModerationRace.rows),
      blocks: Number(afterModerationRace.blocks),
    },
    { proposals: 0, rows: 0, blocks: 0 },
  );

  // Close, refresh, replace and a submission, all at once on one request.
  const contended = await makeRequest(hostOwner, "P4 contended request");
  const contender = "p4-contender-" + suffix;
  const contendedRevision = await requestRevision(contended.id);
  const contendedPreview = await as(hostOwner, (tx) =>
    previewStrategySnapshot(
      tx,
      hostOwner,
      {
        kind: "refresh",
        requestId: contended.id,
        source: "guest-published",
        disclosure: { stellar: true, rarity: false, points: false },
        expectedSnapshotVersion: 1,
        collection: {
          forms: Object.fromEntries(
            forms.slice(0, 2).map((form) => [form, { owned: true }]),
          ),
          points: {},
        },
      },
      ring,
    ),
  );
  await clearBudget(hostOwner);
  const contention = await Promise.all([
    outcome(
      as(hostOwner, (tx) =>
        runStrategyCommand(
          tx,
          hostOwner,
          {
            generation,
            commandId: commandId(),
            operation: {
              kind: "close",
              requestId: contended.id,
              expectedRevision: contendedRevision,
            },
          },
          ring,
        ),
      ),
    ),
    outcome(
      as(hostOwner, (tx) =>
        runStrategyCommand(
          tx,
          hostOwner,
          {
            generation,
            commandId: commandId(),
            operation: {
              kind: "refresh",
              requestId: contended.id,
              expectedRevision: contendedRevision,
              expectedSnapshotVersion: 1,
              disclosure: contendedPreview.disclosure,
              snapshot: contendedPreview.snapshot,
              expiresAt: contendedPreview.expiresAt,
              review: contendedPreview.review,
            },
          },
          ring,
        ),
      ),
    ),
    outcome(
      as(hostOwner, (tx) =>
        runStrategyCommand(
          tx,
          hostOwner,
          {
            generation,
            commandId: commandId(),
            operation: {
              kind: "replace",
              requestId: contended.id,
              expectedRevision: contendedRevision,
              expectedLinkGeneration: 1,
            },
          },
          ring,
        ),
      ),
    ),
    outcome(
      contribute(contender, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: contended.id,
          proposalId: proposalId(),
          token: contended.token,
          expectedSnapshotVersion: 1,
          alias: "Contender",
          content: envelopeFor(forms, "Into the contention."),
        },
      }),
    ),
  ]);
  for (const answer of contention)
    assert.ok(
      [
        "(it succeeded)",
        "revision-conflict",
        "snapshot-stale",
        "link-conflict",
        "request-closed",
        "request-unavailable",
        "not-accepting",
      ].includes(answer),
      `contention answered ${answer}`,
    );
  assert.equal(
    contention.filter((answer) => answer === "(it succeeded)").length >= 1,
    true,
  );
  const [contendedState] = await run(
    owner.db,
    sql`select revision, status, snapshot_version, link_generation,
      (select count(*)::int from edenforge.strategy_proposals where request_id=${contended.id}::uuid) as proposals
      from edenforge.strategy_requests where id=${contended.id}::uuid`,
  );
  // Exactly one requester write can take a revision from any one starting
  // point, so the row never shows two of them applied at once.
  assert.equal(Number(contendedState.revision), contendedRevision + 1);
  t.diagnostic(
    `B, C: submit, revise, withdraw and moderation each raced a real account purge and a close/refresh/replace/submit contention without one deadlock; the answers were ${[
      ...purgeRaces.map((race) => `${race.label}:${race.outcome}`),
      `moderation:${moderationRace}`,
      `contention:${contention.join("|")}`,
    ].join(", ")}`,
  );

  // ========================== the legacy submission primitive is internal
  const [acl] = await run(
    owner.db,
    sql`select
      has_function_privilege('edenforge_runtime','edenforge.strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb)','EXECUTE') as submit,
      has_function_privilege('edenforge_runtime','edenforge.strategy_enroll_contributor(uuid,uuid,text,integer)','EXECUTE') as enroll,
      has_function_privilege('edenforge_runtime','edenforge.strategy_proposal_command(uuid,uuid,text,uuid,text,uuid,integer,jsonb)','EXECUTE') as command,
      has_function_privilege('public','edenforge.strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb)','EXECUTE') as anyone`,
  );
  assert.deepEqual(acl, {
    submit: false,
    enroll: false,
    command: true,
    anyone: false,
  });
  // A real digest shape, because the primitive is STRICT: a NULL argument
  // would answer without the call ever being attempted.
  const bypass = await outcome(
    as(contributorA, (tx) =>
      tx.execute(
        sql`select edenforge.strategy_submit_proposal(${generation}::uuid, ${host.id}::uuid,
          ${"a".repeat(64)}::text, 1, ${proposalId()}::uuid, 'Bypass', '{"version":1}'::jsonb)`,
      ),
    ),
  );
  assert.match(bypass, /permission denied/);
  const [noBypass] = await run(
    owner.db,
    sql`select count(*)::int as proposals from edenforge.strategy_proposals
      where request_id=${host.id}::uuid and alias='Bypass'`,
  );
  assert.equal(noBypass.proposals, 0);
  t.diagnostic(
    "A, E: the runtime cannot reach the merged submission or enrollment primitives at all, so no proposal can be created without the durable receipt its command writes; only the receipted command is granted",
  );

  // ================== moderation replays without the rows it acted on
  const roll = await makeRequest(hostOwner, "P4 moderation replay");
  const rolled = "p4-rolled-" + suffix;
  const rolledSecond = "p4-rolled-second-" + suffix;
  const rolledProposal = proposalId();
  for (const [account, proposal, alias] of [
    [rolled, rolledProposal, "Rolled"],
    [rolledSecond, proposalId(), "Second"],
  ] as const)
    await contribute(account, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "submit",
        requestId: roll.id,
        proposalId: proposal,
        token: roll.token,
        expectedSnapshotVersion: 1,
        alias,
        content: envelopeFor(forms, "Before moderation."),
      },
    });
  const moderation = (
    kind: "block" | "unblock",
    handle: number,
    expectedRevision: number,
    id = commandId(),
  ): ReviewCommand => ({
    generation,
    commandId: id,
    operation: { kind, requestId: roll.id, handle, expectedRevision },
  });
  const blockOne = moderation("block", 1, await requestRevision(roll.id));
  const blockedOnce = await review(hostOwner, blockOne);
  const unblockOne = moderation("unblock", 1, await requestRevision(roll.id));
  const unblockedOnce = await review(hostOwner, unblockOne);
  const blockedState = async () =>
    Number(
      (
        await run(
          owner.db,
          sql`select count(*)::int as blocks from edenforge.strategy_request_blocks
            where request_id=${roll.id}::uuid`,
        )
      )[0].blocks,
    );
  assert.equal(await blockedState(), 0);
  // A replay returns the original result and applies nothing a second time.
  assert.deepEqual(await review(hostOwner, blockOne), blockedOnce);
  assert.equal(await blockedState(), 0);
  await review(
    hostOwner,
    moderation("block", 1, await requestRevision(roll.id)),
  );
  assert.equal(await blockedState(), 1);
  assert.deepEqual(await review(hostOwner, unblockOne), unblockedOnce);
  assert.equal(await blockedState(), 1);
  // The handle is part of the command's identity, so the same identity offered
  // for a different handle is a conflict rather than a second moderation.
  await refuses(
    review(
      hostOwner,
      moderation(
        "block",
        2,
        await requestRevision(roll.id),
        blockOne.commandId,
      ),
    ),
    "command-conflict",
  );
  // Another account replaying the same identity reads its own receipts only.
  const rival = "p4-rival-" + suffix;
  await refuses(review(rival, blockOne), "request-unavailable");
  // No account identifier is in a moderation result or the receipt it stored.
  const storedResults = JSON.stringify(
    await run(
      owner.db,
      sql`select result, operation from edenforge.strategy_commands
        where owner_id=${hostOwner} and operation in ('block','unblock')`,
    ),
  );
  for (const account of [rolled, rolledSecond, hostOwner])
    assert.ok(!storedResults.includes(account));
  assert.ok(!JSON.stringify([blockedOnce, unblockedOnce]).includes(rolled));
  // The rows the command acted on can disappear entirely and it still replays.
  await purgeAccount(owner.db, rolled);
  assert.deepEqual(await review(hostOwner, blockOne), blockedOnce);
  assert.deepEqual(await review(hostOwner, unblockOne), unblockedOnce);
  await as(hostOwner, async (tx) =>
    runStrategyCommand(
      tx,
      hostOwner,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "delete",
          requestId: roll.id,
          expectedRevision: await requestRevision(roll.id),
        },
      },
      ring,
    ),
  );
  assert.deepEqual(await review(hostOwner, blockOne), blockedOnce);
  assert.deepEqual(await review(hostOwner, unblockOne), unblockedOnce);
  // A first attempt at a handle that is not there is still a clean refusal.
  await refuses(
    review(hostOwner, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "block",
        requestId: host.id,
        handle: 99,
        expectedRevision: await requestRevision(host.id),
      },
    }),
    "contributor-unavailable",
  );
  t.diagnostic(
    "C: blocking and unblocking name the stable handle, which is part of the command identity, so a replay settles before any contributor row is read and still returns its original result after the contributor was purged and the request deleted; the same identity with another handle conflicts, another account replaying it is refused, and no account identifier reaches a result or a receipt",
  );

  // ================= the authorized current snapshot for an author's edit
  const resumed = await as(lane, (tx) =>
    strategyContributionSnapshot(tx, lane, laneProposal),
  );
  assert.equal(resumed.proposalId, laneProposal);
  assert.equal(resumed.requestId, host.id);
  assert.equal(resumed.editable, true);
  assert.equal(resumed.earlierSnapshot, false);
  assert.ok(resumed.request);
  assert.deepEqual(
    resumed.request?.snapshot,
    (
      await run(
        owner.db,
        sql`select snapshot from edenforge.strategy_requests where id=${host.id}::uuid`,
      )
    )[0].snapshot,
  );
  const resumedText = JSON.stringify(resumed);
  for (const secret of [hostOwner, lane, host.token])
    assert.ok(!resumedText.includes(secret), "the resume read leaked material");
  assert.ok(!resumedText.includes("snapshot_history"));
  assert.ok(!resumedText.includes("snapshotHistory"));
  assert.ok(!resumedText.includes("tokenDigest"));

  // After a refresh the author reads the new snapshot, and only that one.
  await clearBudget(hostOwner);
  const hostRefresh = await as(hostOwner, (tx) =>
    previewStrategySnapshot(
      tx,
      hostOwner,
      {
        kind: "refresh",
        requestId: host.id,
        source: "guest-published",
        disclosure: { stellar: false, rarity: false, points: false },
        expectedSnapshotVersion: 1,
        collection: {
          forms: Object.fromEntries(
            forms.slice(0, 4).map((form) => [form, { owned: true }]),
          ),
          points: {},
        },
      },
      ring,
    ),
  );
  await as(hostOwner, async (tx) =>
    runStrategyCommand(
      tx,
      hostOwner,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "refresh",
          requestId: host.id,
          expectedRevision: await requestRevision(host.id),
          expectedSnapshotVersion: 1,
          disclosure: hostRefresh.disclosure,
          snapshot: hostRefresh.snapshot,
          expiresAt: hostRefresh.expiresAt,
          review: hostRefresh.review,
        },
      },
      ring,
    ),
  );
  const rebasable = await as(lane, (tx) =>
    strategyContributionSnapshot(tx, lane, laneProposal),
  );
  assert.equal(rebasable.requestSnapshotVersion, 2);
  assert.equal(rebasable.earlierSnapshot, true);
  assert.deepEqual(rebasable.request?.snapshot, hostRefresh.snapshot);
  assert.notDeepEqual(rebasable.request?.snapshot, resumed.request?.snapshot);
  // The author can now rebase with what this read gave them, holding no link.
  await assert.doesNotReject(
    contribute(lane, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "revise",
        requestId: host.id,
        proposalId: laneProposal,
        expectedRevision: rebasable.revision,
        expectedSnapshotVersion: rebasable.requestSnapshotVersion,
        alias: rebasable.alias,
        content: envelopeFor(forms, "Rebased from the authorized read."),
      },
    }),
  );

  // A replaced link does not take the read away: it is the proposal that
  // authorizes it, and the author never sees the new link.
  await clearBudget(hostOwner);
  await as(hostOwner, async (tx) =>
    runStrategyCommand(
      tx,
      hostOwner,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "replace",
          requestId: host.id,
          expectedRevision: await requestRevision(host.id),
          expectedLinkGeneration: 1,
        },
      },
      ring,
    ),
  );
  const afterReplacement = await as(lane, (tx) =>
    strategyContributionSnapshot(tx, lane, laneProposal),
  );
  assert.equal(afterReplacement.editable, true);
  assert.ok(afterReplacement.request);
  assert.ok(!JSON.stringify(afterReplacement).includes(host.token));

  // Another account cannot read it, and an unknown proposal is the same answer.
  await refuses(
    as(contributorB, (tx) =>
      strategyContributionSnapshot(tx, contributorB, laneProposal),
    ),
    "proposal-unavailable",
  );
  await refuses(
    as(lane, (tx) => strategyContributionSnapshot(tx, lane, proposalId())),
    "proposal-unavailable",
  );
  // Moderation never changes the answer, so it cannot be inferred from it.
  await clearBudget(hostOwner);
  await review(hostOwner, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "hide",
      requestId: host.id,
      proposalId: laneProposal,
      expectedRevision: await requestRevision(host.id),
    },
  });
  const whileHidden = await as(lane, (tx) =>
    strategyContributionSnapshot(tx, lane, laneProposal),
  );
  assert.equal(whileHidden.status, "not-shown");
  assert.deepEqual(whileHidden.request, afterReplacement.request);
  assert.equal(whileHidden.editable, true);
  // A closed request carries the status and nothing of its material.
  await clearBudget(hostOwner);
  await as(hostOwner, async (tx) =>
    runStrategyCommand(
      tx,
      hostOwner,
      {
        generation,
        commandId: commandId(),
        operation: {
          kind: "close",
          requestId: host.id,
          expectedRevision: await requestRevision(host.id),
        },
      },
      ring,
    ),
  );
  const whileClosed = await as(lane, (tx) =>
    strategyContributionSnapshot(tx, lane, laneProposal),
  );
  assert.equal(whileClosed.requestStatus, "closed");
  assert.equal(whileClosed.editable, false);
  assert.equal(whileClosed.request, null);
  assert.ok(whileClosed.content);
  t.diagnostic(
    "A, D: an author resumes and rebases from their own proposal, through a snapshot refresh and a link replacement they never held; the read carries the current disclosed snapshot only, is refused for another account, and shows nothing of the request once it closes",
  );

  // ================================================ teams without an account
  const hostG = "p4-guest-host-" + suffix;
  const welcoming = await makeRequest(hostG, "P4 guest request");
  const newSecret = () => randomBytes(24).toString("base64url");
  const guestTeam = (note: string) => {
    const { version, team } = envelopeFor(forms, note);
    return { version, team };
  };
  const asGuest = (
    secret: string,
    operation: ContributorCommand["operation"],
  ) =>
    as(guestIdentity(secret), (tx) =>
      runGuestCommand(tx, guestIdentity(secret), {
        generation,
        commandId: commandId(),
        operation,
      }),
    );
  const guestSubmit = (
    content = guestTeam("Hold the front."),
    proposal = proposalId(),
  ): Extract<ContributorCommand["operation"], { kind: "submit" }> => ({
    kind: "submit",
    requestId: welcoming.id,
    proposalId: proposal,
    token: welcoming.token,
    expectedSnapshotVersion: 1,
    alias: "Not what a guest is called",
    content,
  });
  const accepts = () =>
    as(contributorA, (tx) => strategyAcceptsGuests(tx, welcoming.token));
  const editGuests = async (acceptGuests?: boolean) =>
    as(hostG, async (tx) =>
      runStrategyCommand(
        tx,
        hostG,
        {
          generation,
          commandId: commandId(),
          operation: {
            kind: "edit",
            requestId: welcoming.id,
            expectedRevision: await requestRevision(welcoming.id),
            metadata: {
              title: "P4 guest request",
              description: "Synthetic P4 request.",
              ...(acceptGuests === undefined ? {} : { acceptGuests }),
            },
          },
        },
        ring,
      ),
    );

  assert.equal(await accepts(), true);
  const guestA = newSecret();
  const guestTeamId = proposalId();
  const guestSent = await asGuest(guestA, guestSubmit(undefined, guestTeamId));
  assert.equal(guestSent.revision, 1);
  // The name is the server's, whatever the request carried.
  const nameA = guestAlias(guestIdentity(guestA).slice("guest_".length));
  const inbox = await as(hostG, (tx) =>
    strategyRequestProposals(tx, hostG, welcoming.id, "all"),
  );
  assert.deepEqual(
    inbox.proposals.map((entry) => [entry.alias, entry.guest]),
    [[nameA, true]],
  );
  const guestRoster = await as(hostG, (tx) =>
    strategyRequestContributors(tx, hostG, welcoming.id),
  );
  assert.deepEqual(
    guestRoster.contributors.map((entry) => [entry.handle, entry.guest]),
    [[1, true]],
  );
  // Only the characters and the explanation are kept: no purpose, intent, note or Sidekick the page never offered.
  assert.deepEqual(inbox.proposals[0].content, {
    version: 1,
    team: {
      version: 1,
      name: `Team by ${nameA}`,
      strategyNotes: "Hold the front.",
      slots: [forms[0], forms[1], forms[2], null, null, null].map((formId) => ({
        assignment: formId ? { formId } : null,
      })),
      sidekicks: { main: null, sub: null },
    },
  });
  for (const read of [inbox, guestRoster]) {
    assert.ok(!JSON.stringify(read).includes(guestIdentity(guestA).slice(12)));
    assert.ok(!JSON.stringify(read).includes(guestA));
  }
  // What each one carries is kept with it, without the notes the page never offered. It may come later, as a change.
  // (The guest's own team is changed below: this is somebody else's.)
  const geared = newSecret();
  const gear = {
    catalogVersion: "eq-1",
    weapon: { kind: "catalog", domain: "weapons", id: "void-katana" },
    grastas: [
      {
        kind: "catalog",
        domain: "grastas",
        id: "power-of-pain",
        ore: { kind: "catalog", domain: "ores", id: "dormant-ore" },
      },
    ],
  } as const;
  const wearing = (build: object) => {
    const content = guestTeam("Hold the front.");
    const [first, ...rest] = content.team.slots;
    return {
      ...content,
      team: {
        ...content.team,
        slots: [
          { ...first, assignment: { ...first.assignment, build } },
          ...rest,
        ],
      },
    } as unknown as ReturnType<typeof guestTeam>;
  };
  const gearedTeam = proposalId();
  await asGuest(
    geared,
    guestSubmit(wearing({ ...gear, notes: "Ask me why" }), gearedTeam),
  );
  const kept = (
    await as(hostG, (tx) =>
      strategyRequestProposals(tx, hostG, welcoming.id, "all"),
    )
  ).proposals.find((entry) => entry.proposalId === gearedTeam)!;
  const { team: keptTeam } = kept.content as ReturnType<typeof guestTeam>;
  assert.deepEqual(keptTeam.slots[0], {
    assignment: { formId: forms[0], build: gear },
  });
  await refuses(
    asGuest(
      newSecret(),
      guestSubmit(
        wearing({ weapon: { kind: "user-defined", name: "www.example.test" } }),
      ),
    ),
    "invalid-input",
  );
  await asGuest(geared, {
    kind: "withdraw",
    requestId: welcoming.id,
    proposalId: gearedTeam,
    expectedRevision: 1,
  });
  // One team per guest and request; it is changed, never multiplied.
  await refuses(asGuest(guestA, guestSubmit()), "limit-reached");
  const revised = await asGuest(guestA, {
    kind: "revise",
    requestId: welcoming.id,
    proposalId: guestTeamId,
    expectedRevision: 1,
    expectedSnapshotVersion: 1,
    alias: "Still ignored",
    content: guestTeam("Hold the front, then switch."),
  });
  assert.equal(revised.revision, 2);
  // Another guest's secret reaches nothing of it.
  await refuses(
    asGuest(newSecret(), {
      kind: "withdraw",
      requestId: welcoming.id,
      proposalId: guestTeamId,
      expectedRevision: 2,
    }),
    "proposal-unavailable",
  );
  // Links are the service's rule; videos and guidance are the database's too.
  await refuses(
    asGuest(newSecret(), guestSubmit(guestTeam("See www.example.test"))),
    "invalid-input",
  );
  const rogue = guestIdentity(newSecret());
  await refuses(
    contribute(rogue, {
      generation,
      commandId: commandId(),
      operation: {
        ...guestSubmit(),
        content: envelopeFor(forms, "With a video and guidance."),
      },
    }),
    "invalid-input",
  );
  t.diagnostic(
    "0017: a team sent without an account is one per guest and request, carries the server's own name, is marked as a guest's to the requester only by that name, and cannot carry links, videos or guidance",
  );

  // ------------------------------------------- twenty at once, and a way out
  const guestCrowd = Array.from({ length: 19 }, newSecret);
  for (const secret of guestCrowd) await asGuest(secret, guestSubmit());
  const late = newSecret();
  await refuses(asGuest(late, guestSubmit()), "guests-full");
  // Accounts keep their own places.
  await contribute(contributorB, {
    generation,
    commandId: commandId(),
    operation: {
      ...guestSubmit(),
      alias: "Birch",
      content: envelopeFor(forms, "From an account."),
    },
  });
  assert.deepEqual(
    (
      await as(hostG, (tx) =>
        strategyRequestProposals(tx, hostG, welcoming.id, "all"),
      )
    ).proposals.filter((entry) => !entry.guest).length,
    1,
  );
  // Blocking a guest frees the place and shuts that guest out.
  await review(hostG, {
    generation,
    commandId: commandId(),
    operation: {
      kind: "block",
      requestId: welcoming.id,
      handle: 1,
      expectedRevision: await requestRevision(welcoming.id),
    },
  });
  await asGuest(late, guestSubmit());
  await refuses(
    asGuest(guestA, {
      kind: "revise",
      requestId: welcoming.id,
      proposalId: guestTeamId,
      expectedRevision: 2,
      expectedSnapshotVersion: 1,
      alias: "x",
      content: guestTeam("Again."),
    }),
    "not-accepting",
  );
  // The allowance all guests share, which a new browser does not reset.
  await maintain(
    sql`update edenforge.strategy_write_budget set count=200
      where owner_id='guest_all' and kind='proposal'`,
  );
  const [first19] = guestCrowd;
  const held19 = await as(guestIdentity(first19), (tx) =>
    strategyContributions(tx, guestIdentity(first19)),
  );
  const [theirs19] = held19.contributions;
  await asGuest(first19, {
    kind: "withdraw",
    requestId: welcoming.id,
    proposalId: theirs19.proposalId,
    expectedRevision: 1,
  });
  await refuses(asGuest(newSecret(), guestSubmit()), "guests-paused");
  await maintain(
    sql`delete from edenforge.strategy_write_budget where owner_id='guest_all'`,
  );
  // A team that was taken back is gone from both of the requester's reads.
  const guestHandles = async () => {
    const [all, hidden, roster] = [
      await as(hostG, (tx) =>
        strategyRequestProposals(tx, hostG, welcoming.id, "all"),
      ),
      await as(hostG, (tx) =>
        strategyRequestProposals(tx, hostG, welcoming.id, "hidden"),
      ),
      await as(hostG, (tx) =>
        strategyRequestContributors(tx, hostG, welcoming.id),
      ),
    ];
    return {
      shown: all.proposals.map((entry) => entry.handle),
      hidden: hidden.proposals.map((entry) => entry.handle),
      roster: roster.contributors.map((entry) => entry.handle),
    };
  };
  const afterLeaving = await guestHandles();
  for (const list of Object.values(afterLeaving))
    assert.ok(!list.includes(theirs19.handle));
  // The blocked guest stays where the requester can unblock them.
  assert.deepEqual(afterLeaving.hidden, [1]);
  assert.ok(afterLeaving.roster.includes(1));
  t.diagnostic(
    "0017: a request holds twenty guest teams at a time apart from the places for accounts, a blocked or withdrawn one frees its place, one taken back is no longer listed, and all guests share one daily allowance",
  );

  // ------------------------------------------------- the requester's choice
  await editGuests(false);
  assert.equal(await accepts(), false);
  // An edit that does not name the choice, as the previous client sends, keeps it.
  await editGuests();
  assert.equal(await accepts(), false);
  await refuses(asGuest(newSecret(), guestSubmit()), "guests-not-accepted");
  const [, second19] = guestCrowd;
  const [kept19] = (
    await as(guestIdentity(second19), (tx) =>
      strategyContributions(tx, guestIdentity(second19)),
    )
  ).contributions;
  await refuses(
    asGuest(second19, {
      kind: "revise",
      requestId: welcoming.id,
      proposalId: kept19.proposalId,
      expectedRevision: 1,
      expectedSnapshotVersion: 1,
      alias: "x",
      content: guestTeam("Too late."),
    }),
    "guests-not-accepted",
  );
  const takenBack = await asGuest(second19, {
    kind: "withdraw",
    requestId: welcoming.id,
    proposalId: kept19.proposalId,
    expectedRevision: 1,
  });
  assert.equal(takenBack.state, "withdrawn");
  const [erased] = await run(
    owner.db,
    sql`select content from edenforge.strategy_proposals where id=${kept19.proposalId}::uuid`,
  );
  assert.deepEqual(erased.content, { version: 1, withdrawn: true });
  await editGuests(true);
  assert.equal(await accepts(), true);
  await asGuest(newSecret(), guestSubmit());
  t.diagnostic(
    "0017: the requester turns guest teams off and on; off refuses new teams and changes, never taking one back, and an edit that does not mention it changes nothing",
  );

  // ------------------------------ protecting a request on a day of many changes
  await maintain(
    sql`insert into edenforge.strategy_write_budget as b(owner_id,day,kind,count)
      values(${hostG},(statement_timestamp() at time zone 'UTC')::date,'request',10)
      on conflict (owner_id,day,kind) do update set count=10`,
  );
  const [third] = (await guestHandles()).shown;
  const moderate = async (operation: {
    kind: "block" | "unblock";
    handle: number;
  }) =>
    review(hostG, {
      generation,
      commandId: commandId(),
      operation: {
        ...operation,
        requestId: welcoming.id,
        expectedRevision: await requestRevision(welcoming.id),
      },
    });
  await moderate({ kind: "block", handle: third });
  await moderate({ kind: "unblock", handle: third });
  await editGuests(false);
  assert.equal(await accepts(), false);
  // Only closing the door is free of it: opening it again is an ordinary change.
  await refuses(editGuests(true), "quota-exceeded");
  await refuses(editGuests(), "quota-exceeded");
  await clearBudget(hostG);
  await editGuests(true);
  t.diagnostic(
    "0017: a requester who has used up the day's ten changes can still block, unblock and stop teams from guests, and nothing else",
  );

  // --------------------------------- places apart, and what one day may bring
  const helpers = Array.from(
    { length: 13 },
    (_, index) => `p4-helper-${index}-${suffix}`,
  );
  const fromAccount = (account: string) =>
    contribute(account, {
      generation,
      commandId: commandId(),
      operation: {
        ...guestSubmit(),
        alias: "Helper",
        content: envelopeFor(forms, "From an account."),
      },
    });
  for (const account of helpers)
    for (let place = 0; place < 3; place++) await fromAccount(account);
  await refuses(fromAccount("p4-helper-late-" + suffix), "limit-reached");
  // Forty from accounts leave a guest's places alone.
  const guestToday = async () =>
    Number(
      (
        await run(
          owner.db,
          sql`select count(*)::int as sent from edenforge.strategy_proposals
            where request_id=${welcoming.id}::uuid and contributor_id like 'guest\\_%'`,
        )
      )[0].sent,
    );
  const sendAndLeave = async () => {
    const secret = newSecret();
    const proposal = proposalId();
    await asGuest(secret, guestSubmit(undefined, proposal));
    await asGuest(secret, {
      kind: "withdraw",
      requestId: welcoming.id,
      proposalId: proposal,
      expectedRevision: 1,
    });
  };
  // Make room first: twenty may already be there.
  const [, , third19] = guestCrowd;
  const [lostKey] = (
    await as(guestIdentity(third19), (tx) =>
      strategyContributions(tx, guestIdentity(third19)),
    )
  ).contributions;
  // An operator can take one team back for a guest who lost the key (docs/cloud-release.md).
  await maintain(
    sql`update edenforge.strategy_proposals
      set state='withdrawn', content='{"version":1,"withdrawn":true}'::jsonb,
        revision=revision+1, updated_at=now()
      where id=${lostKey.proposalId}::uuid and request_id=${welcoming.id}::uuid and state='active'`,
  );
  const [byHand] = (
    await as(guestIdentity(third19), (tx) =>
      strategyContributions(tx, guestIdentity(third19)),
    )
  ).contributions;
  assert.equal(byHand.status, "withdrawn");
  while ((await guestToday()) < 40) await sendAndLeave();
  assert.ok((await guestHandles()).shown.length > 0);
  await refuses(asGuest(newSecret(), guestSubmit()), "guests-full");
  t.diagnostic(
    "0017: forty teams from accounts leave the guests' places alone, a request takes forty from guests in a day however many are taken back, and an operator can take one team back by hand",
  );

  // ============================================= restore-blocked and fenced
  await maintain(
    sql`update edenforge.cloud_team_control set state='restore-blocked'`,
  );
  for (const work of [
    () => as(contributorA, (tx) => strategyContributions(tx, contributorA)),
    () =>
      as(requesterA, (tx) =>
        strategyRequestProposals(tx, requesterA, first.id, "all"),
      ),
    () =>
      contribute(contributorA, {
        generation,
        commandId: commandId(),
        operation: {
          kind: "submit",
          requestId: first.id,
          proposalId: proposalId(),
          token: first.token,
          expectedSnapshotVersion: 2,
          alias: "Alder",
          content: envelopeFor(forms, "While blocked."),
        },
      }),
  ])
    await refuses(work(), "strategy-requests-unavailable");
  // Last, because a fenced source never reopens.
  await maintain(sql`update edenforge.cloud_team_control set state='fenced'`);
  await refuses(
    as(contributorA, (tx) => strategyContributions(tx, contributorA)),
    "strategy-requests-unavailable",
  );
  await refuses(
    review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "seen",
        requestId: first.id,
        proposalId: stormProposal,
        revision: 1,
      },
    }),
    "strategy-requests-unavailable",
  );
  const [survived] = await run(
    owner.db,
    sql`select count(*)::int as proposals from edenforge.strategy_proposals`,
  );
  assert.ok(Number(survived.proposals) >= 40);
  t.diagnostic(
    "F: a restore-blocked and a fenced installation refuse every contributor and review operation with the installation-wide code, and leave the stored proposals intact",
  );
});
