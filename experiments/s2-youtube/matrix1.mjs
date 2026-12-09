import { start, runCase } from "./harness.mjs";
const s = await start();
const rows = [];
for (const host of ["127.0.0.1", "localhost"]) for (const iref of ["none", "origin", "swoc"]) {
  process.env.S2_HOST = host;
  const r = await runCase({ browserName: "chromium", query: `csp=enforce&iref=${iref}`, wait: 6000 });
  rows.push({ host, iref, referer: r.embedRequest?.referer, state: r.stateAfterStart?.text?.slice(0, 60), t: r.stateAfterStart?.t, paused: r.stateAfterStart?.paused });
  console.log(JSON.stringify(rows.at(-1)));
}
s.close();
