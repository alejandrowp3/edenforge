// Usage: node tests/browser/strategy-public-page.mjs <origin> [--engine=chromium|firefox|webkit] [--csp=report-only|enforce]
// Drives the real /r route of a running production server. The resolver, the session and the player host are answered
// by deterministic fixtures installed in the browser (mocked UI evidence); no fixture route exists in the app.
// Synthetic data only, local origins only.
import assert from "node:assert/strict";
import path from "node:path";
import { requestCsp } from "../../src/features/strategy-requests/csp.ts";
import {
  audit,
  chromium,
  checker,
  fixtures,
  install,
  out,
  shots,
  tokenFor,
  watch,
} from "./strategy-public-harness.mjs";
import fs from "node:fs";
import { createRequire } from "node:module";

const origin = process.argv[2];
assert.ok(origin, "Usage: strategy-public-page.mjs <origin>");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const flag = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const engine = flag("engine", "chromium");
const cspMode = flag("csp", "report-only");
const quick = process.argv.includes("--quick");
const require = createRequire(
  process.env.PLAYWRIGHT_CORE_DIR ??
    path.join(process.env.APPDATA ?? "", "npm/node_modules/@playwright/cli/node_modules/playwright-core/"),
);
const browserType = require("playwright-core")[engine];
const { results, check } = checker();
// A Playwright whose own browser build is not installed may still drive an older build that is: the paths can be
// given, or are found in the local ms-playwright cache. Nothing is downloaded here.
function installed(engine) {
  const env = process.env[`PLAYWRIGHT_${engine.toUpperCase()}_EXE`];
  if (env) return env;
  const cache = path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  const pick = { firefox: ["firefox-", "firefox/firefox.exe"], webkit: ["webkit-", "Playwright.exe"] }[engine];
  if (!pick || !fs.existsSync(cache)) return undefined;
  const dir = fs.readdirSync(cache).filter((d) => d.startsWith(pick[0])).sort().reverse().find((d) => fs.existsSync(path.join(cache, d, pick[1])));
  return dir ? path.join(cache, dir, pick[1]) : undefined;
}
let browser;
try {
  browser = await browserType.launch({ headless: true });
} catch (error) {
  const executablePath = installed(engine);
  if (!executablePath) throw error;
  browser = await browserType.launch({ headless: true, executablePath });
}
console.log(`${engine} ${browser.version()}`);

const widths = quick ? [320, 1280] : [320, 390, 768, 1280, 1440];
const themes = ["light", "dark"];
const stateOf = (page) => page.getAttribute("[data-public-state]", "data-public-state");
const violationsAll = [];

async function open(name, { width = 1280, height = 900, theme = "light", reduced = false, resolve, session } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const token = tokenFor(name);
  const installed = await install(context, origin, {
    resolve: resolve ?? { [token]: () => ({ body: fixtures[name]() }) },
    session,
  });
  const page = await context.newPage();
  const problems = await watch(page);
  return { context, page, token, problems, ...installed };
}
const settled = (page) => page.waitForSelector("[data-public-state]:not([data-public-state=loading])", { timeout: 20000 });
/** `expected` lists the browser's own console lines that the state under test is meant to produce (a 404 or a blocked request). */
// Engines print their own console lines about a report-only policy and about the negative control. Firefox logs the
// violation as an error; WebKit says a report-only policy without report-uri "will have no effect". Both are the
// policy under test talking, not the page, and are the only console lines tolerated besides each scenario's own.
const policyNotices = [/Content-Security-Policy:/i, /Content Security Policy[\s\S]*report-only/i];
async function finish(ctx, label, { console: consoleOk = true, expected = [], failures = false } = {}) {
  violationsAll.push(...(await ctx.problems.collect()));
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors.join("|").slice(0, 200)}`);
  const unexpected = ctx.problems.console.filter((line) => ![...expected, ...policyNotices].some((re) => re.test(line)));
  if (consoleOk) check(unexpected.length === 0, `${label}: console errors ${unexpected.join("|").slice(0, 300)}`);
  check(ctx.log.external.length === 0, `${label}: external requests ${ctx.log.external.join(",")}`);
  if (!failures) check(ctx.log.sameOriginFailures.length === 0, `${label}: failed requests ${ctx.log.sameOriginFailures.join(",")}`);
  await ctx.context.close();
}

/* ---------------------------------------------------------------- 1. state matrix */
const matrix = [
  ["open", "open"],
  ["long", "open"],
  ["large", "open"],
  ["none", "open"],
  ["hidden", "open"],
  ["badVideo", "open"],
  ["closed", "closed"],
  ["expired", "expired"],
];
for (const [name, expected] of matrix)
  for (const width of widths)
    for (const theme of themes) {
      const label = `${name} ${width}px ${theme}`;
      const ctx = await open(name, { width, height: width < 700 ? 844 : 900, theme });
      await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
      await settled(ctx.page);
      check((await stateOf(ctx.page)) === expected, `${label}: state`);
      if (expected === "open") await ctx.page.locator("[aria-label='Shared characters'] li").or(ctx.page.getByText("hasn’t shared")).first().waitFor({ timeout: 20000 });
      await ctx.page.waitForTimeout(250);
      const problems = await ctx.page.evaluate(audit, width);
      check(problems.length === 0, `${label}: ${problems.join("; ")}`);
      if ([320, 390, 1280].includes(width) && (name === "open" || name === "long" || !["hidden", "badVideo", "none"].includes(name)))
        await ctx.page.screenshot({ path: path.join(shots, `${name}-${width}-${theme}.png`) });
      await finish(ctx, label);
    }
// the unavailable page, once per viewport and theme
for (const width of widths)
  for (const theme of themes) {
    const label = `unavailable ${width}px ${theme}`;
    const ctx = await open("none", { width, height: width < 700 ? 844 : 900, theme, resolve: {} });
    await ctx.page.goto(`${origin}/r#r=${tokenFor("unknown")}`);
    await settled(ctx.page);
    check((await stateOf(ctx.page)) === "unavailable", `${label}: state`);
    const problems = await ctx.page.evaluate(audit, width);
    check(problems.length === 0, `${label}: ${problems.join("; ")}`);
    if ([320, 390, 1280].includes(width)) await ctx.page.screenshot({ path: path.join(shots, `unavailable-${width}-${theme}.png`) });
    await finish(ctx, label, { expected: [/status of 404/] });
  }

/* ---------------------------------------------------------------- 2. the open state's content and privacy */
{
  const ctx = await open("open");
  const { page, token, log } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  await page.waitForSelector("[aria-label='Shared characters'] li");
  const text = await page.locator("main").evaluate((m) => m.textContent ?? "");
  const request = fixtures.open();
  check(text.includes("The challenge") && text.includes("I keep losing at phase three."), "open: description");
  check(text.includes("No healer in the formation") && text.includes("Must clear under 25 turns"), "open: constraints");
  check(text.includes("Characters shared with you · 40"), "open: collection heading");
  check(text.includes("Awakening shown") && text.includes("Rarity shown") && text.includes("Points unknown"), "open: disclosure legend");
  check(text.includes("Points unknown") && !/\b0 points\b/.test(text.replace(/\b\d\d? points\b/g, "")), "open: undisclosed points stay unknown");
  check(/Awakened/.test(text) && /Not awakened/.test(text), "open: awakening values shown");
  check((await page.locator("[aria-label='Shared characters'] li").count()) === 40, "open: 40 tiles");
  check((await page.getByRole("button", { name: /^Play video/ }).count()) === 2, "open: two video cards");
  check(await page.getByRole("button", { name: "Sign in to contribute" }).isVisible(), "open: guest entry action");
  // network before any consent
  const resolveCalls = log.resolves;
  check(resolveCalls.length === 1 && resolveCalls[0].method === "POST", "open: one resolve POST");
  check(!resolveCalls[0].url.includes(token) && !resolveCalls[0].url.includes("?"), "open: no capability in the resolve URL");
  check(JSON.stringify(resolveCalls[0].body) === JSON.stringify({ token }), "open: the body is the token only");
  check(resolveCalls[0].referer === null, "open: no Referer on the resolve call");
  check(resolveCalls[0].credentials === "none", "open: no cookies on the anonymous resolve call");
  check(log.youtube.length === 0 && log.external.length === 0, "open: zero YouTube/Google/external requests before Play");
  check(log.requests.every((r) => !/youtube|google|ytimg/i.test(r.url)), "open: no request mentions a video host");
  check((await page.locator("iframe").count()) === 0, "open: no iframe before Play");
  check(
    (await page.locator("link[rel=preconnect],link[rel=dns-prefetch],link[rel=preload],link[rel=prefetch]").evaluateAll((els) =>
      els.map((e) => e.href).filter((h) => /youtube|google|ytimg|gstatic/i.test(h)),
    )).length === 0,
    "open: no preconnect, dns-prefetch or preload hint to a video host",
  );
  check((await page.locator("img[src^='http']").evaluateAll((els) => els.map((e) => new URL(e.src).origin).filter((o) => o !== location.origin))).length === 0, "open: no external image");
  const resources = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name));
  check(resources.every((u) => new URL(u).origin === origin), "open: every resource is same-origin");
  // memory only
  const stored = await page.evaluate(() => ({
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
    cookies: document.cookie,
    databases: (indexedDB.databases ? undefined : []),
  }));
  const blob = JSON.stringify(stored);
  check(!blob.includes(token) && !blob.includes(request.title) && !blob.includes(request.id), "open: nothing about the request is stored");
  check(new URL(page.url()).search === "" && page.url().endsWith(`#r=${token}`), "open: the capability is only in the fragment");
  // headers and the Error 153 policy
  const headers = (await ctx.context.request.get(`${origin}/r`)).headers();
  check(headers["referrer-policy"] === "no-referrer", "headers: Referrer-Policy no-referrer on /r");
  check(/noindex/.test(headers["x-robots-tag"] ?? ""), "headers: noindex on /r");
  check(await page.locator("meta[name=referrer][content=no-referrer]").count() === 1, "headers: page-level referrer meta stays no-referrer");
  check(await page.locator("meta[name=robots]").evaluate((m) => /noindex/.test(m.content)), "headers: robots meta noindex");
  await finish(ctx, "open content");
}

/* ---------------------------------------------------------------- 3. player lifecycle */
{
  const ctx = await open("open");
  const { page, token, log } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  const play = page.getByRole("button", { name: /^Play video from 1:15/ });
  await play.click();
  const frame = page.locator("iframe");
  await frame.waitFor();
  const attrs = await frame.evaluate((el) => ({
    src: el.getAttribute("src"),
    referrerpolicy: el.getAttribute("referrerpolicy"),
    sandbox: el.getAttribute("sandbox"),
    allow: el.getAttribute("allow"),
    loading: el.getAttribute("loading"),
    allowfullscreen: el.hasAttribute("allowfullscreen"),
    title: el.getAttribute("title"),
  }));
  check(attrs.src === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=75", `player: src ${attrs.src}`);
  check(attrs.referrerpolicy === "origin", "player: referrerpolicy=origin (Error 153 regression)");
  check(attrs.sandbox === "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox", "player: exact sandbox");
  check(attrs.allow === "fullscreen" && attrs.loading === "lazy" && !attrs.allowfullscreen, "player: allow=fullscreen only, lazy");
  check(new URL(attrs.src).search === "?start=75" && !/autoplay/.test(attrs.src), "player: no extra query parameters and no autoplay");
  check(!!attrs.title, "player: the iframe is named");
  check(log.youtube.length === 1 && log.youtube[0] === attrs.src, `player: the only video request is the embed URL (${JSON.stringify(log.youtube)})`);
  check(log.external.length === 0, "player: no other external request after Play");
  check((await page.locator("meta[name=referrer]").getAttribute("content")) === "no-referrer", "player: the page policy is unchanged while playing");
  // consent per card: the second card is still idle
  check((await page.getByRole("button", { name: /^Play video/ }).count()) === 1, "player: the other video still needs its own Play");
  const close = page.getByRole("button", { name: "Close player" });
  await close.click();
  check((await page.locator("iframe").count()) === 0, "player: the iframe is gone after Close");
  check(await page.evaluate(() => /Play video from 1:15/.test(document.activeElement?.textContent ?? "")), "player: focus returns to Play");
  const afterClose = log.youtube.length;
  await page.waitForTimeout(600);
  check(log.youtube.length === afterClose, "player: no new video traffic after Close");
  // Play again, then navigate away within the app
  await page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await page.locator("iframe").waitFor();
  // the element exists before its request is issued: wait for the request, then count
  await page.waitForFunction(() => document.querySelector("iframe")?.getAttribute("src"));
  for (let i = 0; i < 40 && log.youtube.length < 2; i++) await page.waitForTimeout(50);
  const beforeLeave = log.youtube.length;
  await page.getByRole("link", { name: "Open EdenForge" }).click();
  await page.waitForURL(`${origin}/`);
  check((await page.locator("iframe").count()) === 0, "player: no iframe after navigating away");
  await page.waitForTimeout(600);
  check(log.youtube.length === beforeLeave, "player: no video traffic after navigating away");
  await page.goBack();
  await settled(page);
  check((await page.locator("iframe").count()) === 0, "player: returning does not resume playback");
  check((await page.getByRole("button", { name: /^Play video from 1:15/ }).count()) === 1, "player: returning shows Play again");
  // switching to another request keeps no consent
  await page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await page.locator("iframe").waitFor();
  const other = tokenFor("other");
  ctx.state.resolve[other] = () => ({ body: { ...fixtures.open(), title: "Another request" } });
  await page.evaluate((t) => (location.hash = "#r=" + t), other);
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Another request");
  check((await page.locator("iframe").count()) === 0, "player: switching request removes the player");
  check((await page.getByRole("button", { name: /^Play video from 1:15/ }).count()) === 1, "player: the new request starts with Play, not playing");
  // an embed that cannot be played: the external link is always there and rebuilt from the stored id
  const link = page.getByRole("link", { name: /Open on YouTube/ }).first();
  check((await link.getAttribute("href")) === "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=75s", "player: the external fallback is rebuilt");
  check((await link.getAttribute("rel")) === "noopener noreferrer" && (await link.getAttribute("target")) === "_blank", "player: the fallback opens safely");
  await finish(ctx, "player lifecycle");
}

/* ---------------------------------------------------------------- 4. keyboard */
{
  const ctx = await open("large");
  const { page, token } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  await page.waitForSelector("[aria-label='Shared characters'] li");
  // Tab from the heading (focused on arrival) walks the content; Shift+Tab from it reaches the header.
  const stop = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const interactive = el?.matches("a[href],button,input,select,textarea");
      const name = (el?.getAttribute("aria-label") || el?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
      const style = el ? getComputedStyle(el) : null;
      const ring = Boolean(style && (style.outlineStyle !== "none" || style.boxShadow !== "none"));
      return { interactive: Boolean(interactive), name, ring, visible: el?.matches(":focus-visible") ?? false };
    });
  const forward = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    forward.push(await stop());
  }
  const names = forward.filter((s) => s.interactive).map((s) => s.name);
  const idx = (re) => names.findIndex((n) => re.test(n));
  check(idx(/^Play video/) === 0, `keyboard: the first stop after the heading is Play (${names.join(" > ")})`);
  if (engine !== "webkit") check(idx(/Open on YouTube/) === 1, "keyboard: the external link follows Play");
  else results.notes.push("webkit: links are not Tab stops by default; link order not asserted");
  check(idx(/Show more characters/) >= 0 && idx(/Sign in to contribute/) > idx(/Show more characters/), `keyboard: Show more precedes the entry action (${names.join(" > ")})`);
  check(forward.filter((s) => s.interactive).every((s) => s.visible && s.ring), `keyboard: every stop shows a focus indicator (${JSON.stringify(forward.filter((s) => s.interactive && !(s.visible && s.ring)))})`);
  await page.locator("h1").focus();
  const backward = [];
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Shift+Tab");
    backward.push((await stop()).name);
  }
  check(/Account/.test(backward[0]) && (engine === "webkit" || /Open EdenForge/.test(backward[1])), `keyboard: the header is reachable (${backward.join(" < ")})`);
  // Enter plays, Tab reaches Close, Enter closes and focus returns to Play
  await page.getByRole("button", { name: /^Play video from 1:15/ }).focus();
  await page.keyboard.press("Enter");
  await page.locator("iframe").waitFor();
  check((await page.locator("iframe").count()) === 1, "keyboard: Enter on Play loads the player");
  await page.getByRole("button", { name: "Close player" }).focus();
  await page.keyboard.press("Enter");
  check(await page.evaluate(() => /Play video from 1:15/.test(document.activeElement?.textContent ?? "")), "keyboard: closing by keyboard returns focus to Play");
  // the large collection is revealed in steps and says how much remains
  const total = fixtures.large().snapshot.forms.length;
  const first = await page.locator("[aria-label='Shared characters'] li").count();
  check(first === 96, `collection: first step shows 96 tiles, got ${first}`);
  await page.getByRole("button", { name: "Show more characters" }).click();
  // the click returns before React has rendered the next step: wait for the count, never sleep
  const tilesNow = async (n) => {
    for (let i = 0; i < 80; i++) {
      if ((await page.locator("[aria-label='Shared characters'] li").count()) === n) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  check(await tilesNow(192), "collection: Show more adds a step");
  check((await page.getByText(`Showing 192 of ${total}`).count()) === 1, "collection: progress is announced");
  while (await page.getByRole("button", { name: "Show more characters" }).count()) {
    await page.getByRole("button", { name: "Show more characters" }).click();
    await page.waitForTimeout(60);
  }
  await tilesNow(total);
  check((await page.locator("[aria-label='Shared characters'] li").count()) === total, `collection: all ${total} tiles after the last step`);
  check((await page.getByText("Unknown form").count()) >= 300, "collection: forms missing from the catalog render as unknown forms");
  await finish(ctx, "keyboard and large collection");
}

/* ---------------------------------------------------------------- 5. disclosure stays unknown */
{
  const ctx = await open("hidden");
  await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
  await settled(ctx.page);
  await ctx.page.waitForSelector("[aria-label='Shared characters'] li");
  const text = await ctx.page.locator("main").evaluate((m) => m.textContent ?? "");
  check(/Awakening unknown/.test(text) && /Rarity unknown/.test(text) && /Points unknown/.test(text), "hidden: all three stay unknown");
  check(!/Awakened|Not awakened|★|\d+ points/.test(text.replace(/Awakening unknown|Rarity unknown|Points unknown/g, "")), "hidden: no value is invented for an undisclosed field");
  check(/Awakening unknown/.test(text) && !/Awakening shown/.test(text), "hidden: the legend says unknown");
  await finish(ctx, "hidden disclosure");
  const none = await open("none");
  await none.page.goto(`${origin}/r#r=${none.token}`);
  await settled(none.page);
  check((await none.page.getByText("The requester hasn’t shared any characters.").count()) === 1, "none: an empty collection is stated");
  await finish(none, "empty collection");
  const bad = await open("badVideo");
  await bad.page.goto(`${origin}/r#r=${bad.token}`);
  await settled(bad.page);
  check((await bad.page.getByText(/is unavailable: the reference is not valid/).count()) === 2, "videos: invalid references render an unavailable card, never a player");
  check((await bad.page.getByRole("button", { name: /^Play video/ }).count()) === 1, "videos: only the valid reference can play");
  await finish(bad, "invalid videos");
}

/* ---------------------------------------------------------------- 6. closed and expired carry nothing */
for (const name of ["closed", "expired"]) {
  const ctx = await open(name);
  await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
  await settled(ctx.page);
  await ctx.page.waitForTimeout(800);
  const text = await ctx.page.locator("main").innerText();
  const fixture = fixtures[name]();
  check(text.includes(fixture.title), `${name}: the title is shown`);
  check(/isn’t accepting new proposals/.test(text) && /no longer shown/.test(text), `${name}: the state is explained`);
  check((await ctx.page.locator("img, iframe, video, canvas").count()) === 0, `${name}: no image, frame or media`);
  check((await ctx.page.getByRole("button", { name: /Play|contribute|Show more/ }).count()) === 0, `${name}: no player, collection or contribution action`);
  check((await ctx.page.getByText(/Characters shared|Videos ·|Awakened/).count()) === 0, `${name}: no collection or video section`);
  const paths = ctx.log.requests.map((r) => new URL(r.url).pathname);
  check(!paths.some((p) => /characters|portraits|local-catalog/.test(p)), `${name}: no catalog or portrait was downloaded`);
  check(ctx.log.youtube.length === 0 && ctx.log.external.length === 0, `${name}: no video or external traffic`);
  const html = await ctx.page.content();
  check(!html.includes("Beat the Corrupted") && !html.includes("fixture-missing"), `${name}: no request-specific collection or video text in the document`);
  await finish(ctx, name);
}

/* ---------------------------------------------------------------- 7. unavailable parity, installation and transport */
{
  const variants = [
    ["absent hash", () => `${origin}/r`],
    ["bare fragment", () => `${origin}/r#`],
    ["short token", () => `${origin}/r#r=short`],
    ["long token", () => `${origin}/r#r=${"A".repeat(40)}`],
    ["extra parameter", () => `${origin}/r#r=${tokenFor("a")}&x=1`],
    ["other key", () => `${origin}/r#s=${tokenFor("a")}`],
    ["unknown / replaced / deleted / revoked", () => `${origin}/r#r=${tokenFor("gone")}`],
  ];
  const shapes = [];
  const posts = [];
  for (const [label, url] of variants) {
    const ctx = await open("none", { resolve: {} });
    await ctx.page.goto(url());
    await settled(ctx.page);
    check((await stateOf(ctx.page)) === "unavailable", `unavailable: ${label} is the unavailable page`);
    shapes.push(await ctx.page.locator("main").evaluate((m) => m.innerHTML.replace(/\s+/g, " ")));
    posts.push([label, ctx.log.resolves.length]);
    await finish(ctx, `unavailable ${label}`, { expected: [/status of 404/] });
  }
  check(new Set(shapes).size === 1, "unavailable: every malformed, absent, replaced, deleted and unknown link renders identical markup");
  check(posts.filter(([l]) => !/unknown/.test(l)).every(([, n]) => n === 0), "unavailable: a malformed or absent capability never reaches the network");
  // installation-wide unavailability is a different answer
  const inst = await open("none", { resolve: { [tokenFor("inst")]: { status: 503, body: { error: "strategy-requests-unavailable" } } } });
  await inst.page.goto(`${origin}/r#r=${tokenFor("inst")}`);
  await settled(inst.page);
  const instText = await inst.page.locator("main").innerText();
  check((await stateOf(inst.page)) === "installation" && /Requests are unavailable right now/.test(instText), "installation: its own page");
  check(!/closed|replaced|removed/.test(instText), "installation: does not claim the link is bad");
  check(!shapes.includes(await inst.page.locator("main").evaluate((m) => m.innerHTML.replace(/\s+/g, " "))), "installation: distinct from an unavailable request");
  await finish(inst, "installation", { expected: [/status of 503/] });
  // rate limit and network failure are recoverable
  for (const [label, entry, copy] of [
    ["rate limit", { status: 429, body: { error: "rate-limited" } }, /Too many requests/],
    ["network failure", "abort", /couldn’t be opened/],
    ["server error", { status: 500, body: { error: "x" } }, /couldn’t be opened/],
  ]) {
    const t = tokenFor(label);
    const ctx = await open("none", { resolve: { [t]: entry } });
    await ctx.page.goto(`${origin}/r#r=${t}`);
    await settled(ctx.page);
    check((await stateOf(ctx.page)) === "error" && copy.test(await ctx.page.locator("main").innerText()), `transport: ${label} is a recoverable notice`);
    ctx.state.resolve[t] = () => ({ body: fixtures.open() });
    await ctx.page.getByRole("button", { name: "Try again" }).click();
    await ctx.page.waitForSelector("[data-public-state=open]");
    check((await stateOf(ctx.page)) === "open", `transport: ${label} recovers on retry`);
    await finish(ctx, `transport ${label}`, { expected: [/status of (429|500)/, /Failed to load resource/], failures: true });
  }
  // an unexpected body is treated like any unavailable link and shows nothing of it
  const weird = tokenFor("weird");
  const w = await open("none", { resolve: { [weird]: { body: { status: "closed", title: "x", snapshot: { forms: [] } } } } });
  await w.page.goto(`${origin}/r#r=${weird}`);
  await settled(w.page);
  check((await stateOf(w.page)) === "unavailable", "unexpected body: shown as unavailable, nothing rendered");
  await finish(w, "unexpected body");
}

/* ---------------------------------------------------------------- 8. guest sign-in and the way back */
{
  const account = { id: "acct-a", name: "Synthetic Traveller A", email: "a@example.test", expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  const ctx = await open("open", { session: { account: null, cloud: false } });
  const { page, token, state, log } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  check((await page.locator("main").innerText()).includes("I keep losing"), "guest: a guest can inspect an open request");
  check((await page.evaluate(() => sessionStorage.getItem("edenforge-request-return"))) === null, "guest: nothing is remembered before the visitor acts");
  await page.getByRole("button", { name: "Sign in to contribute" }).click();
  await page.getByRole("button", { name: "Continue with Google" }).waitFor();
  const remembered = await page.evaluate(() => sessionStorage.getItem("edenforge-request-return"));
  check(!!remembered && JSON.parse(remembered).token === token, "guest: the way back is kept in this tab's session storage");
  check(!new URL(page.url()).search && page.url().endsWith(`#r=${token}`), "guest: the address is unchanged by opening sign-in");
  // the provider answers, the visitor comes back signed in
  state.session = { account, cloud: false };
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.waitForURL(`${origin}/r#r=${token}`, { timeout: 20000 });
  await settled(page);
  check(new URL(page.url()).search === "", "return: no query string carries the capability or the callback state");
  check(!log.requests.some((r) => r.url.includes(token)), "return: the capability appears in no request URL");
  await page.getByText("Welcome back").waitFor();
  check(/Nothing has been sent/.test(await page.locator("main").innerText()), "return: the visitor is told nothing was sent");
  check(await page.getByRole("button", { name: "Start contributing" }).isVisible(), "return: contributing needs an explicit action");
  const writes = log.apiWrites.filter((w) => !/\/api\/auth\//.test(w.path));
  check(writes.length === 0, `return: nothing was written to the app after signing in (${JSON.stringify(writes)})`);
  check(log.resolves.every((r) => JSON.stringify(r.body) === JSON.stringify({ token })), "return: every resolve call carries only the token");
  // explicit start: no builder exists yet, so it says so and nothing else happens
  await page.getByRole("button", { name: "Start contributing" }).click();
  await page.getByText("Contributing isn’t available yet").waitFor();
  check((await page.evaluate(() => sessionStorage.getItem("edenforge-request-return"))) === null, "return: starting clears the remembered way back");
  const writesAfter = log.apiWrites.filter((w) => !/\/api\/auth\//.test(w.path));
  check(writesAfter.length === 0, "return: starting sends nothing");
  // another account: the notice belongs to the first one
  state.session = { account: { ...account, id: "acct-b", name: "Synthetic Traveller B" }, cloud: false };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText(/Signed in as Synthetic Traveller B/).waitFor();
  check((await page.getByText("Contributing isn’t available yet").count()) === 0, "account change: the first account's state is not inherited");
  // signed out again
  state.session = { account: null, cloud: false };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Sign in to contribute" }).waitFor();
  check((await page.getByRole("button", { name: "Start contributing" }).count()) === 0, "sign-out: the contribute action is gone");
  await finish(ctx, "guest sign-in and return", { console: false });
}

/* ---------------------------------------------------------------- 9. reduced motion */
{
  const ctx = await open("open", { reduced: true });
  await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
  await settled(ctx.page);
  const moved = await ctx.page.evaluate(() => {
    const hero = document.querySelector("h1").parentElement;
    const cs = getComputedStyle(hero);
    return { transform: cs.transform, opacity: cs.opacity };
  });
  check(moved.transform === "none" || moved.transform === "matrix(1, 0, 0, 1, 0, 0)", `reduced motion: the hero does not move (${moved.transform})`);
  await finish(ctx, "reduced motion");
}

/* ---------------------------------------------------------------- 10. route-scoped CSP */
{
  const ctx = await open("open");
  const request = ctx.context.request;
  const fetchHeaders = async (p) => (await request.get(origin + p)).headers();
  const hr = await fetchHeaders("/r");
  const expected = requestCsp({});
  if (cspMode === "enforce") {
    check(hr["content-security-policy"]?.startsWith("default-src 'self'") && hr["content-security-policy"].includes("frame-src https://www.youtube-nocookie.com"), "csp: /r enforces the policy");
    check(!hr["content-security-policy-report-only"], "csp: no report-only header when enforcing");
  } else {
    check(hr["content-security-policy-report-only"] === expected, "csp: /r serves the policy report-only");
    check(!hr["content-security-policy"], "csp: nothing is enforced yet");
  }
  for (const p of ["/s", "/t", "/", "/teams"]) {
    const h = await fetchHeaders(p);
    check(!h["content-security-policy"] && !h["content-security-policy-report-only"], `csp: ${p} has no CSP (global CSP not introduced)`);
  }
  for (const p of ["/s", "/t"]) {
    const h = await fetchHeaders(p);
    check(h["referrer-policy"] === "no-referrer" && /noindex/.test(h["x-robots-tag"] ?? ""), `csp: ${p} keeps no-referrer and noindex`);
  }
  await finish(ctx, "csp headers");
  // a full pass of the open page produced no violations; enforcement is proven with a negative control
  const live = await open("open");
  await live.page.goto(`${origin}/r#r=${live.token}`);
  await settled(live.page);
  await live.page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await live.page.locator("iframe").waitFor();
  await live.page.waitForTimeout(500);
  const own = await live.problems.collect();
  check(own.length === 0, `csp: no violation on the open page, including after Play (${JSON.stringify(own)})`);
  const control = await live.page.evaluate(async () => {
    const seen = [];
    document.addEventListener("securitypolicyviolation", (e) => seen.push(e.effectiveDirective + ":" + e.disposition));
    const f = document.createElement("iframe");
    f.src = "https://example.invalid/blocked";
    document.body.appendChild(f);
    try {
      await fetch("https://example.invalid/x", { mode: "no-cors" });
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
    f.remove();
    window.__violations = [];
    return seen;
  });
  const want = cspMode === "enforce" ? "enforce" : "report";
  check(control.some((v) => v.startsWith("frame-src") && v.endsWith(want)) && control.some((v) => v.startsWith("connect-src") && v.endsWith(want)), `csp: negative control is ${want === "enforce" ? "blocked" : "reported"} (${control.join(",")})`);
  live.problems.violations.length = 0;
  live.log.external.length = 0;
  await finish(live, "csp live", { expected: [/ERR_BLOCKED_BY_CLIENT/, /Content Security Policy/i, /Refused to/i] });
}
check(violationsAll.length === 0, `csp: ${violationsAll.length} violation(s) across every scenario: ${JSON.stringify(violationsAll.slice(0, 5))}`);

await browser.close();
console.log(JSON.stringify({ engine, csp: cspMode, passed: results.passed, failed: results.failed.length }, null, 0));
if (results.failed.length) {
  console.log("FAILED:\n" + results.failed.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
