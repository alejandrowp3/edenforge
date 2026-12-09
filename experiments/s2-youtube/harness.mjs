import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { start, port } from "./server.mjs";
const require = createRequire("C:/Users/aleja/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright-core/");
export const pw = require("playwright-core");
export const out = path.resolve("../../.playwright-cli/s2");
fs.mkdirSync(out, { recursive: true });
export const TOKEN = "SYNTH_r_0123456789abcdefghijklmnopqrstuv"; // synthetic capability token, fragment only
export const MARKERS = [TOKEN, "SYNTH-COLLECTION-MARKER", "synthetic-account-id-9f2c"];
export const base = `http://${process.env.S2_HOST || "127.0.0.1"}:${port}`;
export { start };
const isLocal = (u) => u.startsWith(base) || u.startsWith("data:") || u.startsWith("about:");

export async function runCase({ browserName, query = "", viewport = { width: 1000, height: 900 }, play = 0, wait = 9000, shot, fullscreen = false, keyboard = false, closeAfter = false, theme, idle = 2500 }) {
  const exe = { firefox: process.env.S2_FIREFOX, webkit: process.env.S2_WEBKIT }[browserName];
  const browser = await pw[browserName].launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
  const ctx = await browser.newContext({ viewport, isMobile: false, locale: "en-US" });
  const page = await ctx.newPage();
  const reqs = [], consoleErr = [], violations = [];
  page.on("request", async (r) => {
    let headers = {};
    try { headers = await r.allHeaders(); } catch {}
    reqs.push({ t: Date.now(), url: r.url(), type: r.resourceType(), referer: headers["referer"] ?? null, origin: headers["origin"] ?? null, post: r.postData() ? "body" : null, headers });
  });
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) consoleErr.push(m.text().slice(0, 300)); });
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => { (window.__v ||= []).push(`${e.violatedDirective}|${e.blockedURI}|${e.disposition}`); }));
  const q = `${query}${theme ? `&theme=${theme}` : ""}`;
  await page.goto(`${base}/lab?${q}#r=${TOKEN}`);
  await page.waitForTimeout(idle);
  const beforePlay = reqs.filter((r) => !isLocal(r.url)).map((r) => r.url);
  const result = { browserName, query, viewport, beforePlay, externalBeforePlayCount: beforePlay.length };
  const cards = page.locator(".vc");
  const card = cards.nth(play);
  if (keyboard) {
    await page.keyboard.press("Tab");
    const order = [];
    for (let i = 0; i < 4; i++) { order.push(await page.evaluate(() => document.activeElement?.className + ":" + document.activeElement?.textContent?.trim())); await page.keyboard.press("Tab"); }
    result.tabOrder = order;
    await page.evaluate(() => document.activeElement.blur());
  }
  const playBtn = card.locator(".play");
  if (keyboard) { await playBtn.focus(); await page.keyboard.press("Enter"); } else await playBtn.click();
  await page.waitForTimeout(wait);
  const frame = page.frames().find((f) => /youtube-nocookie\.com/.test(f.url()));
  result.iframeAttrs = await card.locator("iframe").evaluate((f) => ({ src: f.src, sandbox: f.getAttribute("sandbox"), allow: f.getAttribute("allow"), referrerpolicy: f.getAttribute("referrerpolicy"), loading: f.loading })).catch(() => null);
  result.frameUrl = frame?.url() ?? null;
  const probe = async (f) => f.evaluate(() => { const v = document.querySelector("video"); return { hasVideo: !!v, t: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v?.paused ?? null, ready: v?.readyState ?? null, err: (document.querySelector(".ytp-error, .ytp-error-content-wrap")?.innerText ?? "").slice(0, 200), title: document.title.slice(0, 80), text: document.body.innerText.replace(/s+/g, " ").slice(0, 140) }; }).catch((e) => ({ probeError: String(e).slice(0, 120) }));
  if (frame) {
    result.stateAfterPlayClick = await probe(frame);
    // YouTube's own big play button (no autoplay is requested).
    const big = frame.locator(".ytp-large-play-button, .ytmCuedOverlayPlayButton").first();
    if (await big.count().catch(() => 0)) { await big.click({ timeout: 4000 }).catch(() => {}); const want = (play === 1 ? 91 : 1.5); for (let i = 0; i < 16; i++) { await page.waitForTimeout(1500); const st = await probe(frame); if ((st.t ?? 0) >= want && st.paused === false) break; } }
    result.stateAfterStart = await probe(frame);
    if (fullscreen) {
      await (async () => { await frame.locator("video").first().click({ position: { x: 100, y: 100 }, force: true }).catch(() => {}); await page.waitForTimeout(600); await frame.locator(".ytp-fullscreen-button, button.fullscreen-icon, button[aria-label=\"Enter full screen\"]").first().click({ timeout: 4000 }); })().catch((e) => { result.fullscreenClickError = String(e).slice(0, 100); });
      await page.waitForTimeout(1500);
      result.fullscreen = await page.evaluate(() => ({ fullscreenElement: document.fullscreenElement?.tagName ?? null, innerW: innerWidth, screenW: screen.width })).catch(() => null);
      await page.evaluate(() => document.exitFullscreen?.()).catch(() => {}); await page.waitForTimeout(800);
    }
  } else result.noFrame = true;
  result.layout = await page.evaluate(() => ({ overflowX: document.documentElement.scrollWidth > innerWidth, minTarget: Math.round(Math.min(...[...document.querySelectorAll(".btn:not([hidden])")].map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))), frameW: Math.round(document.querySelector(".vc-frame")?.getBoundingClientRect().width ?? 0) }));
  if (shot) await page.screenshot({ path: path.join(out, shot) });
  if (closeAfter) {
    const mark = reqs.length;
    await card.locator(".close").click();
    await page.waitForTimeout(500);
    result.afterClose = { iframesInDom: await page.locator("iframe").count(), ytFrames: page.frames().filter((f) => /youtube/.test(f.url())).length, focus: await page.evaluate(() => document.activeElement?.className) };
    await page.waitForTimeout(4000);
    const late = reqs.slice(mark).filter((r) => !isLocal(r.url)); result.requestsAfterClose = late.length; result.requestsAfterCloseDetail = late.map((r) => `${r.type} ${new URL(r.url).hostname}${new URL(r.url).pathname.slice(0, 40)}`);
  }
  result.violations = await page.evaluate(() => window.__v ?? []);
  result.consoleErr = consoleErr.slice(0, 5);
  const ext = reqs.filter((r) => !isLocal(r.url));
  result.externalHosts = [...new Set(ext.map((r) => new URL(r.url).hostname))];
  result.embedRequest = ext.filter((r) => /youtube-nocookie\.com\/embed\//.test(r.url)).map((r) => ({ url: r.url, referer: r.referer }))[0] ?? null;
  const all = JSON.stringify(reqs.map((r) => [r.url, r.headers, r.post]));
  result.leaks = MARKERS.filter((m) => all.includes(m));
  result.refererValues = [...new Set(ext.map((r) => r.referer))];
  result.cookies = (await ctx.cookies()).map((c) => c.domain);
  await browser.close();
  return result;
}
