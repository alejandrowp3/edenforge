/**
 * Area 7: account deletion and recovery cost for the approved maximum
 * retained-account scenario, 30 requests and 1,200 proposals (40 per request).
 *
 * The scenario is seeded by direct INSERT as the database owner (the runtime
 * quotas cap a single account at 10 request commands a day, so 30 requests
 * cannot be created through the primitives in one run). Everything measured
 * afterwards is the shipped code: `issueCut`, `issueSharingCut`,
 * `backupSharingDatabase`, `fenceAndExportSharingLedger`,
 * `verifySharingCheckpoint`, `recordCheckpoint`, `restoreSharingDatabase`,
 * `rotateStrategyAfterRestore`, `purgeAccount`. No recovery correctness
 * finding is reopened and no recovery code is modified.
 *
 * Capture follows the P2 rehearsal: issue a cut identity on the live source,
 * take a template copy of it while it is closed to connections, and produce
 * artifacts from the copy. The template copy is rehearsal infrastructure, not a
 * product operation, and is reported separately.
 */
import { sql } from "drizzle-orm";
import {
  issueCut,
  readRecoveryCustody,
  recordCheckpoint,
} from "../../../src/server/db/recovery-custody.ts";
import {
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  issueSharingCut,
  restoreSharingDatabase,
  rotateStrategyAfterRestore,
  verifySharingCheckpoint,
} from "../../../src/server/db/sharing-recovery.ts";
import { purgeAccount } from "../../../src/server/db/account-lifecycle.ts";
import {
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  provision,
  resolveDigest,
  rootHandle,
  run,
  sleep,
  stats,
  urlFor,
  writeRaw,
  slowStatements,
  topStatements,
  resetStatements,
  type Provisioned,
  type Sample,
} from "./lib.ts";
import { bytes, envelopeTier, snapshotTier } from "./payloads.ts";

const smoke = process.argv.includes("--smoke");
const REPS = smoke ? 1 : 3;
const REQUESTS = smoke ? 3 : 30;
const PER = smoke ? 8 : 40;
const round = (v: number) => Math.round(v * 1000) / 1000;
const owner = "s1b-retained-account";
const envs = ["typical", "large"] as const;
const dropList: string[] = [];

async function time<T>(f: () => Promise<T>) {
  const s = performance.now();
  const v = await f();
  return { ms: round(performance.now() - s), v };
}
const mem = () => {
  const m = process.memoryUsage();
  return {
    rssMB: Math.round(m.rss / 1e6),
    heapMB: Math.round(m.heapUsed / 1e6),
  };
};

async function seedRetained(p: Provisioned, envelope: object) {
  await run(
    p.seed.db,
    sql`
    with g as materialized (
      select i, overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid id
      from generate_series(1,${REQUESTS}) i),
    r as (
      insert into edenforge.strategy_requests(id,owner_id,title,description,constraints,videos,expires_at,key_version,link_namespace,token_digest,snapshot)
      select g.id,${owner},'Retained request '||g.i,repeat('d',300),'["constraint one","constraint two"]'::jsonb,'[]'::jsonb,
        statement_timestamp()+interval '30 days',1,gen_random_uuid(),encode(sha256(convert_to('ret-'||g.i,'UTF8')),'hex'),${JSON.stringify(snapshotTier("typical"))}::jsonb
      from g returning id),
    c as (
      insert into edenforge.strategy_request_contributors(request_id,contributor_id,handle)
      select g.id,'s1b-ret-c-'||k,k+1 from g cross join generate_series(0,${PER / 2 - 1}) k returning 1),
    pr as (
      insert into edenforge.strategy_proposals(id,request_id,contributor_id,alias,content,snapshot_version)
      select overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid,g.id,'s1b-ret-c-'||(k/2),'Synthetic alias',${JSON.stringify(envelope)}::jsonb,1
      from g cross join generate_series(0,${PER - 1}) k returning 1),
    cmd as (
      insert into edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
      select ${owner},overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid,'create',g.id,
        encode(sha256(convert_to('h'||g.i,'UTF8')),'hex'),jsonb_build_object('requestId',g.id,'revision',1,'snapshotVersion',1,'linkGeneration',1),
        statement_timestamp()+interval '100 hours' from g returning 1)
    select 1`,
  );
  await run(
    p.seed.db,
    sql`update edenforge.strategy_requests set next_handle=${PER / 2 + 1} where owner_id=${owner}`,
  );
  await run(
    p.seed.db,
    sql`insert into edenforge.strategy_command_counts(owner_id,receipts) values(${owner},${REQUESTS}) on conflict (owner_id) do update set receipts=excluded.receipts`,
  );
  const [n] = await run(
    p.seed.db,
    sql`select (select count(*)::int from edenforge.strategy_requests where owner_id=${owner}) requests,
    (select count(*)::int from edenforge.strategy_proposals) proposals,(select pg_database_size(current_database())::bigint) db`,
  );
  return {
    requests: Number(n.requests),
    proposals: Number(n.proposals),
    databaseBytes: Number(n.db),
  };
}

async function templateCopy(sourceName: string, label: string) {
  const root = await rootHandle();
  try {
    const name = `s1b_${label}_${Math.random().toString(16).slice(2, 8)}`;
    await run(
      root.db,
      sql`alter database ${sql.identifier(sourceName)} allow_connections false`,
    );
    try {
      await run(
        root.db,
        sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${sourceName} and backend_type='client backend'`,
      );
      await run(
        root.db,
        sql`create database ${sql.identifier(name)} template ${sql.identifier(sourceName)}`,
      );
    } finally {
      await run(
        root.db,
        sql`alter database ${sql.identifier(sourceName)} allow_connections true`,
      );
    }
    dropList.push(name);
    return name;
  } finally {
    await root.close();
  }
}

const out: Record<string, unknown> = {};
let environment: unknown;
try {
  for (const envTier of smoke ? (["typical"] as const) : envs) {
    const envelope = envelopeTier(envTier) as object;
    const runs: unknown[] = [];
    for (let rep = 0; rep < REPS; rep++) {
      console.log(envTier, "rep", rep + 1);
      const src = await provision(`rec_src`, 8);
      dropList.push(src.name);
      const custody = { file: src.custodyFile, key: src.key };
      if (!environment)
        environment = await describeEnvironment(src.admin, {
          scenario:
            "area 7: retained-account purge, backup, ledger, restore, rotation",
          repetitions: REPS,
        });
      const scenario = await seedRetained(src, envelope);
      await resetStatements(src.admin);
      const row: Record<string, unknown> = {
        rep: rep + 1,
        envelopeTier: envTier,
        envelopeBytes: bytes(envelope),
        scenario,
        memory: { start: mem() },
      };
      const cpu0 = process.cpuUsage();

      // two cuts: the first becomes the older one
      const endpoint = (name: string) => urlFor(name, "owner").href;
      const cut = async (label: string) => {
        const issued = await time(() =>
          issueSharingCut(src.admin.db, src.target, (origin) =>
            issueCut(custody.file, custody.key, origin).then((i) => i.identity),
          ),
        );
        const copyName = await time(() => templateCopy(src.name, label));
        return {
          issueMs: issued.ms,
          templateCopyMs: copyName.ms,
          copy: copyName.v,
        };
      };
      const artifacts = async (copy: string, tag: string) => {
        const h = (await import("./lib.ts")).openUrl(
          urlFor(copy, "owner"),
          4,
          "owner",
        );
        try {
          const cust = await readRecoveryCustody(custody.file, custody.key);
          const backup = await time(() =>
            backupSharingDatabase(h.db, custody.key, endpoint(copy), cust),
          );
          const ledger = await time(() =>
            fenceAndExportSharingLedger(
              h.db,
              custody.key,
              endpoint(copy),
              cust,
            ),
          );
          const pair = { encrypted: backup.v, signed: ledger.v };
          const verified = await time(async () =>
            verifySharingCheckpoint(
              pair,
              custody.key,
              await readRecoveryCustody(custody.file, custody.key),
            ),
          );
          const recorded = await time(async () =>
            recordCheckpoint(custody.file, custody.key, verified.v),
          );
          return {
            tag,
            backupMs: backup.ms,
            ledgerExportMs: ledger.ms,
            verifyMs: verified.ms,
            recordCheckpointMs: recorded.ms,
            backupBytes: backup.v.length,
            ledgerBytes: ledger.v.length,
            pair,
          };
        } finally {
          await h.close();
        }
      };
      const old = await cut("old");
      const oldArt = await artifacts(old.copy, "older-cut");
      row.memory = { ...(row.memory as object), afterOlderCut: mem() };
      const latest = await cut("latest");
      const latestArt = await artifacts(latest.copy, "latest-cut");
      row.cuts = {
        older: {
          issueMs: old.issueMs,
          templateCopyMs: old.templateCopyMs,
          ...Object.fromEntries(
            Object.entries(oldArt).filter(([k]) => k !== "pair"),
          ),
        },
        latest: {
          issueMs: latest.issueMs,
          templateCopyMs: latest.templateCopyMs,
          ...Object.fromEntries(
            Object.entries(latestArt).filter(([k]) => k !== "pair"),
          ),
        },
      };

      // restore the latest cut into an empty target (no rotation)
      const t1 = await provision("rec_tgt", 4, custody, false);
      dropList.push(t1.name);
      const restoreLatest = await time(() =>
        restoreSharingDatabase(
          t1.admin.db,
          t1.target,
          async () => latestArt.pair,
          custody.key,
          { loadCustody: () => readRecoveryCustody(custody.file, custody.key) },
        ),
      );
      const [c1] = await run(
        t1.admin.db,
        sql`select (select count(*)::int from edenforge.strategy_requests) requests,(select count(*)::int from edenforge.strategy_proposals) proposals`,
      );
      row.restoreLatest = { ms: restoreLatest.ms, restored: c1 };
      await t1.close();

      // restore the older cut with rotation authorised, then rotate links
      const t2 = await provision("rec_tgt2", 4, custody, false);
      dropList.push(t2.name);
      const restoreOlder = await time(() =>
        restoreSharingDatabase(
          t2.admin.db,
          t2.target,
          async () => oldArt.pair,
          custody.key,
          {
            loadCustody: () => readRecoveryCustody(custody.file, custody.key),
            rotate: true,
          },
        ),
      );
      const { ring } = await import("./lib.ts");
      const rotation = await time(async () =>
        rotateStrategyAfterRestore(
          t2.admin.db,
          t2.target,
          await readRecoveryCustody(custody.file, custody.key),
          ring,
        ),
      );
      row.restoreOlderWithRotation = {
        restoreMs: restoreOlder.ms,
        rotationMs: rotation.ms,
        rotatedRequests: rotation.v,
      };
      await t2.close();

      // purge on the live source with a concurrent probe: another owner's resolve and create
      const probeOwner = newRequest("s1b-retained-probe");
      await command(
        src.pooled,
        src.generation,
        probeOwner.owner,
        "create",
        probeOwner.id,
        null,
        createInput(probeOwner, snapshotTier("typical")),
      );
      await run(
        src.admin.db,
        sql`create or replace function public.s1b_sample(total_ms int, step_ms int) returns jsonb language plpgsql as $$
        declare t0 timestamptz := clock_timestamp(); out jsonb := '[]'::jsonb; r record; begin
        while extract(epoch from clock_timestamp()-t0)*1000 < total_ms loop
          select count(*) filter (where state='active') a,count(*) filter (where wait_event_type='Lock') l,count(*) filter (where wait_event='advisory') adv,
            count(*) filter (where wait_event in ('transactionid','tuple')) rowl into r from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid();
          out := out || jsonb_build_array(jsonb_build_array(round(extract(epoch from clock_timestamp()-t0)*1000),r.a,r.l,r.adv,r.rowl)); perform pg_sleep(step_ms/1000.0); end loop; return out; end $$`,
      );
      const idle: Sample[] = [];
      for (let i = 0; i < 12; i++)
        idle.push(await resolveDigest(src.pooled, probeOwner.digest));
      const sampler = run(
        src.admin.db,
        sql`select public.s1b_sample(${smoke ? 6000 : 30000},10) as s`,
      );
      await sleep(500);
      let purging = true;
      const during: Sample[] = [],
        duringCreate: Sample[] = [];
      let n = 0;
      const probe = (async () => {
        while (purging) {
          during.push(await resolveDigest(src.pooled, probeOwner.digest));
          const f = newRequest("s1b-retained-probe-" + n++);
          duringCreate.push(
            await command(
              src.pooled,
              src.generation,
              f.owner,
              "create",
              f.id,
              null,
              createInput(f, snapshotTier("typical")),
            ),
          );
        }
      })();
      const purge = await time(() => purgeAccount(src.admin.db, owner));
      purging = false;
      await probe;
      const series = ((await sampler)[0].s as number[][]) ?? [];
      const again = await time(() => purgeAccount(src.admin.db, owner));
      const [after] = await run(
        src.admin.db,
        sql`select (select count(*)::int from edenforge.strategy_requests where owner_id=${owner}) requests,
        (select count(*)::int from edenforge.strategy_proposals p where p.request_id not in (select id from edenforge.strategy_requests)) orphans,
        (select count(*)::int from edenforge.strategy_commands where owner_id=${owner}) receipts`,
      );
      row.purge = {
        ms: purge.ms,
        repeatMs: again.ms,
        after,
        concurrentProbe: {
          idleResolveMs: stats(idle.map((s) => s.ms)),
          resolveDuringPurgeMs: stats(during.map((s) => s.ms)),
          createDuringPurgeMs: stats(
            duringCreate.filter((s) => s.ok).map((s) => s.ms),
          ),
          createDuringPurgeFailures: duringCreate
            .filter((s) => !s.ok)
            .map((s) => s.code),
          resolveServerIdle: stats(idle.map((s) => s.serverMs!)),
          resolveServerDuring: stats(during.map((s) => s.serverMs!)),
        },
        lockProfile: {
          samples: series.length,
          maxLockWaiters: Math.max(0, ...series.map((x) => x[2])),
          maxAdvisoryWaiters: Math.max(0, ...series.map((x) => x[3])),
          maxRowLockWaiters: Math.max(0, ...series.map((x) => x[4])),
        },
      };
      row.cpuUserSystemMicros = process.cpuUsage(cpu0);
      row.memory = { ...(row.memory as object), end: mem() };
      row.statementsTop = await topStatements(src.admin, 8);
      row.statementsOver100ms = await slowStatements(src.admin, 100);
      runs.push(row);
      out[envTier] = runs;
      writeRaw(smoke ? "recovery.smoke.json" : "recovery.json", {
        environment,
        ...out,
      });
      await src.close();
      // free storage between repetitions
      for (const n2 of dropList.splice(0)) await dropDatabase(n2);
    }
  }
  console.log("written");
} finally {
  for (const n of dropList.splice(0)) await dropDatabase(n).catch(() => {});
}
