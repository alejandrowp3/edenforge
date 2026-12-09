import { pw } from "./harness.mjs";
// Tooling-only: which candidate videos refuse embedding on the real HTTPS Preview origin?
const origin = process.env.S2_NEXT;
const ids = ["kJQP7kiw5Fk","9bZkp7q19f0","e-ORhEE9VVg","nfWlot6h_JM","JGwWNGJdvx8","RgKAFK5djSk","OPf0YbXqDm0","CevxZvSJLk8","hLQl3WQQoQ0","09R8_2nJtjg","fRh_vgS2dFE","450p7goxZqg","YQHsXMglC9A","lp-EO5I60KA","kffacxfA7G4","pRpeEdMmmQ0","YVkUvmDQ3HY","2Vv-BfVoq4g","zzzzzzzzzzz","7wtfhZwyrcc","JRfuAukYTKg","hTWKbfoikeg","Zi_XLOBDo_Y","dQw4w9WgXcQ","YykjpeuMNEk","lWA2pjMjpBs","uelHwf8o7_U","rYEDA3JcQqw"];
const b = await pw.chromium.launch({ headless: true });
const ctx = await b.newContext({ locale: "en-US" });
const p0 = await ctx.newPage();
await p0.goto(`${origin}/s2-lab?_vercel_share=${process.env.S2_SHARE}`); await p0.waitForTimeout(1500);
for (const id of ids) {
  const pg = await ctx.newPage();
  await pg.goto(`${origin}/s2-lab?csp=off&iref=origin&v=${id}`);
  await pg.locator("li").first().locator("button.s2-play").click();
  await pg.waitForTimeout(4500);
  const fr = pg.frames().find((f) => /nocookie/.test(f.url()));
  const t = fr ? await fr.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 70)).catch(() => "?") : "noframe";
  console.log(id, "|", t);
  await pg.close();
}
await b.close();
