import { start, pw, base, TOKEN } from "./harness.mjs";
const s = await start();
for (const bn of ["chromium", "firefox"]) {
  const b = await pw[bn].launch({ headless: true, ...(bn === "firefox" ? { executablePath: process.env.S2_FIREFOX } : {}) });
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" })).newPage();
  let crashed = false; p.on("crash", () => { crashed = true; });
  await p.goto(`${base}/lab?csp=enforce&iref=origin&sandbox=recommended#r=${TOKEN}`);
  await p.locator(".vc").nth(3).locator(".play").click();
  const t0 = Date.now();
  for (let i = 0; i < 12 && !crashed; i++) { await p.waitForTimeout(2500).catch(() => { crashed = true; }); }
  console.log(bn, "crashed:", crashed, "after ms", Date.now() - t0);
  await b.close().catch(() => {});
}
s.close();
