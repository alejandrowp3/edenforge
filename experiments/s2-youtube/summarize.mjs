import fs from "node:fs";
for (const b of ["chromium", "firefox", "webkit"]) {
  if (!fs.existsSync(`results/${b}.json`)) { console.log(b, "missing"); continue; }
  const r = JSON.parse(fs.readFileSync(`results/${b}.json`));
  console.log("=====", b);
  for (const [g, cases] of Object.entries(r)) for (const c of cases) {
    const st = c.stateAfterStart ?? c.stateAfterPlayClick;
    console.log(g.padEnd(9), String(c.case).padEnd(34), c.error ? "ERROR " + c.error.slice(0, 80) : JSON.stringify({ ext0: c.externalBeforePlayCount, ref: c.embedRequest?.referer ?? (c.embedRequest ? "none" : "noreq"), t: st?.t, paused: st?.paused, txt: (st?.text ?? "").slice(0, 28), fs: c.fullscreen?.fullscreenElement, viol: c.violations?.length, noFrame: c.noFrame, leaks: c.leaks?.length, close: c.afterClose && `${c.afterClose.iframesInDom}/${c.afterClose.ytFrames}/${c.afterClose.focus}`, lay: c.layout && `${c.layout.overflowX ? "OVERFLOW" : "ok"}/${c.layout.minTarget}` }));
  }
}
