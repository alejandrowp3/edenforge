import { start, pw, base, TOKEN } from "./harness.mjs";
const s = await start();
const b = await pw.chromium.launch({ headless: true });
const p = await (await b.newContext({ viewport: { width: 1000, height: 900 } })).newPage();
await p.goto(`${base}/lab?csp=enforce&iref=origin#r=${TOKEN}`);
await p.locator(".play").first().click();
await p.waitForTimeout(5000);
const f = p.frames().find((x) => /nocookie/.test(x.url()));
console.log(await f.evaluate(() => [...document.querySelectorAll("button")].map((b) => b.className.slice(0, 60) + "|" + (b.getAttribute("aria-label") || "")).slice(0, 12)));
await f.locator("button.ytp-large-play-button").click({ timeout: 5000 }).catch((e) => console.log("click err", String(e).slice(0, 150)));
for (let i = 0; i < 3; i++) { await p.waitForTimeout(2500); console.log(await f.evaluate(() => { const v = document.querySelector("video"); return [v.currentTime, v.paused, v.readyState, v.error?.code]; })); }
await b.close(); s.close();
