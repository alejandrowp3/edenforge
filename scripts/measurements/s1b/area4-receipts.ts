/**
 * Area 4: what the durable command receipt and the per-account counters add.
 *
 * What can and cannot be isolated:
 *  - First execution versus replay is measured directly, per operation, and a
 *    replay is a different code path (it returns after the receipt lookup), so
 *    the difference estimates the cost of everything after the lookup.
 *  - The receipt, receipt count, expiry pruning and the quota counter cannot be
 *    removed from `strategy_request_command`, so their individual cost is
 *    bounded two ways: by varying the inventory the function must scan and
 *    prune (receipts 0/64/128/240; expired 0/100/250), and by timing the same
 *    statements in isolation on the server (rolled back). Neither is an exact
 *    attribution; both are reported with that caveat.
 *
 * Fixture separation: receipt inventories are seeded by direct INSERT as the
 * database owner and are labelled seeded. Every sampled operation is a normal
 * runtime call.
 */
import { sql } from "drizzle-orm";
import {
  deriveRequestToken,
  requestTokenDigest,
} from "../../../src/server/strategy-requests/crypto.ts";
import {
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  limited,
  newRequest,
  provision,
  ring,
  run,
  stats,
  uuid7,
  writeRaw,
  slowStatements,
  topStatements,
  resetStatements,
  type Sample,
} from "./lib.ts";
import { snapshotTier } from "./payloads.ts";

const smoke = process.argv.includes("--smoke");
const WARM = smoke ? 2 : 20;
const round = (v: number) => Math.round(v * 1000) / 1000;
const p = await provision(smoke ? "rec-smoke" : "rec", 12);
const h = p.pooled;
const snapshot = snapshotTier("typical");
const refreshSnap = snapshotTier("typical", 5);
let seq = 0;
const owner = (tag: string) => `s1b-rec-${tag}-${seq++}`;
const split = (ss: Sample[], warm = WARM) => {
  const ok = ss.filter((s) => s.ok).slice(warm);
  return {
    attempted: ss.length,
    failures: ss.filter((s) => !s.ok).map((s) => s.code),
    n: ok.length,
    endToEnd: stats(ok.map((s) => s.ms)),
    server: stats(ok.map((s) => s.serverMs!)),
    raw: {
      endToEndMs: ok.map((s) => round(s.ms)),
      serverMs: ok.map((s) => round(s.serverMs!)),
    },
  };
};
const sizeOf = async (rel: string) => {
  const [r] = await run(
    p.seed.db,
    sql`select pg_total_relation_size(${rel}::regclass)::bigint total,
    pg_relation_size(${rel}::regclass)::bigint heap, pg_indexes_size(${rel}::regclass)::bigint indexes,
    (select count(*)::int from edenforge.strategy_commands) rows`,
  );
  return {
    total: Number(r.total),
    heap: Number(r.heap),
    indexes: Number(r.indexes),
    rows: Number(r.rows),
  };
};

try {
  const environment = await describeEnvironment(p.admin, {
    scenario: "area 4: receipt and quota overhead",
    warmup: WARM,
  });
  await resetStatements(p.admin);
  const out: Record<string, unknown> = {};

  // 4a. first execution vs replay -------------------------------------------------
  const OWNERS = smoke ? 3 : 70;
  const CREATES = smoke ? 6 : 200;
  type Done = {
    kind: string;
    o: string;
    id: string;
    rev: number | null;
    input: object;
    cmd: string;
    first: Sample & { result?: unknown };
  };
  const done: Record<string, Done[]> = {
    create: [],
    edit: [],
    refresh: [],
    replace: [],
  };
  const state = new Map<string, { rev: number; ver: number; gen: number }>();
  const fixtures: ReturnType<typeof newRequest>[] = [];
  for (let i = 0; i < CREATES; i++) {
    const o = owner("a");
    const f = newRequest(o);
    const input = createInput(f, snapshot);
    const cmd = uuid7();
    const s = await command(
      h,
      p.generation,
      o,
      "create",
      f.id,
      null,
      input,
      cmd,
    );
    done.create.push({
      kind: "create",
      o,
      id: f.id,
      rev: null,
      input,
      cmd,
      first: s,
    });
    fixtures.push(f);
    const r = s.result as Record<string, number>;
    state.set(f.id, {
      rev: r.revision,
      ver: r.snapshotVersion,
      gen: r.linkGeneration,
    });
  }
  const step = async (
    kind: "edit" | "refresh" | "replace",
    f: (typeof fixtures)[number],
  ) => {
    const st = state.get(f.id)!;
    let input: object;
    if (kind === "edit")
      input = { title: "Edit " + seq++, description: "synthetic" };
    else if (kind === "refresh")
      input = { expectedSnapshotVersion: st.ver, snapshot: refreshSnap };
    else
      input = {
        expectedLinkGeneration: st.gen,
        keyVersion: 1,
        tokenDigest: requestTokenDigest(
          deriveRequestToken(ring, 1, f.owner, f.id, st.gen + 1, f.namespace),
        ),
      };
    const cmd = uuid7();
    const s = await command(
      h,
      p.generation,
      f.owner,
      kind,
      f.id,
      st.rev,
      input,
      cmd,
    );
    done[kind].push({
      kind,
      o: f.owner,
      id: f.id,
      rev: st.rev,
      input,
      cmd,
      first: s,
    });
    if (s.ok) {
      const r = s.result as Record<string, number>;
      state.set(f.id, {
        rev: r.revision,
        ver: r.snapshotVersion,
        gen: r.linkGeneration,
      });
    }
  };
  for (let round_ = 0; round_ < 3; round_++)
    for (const kind of ["edit", "refresh", "replace"] as const)
      for (const f of fixtures.slice(0, OWNERS)) await step(kind, f);
  const before = await sizeOf("edenforge.strategy_commands");
  const replay: Record<string, unknown> = {};
  for (const [kind, list] of Object.entries(done)) {
    const replays: (Sample & { result?: unknown })[] = [];
    for (const d of list) {
      // The original revision is replayed on purpose: the receipt answers before the revision check.
      replays.push(
        await command(
          h,
          p.generation,
          d.o,
          d.kind,
          d.id,
          d.rev,
          d.input,
          d.cmd,
        ),
      );
    }
    replay[kind] = {
      firstExecution: split(list.map((d) => d.first)),
      replay: split(replays),
      replayReturnedSameResult: replays.every(
        (r, i) =>
          r.ok &&
          JSON.stringify(r.result) === JSON.stringify(list[i].first.result),
      ),
    };
  }
  out.firstVersusReplay = replay;
  const after = await sizeOf("edenforge.strategy_commands");
  out.receiptSizeDuring4a = { before, after };

  // 4b. receipt inventory effect on an edit (seeded inventory, live receipts) -----
  const seedReceipts = async (
    account: string,
    live: number,
    expired: number,
  ) => {
    await run(
      p.seed.db,
      sql`insert into edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,created_at,expires_at)
      select ${account}, overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid,'edit',gen_random_uuid(),
        encode(sha256(convert_to(random()::text,'UTF8')),'hex'),'{"requestId":"00000000-0000-7000-8000-000000000000","revision":1,"snapshotVersion":1,"linkGeneration":1}'::jsonb,
        statement_timestamp(), case when g<=${live} then statement_timestamp()+interval '100 hours' else statement_timestamp()-interval '1 hour' end
      from generate_series(1,${live + expired}) g`,
    );
    await run(
      p.seed.db,
      sql`insert into edenforge.strategy_command_counts(owner_id,receipts) values(${account},${live + expired}) on conflict (owner_id) do update set receipts=excluded.receipts`,
    );
  };
  const states = smoke ? [0, 64] : [0, 64, 128, 240];
  const inventory: Record<string, unknown> = {};
  for (const live of states) {
    const ss: Sample[] = [];
    const per = smoke ? 2 : 26;
    for (let i = 0; i < per; i++) {
      const o = owner("inv" + live);
      if (live) await seedReceipts(o, live, 0);
      const f = newRequest(o);
      await command(
        h,
        p.generation,
        o,
        "create",
        f.id,
        null,
        createInput(f, snapshot),
      );
      for (let k = 0; k < 8; k++)
        ss.push(
          await command(h, p.generation, o, "edit", f.id, 1 + k, {
            title: "e" + k,
            description: "d",
          }),
        );
    }
    inventory[String(live)] = {
      seededLiveReceipts: live,
      ...split(ss, smoke ? 2 : 8),
    };
  }
  out.editByLiveReceiptInventory = inventory;

  // 4c. pruning: the first command after N expired receipts -----------------------
  const pruning: Record<string, unknown> = {};
  for (const expired of smoke ? [0, 100] : [0, 100, 250]) {
    const ss: Sample[] = [];
    const per = smoke ? 4 : 220;
    for (let i = 0; i < per; i++) {
      const o = owner("prune" + expired);
      if (expired) await seedReceipts(o, 0, expired);
      const f = newRequest(o);
      ss.push(
        await command(
          h,
          p.generation,
          o,
          "create",
          f.id,
          null,
          createInput(f, snapshot),
        ),
      );
    }
    pruning[String(expired)] = {
      seededExpiredReceipts: expired,
      ...split(ss, smoke ? 1 : 20),
    };
  }
  out.firstCommandByExpiredReceipts = pruning;

  // 4d. statements timed in isolation on the server ------------------------------
  await run(
    p.seed.db,
    sql`create or replace function public.s1b_receipt_bench(account text, iterations int) returns jsonb
  language plpgsql as $$
  declare t timestamptz; out jsonb := '{}'; i int; c int; cmd uuid; r jsonb; b int;
  begin
    t := clock_timestamp(); for i in 1..iterations loop
      perform 1 from edenforge.strategy_commands where owner_id=account and command_id=gen_random_uuid() and expires_at>statement_timestamp();
    end loop; out := out || jsonb_build_object('receipt_lookup_miss_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    t := clock_timestamp(); for i in 1..iterations loop
      delete from edenforge.strategy_commands where owner_id=account and expires_at<=statement_timestamp()-interval '10 years';
    end loop; out := out || jsonb_build_object('expiry_delete_no_rows_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    t := clock_timestamp(); for i in 1..iterations loop
      select count(*)::int into c from edenforge.strategy_commands where owner_id=account;
    end loop; out := out || jsonb_build_object('receipt_count_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4),'receipt_rows',c);
    t := clock_timestamp(); for i in 1..iterations loop
      insert into edenforge.strategy_write_budget as w(owner_id,day,kind,count) values(account||'-b'||i,current_date,'request',1)
        on conflict on constraint strategy_write_budget_pkey do update set count=w.count+1 where w.count<10 returning count into b;
    end loop; out := out || jsonb_build_object('quota_upsert_insert_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    t := clock_timestamp(); for i in 1..iterations loop
      insert into edenforge.strategy_write_budget as w(owner_id,day,kind,count) values(account||'-b1',current_date,'request',1)
        on conflict on constraint strategy_write_budget_pkey do update set count=1 where true returning count into b;
    end loop; out := out || jsonb_build_object('quota_upsert_update_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    t := clock_timestamp(); for i in 1..iterations loop
      cmd := overlay(overlay(gen_random_uuid()::text placing '7' from 15) placing '8' from 20)::uuid;
      insert into edenforge.strategy_commands(owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
        values(account||'-i',cmd,'edit',gen_random_uuid(),repeat('a',64),'{}'::jsonb,statement_timestamp()+interval '1 hour');
    end loop; out := out || jsonb_build_object('receipt_insert_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    t := clock_timestamp(); for i in 1..iterations loop
      insert into edenforge.strategy_command_counts(owner_id,receipts) values(account||'-i',i % 200)
        on conflict(owner_id) do update set receipts=excluded.receipts;
    end loop; out := out || jsonb_build_object('count_upsert_ms',round((extract(epoch from clock_timestamp()-t)*1000/iterations)::numeric,4));
    raise exception 's1b-rollback %', out::text;
  end $$`,
  );
  const bench: Record<string, unknown> = {};
  for (const live of [0, 240]) {
    const acc = `s1b-bench-${live}`;
    if (live) await seedReceipts(acc, live, 0);
    const reps: Record<string, number>[] = [];
    for (let r = 0; r < 5; r++) {
      try {
        await run(p.seed.db, sql`select public.s1b_receipt_bench(${acc}, 300)`);
      } catch (e) {
        const m = (e as Error).message;
        if (!m.includes("s1b-rollback")) throw new Error("bench failed: " + m);
        const j = m.slice(m.indexOf("{"));
        reps.push(JSON.parse(j));
      }
    }
    bench[`liveReceipts${live}`] = reps;
  }
  out.statementCostInIsolation = {
    note: "Mean ms per statement over 300 iterations on the server, rolled back, 5 repetitions. Excludes network, session setup, locks and commit.",
    bench,
  };

  // 4e. growth of the receipt inventory per 1,000 real commands -----------------
  const growthBase = await sizeOf("edenforge.strategy_commands");
  const growthPoints: unknown[] = [{ commands: 0, ...growthBase }];
  const OW = smoke ? 4 : 100;
  let completed = 0;
  await limited(OW, 6, async () => {
    const o = owner("grow");
    const f = newRequest(o);
    await command(
      h,
      p.generation,
      o,
      "create",
      f.id,
      null,
      createInput(f, {
        version: 1,
        disclosure: { stellar: false, rarity: false, points: false },
        forms: [],
      }),
    );
    for (let k = 0; k < 9; k++)
      await command(h, p.generation, o, "edit", f.id, 1 + k, {
        title: "g" + k,
        description: "d",
      });
    completed += 10;
    if (completed % 250 === 0)
      growthPoints.push({
        commands: completed,
        ...(await sizeOf("edenforge.strategy_commands")),
      });
  });
  growthPoints.push({
    commands: completed,
    ...(await sizeOf("edenforge.strategy_commands")),
  });
  const last = growthPoints[growthPoints.length - 1] as {
    total: number;
    rows: number;
  };
  out.receiptInventoryGrowth = {
    points: growthPoints,
    bytesPerReceiptTotal: round(
      (last.total - growthBase.total) /
        Math.max(1, last.rows - growthBase.rows),
    ),
    note: "pg_total_relation_size of strategy_commands (heap + primary key + expiry index) per receipt added by real runtime commands.",
  };
  out.statementsTop = await topStatements(p.admin, 20);
  out.statementsOver100ms = await slowStatements(p.admin, 100);
  writeRaw(smoke ? "receipts.smoke.json" : "receipts.json", {
    environment,
    ...out,
  });
  console.log("written");
} finally {
  await p.close();
  await dropDatabase(p.name);
}
