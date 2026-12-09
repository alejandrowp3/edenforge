/**
 * Area 5 and the plan half of area 6: storage growth at 0, 1,000 and 10,000
 * synthetic requests, how operation latency moves with table size, and the
 * execution plans of the queries that matter at 10,000.
 *
 * Fixture separation: rows are seeded by direct INSERT as the database owner,
 * because the per-account quotas (10 request commands a day, 20 proposals a
 * day) make 10,000 requests infeasible through the runtime primitives. The
 * seeded shape is deliberately plain and stated in the output:
 *   - 20 requests per account (the retained ceiling is 30),
 *   - a typical ~20 KB snapshot (64 distinct variants), 3 constraints, 1 video,
 *   - 3 contributors and 5 typical ~5 KB proposals per request,
 *   - one command receipt per request, and request-budget rows for two days.
 * Operation latency in each stage is measured through the runtime primitives.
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
  uuid7,
  writeRaw,
  slowStatements,
  resetStatements,
  topStatements,
  type Sample,
} from "./lib.ts";
import { bytes, envelopeTier, snapshotTier } from "./payloads.ts";

const smoke = process.argv.includes("--smoke");
const stages = smoke ? [0, 40, 100] : [0, 1000, 10000];
const BATCH = smoke ? 20 : 250;
const WARM = smoke ? 2 : 20;
const round = (v: number) => Math.round(v * 1000) / 1000;
const p = await provision(smoke ? "sto-smoke" : "sto", 6);
const h = p.pooled;

const snaps = Array.from({ length: 64 }, (_, i) =>
  snapshotTier("typical", i + 11),
);
const baseEnv = envelopeTier("typical") as { team: { name: string } };
const envs = Array.from({ length: 32 }, (_, i) => {
  const e = JSON.parse(JSON.stringify(baseEnv)) as typeof baseEnv;
  e.team.name = "Variant team " + i;
  return e;
});

const tables = [
  "strategy_requests",
  "strategy_request_contributors",
  "strategy_proposals",
  "strategy_request_blocks",
  "strategy_request_deletions",
  "strategy_commands",
  "strategy_command_counts",
  "strategy_write_budget",
];
async function inventory() {
  const rels = [];
  for (const t of tables) {
    const [r] = await run(
      p.seed.db,
      sql`select c.oid,
      pg_relation_size(c.oid)::bigint heap,
      coalesce(pg_total_relation_size(c.reltoastrelid),0)::bigint toast,
      pg_indexes_size(c.oid)::bigint indexes,
      pg_total_relation_size(c.oid)::bigint total,
      c.reltuples::bigint est
      from pg_class c where c.oid=${"edenforge." + t}::regclass`,
    );
    const idx = await run(
      p.seed.db,
      sql`select i.indexrelid::regclass::text name, pg_relation_size(i.indexrelid)::bigint bytes
      from pg_index i where i.indrelid=${"edenforge." + t}::regclass order by 1`,
    );
    const [n] = await run(
      p.seed.db,
      sql`select count(*)::bigint n from ${sql.raw("edenforge." + t)}`,
    );
    rels.push({
      table: t,
      rows: Number(n.n),
      heapBytes: Number(r.heap),
      toastBytes: Number(r.toast),
      indexBytes: Number(r.indexes),
      totalBytes: Number(r.total),
      indexes: idx.map((x) => ({
        name: String(x.name).replace("edenforge.", ""),
        bytes: Number(x.bytes),
      })),
    });
  }
  const [d] = await run(
    p.seed.db,
    sql`select pg_database_size(current_database())::bigint size`,
  );
  return { databaseBytes: Number(d.size), relations: rels };
}

let seeded = 0;
async function seedTo(target: number) {
  while (seeded < target) {
    const n = Math.min(BATCH, target - seeded);
    const start = seeded;
    await run(
      p.seed.db,
      sql`
      with g as materialized (
        select i, overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid id,
          's1b-st-o-'||(i/20) owner
        from generate_series(${start}::int,${start + n - 1}::int) i),
      r as (
        insert into edenforge.strategy_requests(id,owner_id,title,description,constraints,videos,expires_at,key_version,link_namespace,token_digest,snapshot)
        select g.id,g.owner,'Synthetic request '||g.i,repeat('d',300),'["constraint one","constraint two","constraint three"]'::jsonb,
          '[{"id":"dQw4w9WgXcQ","start":10,"note":"synthetic"}]'::jsonb, statement_timestamp()+interval '30 days',1,gen_random_uuid(),
          encode(sha256(convert_to('s1b-tok-'||g.i,'UTF8')),'hex'), (${JSON.stringify(snaps)}::jsonb)->((g.i % 64)::int)
        from g returning id),
      c as (
        insert into edenforge.strategy_request_contributors(request_id,contributor_id,handle)
        select g.id,'s1b-st-c-'||((g.i*3+k) % 4000),k+1 from g cross join generate_series(0,2) k returning request_id),
      pr as (
        insert into edenforge.strategy_proposals(id,request_id,contributor_id,alias,content,snapshot_version)
        select overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid, g.id,
          's1b-st-c-'||((g.i*3+(k % 3)) % 4000),'Synthetic alias',(${JSON.stringify(envs)}::jsonb)->(((g.i+k) % 32)::int),1
        from g cross join generate_series(0,4) k returning id),
      cmd as (
        insert into edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
        select g.owner,overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid,'create',g.id,
          encode(sha256(convert_to('h'||g.i,'UTF8')),'hex'),
          jsonb_build_object('requestId',g.id,'revision',1,'snapshotVersion',1,'linkGeneration',1), statement_timestamp()+interval '100 hours'
        from g returning 1)
      select (select count(*) from r) a,(select count(*) from c) b,(select count(*) from pr) d,(select count(*) from cmd) e`,
    );
    seeded += n;
  }
  // counters and budgets are derived from the seeded rows, so they stay consistent
  await run(
    p.seed.db,
    sql`insert into edenforge.strategy_command_counts(owner_id,receipts)
    select owner_id,count(*) from edenforge.strategy_commands where owner_id like 's1b-st-o-%' group by 1
    on conflict (owner_id) do update set receipts=excluded.receipts`,
  );
  await run(
    p.seed.db,
    sql`insert into edenforge.strategy_write_budget(owner_id,day,kind,count)
    select distinct owner_id,d,'request',1 from edenforge.strategy_commands, (values (current_date-3),(current_date-2)) v(d)
    where owner_id like 's1b-st-o-%' on conflict do nothing`,
  );
}

const split = (ss: Sample[]) => {
  const ok = ss.filter((s) => s.ok).slice(WARM);
  return {
    attempted: ss.length,
    failures: ss.filter((s) => !s.ok).map((s) => s.code),
    endToEnd: stats(ok.map((s) => s.ms)),
    server: stats(ok.map((s) => s.serverMs!)),
    raw: {
      endToEndMs: ok.map((s) => round(s.ms)),
      serverMs: ok.map((s) => round(s.serverMs!)),
    },
  };
};

try {
  const environment = await describeEnvironment(p.admin, {
    scenario:
      "area 5 (+ plans for area 6): storage and latency at 0 / 1,000 / 10,000 requests",
    seededShape:
      "20 requests per account; typical 20 KB snapshot; 3 contributors and 5 typical 5 KB proposals per request; 1 receipt per request",
    stageRequestCounts: stages,
    snapshotBytes: bytes(snaps[0]),
    envelopeBytes: bytes(envs[0]),
  });
  await resetStatements(p.admin);
  const out: Record<string, unknown> = { stages: {} };
  const stageOut = out.stages as Record<string, unknown>;

  // Per-row column sizes by tier, measured from real rows (one request per tier row).
  const tierRows: Record<string, unknown> = {};
  for (const tier of ["typical", "large", "ceiling"] as const) {
    const o = `s1b-st-tier-${tier}`;
    const f = newRequest(o);
    await command(
      h,
      p.generation,
      o,
      "create",
      f.id,
      null,
      createInput(f, snapshotTier(tier)),
    );
    const s = await submit(
      h,
      p.generation,
      "s1b-st-tier-contrib-" + tier,
      f.id,
      f.token,
      1,
      uuid7(),
      envelopeTier(tier) as object,
    );
    if (!s.ok) throw new Error("tier submit " + s.code);
    const [r] = await run(
      p.seed.db,
      sql`select
      (select pg_column_size(snapshot) from edenforge.strategy_requests where id=${f.id}::uuid) snapshot_stored,
      (select octet_length(snapshot::text) from edenforge.strategy_requests where id=${f.id}::uuid) snapshot_text,
      (select pg_column_size(content) from edenforge.strategy_proposals where request_id=${f.id}::uuid) content_stored,
      (select octet_length(content::text) from edenforge.strategy_proposals where request_id=${f.id}::uuid) content_text,
      (select pg_column_size(q.*) from edenforge.strategy_requests q where id=${f.id}::uuid) request_row,
      (select pg_column_size(q.*) from edenforge.strategy_proposals q where request_id=${f.id}::uuid) proposal_row`,
    );
    tierRows[tier] = {
      snapshotCompactBytes: bytes(snapshotTier(tier)),
      envelopeCompactBytes: bytes(envelopeTier(tier)),
      ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])),
    };
  }
  out.perRowColumnSizesByTier = tierRows;

  for (const stage of stages) {
    await seedTo(stage);
    await run(p.seed.db, sql`analyze`);
    const inv = await inventory();
    // operation latency at this table size (runtime primitives)
    const ops: Record<string, unknown> = {};
    const valid = newRequest("s1b-st-ops-" + stage);
    await command(
      h,
      p.generation,
      valid.owner,
      "create",
      valid.id,
      null,
      createInput(valid, snapshotTier("typical")),
    );
    const resolved: Sample[] = [];
    for (let i = 0; i < WARM + (smoke ? 8 : 200); i++)
      resolved.push(await resolveDigest(h, valid.digest));
    ops.resolveValid = split(resolved);
    const created: Sample[] = [];
    for (let i = 0; i < WARM + (smoke ? 8 : 100); i++) {
      const f = newRequest(`s1b-st-ops-create-${stage}-${i}`);
      created.push(
        await command(
          h,
          p.generation,
          f.owner,
          "create",
          f.id,
          null,
          createInput(f, snapshotTier("typical")),
        ),
      );
    }
    ops.create = split(created);
    const submitted: Sample[] = [];
    const target = newRequest(`s1b-st-ops-submit-${stage}`);
    await command(
      h,
      p.generation,
      target.owner,
      "create",
      target.id,
      null,
      createInput(target, snapshotTier("typical")),
    );
    for (let i = 0; i < Math.min(40, WARM + (smoke ? 8 : 20)); i++)
      submitted.push(
        await submit(
          h,
          p.generation,
          `s1b-st-ops-c-${stage}-${i}`,
          target.id,
          target.token,
          1,
          uuid7(),
          envelopeTier("typical") as object,
        ),
      );
    ops.submit = split(submitted);
    stageOut[String(stage)] = {
      seededRequests: stage,
      inventory: inv,
      operationLatency: ops,
    };
    writeRaw(smoke ? "storage.smoke.json" : "storage.json", {
      environment,
      ...out,
    });
    console.log("stage", stage, "db MB", Math.round(inv.databaseBytes / 1e6));
  }

  // Execution plans at the largest stage.
  const plans: Record<string, unknown> = {};
  const [ex] = await run(
    p.seed.db,
    sql`select id,owner_id,token_digest from edenforge.strategy_requests where owner_id like 's1b-st-o-%' order by created_at limit 1 offset 17`,
  );
  const [pp] = await run(
    p.seed.db,
    sql`select id,contributor_id from edenforge.strategy_proposals where request_id=${String(ex.id)}::uuid limit 1`,
  );
  const explain = async (
    name: string,
    account: string | null,
    query: ReturnType<typeof sql>,
  ) => {
    const text = (rows: Record<string, unknown>[]) =>
      rows.map((r) => String(r["QUERY PLAN"])).join("\n");
    const rows = account
      ? await as(h, account, (tx) =>
          run(tx, sql`explain (analyze, buffers, costs off) ${query}`),
        )
      : await run(
          p.seed.db,
          sql`explain (analyze, buffers, costs off) ${query}`,
        );
    plans[name] = text(rows).split("\n");
  };
  await explain(
    "resolve (inner lookup, definer)",
    null,
    sql`select id,title,status,expires_at from edenforge.strategy_requests r where token_digest=${String(ex.token_digest)}
    and not exists (select 1 from edenforge.account_deletions where account_digest=encode(sha256(convert_to(r.owner_id,'UTF8')),'hex'))`,
  );
  await explain(
    "owner request list (RLS)",
    String(ex.owner_id),
    sql`select id,title,status,created_at from edenforge.strategy_requests where owner_id=${String(ex.owner_id)} order by created_at desc limit 30`,
  );
  await explain(
    "requester proposal list (RLS)",
    String(ex.owner_id),
    sql`select p.id,p.alias,p.content,p.revision,c.handle from edenforge.strategy_proposals p
    join edenforge.strategy_request_contributors c on (c.request_id,c.contributor_id)=(p.request_id,p.contributor_id)
    where p.request_id=${String(ex.id)}::uuid order by p.id desc limit 40`,
  );
  await explain(
    "author's own proposals (RLS)",
    String(pp.contributor_id),
    sql`select id,request_id,revision,updated_at from edenforge.strategy_proposals where contributor_id=${String(pp.contributor_id)} order by updated_at desc limit 40`,
  );
  await explain(
    "moderated proposals (definer function)",
    String(ex.owner_id),
    sql`select * from edenforge.strategy_moderated_proposals(${String(ex.id)}::uuid)`,
  );
  await explain(
    "enroll: request lookup by id + digest",
    null,
    sql`select owner_id from edenforge.strategy_requests where id=${String(ex.id)}::uuid and token_digest=${String(ex.token_digest)}`,
  );
  await explain(
    "submit: active proposal counts",
    null,
    sql`select count(*)::int,count(*) filter (where contributor_id=${String(pp.contributor_id)})::int from edenforge.strategy_proposals where request_id=${String(ex.id)}::uuid and state='active'`,
  );
  await explain(
    "command: owner request counts (create/reopen/extend)",
    null,
    sql`select count(*)::int,count(*) filter (where status='open' and expires_at>statement_timestamp())::int from edenforge.strategy_requests where owner_id=${String(ex.owner_id)}`,
  );
  await explain(
    "command: receipt count and prune",
    null,
    sql`select count(*)::int from edenforge.strategy_commands where owner_id=${String(ex.owner_id)}`,
  );
  await explain(
    "command: expiry prune (DELETE shape, read-only SELECT)",
    null,
    sql`select 1 from edenforge.strategy_commands where owner_id=${String(ex.owner_id)} and expires_at<=statement_timestamp()`,
  );
  await explain(
    "purge shape: requests of one owner",
    null,
    sql`select id from edenforge.strategy_requests where owner_id=${String(ex.owner_id)}`,
  );
  out.plansAtLargestStage = plans;
  out.statementsTop = await topStatements(p.admin, 20);
  out.statementsOver100ms = await slowStatements(p.admin, 100);
  writeRaw(smoke ? "storage.smoke.json" : "storage.json", {
    environment,
    ...out,
  });
  console.log("written");
} finally {
  await p.close();
  await dropDatabase(p.name);
}
