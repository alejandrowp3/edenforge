/**
 * Area 1 (and the raw material for areas 3 and 4): read and write latency
 * through the approved P2 primitives, by payload tier and connection mode.
 *
 *   node --conditions=react-server --env-file=<file> \
 *     scripts/measurements/s1b/area1-latency.ts [--smoke]
 *
 * Every cell reports 200 samples after a discarded warm-up. End-to-end time is
 * the application's own path (`withCollectionSession`: BEGIN, runtime
 * capability, fence and account locks, deleted-account check, the call,
 * COMMIT). Server time is `clock_timestamp()` around the call itself. The two
 * are reported separately, with the empty-session floor and the bare
 * round-trip, so the network is never mistaken for the database.
 */
import { sql } from "drizzle-orm";
import {
  as,
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  provision,
  resolveDigest,
  run,
  stats,
  submit,
  timed,
  uuid7,
  writeRaw,
  topStatements,
  resetStatements,
  slowStatements,
  openUrl,
  urlFor,
  type Handle,
  type Sample,
  type RequestFixture,
} from "./lib.ts";
import {
  bytes,
  envelopeTier,
  snapshotTier,
  tiers,
  sizes,
  type Tier,
} from "./payloads.ts";

const smoke = process.argv.includes("--smoke");
const control = process.argv.includes("--control");
const WARM = smoke ? 3 : 20;
const N = smoke ? 8 : control ? 100 : 200;
const cells: { mode: "pooled" | "direct"; tier: Tier }[] = control
  ? [{ mode: "pooled", tier: "typical" }]
  : [
      ...tiers.map((tier) => ({ mode: "pooled" as const, tier })),
      { mode: "direct", tier: "typical" },
      { mode: "direct", tier: "ceiling" },
    ];

const round = (v: number) => Math.round(v * 1000) / 1000;
const split = (samples: Sample[]) => {
  const good = samples.filter((s) => s.ok);
  const after = good.slice(WARM);
  return {
    attempted: samples.length,
    failures: samples.filter((s) => !s.ok).map((s) => s.code),
    warmupDiscarded: Math.min(WARM, good.length),
    endToEnd: stats(after.map((s) => s.ms)),
    server: stats(
      after.filter((s) => s.serverMs !== null).map((s) => s.serverMs!),
    ),
    raw: {
      endToEndMs: after.map((s) => round(s.ms)),
      serverMs: after.map((s) => round(s.serverMs ?? NaN)),
    },
  };
};

const p = await provision(smoke ? "lat-smoke" : "lat", 6);
const out: Record<string, unknown> = {};
let ownerCounter = 0;
let contributorCounter = 0;
const owner = () => `s1b-lat-owner-${ownerCounter++}`;
const contributor = () => `s1b-lat-contrib-${contributorCounter++ % 400}`;

try {
  const environment = await describeEnvironment(p.admin, {
    scenario: "area 1: latency by tier and connection mode",
    samplesPerCell: N,
    warmup: WARM,
    payloadSizes: sizes(),
  });
  await resetStatements(p.admin);

  // Connection establishment (fresh Pool, first query), per mode.
  const connect: Record<string, unknown> = {};
  for (const mode of ["pooled", "direct"] as const) {
    const t: number[] = [];
    for (let i = 0; i < (smoke ? 5 : 40); i++) {
      const started = performance.now();
      const h = openUrl(urlFor(p.name, mode), 1, mode);
      await h.pool.query("select 1");
      t.push(performance.now() - started);
      await h.close();
    }
    connect[mode] = { ...stats(t), raw: t.map(round) };
  }
  out.connectionEstablishment = connect;

  const results: Record<string, unknown> = {};
  for (const cell of cells) {
    const h: Handle = p[cell.mode];
    const key = `${cell.mode}/${cell.tier}`;
    console.log("cell", key);
    // Floors: bare round trip and an empty application session.
    const rtt: number[] = [];
    for (let i = 0; i < 60; i++) {
      const s = performance.now();
      await h.pool.query("select 1");
      rtt.push(performance.now() - s);
    }
    const emptySession = await (async () => {
      const acc = "s1b-lat-floor";
      const samples: Sample[] = [];
      for (let i = 0; i < WARM + 100; i++)
        samples.push(
          await timed(async () => ({
            result: await as(h, acc, async () => 1),
            serverMs: null,
          })),
        );
      return stats(samples.slice(WARM).map((s) => s.ms));
    })();

    const snapshot = snapshotTier(cell.tier);
    const envelope = envelopeTier(cell.tier) as object;
    const refreshSnapshots = Array.from({ length: 8 }, (_, i) =>
      snapshotTier(cell.tier, i + 2),
    );

    // 1. create (also produces every fixture the rest of the cell uses)
    const fixtures: RequestFixture[] = [];
    const created: Sample[] = [];
    const state = new Map<string, { revision: number; version: number }>();
    for (let i = 0; i < WARM + N; i++) {
      const o = owner();
      const f = newRequest(o);
      const s = await command(
        h,
        p.generation,
        o,
        "create",
        f.id,
        null,
        createInput(f, snapshot),
      );
      created.push(s);
      if (s.ok) {
        fixtures.push(f);
        const r = s.result as Record<string, number>;
        state.set(f.id, { revision: r.revision, version: r.snapshotVersion });
      }
    }

    // 2. token digest resolution (valid open request)
    const resolved: Sample[] = [];
    for (let i = 0; i < WARM + N; i++)
      resolved.push(
        await resolveDigest(h, fixtures[i % fixtures.length].digest),
      );

    // 3. snapshot refresh: 28 requests x 8 refreshes, interleaved
    const refreshed: Sample[] = [];
    const refreshSet = fixtures.slice(0, smoke ? 3 : 28);
    for (let round_ = 0; round_ < 8; round_++)
      for (const f of refreshSet) {
        const st = state.get(f.id)!;
        const s = await command(
          h,
          p.generation,
          f.owner,
          "refresh",
          f.id,
          st.revision,
          {
            expectedSnapshotVersion: st.version,
            snapshot: refreshSnapshots[round_],
          },
        );
        refreshed.push(s);
        if (s.ok) {
          const r = s.result as Record<string, number>;
          state.set(f.id, { revision: r.revision, version: r.snapshotVersion });
        }
      }

    // 4. proposal submission (40 per request), distinct contributors per request
    const submitted: Sample[] = [];
    const targets = fixtures.slice(refreshSet.length, refreshSet.length + 6);
    for (let i = 0; i < WARM + N; i++) {
      const f = targets[Math.floor(i / 40)];
      submitted.push(
        await submit(
          h,
          p.generation,
          contributor(),
          f.id,
          f.token,
          1,
          uuid7(),
          envelope,
        ),
      );
    }

    // 5. read models, as the requester (RLS), at the tier's envelope size
    const readTarget = targets[0];
    const list = sql`select p.id,p.alias,p.content,p.snapshot_version,p.revision,p.state,
      p.requester_seen_revision,p.requester_saved_at,c.handle
      from edenforge.strategy_proposals p
      join edenforge.strategy_request_contributors c
        on (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
      where p.request_id=${readTarget.id}::uuid order by p.id desc limit 40`;
    const listed: Sample[] = [];
    let listBytes = 0;
    for (let i = 0; i < WARM + N; i++)
      listed.push(
        await timed(() =>
          as(h, readTarget.owner, async (tx) => {
            const rows = await run(tx, list);
            listBytes = bytes(rows);
            return { result: rows.length, serverMs: null };
          }),
        ),
      );
    // Server time of the same statement, from EXPLAIN ANALYZE (no row transfer).
    const listServer: number[] = [];
    for (let i = 0; i < WARM + N; i++) {
      const plan = await as(h, readTarget.owner, async (tx) =>
        run(tx, sql`explain (analyze, format json) ${list}`),
      );
      listServer.push(
        Number(
          (plan[0]["QUERY PLAN"] as { "Execution Time": number }[])[0][
            "Execution Time"
          ],
        ),
      );
    }
    const detail: Sample[] = [];
    for (let i = 0; i < WARM + N; i++)
      detail.push(
        await timed(() =>
          as(h, readTarget.owner, async (tx) => ({
            result: await run(
              tx,
              sql`select id,title,description,constraints,videos,status,expires_at,
              snapshot,snapshot_version,snapshot_history,revision from edenforge.strategy_requests where id=${readTarget.id}::uuid`,
            ),
            serverMs: null,
          })),
        ),
      );
    const authorStatus: Sample[] = [];
    const [one] = await run(
      p.admin.db,
      sql`select id,contributor_id from edenforge.strategy_proposals where request_id=${readTarget.id}::uuid limit 1`,
    );
    for (let i = 0; i < WARM + N; i++)
      authorStatus.push(
        await timed(() =>
          as(h, String(one.contributor_id), async (tx) => ({
            result: await run(
              tx,
              sql`select edenforge.strategy_proposal_status(${String(one.id)}::uuid) as status`,
            ),
            serverMs: null,
          })),
        ),
      );

    results[key] = {
      cell,
      payload: {
        snapshotBytes: bytes(snapshot),
        envelopeBytes: bytes(envelope),
        createInputBytes: bytes(createInput(fixtures[0], snapshot)),
        proposalListResponseBytes: listBytes,
      },
      floors: {
        roundTripSelect1: stats(rtt),
        emptyApplicationSession: emptySession,
      },
      create: split(created),
      resolve: split(resolved),
      refresh: split(refreshed),
      submit: split(submitted),
      readProposalList: {
        ...split(listed),
        serverExplainAnalyzeMs: stats(listServer.slice(WARM)),
      },
      readRequestDetail: split(detail),
      readAuthorStatus: split(authorStatus),
    };
    out.results = results;
    writeRaw(
      smoke
        ? "latency.smoke.json"
        : control
          ? "latency-control-lab.json"
          : "latency.json",
      { environment, ...out },
    );
  }
  out.statements = await topStatements(p.admin, 20);
  out.statementsOver100ms = await slowStatements(p.admin, 100);
  writeRaw(
    smoke
      ? "latency.smoke.json"
      : control
        ? "latency-control-lab.json"
        : "latency.json",
    { environment, ...out },
  );
  console.log("written");
} finally {
  await p.close();
  await dropDatabase(p.name);
}
