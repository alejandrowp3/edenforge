import { start, runCase } from "./harness.mjs";
const s = await start();
for (const [play, shot] of [[0, "probe-play0.png"], [1, "probe-play1-ts.png"]]) {
  const r = await runCase({ browserName: "chromium", query: "csp=enforce&iref=origin", play, wait: 5000, shot, fullscreen: play === 0, closeAfter: true });
  console.log(play, JSON.stringify({ after: r.stateAfterStart, fs: r.fullscreen, fsErr: r.fullscreenClickError, close: r.afterClose, reqAfterClose: r.requestsAfterClose, hosts: r.externalHosts, v: r.violations }));
}
s.close();
