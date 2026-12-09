import { start, runCase } from "./harness.mjs";
const s = await start();
for (const vw of [390, 1000]) for (let i = 0; i < 2; i++) {
  try { const r = await runCase({ browserName: "chromium", query: "csp=enforce&iref=origin&sandbox=recommended", play: 3, wait: 6000, viewport: { width: vw, height: 844 } }); console.log(vw, i, "ok", r.stateAfterStart?.text?.slice(0, 40)); } catch (e) { console.log(vw, i, "ERR", String(e).slice(0, 100)); }
}
s.close();
