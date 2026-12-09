/**
 * Areas 2 and 6: concurrent contributors, handle allocation, request-row lock
 * contention and queue depth, and the cost of every expected refusal.
 *
 * Each trial uses a fresh request owned by a fresh synthetic account, so the
 * per-account request quota (10 a day) and open-request cap (5) are respected,
 * and each contributor stays inside its 20-proposals-a-day budget. Outcomes
 * are separated into successes and expected refusals; a refusal is not a
 * failure of the system. Contention is observed from the server: a
 * plpgsql sampler records pg_stat_activity every 5 ms while the burst runs.
 *
 * Fixture separation: the sampler function is created in `public` of the
 * disposable database only. No P2 object is modified.
 */
import { sql } from "drizzle-orm";
import {
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  provision,
  run,
  slowStatements,
  sleep,
  stats,
  submit,
  topStatements,
  resetStatements,
  uuid7,
  writeRaw,
  type Handle,
  type Sample,
} from "./lib.ts";
import { envelopeTier, snapshotTier } from "./payloads.ts";

let strayErrors = 0;
let fixtureRetries = 0;
process.on("uncaughtException", (e) => {
  strayErrors++;
  console.log(
    "stray connection error:",
    String((e as Error)?.message ?? e).slice(0, 120),
  );
});
const smoke = process.argv.includes("--smoke");
const arg = (n: string) =>
  process.argv.find((x) => x.startsWith("--" + n + "="))?.split("=")[1];
const suffix = arg("suffix") ?? "";
const casesOnly = process.argv.includes("--cases-only");
const skipCases = process.argv.includes("--no-cases");
const levels = smoke
  ? [1, 5]
  : arg("levels")
    ? arg("levels")!.split(",").map(Number)
    : [1, 5, 20, 50];
const directLevels = arg("direct")
  ? arg("direct")!.split(",").filter(Boolean).map(Number)
  : [20, 50];
const poolSize = Number(arg("pool") ?? 64);
const trialsOverride = arg("trials") ? Number(arg("trials")) : undefined;
const trialsFor = (level: number) =>
  smoke
    ? 2
    : trialsOverride
      ? trialsOverride
      : level === 1
        ? 40
        : level === 5
          ? 25
          : level === 20
            ? 15
            : 10;
const round = (v: number) => Math.round(v * 1000) / 1000;
const envelope = envelopeTier("typical") as object;
const snapshot = snapshotTier("typical");

const p = await provision(smoke ? "con-smoke" : "con", poolSize);
let ownerSeq = 0;

await run(
  p.admin.db,
  sql`create or replace function public.s1b_sample(total_ms int, step_ms int)
returns jsonb language plpgsql as $$
declare t0 timestamptz := clock_timestamp(); out jsonb := '[]'::jsonb; r record;
begin
  while extract(epoch from clock_timestamp()-t0)*1000 < total_ms loop
    select count(*) filter (where state='active') a,
      count(*) filter (where wait_event_type='Lock') l,
      count(*) filter (where wait_event='advisory') adv,
      count(*) filter (where wait_event in ('transactionid','tuple')) rowl,
      count(*) filter (where state like 'idle in transaction%') iit into r
    from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid();
    out := out || jsonb_build_array(jsonb_build_array(round(extract(epoch from clock_timestamp()-t0)*1000),r.a,r.l,r.adv,r.rowl,r.iit));
    perform pg_sleep(step_ms/1000.0);
  end loop;
  return out;
end $$`,
);

type Trial = {
  level: number;
  ok: number;
  refusals: Record<string, number>;
  wallMs: number;
  samples: Sample[];
  handlesDense: boolean;
  nextHandleOk: boolean;
  proposals: number;
  contention: {
    samples: number;
    maxLockWaiters: number;
    maxAdvisory: number;
    maxRowLock: number;
    meanLockWaitersWhileBusy: number;
  };
};

async function mkRequest(h: Handle) {
  const owner = `s1b-con-owner-${ownerSeq++}`;
  const f = newRequest(owner);
  for (let attempt = 0; ; attempt++) {
    const s = await command(
      h,
      p.generation,
      owner,
      "create",
      f.id,
      null,
      createInput(f, snapshot),
    );
    if (s.ok) return f;
    fixtureRetries++;
    if (attempt >= 6) throw new Error("fixture create failed: " + s.code);
    await sleep(4000);
  }
}

async function verify(requestId: string, successes: number, distinct: number) {
  const rows = await run(
    p.admin.db,
    sql`select handle from edenforge.strategy_request_contributors where request_id=${requestId}::uuid order by handle`,
  );
  const [r] = await run(
    p.admin.db,
    sql`select next_handle,(select count(*)::int from edenforge.strategy_proposals where request_id=${requestId}::uuid) n from edenforge.strategy_requests where id=${requestId}::uuid`,
  );
  const handles = rows.map((x) => Number(x.handle));
  return {
    dense:
      handles.length === distinct && handles.every((hd, i) => hd === i + 1),
    nextOk: Number(r.next_handle) === distinct + 1,
    proposals: Number(r.n),
    successes,
  };
}

async function burst(
  h: Handle,
  f: Awaited<ReturnType<typeof mkRequest>>,
  accounts: string[],
  perAccount = 1,
  sampleMs = 4000,
): Promise<Trial & { distinctOk: number }> {
  const sampler = run(
    p.admin.db,
    sql`select public.s1b_sample(${sampleMs},5) as s`,
  );
  await sleep(400);
  const started = performance.now();
  const jobs: Promise<Sample & { account: string }>[] = [];
  for (const account of accounts)
    for (let k = 0; k < perAccount; k++)
      jobs.push(
        submit(
          h,
          p.generation,
          account,
          f.id,
          f.token,
          1,
          uuid7(),
          envelope,
        ).then((s) => ({ ...s, account })),
      );
  const samples = await Promise.all(jobs);
  const wallMs = performance.now() - started;
  const series = ((await sampler)[0].s as number[][]) ?? [];
  const busy = series.filter((x) => x[1] > 0);
  const refusals: Record<string, number> = {};
  for (const s of samples)
    if (!s.ok) refusals[s.code] = (refusals[s.code] ?? 0) + 1;
  const okAccounts = new Set(samples.filter((s) => s.ok).map((s) => s.account));
  const v = await verify(
    f.id,
    samples.filter((s) => s.ok).length,
    okAccounts.size,
  );
  return {
    level: accounts.length * perAccount,
    ok: samples.filter((s) => s.ok).length,
    refusals,
    wallMs,
    samples,
    handlesDense: v.dense,
    nextHandleOk: v.nextOk,
    proposals: v.proposals,
    distinctOk: okAccounts.size,
    contention: {
      samples: series.length,
      maxLockWaiters: Math.max(0, ...series.map((x) => x[2])),
      maxAdvisory: Math.max(0, ...series.map((x) => x[3])),
      maxRowLock: Math.max(0, ...series.map((x) => x[4])),
      meanLockWaitersWhileBusy: busy.length
        ? round(busy.reduce((a, x) => a + x[2], 0) / busy.length)
        : 0,
    },
  };
}

const out: Record<string, unknown> = {};
try {
  const environment = await describeEnvironment(p.admin, {
    scenario: "areas 2 and 6: concurrent contributors and lock contention",
    trials: levels.map((l) => [l, trialsFor(l)]),
    quotas:
      "10 request commands/day/owner, 20 proposals/day/contributor, 40 active proposals/request, 3/contributor/request, 5 open, 30 retained, 256 receipts",
  });
  await resetStatements(p.admin);

  const modes: { mode: "pooled" | "direct"; levels: number[] }[] = [
    ...(casesOnly ? [] : [{ mode: "pooled" as const, levels }]),
    ...(smoke || casesOnly || !directLevels.length
      ? []
      : [{ mode: "direct" as const, levels: directLevels }]),
  ];
  const levelsOut: Record<string, unknown> = {};
  for (const { mode, levels: ls } of modes) {
    const h: Handle = p[mode];
    for (const level of ls) {
      const trials: (Trial & { distinctOk: number })[] = [];
      const n = mode === "direct" ? 5 : trialsFor(level);
      for (let t = 0; t < n; t++) {
        const f = await mkRequest(h);
        const accounts = Array.from(
          { length: level },
          (_, j) => `s1b-con-${mode}-L${level}-s${Math.floor(t / 18)}-c${j}`,
        );
        trials.push(await burst(h, f, accounts, 1, level >= 20 ? 6500 : 3500));
        console.log(
          mode,
          level,
          "trial",
          t + 1,
          "ok",
          trials.at(-1)!.ok,
          JSON.stringify(trials.at(-1)!.refusals),
        );
      }
      const all = trials.flatMap((t) => t.samples);
      const ok = all.filter((s) => s.ok);
      const refusalTotals: Record<string, number> = {};
      for (const t of trials)
        for (const [k, v] of Object.entries(t.refusals))
          refusalTotals[k] = (refusalTotals[k] ?? 0) + v;
      levelsOut[`${mode}/${level}`] = {
        mode,
        contributors: level,
        trials: trials.length,
        operations: all.length,
        successes: ok.length,
        expectedRefusals: refusalTotals,
        unexpectedFailures: Object.entries(refusalTotals).filter(
          ([k]) =>
            k.startsWith("other") ||
            k === "deadlock" ||
            k === "could not serialize" ||
            k === "timeout",
        ),
        endToEndOk: stats(ok.map((s) => s.ms)),
        endToEndRefused: stats(all.filter((s) => !s.ok).map((s) => s.ms)),
        serverOk: stats(
          ok.filter((s) => s.serverMs !== null).map((s) => s.serverMs!),
        ),
        burstWallMs: stats(trials.map((t) => t.wallMs)),
        throughputSuccessPerSecond: round(
          ok.length / (trials.reduce((a, t) => a + t.wallMs, 0) / 1000),
        ),
        throughputAllOpsPerSecond: round(
          all.length / (trials.reduce((a, t) => a + t.wallMs, 0) / 1000),
        ),
        handleAllocation: {
          trialsWithDenseHandles: trials.filter((t) => t.handlesDense).length,
          trialsWithCorrectNextHandle: trials.filter((t) => t.nextHandleOk)
            .length,
          trials: trials.length,
          proposalsPerTrial: trials.map((t) => t.proposals),
        },
        contention: {
          maxLockWaiters: Math.max(
            ...trials.map((t) => t.contention.maxLockWaiters),
          ),
          maxAdvisoryWaiters: Math.max(
            ...trials.map((t) => t.contention.maxAdvisory),
          ),
          maxRowLockWaiters: Math.max(
            ...trials.map((t) => t.contention.maxRowLock),
          ),
          meanLockWaitersWhileBusy: stats(
            trials.map((t) => t.contention.meanLockWaitersWhileBusy),
          ),
          samplerSamplesPerTrial: trials.map((t) => t.contention.samples),
          note: "pg_stat_activity every 5 ms from a server-side sampler; Lock waiters include advisory and row-lock waits.",
        },
        raw: {
          endToEndMs: ok.map((s) => round(s.ms)),
          serverMs: ok.map((s) => round(s.serverMs ?? NaN)),
        },
      };
      out.levels = levelsOut;
      writeRaw(smoke ? "concurrency.smoke.json" : `concurrency${suffix}.json`, {
        environment,
        ...out,
      });
    }
  }

  // --- specific contention cases (pooled) ---
  const cases: Record<string, unknown> = {};
  if (!skipCases) {
    const h = p.pooled;
    // C: one contributor, five simultaneous submissions to one request (3 per request cap)
    {
      const res: unknown[] = [];
      for (let t = 0; t < (smoke ? 2 : 10); t++) {
        const f = await mkRequest(h);
        const r = await burst(h, f, [`s1b-con-same-${t}`], 5, 3500);
        res.push({
          ok: r.ok,
          refusals: r.refusals,
          proposals: r.proposals,
          dense: r.handlesDense,
        });
      }
      cases.sameContributorFiveWay = res;
    }
    // B: stale snapshot — owner refreshes while 20 contributors submit against version 1
    {
      const res: unknown[] = [];
      for (let t = 0; t < (smoke ? 2 : 10); t++) {
        const f = await mkRequest(h);
        const accounts = Array.from(
          { length: 20 },
          (_, j) => `s1b-con-stale-c${j}`,
        );
        const refresh = command(h, p.generation, f.owner, "refresh", f.id, 1, {
          expectedSnapshotVersion: 1,
          snapshot: snapshotTier("typical", 9),
        });
        const burstResult = burst(h, f, accounts, 1, 4500);
        const [rf, b] = await Promise.all([refresh, burstResult]);
        res.push({
          refresh: rf.ok ? "ok" : rf.code,
          ok: b.ok,
          refusals: b.refusals,
          dense: b.handlesDense,
          nextOk: b.nextHandleOk,
        });
      }
      cases.snapshotRefreshedMidBurst = res;
    }
    // D: owner edit latency while 20 contributors submit, against an idle edit
    {
      const idle: number[] = [],
        loaded: number[] = [],
        loadedServer: number[] = [],
        idleServer: number[] = [];
      for (let t = 0; t < (smoke ? 2 : 15); t++) {
        const f = await mkRequest(h);
        const e0 = await command(h, p.generation, f.owner, "edit", f.id, 1, {
          title: "idle edit",
          description: "d",
        });
        if (e0.ok) {
          idle.push(e0.ms);
          idleServer.push(e0.serverMs!);
        }
        const accounts = Array.from(
          { length: 20 },
          (_, j) => `s1b-con-edit-c${j}`,
        );
        const b = burst(h, f, accounts, 1, 4500);
        await sleep(900);
        const e1 = await command(h, p.generation, f.owner, "edit", f.id, 2, {
          title: "loaded edit",
          description: "d",
        });
        if (e1.ok) {
          loaded.push(e1.ms);
          loadedServer.push(e1.serverMs!);
        } else console.log("loaded edit", e1.code);
        await b;
      }
      cases.ownerEditWhileTwentyContributorsSubmit = {
        idleEndToEnd: stats(idle),
        loadedEndToEnd: stats(loaded),
        idleServer: stats(idleServer),
        loadedServer: stats(loadedServer),
        note: "The loaded edit starts ~0.9 s into a 20-way burst (after the sampler warm-up and the burst's own session setup).",
      };
    }
    // E/F: quota and capacity refusals, cost and correctness
    {
      const refusals: Record<string, Sample[]> = {
        "quota-exceeded (proposal, 21st in a day)": [],
        "quota-exceeded (request command, 11th in a day)": [],
        "limit-reached (6th open request)": [],
      };
      const acct = "s1b-con-quota-contributor";
      const target = await mkRequest(h);
      const reqs = [target];
      for (let i = 0; i < 20; i++) reqs.push(await mkRequest(h));
      for (let i = 0; i < 21; i++) {
        const s = await submit(
          h,
          p.generation,
          acct,
          reqs[i].id,
          reqs[i].token,
          1,
          uuid7(),
          envelope,
        );
        if (i === 20)
          refusals["quota-exceeded (proposal, 21st in a day)"].push(s);
      }
      const owner = "s1b-con-quota-owner";
      const made: ReturnType<typeof newRequest>[] = [];
      for (let i = 0; i < 12; i++) {
        const f = newRequest(owner);
        const s = await command(
          h,
          p.generation,
          owner,
          "create",
          f.id,
          null,
          createInput(f, snapshot),
        );
        made.push(f);
        if (i === 5) refusals["limit-reached (6th open request)"].push(s);
        if (i === 10)
          refusals["quota-exceeded (request command, 11th in a day)"].push(s);
      }
      cases.refusalPaths = Object.fromEntries(
        Object.entries(refusals).map(([k, v]) => [
          k,
          { code: v.map((s) => s.code), endToEndMs: v.map((s) => round(s.ms)) },
        ]),
      );
    }
  }
  out.cases = cases;
  out.statementsTop = await topStatements(p.admin, 20);
  out.statementsOver100ms = await slowStatements(p.admin, 100);
  writeRaw(smoke ? "concurrency.smoke.json" : `concurrency${suffix}.json`, {
    environment,
    strayConnectionErrors: strayErrors,
    fixtureCreateRetries: fixtureRetries,
    ...out,
  });
  console.log("written");
} finally {
  await p.close();
  await dropDatabase(p.name);
}
