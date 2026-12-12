/**
 * P10-B candidate database latency (P10-A §8 "unverified for the current
 * candidate"): the current Strategy Requests service, on the current schema,
 * against a disposable database on the attested QA branch.
 *
 *   node --conditions=react-server --env-file-if-exists=.env.p4.local \
 *     scripts/measurements/p10b/db-latency.ts <out.json> [--smoke]
 *
 * It sets no threshold: it records. S1b stays as it is, behind its own
 * baseline guard; this harness shares none of its code.
 *
 * Each operation runs through the application's own session path
 * (`withCollectionSession`: BEGIN, runtime capability, fence and account
 * locks, deleted-account check, the call, COMMIT) from this machine, so the
 * figures include the network round trips to the branch's region. The empty
 * session and a bare `select 1` are recorded alongside, and every operation
 * reports how many statements it issued through the transaction, so network
 * time is never mistaken for database time.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../../disposable-qa/attest.ts";
import { openDatabase } from "../../../src/server/db/connection.ts";
import { seedCatalog } from "../../../src/server/db/catalog.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../../../src/server/db/collection.ts";
import { parseKeyring } from "../../../src/server/team-sharing/crypto.ts";
import { mutateTeams } from "../../../src/server/db/teams.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyOverview,
  strategyRequestDetail,
  strategyRequestLink,
} from "../../../src/server/strategy-requests/service.ts";
import {
  runContributorCommand,
  strategyContributions,
} from "../../../src/server/strategy-requests/contributor.ts";
import {
  runReviewCommand,
  strategyRequestProposals,
} from "../../../src/server/strategy-requests/review.ts";
import { readRequestToken } from "../../../src/features/strategy-requests/api.ts";

const out = process.argv[2];
if (!out || out.startsWith("--"))
  throw new Error("usage: db-latency.ts <out.json> [--smoke]");
const smoke = process.argv.includes("--smoke");
const WARM = smoke ? 2 : 10;
const N = smoke ? 5 : 100;
const PROPOSALS = smoke ? 5 : 40; // the per-request cap
const REQUESTS = smoke ? 6 : 30; // the retained cap

const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
function v7() {
  const stamp = Date.now().toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}

const ownerUrl = new URL(
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
);
const runtimeUrl = new URL(
  process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
);
await verifyDisposableQaTarget(process.env, "strategy-p4");
if (runtimeUrl.hostname.replace("-pooler.", ".") !== ownerUrl.hostname)
  throw new Error("runtime and owner must share one compute");
if (ownerUrl.pathname !== "/edenforge_test")
  throw new Error("edenforge_test only");
process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";

const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
const suffix = randomBytes(5).toString("hex");
const name = "edenforge_p10b_perf_" + suffix;
await root.db.execute(sql`create database ${sql.identifier(name)}`);
const admin = new URL(ownerUrl);
const player = new URL(runtimeUrl);
admin.pathname = player.pathname = "/" + name;
process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 2);
const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 4);

async function cleanup() {
  await Promise.all([owner.close(), runtime.close()]).catch(() => undefined);
  await root.db
    .execute(
      sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${name}`,
    )
    .catch(() => undefined);
  await root.db.execute(sql`drop database if exists ${sql.identifier(name)}`);
  await root.close();
}

type Stats = {
  n: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
};
const stats = (values: number[]): Stats => {
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number) =>
    s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
  const r = (v: number) => Math.round(v * 10) / 10;
  return {
    n: s.length,
    p50: r(at(0.5)),
    p95: r(at(0.95)),
    p99: r(at(0.99)),
    max: r(s[s.length - 1]),
    mean: r(s.reduce((a, b) => a + b, 0) / s.length),
  };
};

/** Counts the statements an operation issues through its transaction. */
function counted(tx: CollectionTransaction, counter: { n: number }) {
  return new Proxy(tx, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      if (
        ["execute", "select", "insert", "update", "delete"].includes(
          String(key),
        )
      )
        return (...args: unknown[]) => {
          counter.n++;
          return value.apply(target, args);
        };
      return value.bind(target);
    },
  });
}
const as = <T>(
  account: string,
  work: (tx: CollectionTransaction) => Promise<T>,
  counter?: { n: number },
) =>
  withCollectionSession(
    async () => ({ user: { id: account } }),
    (tx) => work(counter ? counted(tx, counter) : tx),
    runtime.db,
  );

const results: Record<string, unknown> = {};
try {
  // ------------------------------------------------ the whole schema, activated
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as {
    entries: { idx: number; tag: string }[];
  };
  const folder = join(tmpdir(), `edenforge-p10b-perf-${suffix}`);
  mkdirSync(join(folder, "meta"), { recursive: true });
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify(journal));
  for (const entry of journal.entries)
    copyFileSync(
      join("drizzle", entry.tag + ".sql"),
      join(folder, entry.tag + ".sql"),
    );
  await migrate(owner.db, {
    migrationsFolder: folder,
    migrationsSchema: "edenforge_migrations",
  });
  await seedCatalog(owner.db);
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });
  await maintain(
    sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
  );
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"c".repeat(40)} where singleton`,
  );
  const generation = String(
    (
      await owner.db.execute(
        sql`select generation from edenforge.cloud_team_control_backing`,
      )
    ).rows[0].generation,
  );
  const forms = (
    await owner.db.execute(
      sql`select id from edenforge.character_forms order by id limit 6`,
    )
  ).rows.map((row) => String(row.id));
  const resetBudget = (account: string) =>
    maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${account}`,
    );

  const requester = "perf-requester-" + suffix;
  const visitor = "perf-visitor-" + suffix;
  const envelope = (note: string) => ({
    version: 1 as const,
    team: {
      version: 1 as const,
      name: "Synthetic P10-B team",
      purpose: "Clear the gate",
      strategyNotes: note,
      slots: [
        { intent: "Opener", assignment: { formId: forms[0], notes: "Lead" } },
        { assignment: { formId: forms[1] } },
        { assignment: { formId: forms[2] } },
        { assignment: null },
        { assignment: null },
        { assignment: null },
      ],
      sidekicks: {
        main: { kind: "catalog" as const, formId: forms[3] },
        sub: { kind: "user-defined" as const, name: "Medic", style: "Heal" },
      },
    },
    guidance: { phases: [{ steps: [{ text: "Burst on 3", turn: 3 }] }] },
    videos: [{ id: "abcdefghijk", start: 5, note: "The opening" }],
  });
  const collection = {
    forms: Object.fromEntries(
      forms.map((form) => [form, { owned: true, stellar: false }]),
    ),
    points: {},
  };

  async function createRequest(title: string) {
    await resetBudget(requester);
    const requestId = v7();
    const preview = await as(requester, (tx) =>
      previewStrategySnapshot(
        tx,
        requester,
        {
          kind: "create",
          requestId,
          source: "guest-published",
          disclosure: { stellar: true, rarity: true, points: false },
          expiresInDays: 30,
          collection,
        },
        ring,
      ),
    );
    const result = await as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: v7(),
          operation: {
            kind: "create",
            requestId,
            metadata: {
              title,
              description: "Synthetic P10-B measurement request.",
            },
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
      await as(requester, (tx) =>
        strategyRequestLink(
          tx,
          requester,
          requestId,
          "https://edenforge.example",
          ring,
        ),
      )
    ).url;
    return {
      requestId,
      revision: result.revision,
      token: readRequestToken(new URL(url).hash)!,
    };
  }

  // ------------------------------------------------ fixture: the retained maximum
  const target = await createRequest("Measured request");
  for (let i = 1; i < REQUESTS; i++) {
    const made = await createRequest(`Retained ${i}`);
    // Closed, so the open limit never stops the fixture.
    await resetBudget(requester);
    await as(requester, (tx) =>
      runStrategyCommand(
        tx,
        requester,
        {
          generation,
          commandId: v7(),
          operation: {
            kind: "close",
            requestId: made.requestId,
            expectedRevision: made.revision,
          },
        },
        ring,
      ),
    );
  }
  const contributors = Array.from(
    { length: PROPOSALS },
    (_, i) => `perf-contributor-${i}-${suffix}`,
  );
  const proposals: { account: string; proposalId: string; revision: number }[] =
    [];
  for (const [i, account] of contributors.entries()) {
    const proposalId = v7();
    await as(account, (tx) =>
      runContributorCommand(tx, account, {
        generation,
        commandId: v7(),
        operation: {
          kind: "submit",
          requestId: target.requestId,
          proposalId,
          token: target.token,
          expectedSnapshotVersion: 1,
          alias: `Alder ${i}`,
          content: envelope(`Open with slot ${i}.`),
        },
      }),
    );
    proposals.push({ account, proposalId, revision: 1 });
  }
  results.fixture = {
    requests: REQUESTS,
    proposalsOnMeasuredRequest: PROPOSALS,
  };

  // ------------------------------------------------ measurement
  // Server time comes from pg_stat_statements in this disposable database:
  // every statement the runtime role runs for an operation, its session's
  // included, summed and divided by the samples. Fixture upkeep runs as the
  // owner and is excluded. Unavailable statistics are recorded as null.
  const runtimeRole = decodeURIComponent(runtimeUrl.username);
  let serverStats = true;
  try {
    await owner.db.execute(
      sql`create extension if not exists pg_stat_statements`,
    );
    await owner.db.execute(sql`select pg_stat_statements_reset()`);
  } catch {
    serverStats = false;
  }
  const serverTotals = async () => {
    if (!serverStats) return null;
    const [row] = (
      await owner.db.execute(
        sql`select coalesce(sum(total_exec_time),0) as ms, coalesce(sum(calls),0) as calls
          from pg_stat_statements
          where dbid=(select oid from pg_database where datname=current_database())
            and userid=(select oid from pg_roles where rolname=${runtimeRole})`,
      )
    ).rows;
    return { ms: Number(row.ms), calls: Number(row.calls) };
  };
  async function measure(
    label: string,
    op: (i: number, counter: { n: number }) => Promise<unknown>,
    options: {
      samples?: number;
      warm?: number;
      before?: (i: number) => Promise<unknown>;
    } = {},
  ) {
    const warm = options.warm ?? WARM;
    const samples = options.samples ?? N;
    const ms: number[] = [];
    const statements: number[] = [];
    for (let i = 0; i < warm + samples; i++) {
      if (i === warm && serverStats)
        await owner.db.execute(sql`select pg_stat_statements_reset()`);
      await options.before?.(i);
      const counter = { n: 0 };
      const start = performance.now();
      await op(i, counter);
      const took = performance.now() - start;
      if (i >= warm) {
        ms.push(took);
        statements.push(counter.n);
      }
    }
    const server = await serverTotals();
    const entry = {
      ...stats(ms),
      statements: [...new Set(statements)].sort((a, b) => a - b),
      serverMsPerOp: server
        ? Math.round((server.ms / samples) * 100) / 100
        : null,
      serverCallsPerOp: server
        ? Math.round((server.calls / samples) * 10) / 10
        : null,
    };
    results[label] = entry;
    console.log(label.padEnd(34), JSON.stringify(entry));
  }

  await measure("floor: select 1 (bare)", () =>
    runtime.db.execute(sql`select 1`),
  );
  await measure("floor: empty session", (_, c) =>
    as(visitor, async () => null, c),
  );
  await measure("resolver: known link", (_, c) =>
    as(visitor, (tx) => resolveStrategyRequest(tx, target.token), c),
  );
  const unknownToken = "A".repeat(target.token.length);
  await measure("resolver: unknown link", (_, c) =>
    as(visitor, (tx) => resolveStrategyRequest(tx, unknownToken), c),
  );
  await measure(`requester overview (${REQUESTS})`, (_, c) =>
    as(requester, (tx) => strategyOverview(tx, requester), c),
  );
  await measure("requester detail", (_, c) =>
    as(
      requester,
      (tx) => strategyRequestDetail(tx, requester, target.requestId, ring),
      c,
    ),
  );
  await measure(`proposal list (${PROPOSALS})`, (_, c) =>
    as(
      requester,
      (tx) => strategyRequestProposals(tx, requester, target.requestId),
      c,
    ),
  );
  await measure("contributor: my contributions", (_, c) =>
    as(contributors[0], (tx) => strategyContributions(tx, contributors[0]), c),
  );
  const reviser = proposals[0];
  await measure(
    "contributor write: revise",
    async (i, c) => {
      await as(
        reviser.account,
        (tx) =>
          runContributorCommand(tx, reviser.account, {
            generation,
            commandId: v7(),
            operation: {
              kind: "revise",
              requestId: target.requestId,
              proposalId: reviser.proposalId,
              expectedRevision: reviser.revision,
              expectedSnapshotVersion: 1,
              alias: "Alder 0",
              content: envelope(`Revision ${i}.`),
            },
          }),
        c,
      );
      reviser.revision++;
    },
    { before: () => resetBudget(reviser.account) },
  );
  await measure(
    "marker: seen",
    (i, c) =>
      as(
        requester,
        (tx) =>
          runReviewCommand(tx, requester, {
            generation,
            commandId: v7(),
            operation: {
              kind: "seen",
              requestId: target.requestId,
              proposalId: proposals[1 + (i % (PROPOSALS - 1))].proposalId,
              revision: 1,
            },
          }),
        c,
      ),
    { before: () => resetBudget(requester) },
  );
  // Each copy is a new team, so the library cap (50) bounds the samples: one
  // copy per proposal revision, then the "existing copy" answer for each.
  const copies = proposals.slice(1);
  const copy = (proposal: (typeof proposals)[number], c: { n: number }) =>
    as(
      requester,
      (tx) =>
        mutateTeams(tx, requester, {
          generation,
          commandId: v7(),
          operation: {
            kind: "import-proposal",
            requestId: target.requestId,
            proposalId: proposal.proposalId,
            revision: proposal.revision,
          },
        }),
      c,
    );
  await measure("copy to my teams: new copy", (i, c) => copy(copies[i], c), {
    warm: Math.min(WARM, 3),
    samples: copies.length - Math.min(WARM, 3),
  });
  await measure("copy to my teams: existing copy", (i, c) =>
    copy(copies[i % copies.length], c),
  );

  results.environment = {
    candidate: process.env.P10B_CANDIDATE_SHA ?? null,
    compute: ownerUrl.hostname.split(".")[0],
    region: ownerUrl.hostname.split(".").slice(1, -2).join("."),
    client: `${process.platform} ${process.version}`,
    runtimePool: "pooled (runtime role)",
    warmupDiscarded: WARM,
    samples: N,
    measuredAt: new Date().toISOString(),
  };
} finally {
  writeFileSync(out, JSON.stringify(results, null, 1) + "\n");
  await cleanup();
}
