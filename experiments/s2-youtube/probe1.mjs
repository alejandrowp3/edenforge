import { start, runCase } from "./harness.mjs";
const s = await start();
const r = await runCase({ browserName: "chromium", query: "csp=enforce", shot: "probe-chromium-default.png", closeAfter: true });
console.log(JSON.stringify(r, null, 1).slice(0, 4500));
s.close();
