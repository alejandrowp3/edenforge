import { start, pw, base, TOKEN } from "./harness.mjs";
// Tooling-only probe: loads candidate embeds in a browser to see which refuse embedding. Not product code.
const ids = ["jNQXAC9IVRw","aqz-KE-bpKQ","kJQP7kiw5Fk","9bZkp7q19f0","e-ORhEE9VVg","nfWlot6h_JM","JGwWNGJdvx8","RgKAFK5djSk","OPf0YbXqDm0","CevxZvSJLk8","hLQl3WQQoQ0","09R8_2nJtjg","fRh_vgS2dFE","450p7goxZqg","YQHsXMglC9A","lp-EO5I60KA","kffacxfA7G4","pRpeEdMmmQ0","YVkUvmDQ3HY","2Vv-BfVoq4g"];
const srv = await start();
const b = await pw.chromium.launch({ headless: true });
const ctx = await b.newContext({ locale: "en-US" });
const p = await ctx.newPage();
await p.setContent(`<meta name=referrer content=origin>`);
for (const id of ids) {
  const pg = await ctx.newPage();
  await pg.goto(`${base}/lab?csp=off&iref=origin#r=${TOKEN}`).catch(() => {});
  await pg.evaluate((id) => { const f = document.createElement("iframe"); f.referrerPolicy = "origin"; f.src = `https://www.youtube-nocookie.com/embed/${id}?rel=0`; f.width = 480; f.height = 270; document.body.append(f); }, id);
  await pg.waitForTimeout(4500);
  const fr = pg.frames().find((f) => /nocookie/.test(f.url()));
  const t = fr ? await fr.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 90)).catch(() => "?") : "noframe";
  console.log(id, "|", t);
  await pg.close();
}
await b.close(); srv.close();
