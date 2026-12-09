/**
 * Area 3 (cold half): compute cold start. The branch's compute scales to zero
 * after the project's idle timeout (the account does not allow changing it, so
 * the default of 5 minutes applies). Each cycle closes every connection, waits
 * longer than that, then times a fresh connection's first query, the first
 * resolver call on it, and a second resolver call (warm connection, compute
 * now awake). Few cycles: each costs more than five minutes of wall time.
 */
import {
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  openUrl,
  provision,
  resolveDigest,
  sleep,
  stats,
  urlFor,
  writeRaw,
} from "./lib.ts";
import { snapshotTier } from "./payloads.ts";
import { randomBytes } from "node:crypto";

const smoke = process.argv.includes("--smoke");
const CYCLES = smoke ? 1 : 5;
const IDLE_MS = smoke ? 5_000 : 345_000;
const round = (v: number) => Math.round(v * 1000) / 1000;
const p = await provision("cold", 2);
try {
  const environment = await describeEnvironment(p.admin, {
    scenario: "area 3: compute cold start",
    cycles: CYCLES,
    idleMs: IDLE_MS,
  });
  const f = newRequest("s1b-cold-owner");
  await command(
    p.pooled,
    p.generation,
    f.owner,
    "create",
    f.id,
    null,
    createInput(f, snapshotTier("typical")),
  );
  const unknown = () => randomBytes(32).toString("hex");
  await p.close();
  const cycles: Record<string, unknown>[] = [];
  for (let c = 0; c < CYCLES; c++) {
    await sleep(IDLE_MS);
    const mode = c % 2 === 0 ? "direct" : "pooled";
    const t0 = performance.now();
    const h = openUrl(urlFor(p.name, mode), 1, mode);
    await h.pool.query("select 1");
    const connectAndFirstQuery = performance.now() - t0;
    const first = await resolveDigest(h, c % 2 === 0 ? f.digest : unknown());
    const second = await resolveDigest(h, c % 2 === 0 ? f.digest : unknown());
    await h.close();
    cycles.push({
      cycle: c + 1,
      mode,
      path: c % 2 === 0 ? "valid" : "unknown",
      connectAndFirstQueryMs: round(connectAndFirstQuery),
      firstResolveMs: round(first.ms),
      secondResolveMs: round(second.ms),
      firstResolveServerMs: round(first.serverMs ?? NaN),
    });
    console.log(JSON.stringify(cycles.at(-1)));
    writeRaw(smoke ? "coldstart.smoke.json" : "coldstart.json", {
      environment,
      cycles,
    });
  }
  writeRaw(smoke ? "coldstart.smoke.json" : "coldstart.json", {
    environment,
    cycles,
    summary: {
      connectAndFirstQueryMs: stats(
        cycles.map((c) => c.connectAndFirstQueryMs as number),
      ),
      note: "Few cycles by design; individual values are reported, the statistics are descriptive only.",
    },
  });
} finally {
  await dropDatabase(p.name);
}
