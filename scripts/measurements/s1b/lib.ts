/**
 * S1b shared harness: connections, provisioning, timing, statistics, fixtures.
 *
 * Everything here runs against a disposable Neon branch named by
 * EDENFORGE_S1B_COMPUTE. It refuses any other compute, so it cannot reach the
 * persistent Development databases or Production. It never prints a URL, a
 * token or a key. Account names are synthetic strings.
 *
 * It calls the merged P2 primitives unchanged (`strategy_request_command`,
 * `strategy_submit_proposal`, `resolve_strategy_request`, the RLS read paths) and
 * the application's own `withCollectionSession`. It does not modify them.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../retired-lab.mjs";
import { Pool, type PoolClient } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import {
  assertAttestation,
  assertBaselineCompatible,
  assertHarnessDatabaseName,
  assertHarnessMarker,
  evaluateGuardConfig,
  harnessMarkerPrefix,
  rootDatabase,
} from "./guard.ts";
import { sql, type SQL } from "drizzle-orm";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../../../src/server/db/collection.ts";
import { activateStrategyRequests } from "../../../src/server/db/sharing-recovery.ts";
import {
  initializeRecoveryCustody,
  recordActivation,
} from "../../../src/server/db/recovery-custody.ts";
import { parseKeyring } from "../../../src/server/team-sharing/crypto.ts";
import {
  deriveRequestToken,
  requestTokenDigest,
} from "../../../src/server/strategy-requests/crypto.ts";

export type RestoreTarget = { database: string; sourceId: string };
export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
export const resultsDir = "docs/measurements/strategy-requests-s1b";

/* ------------------------------------------------------------------ safety */

export function guard() {
  assertBaselineCompatible(repoRoot);
  return evaluateGuardConfig(process.env);
}

let attested = false;
/** Independent server-side check of the target, run before anything is created, terminated or dropped. */
async function attest(root: Handle) {
  if (attested) return;
  const [row] = await run(
    root.db,
    sql`select current_setting('neon.project_id', true) as project,
      current_setting('neon.endpoint_id', true) as endpoint,
      shobj_description((select oid from pg_database where datname = current_database()), 'pg_database') as marker`,
  );
  assertAttestation(
    {
      project: (row.project as string) || null,
      endpoint: (row.endpoint as string) || null,
      marker: (row.marker as string) || null,
    },
    process.env,
  );
  attested = true;
}

/* ------------------------------------------------------------- connections */

export type Db = NeonDatabase<Record<string, never>> & { $client: Pool };
export type Handle = {
  db: Db;
  pool: Pool;
  close: () => Promise<void>;
  mode: string;
};

/**
 * Same Pool and drizzle configuration as `openDatabase`, without its URL policy,
 * because the policy forbids a direct runtime connection and S1b has to compare
 * the two. Only the host differs between modes.
 */
export function openUrl(url: URL, max: number, mode: string): Handle {
  const pool = new Pool({
    connectionString: url.toString(),
    max,
    connectionTimeoutMillis: 30000,
  });
  pool.on("error", () => {});
  return {
    db: drizzle(pool, { logger: false }) as unknown as Db,
    pool,
    mode,
    close: () => pool.end(),
  };
}

export function urlFor(
  database: string,
  kind: "owner" | "pooled" | "direct",
): URL {
  const { owner, runtime } = guard();
  const url = new URL(kind === "owner" ? owner : runtime);
  if (kind === "direct") url.hostname = owner.hostname;
  url.pathname = "/" + database;
  return url;
}

export function databaseMessage(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  return error.cause ? databaseMessage(error.cause) : error.message;
}

export async function run(db: Pick<Db, "execute">, query: SQL) {
  try {
    return (await db.execute(query)).rows as Record<string, unknown>[];
  } catch (error) {
    throw new Error(databaseMessage(error));
  }
}

/* ------------------------------------------------------------- provisioning */

export type Provisioned = {
  name: string;
  admin: Handle;
  /** Owner connection with the maintenance capability set: fixture seeding only, never a measured path. */
  seed: Handle;
  pooled: Handle;
  direct: Handle;
  generation: string;
  target: RestoreTarget;
  custodyFile: string;
  key: Buffer;
  close: () => Promise<void>;
};

export const releaseSha = () =>
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();

export async function rootHandle() {
  guard();
  const root = openUrl(urlFor(rootDatabase, "owner"), 2, "owner-root");
  try {
    await attest(root);
  } catch (error) {
    await root.close();
    throw error;
  }
  return root;
}

const runId = randomBytes(4).toString("hex");

/** Creates a database owned by the harness and marks it so only the harness can drop it. */
export async function createHarnessDatabase(
  root: Handle,
  name: string,
  template?: string,
) {
  assertHarnessDatabaseName(name);
  if (template) assertHarnessDatabaseName(template);
  await run(
    root.db,
    template
      ? sql`create database ${sql.identifier(name)} template ${sql.identifier(template)}`
      : sql`create database ${sql.identifier(name)}`,
  );
  await run(
    root.db,
    sql`comment on database ${sql.identifier(name)} is ${harnessMarkerPrefix + runId}`,
  );
}

/** Terminates the backends of one harness-owned database, never anything else. */
export async function terminateHarnessBackends(
  root: Handle,
  name: string,
  timeoutMs = 0,
) {
  assertHarnessDatabaseName(name);
  await run(
    root.db,
    sql`select pg_terminate_backend(pid, ${timeoutMs}) from pg_stat_activity where datname=${name} and pid<>pg_backend_pid() and backend_type='client backend'`,
  );
}

/** One database, fully migrated and activated for Strategy Requests. */
export async function provision(
  label: string,
  poolSize = 60,
  custody?: { file: string; key: Buffer },
  activate = true,
): Promise<Provisioned> {
  const root = await rootHandle();
  const name = `s1b_${label}_${randomBytes(4).toString("hex")}`;
  await createHarnessDatabase(root, name);
  await root.close();
  const admin = openUrl(urlFor(name, "owner"), 8, "owner");
  await migrate(admin.db, {
    migrationsFolder: join(repoRoot, "drizzle"),
    migrationsSchema: "edenforge_migrations",
  });
  const [control] = await run(
    admin.db,
    sql`select source_id,generation from edenforge.cloud_team_control_backing`,
  );
  const key = custody?.key ?? randomBytes(32);
  const custodyFile =
    custody?.file ?? join(await mkdtemp(join(tmpdir(), "s1b-")), "custody");
  const target: RestoreTarget = {
    database: name,
    sourceId: String(control.source_id),
  };
  if (activate) {
    await initializeRecoveryCustody(custodyFile, target.sourceId, key);
    await activateStrategyRequests(admin.db, target, (lineage, generation) =>
      recordActivation(custodyFile, lineage, key, {
        activationGeneration: generation,
        activationRelease: releaseSha(),
      }),
    );
  }
  // The measurement database is disposable; pg_stat_statements is how server
  // time is attributed per statement.
  await run(admin.db, sql`create extension if not exists pg_stat_statements`);
  const seed = openUrl(urlFor(name, "owner"), 4, "owner-seed");
  seed.pool.on("connect", (client: PoolClient) => {
    void client.query(
      "set edenforge.maintenance_capability='strategy-requests-v4'",
    );
  });
  const pooled = openUrl(urlFor(name, "pooled"), poolSize, "pooled");
  const direct = openUrl(urlFor(name, "direct"), poolSize, "direct");
  return {
    name,
    admin,
    seed,
    pooled,
    direct,
    generation: String(control.generation),
    target,
    custodyFile,
    key,
    close: async () => {
      await Promise.allSettled([
        pooled.close(),
        direct.close(),
        admin.close(),
        seed.close(),
      ]);
    },
  };
}

export async function dropDatabase(name: string) {
  assertHarnessDatabaseName(name);
  const root = await rootHandle();
  try {
    const [row] = await run(
      root.db,
      sql`select shobj_description(oid, 'pg_database') as marker from pg_database where datname=${name}`,
    );
    if (!row) return; // nothing to drop
    assertHarnessMarker((row.marker as string) || null);
    await terminateHarnessBackends(root, name);
    await run(root.db, sql`drop database if exists ${sql.identifier(name)}`);
  } finally {
    await root.close();
  }
}

/* ----------------------------------------------------------------- ids/time */

export const millis = 86_400_000;
export const uuid7 = (time = Date.now()) => {
  const stamp = time.toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
};
export const future = (days: number) =>
  new Date(Date.now() + days * millis).toISOString();

export const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);

/* ------------------------------------------------------------------- stats */

export type Stats = {
  n: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
};
const pick = (sorted: number[], q: number) => {
  if (sorted.length === 0) return NaN;
  const index = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return sorted[Math.max(0, index)];
};
export function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    n: sorted.length,
    min: round(sorted[0] ?? NaN),
    p50: round(pick(sorted, 0.5)),
    p95: round(pick(sorted, 0.95)),
    p99: round(pick(sorted, 0.99)),
    max: round(sorted[sorted.length - 1] ?? NaN),
    mean: round(sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1)),
  };
}

/** Mann-Whitney U (normal approximation) and a bootstrap interval for the median difference. */
export function compare(a: number[], b: number[], resamples = 2000) {
  const all = [
    ...a.map((v) => ({ v, g: 0 })),
    ...b.map((v) => ({ v, g: 1 })),
  ].sort((x, y) => x.v - y.v);
  let rankSum = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j + 1 < all.length && all[j + 1].v === all[i].v) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k].g === 0) rankSum += rank;
    i = j + 1;
  }
  const n1 = a.length,
    n2 = b.length;
  const u = rankSum - (n1 * (n1 + 1)) / 2;
  const mu = (n1 * n2) / 2;
  const sd = Math.sqrt((n1 * n2 * (n1 + n2 + 1)) / 12);
  const z = sd === 0 ? 0 : (u - mu) / sd;
  // two-sided p from the normal tail
  const p = 2 * (1 - normalCdf(Math.abs(z)));
  const med = (xs: number[]) =>
    pick(
      [...xs].sort((x, y) => x - y),
      0.5,
    );
  const diffs: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const sa = Array.from({ length: n1 }, () => a[(Math.random() * n1) | 0]);
    const sb = Array.from({ length: n2 }, () => b[(Math.random() * n2) | 0]);
    diffs.push(med(sa) - med(sb));
  }
  diffs.sort((x, y) => x - y);
  return {
    medianDifference: Math.round((med(a) - med(b)) * 1000) / 1000,
    bootstrap95: [
      Math.round(pick(diffs, 0.025) * 1000) / 1000,
      Math.round(pick(diffs, 0.975) * 1000) / 1000,
    ],
    mannWhitneyZ: Math.round(z * 1000) / 1000,
    p: Math.round(p * 10000) / 10000,
  };
}
function normalCdf(x: number) {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * x);
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return 1 - p;
}

/* ----------------------------------------------------------------- sessions */

export const as = <T>(
  handle: Handle,
  account: string,
  work: (tx: CollectionTransaction) => Promise<T>,
) =>
  withCollectionSession(
    async () => ({ user: { id: account } }),
    work,
    handle.db,
  );

/**
 * One statement that returns the call's result and the server-side time spent
 * inside it, from `clock_timestamp()` before and after. It excludes the
 * network and the session preamble, which `withCollectionSession` pays per
 * transaction.
 */
const serverTimed = (call: SQL) => sql`
  with s as materialized (select clock_timestamp() as t0),
  r as materialized (select ${call} as result from s)
  select (select result from r) as result,
    extract(epoch from (clock_timestamp()-(select t0 from s)))*1000 as ms`;

export type Sample = {
  ms: number;
  serverMs: number | null;
  ok: boolean;
  code: string;
};

const knownCodes = [
  "limit-reached",
  "quota-exceeded",
  "snapshot-stale",
  "revision-conflict",
  "not-accepting",
  "receipt-capacity",
  "command-conflict",
  "proposal-exists",
  "request-exists",
  "link-conflict",
  "request-unavailable",
  "command-expired",
  "stale-generation",
  "strategy-unavailable",
  "invalid-input",
  "check constraint",
  "deadlock",
  "could not serialize",
  "timeout",
];
export function classify(message: string) {
  return (
    knownCodes.find((c) => message.includes(c)) ??
    "other: " + message.slice(0, 80)
  );
}

export async function timed<T>(
  work: () => Promise<{ result: T; serverMs: number | null }>,
): Promise<Sample & { result?: T }> {
  const started = performance.now();
  try {
    const { result, serverMs } = await work();
    return {
      ms: performance.now() - started,
      serverMs,
      ok: true,
      code: "ok",
      result,
    };
  } catch (error) {
    return {
      ms: performance.now() - started,
      serverMs: null,
      ok: false,
      code: classify(databaseMessage(error)),
    };
  }
}

export const command = (
  h: Handle,
  generation: string,
  actor: string,
  kind: string,
  id: string,
  revision: number | null,
  input: object,
  cmd = uuid7(),
) =>
  timed(() =>
    as(h, actor, async (tx) => {
      const [row] = await run(
        tx,
        serverTimed(sql`edenforge.strategy_request_command(
          ${generation}::uuid,${cmd}::uuid,${kind},${id}::uuid,${revision}::integer,${JSON.stringify(input)}::jsonb)`),
      );
      return {
        result: row.result as Record<string, number | string>,
        serverMs: Number(row.ms),
      };
    }),
  );

export const submit = (
  h: Handle,
  generation: string,
  actor: string,
  request: string,
  token: string,
  snapshotVersion: number,
  proposal: string,
  envelope: object,
) =>
  timed(() =>
    as(h, actor, async (tx) => {
      const [row] = await run(
        tx,
        serverTimed(sql`edenforge.strategy_submit_proposal(${generation}::uuid,${request}::uuid,
          ${requestTokenDigest(token)},${snapshotVersion}::int,${proposal}::uuid,'Synthetic alias',${JSON.stringify(envelope)}::jsonb)`),
      );
      return { result: row.result, serverMs: Number(row.ms) };
    }),
  );

export const resolveDigest = (h: Handle, digest: string) =>
  timed(() =>
    h.db.transaction(async (tx) => {
      await run(tx, sql`set local edenforge.runtime_capability='4'`);
      const [row] = await run(
        tx,
        serverTimed(sql`edenforge.resolve_strategy_request(${digest})`),
      );
      return { result: row.result, serverMs: Number(row.ms) };
    }),
  );

/* ---------------------------------------------------------------- fixtures */

export type RequestFixture = {
  id: string;
  owner: string;
  namespace: string;
  token: string;
  digest: string;
};
export function newRequest(owner: string): RequestFixture {
  const id = uuid7();
  const namespace = randomUUID();
  const token = deriveRequestToken(ring, 1, owner, id, 1, namespace);
  return { id, owner, namespace, token, digest: requestTokenDigest(token) };
}
export const createInput = (
  f: RequestFixture,
  snapshot: unknown,
  extra: object = {},
) => ({
  title: "Synthetic request " + f.id.slice(0, 8),
  description: "Synthetic description for a measurement request.",
  expiresAt: future(30),
  keyVersion: 1,
  linkNamespace: f.namespace,
  tokenDigest: f.digest,
  snapshot,
  ...extra,
});

export const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

/* ------------------------------------------------------------- environment */

export async function describeEnvironment(
  h: Handle,
  extra: Record<string, unknown> = {},
) {
  const [v] = await run(
    h.db,
    sql`select version() as version,
      current_setting('max_connections') as max_connections,
      current_setting('shared_buffers') as shared_buffers,
      current_setting('work_mem') as work_mem,
      current_setting('server_version') as server_version`,
  );
  const journal = JSON.parse(
    readFileSync(join(repoRoot, "drizzle/meta/_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] };
  const migration = journal.entries[journal.entries.length - 1].tag;
  return {
    recordedAt: new Date().toISOString(),
    codeSha: releaseSha(),
    migrationSha: releaseSha(),
    lastMigration: migration,
    lastMigrationFileSha256: sha256(
      readFileSync(join(repoRoot, "drizzle", migration + ".sql")),
    ),
    node: process.version,
    clientOs: process.platform + "/" + process.arch,
    neon: {
      project: `EdenForge-Lab (independent free project, no EdenForge data); attested project ${guard().labProject}`,
      compute: guard().compute,
      region: "aws-us-east-1",
      autoscaling: { minCu: 0.25, maxCu: 0.25 },
      driver:
        "@neondatabase/serverless Pool over WebSocket, the application's own driver",
    },
    postgres: v,
    ...extra,
  };
}

export function writeRaw(name: string, value: unknown) {
  const path = join(repoRoot, resultsDir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", "utf8");
  return join(resultsDir, name);
}

/** Server statements that cost more than the threshold, from pg_stat_statements. */
export async function slowStatements(h: Handle, thresholdMs = 100) {
  const rows = await run(
    h.db,
    sql`select left(regexp_replace(query,'\\s+',' ','g'),160) as query, calls,
      round(mean_exec_time::numeric,3) as mean_ms,
      round(max_exec_time::numeric,3) as max_ms,
      round(total_exec_time::numeric,1) as total_ms
      from pg_stat_statements
      where dbid=(select oid from pg_database where datname=current_database())
        and max_exec_time>${thresholdMs}
      order by max_exec_time desc limit 25`,
  );
  return rows;
}
export const resetStatements = (h: Handle) =>
  run(h.db, sql`select pg_stat_statements_reset()`);
export const topStatements = (h: Handle, limit = 15) =>
  run(
    h.db,
    sql`select left(regexp_replace(query,'\\s+',' ','g'),140) as query, calls,
      round(mean_exec_time::numeric,3) as mean_ms,
      round(max_exec_time::numeric,3) as max_ms,
      round(total_exec_time::numeric,1) as total_ms
      from pg_stat_statements
      where dbid=(select oid from pg_database where datname=current_database())
      order by total_exec_time desc limit ${limit}`,
  );

/* ----------------------------------------------------------------- workers */

/** Run `count` tasks with at most `width` in flight. */
export async function limited<T>(
  count: number,
  width: number,
  task: (index: number) => Promise<T>,
): Promise<T[]> {
  const out: T[] = new Array(count);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, count) }, async () => {
      while (next < count) {
        const i = next++;
        out[i] = await task(i);
      }
    }),
  );
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type { CollectionTransaction };
