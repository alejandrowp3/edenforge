// Same checks against the real Next.js production build (route /s2-lab) or a Preview URL: S2_NEXT=<origin>
import fs from "node:fs";
import { pw, out } from "./harness.mjs";
const origin = process.env.S2_NEXT ?? "http://127.0.0.1:3190";
const bypass = process.env.S2_BYPASS ? { "x-vercel-protection-bypass": process.env.S2_BYPASS, "x-vercel-set-bypass-cookie": "true" } : {};
const exe = { firefox: process.env.S2_FIREFOX, webkit: process.env.S2_WEBKIT };
const TOKEN = "SYNTH_r_0123456789abcdefghijklmnopqrstuv";
const tag = process.env.S2_TAG ?? "local";
const results = [];
for (const browserName of (process.env.S2_BROWSERS ?? "chromium,firefox,webkit").split(",")) {
  for (const [csp, iref, play] of [["enforce", "origin", 0], ["enforce", "origin", 1], ["report", "origin", 0], ["enforce", "none", 0], ["enforce", "origin", 2]]) {
    const b = await pw[browserName].launch({ headless: true, ...(exe[browserName] ? { executablePath: exe[browserName] } : {}) });
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", extraHTTPHeaders: bypass });
    const page = await ctx.newPage();
    const reqs = [];
    page.on("request", async (r) => { const h = await r.allHeaders().catch(() => ({})); reqs.push({ url: r.url(), referer: h.referer ?? null }); });
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => { (window.__v ||= []).push(`${e.violatedDirective}|${e.blockedURI.slice(0, 60)}|${e.disposition}`); }));
    if (process.env.S2_SHARE) { await page.goto(`${origin}/s2-lab?_vercel_share=${process.env.S2_SHARE}`); await page.waitForTimeout(1500); }
    reqs.length = 0;
    const row = { tag, browserName, csp, iref, card: play };
    try {
      await page.goto(`${origin}/s2-lab?csp=${csp}&iref=${iref}#r=${TOKEN}`);
      await page.waitForTimeout(3000);
      row.externalBeforePlay = reqs.filter((r) => !r.url.startsWith(origin) && !r.url.startsWith("data:")).length;
      row.violationsBeforePlay = await page.evaluate(() => window.__v ?? []);
      await page.locator("li").nth(play).locator("button.s2-play").click();
      await page.waitForTimeout(6000);
      const fr = page.frames().find((f) => /nocookie/.test(f.url()));
      if (fr) {
        const big = fr.locator(".ytp-large-play-button, .ytmCuedOverlayPlayButton").first();
        if (await big.count().catch(() => 0)) await big.click({ timeout: 4000 }).catch(() => {});
        const want = play === 1 ? 91 : 1.5;
        for (let i = 0; i < 14; i++) { await page.waitForTimeout(1500); const st = await fr.evaluate(() => { const v = document.querySelector("video"); return { t: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v?.paused ?? null, text: document.body.innerText.replace(/\s+/g, " ").slice(0, 60) }; }).catch(() => ({})); row.state = st; if (/unavailable|configuration error/i.test(st.text || "")) break; if ((st.t ?? 0) >= want && st.paused === false) break; }
      } else row.noFrame = true;
      row.embedReferer = reqs.find((r) => /youtube-nocookie\.com\/embed\//.test(r.url))?.referer ?? null;
      row.violations = await page.evaluate(() => window.__v ?? []);
      row.consoleOk = true;
      await page.screenshot({ path: `${out}/next-${tag}-${browserName}-${csp}-${iref}-c${play}.png` });
    } catch (e) { row.error = String(e).slice(0, 200); }
    results.push(row); console.log(JSON.stringify(row));
    await b.close();
  }
}
fs.writeFileSync(`results/next-${tag}.json`, JSON.stringify(results, null, 1));
