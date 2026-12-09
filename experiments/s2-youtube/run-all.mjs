import fs from "node:fs";
import { start, runCase } from "./harness.mjs";
const browserName = process.argv[2];
const only = process.argv[3]; // optional group filter
const s = await start();
const results = {};
const group = async (name, cases) => {
  if (only && only !== name) return;
  results[name] = [];
  for (const c of cases) {
    try { const r = await runCase({ browserName, ...c }); results[name].push({ case: c.label ?? c.query, ...r }); }
    catch (e) { results[name].push({ case: c.label ?? c.query, error: String(e).slice(0, 300) }); }
    console.log(browserName, name, c.label ?? c.query, "done");
  }
};
const B = "csp=enforce&iref=origin";
await group("privacy", [{ label: "idle-10s-then-play-close", query: B, idle: 10000, closeAfter: true, shot: `${browserName}-privacy.png`, wait: 6000 }]);
await group("playback", [
  { label: "card0-fullscreen", query: B, play: 0, fullscreen: true, closeAfter: true, shot: `${browserName}-play0.png` },
  { label: "card1-timestamp-90", query: B, play: 1, shot: `${browserName}-play1.png` },
  { label: "keyboard", query: B, play: 0, keyboard: true, closeAfter: true, wait: 5000 },
  { label: "unavailable-card2", query: B, play: 2, wait: 6000, shot: `${browserName}-unavailable.png` },
]);
await group("nonembeddable", [{ label: "card3-refused-or-restricted", query: B, play: 3, wait: 6000, shot: `${browserName}-nonembeddable.png` }]);
await group("referrer", ["none", "origin", "swoc"].map((iref) => ({ label: `iframe-referrerpolicy=${iref}`, query: `csp=enforce&iref=${iref}`, wait: 6000 })));
await group("sandbox", ["none", "scripts", "scripts-same-origin", "plus-presentation", "plus-popups"].map((sb) => ({ label: `sandbox=${sb}`, query: `csp=enforce&iref=origin&sandbox=${sb}`, wait: 5000, fullscreen: true })));
await group("allow", ["", "fullscreen", "fullscreen; autoplay"].map((a) => ({ label: `allow="${a}"`, query: `csp=enforce&iref=origin&allow=${encodeURIComponent(a)}`, wait: 5000, fullscreen: true })));
await group("csp", ["off", "enforce", "nofame", "report"].map((m) => ({ label: `csp=${m}`, query: `csp=${m}&iref=origin`, wait: 5000 })));
await group("recommended", [
  { label: "card0-fullscreen-close", query: "csp=enforce&iref=origin&sandbox=recommended", play: 0, fullscreen: true, closeAfter: true, wait: 5000 },
  { label: "card1-timestamp", query: "csp=enforce&iref=origin&sandbox=recommended", play: 1 },
  { label: "keyboard", query: "csp=enforce&iref=origin&sandbox=recommended", play: 0, keyboard: true, closeAfter: true, wait: 5000 },
]);
await group("viewport", [
  { label: "320-light", query: B, viewport: { width: 320, height: 700 }, shot: `${browserName}-320.png`, wait: 5000 },
  { label: "390-light", query: B, viewport: { width: 390, height: 844 }, shot: `${browserName}-390.png`, wait: 5000 },
  { label: "390-dark", query: B, viewport: { width: 390, height: 844 }, theme: "dark", shot: `${browserName}-390-dark.png`, wait: 5000 },
]);
fs.mkdirSync("results", { recursive: true });
fs.writeFileSync(`results/${browserName}${only ? "-" + only : ""}.json`, JSON.stringify(results, (k, v) => (k === "headers" ? undefined : v), 1));
s.close();
