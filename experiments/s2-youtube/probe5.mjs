import { start, runCase } from "./harness.mjs";
const s = await start();
for (const b of ["firefox", "webkit"]) {
  try { const r = await runCase({ browserName: b, query: "csp=enforce&iref=origin", wait: 6000 }); console.log(b, JSON.stringify({ st: r.stateAfterStart, ref: r.embedRequest?.referer, ext: r.externalBeforePlayCount })); } catch (e) { console.log(b, "ERR", String(e).slice(0, 300)); }
}
s.close();
