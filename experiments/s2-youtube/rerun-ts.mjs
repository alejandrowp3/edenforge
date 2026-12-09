import fs from "node:fs";
import { start, runCase } from "./harness.mjs";
const s = await start();
const rows = [];
for (const browserName of ["chromium", "firefox"]) for (let i = 0; i < 2; i++) {
  const r = await runCase({ browserName, query: "csp=enforce&iref=origin&sandbox=recommended", play: 1, wait: 6000, shot: i === 0 ? `${browserName}-timestamp.png` : undefined });
  rows.push({ browserName, run: i + 1, t: r.stateAfterStart?.t, paused: r.stateAfterStart?.paused });
  console.log(JSON.stringify(rows.at(-1)));
}
fs.writeFileSync("results/timestamp-rerun.json", JSON.stringify(rows, null, 1));
s.close();
