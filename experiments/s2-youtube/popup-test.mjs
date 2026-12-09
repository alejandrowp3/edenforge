import { start, pw, base, TOKEN } from "./harness.mjs";
// Does the in-player "Watch on YouTube" button work under each sandbox? (only matters in unavailable states)
const s = await start();
for (const sb of ["scripts-same-origin", "plus-popups"]) {
  const b = await pw.chromium.launch({ headless: true });
  const ctx = await b.newContext({ viewport: { width: 1000, height: 900 }, locale: "en-US" });
  const p = await ctx.newPage();
  await p.goto(`${base}/lab?csp=enforce&iref=origin&sandbox=${sb}#r=${TOKEN}`);
  await p.locator(".vc").nth(3).locator(".play").click();
  await p.waitForTimeout(5000);
  const f = p.frames().find((x) => /nocookie/.test(x.url()));
  let opened = null;
  ctx.on("page", (np) => { opened = np; });
  await f.locator("text=Watch on YouTube").first().click({ timeout: 5000 }).catch((e) => console.log("click err", String(e).slice(0, 80)));
  await p.waitForTimeout(3000);
  console.log(sb, "popup opened:", !!opened, opened ? opened.url().slice(0, 60) : "");
  await b.close();
}
s.close();
