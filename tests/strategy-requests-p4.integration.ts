import assert from "node:assert/strict";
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
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyCode,
  strategyOverview,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import {
  runContributorCommand,
  strategyContributions,
} from "../src/server/strategy-requests/contributor.ts";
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
  assert.match(
    ownerUrl.hostname,
    /^ep-[a-z0-9-]+\.c-15\.us-east-1\.aws\.neon\.tech$/,
  );
  assert.equal(
    ownerUrl.hostname.split(".")[0],
    process.env.EDENFORGE_P4_DISPOSABLE_COMPUTE,
  );
  // Never the shared Development compute, and never a sibling session's.
  assert.notEqual(ownerUrl.hostname.split(".")[0], "ep-round-water-bbcg0p0g");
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

  // ============================== capability 4 with 0015, still unactivated
  await migrateTo(15);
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
  const second = await makeRequest(requesterB, "P4 second request");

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
  // A later marker naming an older revision never moves the watermark back,
  // and one naming a revision the row has not reached is clamped to it.
  for (const [revision, expected] of [
    [1, 2],
    [99, 2],
  ] as const) {
    const answer = await review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "seen",
        requestId: first.id,
        proposalId: firstProposal,
        revision,
      },
    });
    assert.equal("seenRevision" in answer && answer.seenRevision, expected);
  }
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
  // Moderation names a handle that must exist on this request.
  await refuses(
    review(requesterA, {
      generation,
      commandId: commandId(),
      operation: {
        kind: "block",
        requestId: first.id,
        handle: 99,
        expectedRevision: 1,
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
  await as(requesterA, (tx) =>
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
  await as(requesterA, (tx) =>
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
