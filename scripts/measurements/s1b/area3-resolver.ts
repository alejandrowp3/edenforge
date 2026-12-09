/**
 * Area 3: database-level token resolution. `resolve_strategy_request` is the
 * only resolver that exists until P3; the HTTP endpoint is deliberately not
 * built or simulated here (deferred as M3).
 *
 * Seven paths are interleaved in a shuffled order so drift in the shared
 * compute cannot be attributed to a path: valid, valid with an empty snapshot
 * (separates "the row was found" from "the response is large"), replaced,
 * deleted (owner account purged), closed, expired, unknown, malformed.
 *
 * The statistics compare each path to the valid-empty path. A bootstrap
 * interval for the median difference that includes zero means only that this
 * sample could not detect a difference of that size; it does not show that the
 * paths are indistinguishable, and it is reported that way.
 */
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { purgeAccount } from "../../../src/server/db/account-lifecycle.ts";
import {
  requestTokenDigest,
  deriveRequestToken,
} from "../../../src/server/strategy-requests/crypto.ts";
import {
  command,
  compare,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  openUrl,
  provision,
  resolveDigest,
  ring,
  run,
  stats,
  urlFor,
  writeRaw,
  type Handle,
  type Provisioned,
  type RequestFixture,
} from "./lib.ts";
import { bytes, snapshotTier } from "./payloads.ts";

const smoke = process.argv.includes("--smoke");
const WARM = smoke ? 3 : 20;
const N = smoke ? 8 : 200;
const FIX = smoke ? 4 : 20;
const round = (v: number) => Math.round(v * 1000) / 1000;
const p: Provisioned = await provision(smoke ? "res-smoke" : "res", 8);
const typical = snapshotTier("typical");
const empty = {
  version: 1,
  disclosure: { stellar: false, rarity: false, points: false },
  forms: [],
};
let seq = 0;
const owner = () => `s1b-res-owner-${seq++}`;

async function make(snapshot: unknown) {
  const o = owner();
  const f = newRequest(o);
  const s = await command(
    p.pooled,
    p.generation,
    o,
    "create",
    f.id,
    null,
    createInput(f, snapshot),
  );
  if (!s.ok) throw new Error("fixture " + s.code);
  return f;
}

/** Fixture-only: age expiry the way restore does, because a command cannot create a past expiry. */
async function age(ids: string[]) {
  await p.admin.db.transaction(async (tx) => {
    await run(
      tx,
      sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
    );
    await run(tx, sql`select pg_advisory_xact_lock(983042)`);
    const [c] = await run(
      tx,
      sql`select state from edenforge.cloud_team_control_backing where singleton`,
    );
    await run(
      tx,
      sql`update edenforge.cloud_team_control_backing set state='restore-blocked' where singleton`,
    );
    await run(tx, sql`set local edenforge.restore_v3='on'`);
    for (const id of ids)
      await run(
        tx,
        sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 hour' where id=${id}::uuid`,
      );
    await run(
      tx,
      sql`update edenforge.cloud_team_control_backing set state=${String(c.state)} where singleton`,
    );
  });
}

try {
  const environment = await describeEnvironment(p.admin, {
    scenario: "area 3: database-level resolver paths",
    samplesPerPath: N,
    warmup: WARM,
    deferred:
      "End-to-end HTTP resolution (M3) needs the P3 endpoint and is not measured or simulated here.",
  });
  const valid: RequestFixture[] = [],
    validEmpty: RequestFixture[] = [],
    replaced: string[] = [],
    closed: RequestFixture[] = [],
    expired: RequestFixture[] = [],
    deletedDigests: string[] = [];
  const toExpire: string[] = [];
  const deletedOwners: string[] = [];
  for (let i = 0; i < FIX; i++) {
    valid.push(await make(typical));
    validEmpty.push(await make(empty));
    const r = await make(typical);
    const next = deriveRequestToken(ring, 1, r.owner, r.id, 2, r.namespace);
    const rep = await command(
      p.pooled,
      p.generation,
      r.owner,
      "replace",
      r.id,
      1,
      {
        expectedLinkGeneration: 1,
        keyVersion: 1,
        tokenDigest: requestTokenDigest(next),
      },
    );
    if (!rep.ok) throw new Error("replace " + rep.code);
    replaced.push(r.digest); // the superseded digest
    const c = await make(typical);
    const cl = await command(
      p.pooled,
      p.generation,
      c.owner,
      "close",
      c.id,
      1,
      {},
    );
    if (!cl.ok) throw new Error("close " + cl.code);
    closed.push(c);
    const e = await make(typical);
    expired.push(e);
    toExpire.push(e.id);
    const d = await make(typical);
    deletedDigests.push(d.digest);
    deletedOwners.push(d.owner);
  }
  await age(toExpire);
  for (const o of deletedOwners) await purgeAccount(p.admin.db, o);

  const unknown = () => randomBytes(32).toString("hex");
  const malformed = () => "z" + randomBytes(15).toString("hex");
  const paths: Record<string, () => string> = {
    valid: () => valid[seq++ % valid.length].digest,
    "valid-empty-snapshot": () => validEmpty[seq++ % validEmpty.length].digest,
    replaced: () => replaced[seq++ % replaced.length],
    deleted: () => deletedDigests[seq++ % deletedDigests.length],
    closed: () => closed[seq++ % closed.length].digest,
    expired: () => expired[seq++ % expired.length].digest,
    unknown,
    malformed,
  };
  const names = Object.keys(paths);

  // sanity: statuses each path really returns
  const observed: Record<string, string> = {};
  for (const n of names) {
    const r = await resolveDigest(p.pooled, paths[n]());
    observed[n] =
      r.result === null || r.result === undefined
        ? "null (request-unavailable)"
        : String((r.result as { status: string }).status);
  }

  const warm: Record<
    string,
    Record<string, { e: number[]; s: number[]; size: number }>
  > = {};
  const run3 = async (h: Handle, label: string) => {
    const acc = Object.fromEntries(
      names.map((n) => [n, { e: [] as number[], s: [] as number[], size: 0 }]),
    );
    const order = Array.from({ length: WARM + N }, () =>
      [...names].sort(() => Math.random() - 0.5),
    );
    for (let i = 0; i < order.length; i++)
      for (const n of order[i]) {
        const r = await resolveDigest(h, paths[n]());
        if (!r.ok) throw new Error(n + " " + r.code);
        if (i >= WARM) {
          acc[n].e.push(r.ms);
          acc[n].s.push(r.serverMs!);
          acc[n].size = bytes(r.result ?? null);
        }
      }
    warm[label] = acc;
  };
  await run3(p.pooled, "pooled");
  if (!smoke) await run3(p.direct, "direct");

  const summary: Record<string, unknown> = {};
  for (const [label, acc] of Object.entries(warm)) {
    const base = acc["valid-empty-snapshot"];
    summary[label] = Object.fromEntries(
      names.map((n) => [
        n,
        {
          responseBytes: acc[n].size,
          endToEnd: stats(acc[n].e),
          server: stats(acc[n].s),
          vsValidEmpty:
            n === "valid-empty-snapshot"
              ? null
              : {
                  endToEnd: compare(acc[n].e, base.e),
                  server: compare(acc[n].s, base.s),
                },
        },
      ]),
    );
  }

  // Cold connection: a new Pool and its first resolve, warm compute.
  const cold: Record<string, unknown> = {};
  for (const n of ["valid", "unknown", "closed"]) {
    const t: number[] = [];
    for (let i = 0; i < (smoke ? 4 : 40); i++) {
      const s = performance.now();
      const h = openUrl(urlFor(p.name, "pooled"), 1, "pooled");
      await resolveDigest(h, paths[n]());
      t.push(performance.now() - s);
      await h.close();
    }
    cold[n] = { ...stats(t), raw: t.map(round) };
  }

  writeRaw(smoke ? "resolver.smoke.json" : "resolver.json", {
    environment,
    observedStatusByPath: observed,
    summary,
    coldConnectionWarmCompute: cold,
    raw: Object.fromEntries(
      Object.entries(warm).map(([l, a]) => [
        l,
        Object.fromEntries(
          names.map((n) => [
            n,
            { endToEndMs: a[n].e.map(round), serverMs: a[n].s.map(round) },
          ]),
        ),
      ]),
    ),
  });
  console.log("written", JSON.stringify(observed));
} finally {
  await p.close();
  await dropDatabase(p.name);
}
