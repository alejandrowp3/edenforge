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
  catalogForms,
  checker,
  fixtures,
  install,
  openRequest,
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
// Independent parts, so a run can take them two at a time against one server: --part=matrix|content|account|documents|guests.
const part = flag("part", "all");
const runs = (name) => part === "all" || part === name;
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

async function open(name, { width = 1280, height = 900, theme = "light", reduced = false, touch = false, resolve, session } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    reducedMotion: reduced ? "reduce" : "no-preference",
    hasTouch: touch,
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
const policyNotices = [
  /Refused to load/i,
  /violates the following Content Security Policy/i,
  /\[Report Only\]/i,/Content-Security-Policy:/i, /Content Security Policy[\s\S]*report-only/i];
async function finish(ctx, label, { console: consoleOk = true, expected = [], failures = false } = {}) {
  violationsAll.push(...(await ctx.problems.collect()));
  // WebKit refuses a same-origin Next.js route prefetch (`?_rsc=`) that the harness's request interception has touched,
  // and reports it as a page error. It comes from the application's own pages (the start page, Teams), never from /r, so it
  // is a harness and engine artifact and is the only page error tolerated.
  const pageErrors = ctx.problems.pageErrors.filter((e) => !(engine === "webkit" && /Fetch API cannot load .*_rsc=.*access control checks/.test(e)));
  check(pageErrors.length === 0, `${label}: page errors ${pageErrors.join("|").slice(0, 200)}`);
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
for (const [name, expected] of runs("matrix") ? matrix : [])
  for (const width of widths)
    for (const theme of themes) {
      const label = `${name} ${width}px ${theme}`;
      const ctx = await open(name, { width, height: width < 700 ? 844 : 900, theme });
      await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
      await settled(ctx.page);
      check((await stateOf(ctx.page)) === expected, `${label}: state`);
      if (expected === "open") await ctx.page.locator("[data-form-id]").first().waitFor({ timeout: 20000 });
      await ctx.page.waitForTimeout(250);
      const problems = await ctx.page.evaluate(audit, width);
      check(problems.length === 0, `${label}: ${problems.join("; ")}`);
      if ([320, 390, 1280].includes(width) && (name === "open" || name === "long" || !["hidden", "badVideo", "none"].includes(name)))
        await ctx.page.screenshot({ path: path.join(shots, `${name}-${width}-${theme}.png`) });
      await finish(ctx, label);
    }
// the unavailable page, once per viewport and theme
for (const width of runs("matrix") ? widths : [])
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
if (runs("content")) {
  const ctx = await open("open");
  const { page, token, log } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  await page.waitForSelector("[data-form-id]");
  // Small portraits to tap: the full sentence of each one is its accessible name.
  const spoken = await page.locator("[data-form-id]").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label") ?? ""));
  check(spoken.length === 40 && spoken.every(Boolean), "open: every portrait says its name and what was shared");
  check(spoken.some((s) => /[^t] awakened|\. Awakened/.test(s)) && spoken.some((s) => /Not awakened/.test(s)), "open: awakening values are said");
  check(spoken.every((s) => /Points unknown/.test(s) && !/\d points/.test(s)), "open: undisclosed points stay unknown");
  const brief = await page.locator("main").evaluate((m) => m.textContent ?? "");
  check(brief.includes("No healer in the formation") && !brief.includes("Must clear under 25 turns"), "open: the first rules are in sight and the rest are one press away");
  await page.getByRole("button", { name: "Read more and all 3 rules" }).click();
  const text = await page.locator("main").evaluate((m) => m.textContent ?? "");
  const request = fixtures.open();
  check(text.includes("I keep losing at phase three."), "open: description");
  check(text.includes("No healer in the formation") && text.includes("Must clear under 25 turns"), "open: constraints");
  check(text.includes("Pick up to 6 to build them a team") && text.includes("No account needed."), "open: what to do, and that it takes no account");
  check((await page.getByRole("button", { name: /^Play video/ }).count()) === 2, "open: two video cards");
  check(await page.getByRole("button", { name: "Send team" }).isDisabled(), "open: there is nothing to send yet");
  check(log.guest.length === 0, "open: reading a request sends nothing about the visitor");
  // network before any consent
  const resolveCalls = log.resolves;
  check(resolveCalls.length === 1 && resolveCalls[0].method === "POST", "open: one resolve POST");
  check(!resolveCalls[0].url.includes(token) && !resolveCalls[0].url.includes("?"), "open: no capability in the resolve URL");
  check(JSON.stringify(resolveCalls[0].body) === JSON.stringify({ token, guests: true }), "open: the body is the token, and the question whether a team can be sent without an account");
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
if (runs("content")) {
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
  // the element exists before its request is issued
  for (let i = 0; i < 60 && log.youtube.length < 1; i++) await page.waitForTimeout(50);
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
if (runs("content")) {
  const ctx = await open("large");
  const { page, token } = ctx;
  await page.goto(`${origin}/r#r=${token}`);
  await settled(page);
  await page.waitForSelector("[data-form-id]");
  // Tab from the heading (focused on arrival) walks the content; Shift+Tab from it reaches the header.
  const stop = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const interactive = el?.matches("a[href],button,input,select,textarea");
      const name = (el?.getAttribute("aria-label") || el?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
      const style = el ? getComputedStyle(el) : null;
      // The search is framed by its label, which draws the focus for it.
      const frame = el?.closest("label.ef-field");
      const ring = Boolean(style && (style.outlineStyle !== "none" || style.boxShadow !== "none")) || Boolean(frame && getComputedStyle(frame).borderImageSource.includes("field-focus"));
      return { interactive: Boolean(interactive), name, ring, visible: el?.matches(":focus-visible") ?? false };
    });
  const forward = [];
  // Every character is a stop, so the walk covers the first of them and then goes on from "Show all".
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    forward.push(await stop());
  }
  await page.getByRole("button", { name: /^Show all / }).focus();
  await page.keyboard.press("Shift+Tab");
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    forward.push(await stop());
  }
  const names = forward.filter((s) => s.interactive).map((s) => s.name);
  const idx = (re) => names.findIndex((n) => re.test(n));
  // The characters come before the videos: search, element, the characters themselves, and then the rest.
  const play = idx(/^Play video/);
  const controls = [/^Read more/, /^Their 2 videos/, /^Search characters/, /^Fire/];
  check(controls.every((re, i) => idx(re) === i), `keyboard: the way to the characters is short (${names.join(" > ")})`);
  check(play > idx(/^Show all/) && idx(/^Show all/) > 0, `keyboard: the videos follow the characters (${names.join(" > ")})`);
  if (engine !== "webkit") check(idx(/Open on YouTube/) === play + 1, "keyboard: the external link follows Play");
  else results.notes.push("webkit: links are not Tab stops by default; link order not asserted");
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
  // a large collection starts with enough to pick from, and says how many there are
  const total = fixtures.large().snapshot.forms.length;
  const first = await page.locator("[data-form-id]").count();
  check(first === 48, `collection: 48 characters at first, got ${first}`);
  await page.getByRole("button", { name: `Show all ${total}` }).click();
  // the click returns before React has rendered the next step: wait for the count, never sleep
  const tilesNow = async (n) => {
    for (let i = 0; i < 240; i++) {
      if ((await page.locator("[data-form-id]").count()) === n) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  check(await tilesNow(total), `collection: all ${total} characters after one press`);
  check((await page.getByText("Unknown form").count()) >= 300, "collection: forms missing from the catalog render as unknown forms");
  await finish(ctx, "keyboard and large collection");
}

/* ---------------------------------------------------------------- 5. disclosure stays unknown */
if (runs("content")) {
  const ctx = await open("hidden");
  await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
  await settled(ctx.page);
  await ctx.page.waitForSelector("[data-form-id]");
  const spoken = await ctx.page.locator("[data-form-id]").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label") ?? ""));
  check(spoken.every((s) => /Awakening unknown/.test(s) && /Rarity unknown/.test(s) && /Points unknown/.test(s)), "hidden: all three stay unknown");
  const text = spoken.join(" ") + (await ctx.page.locator("main").evaluate((m) => m.textContent ?? ""));
  check(!/Awakened|Not awakened|★|\d+ points/.test(text.replace(/Awakening unknown|Rarity unknown|Points unknown/g, "")), "hidden: no value is invented for an undisclosed field, and no key explains badges that are not there");
  await finish(ctx, "hidden disclosure");
  const none = await open("none");
  await none.page.goto(`${origin}/r#r=${none.token}`);
  await settled(none.page);
  await none.page.waitForSelector("[data-form-id]");
  check((await none.page.getByText("They haven’t shared any characters, so choose from the whole game.").count()) === 1, "none: an empty collection is stated, and the whole game is on offer");
  await finish(none, "empty collection");
  const bad = await open("badVideo");
  await bad.page.goto(`${origin}/r#r=${bad.token}`);
  await settled(bad.page);
  check((await bad.page.getByText(/is unavailable: the reference is not valid/).count()) === 2, "videos: invalid references render an unavailable card, never a player");
  check((await bad.page.getByRole("button", { name: /^Play video/ }).count()) === 1, "videos: only the valid reference can play");
  await finish(bad, "invalid videos");
}

/* ---------------------------------------------------------------- 6. closed and expired carry nothing */
if (runs("content")) for (const name of ["closed", "expired"]) {
  const ctx = await open(name);
  await ctx.page.goto(`${origin}/r#r=${ctx.token}`);
  await settled(ctx.page);
  await ctx.page.waitForTimeout(800);
  const text = await ctx.page.locator("main").innerText();
  const fixture = fixtures[name]();
  check(text.includes(fixture.title), `${name}: the title is shown`);
  check(/isn’t accepting new proposals/.test(text) && /no longer shown/.test(text), `${name}: the state is explained`);
  check((await ctx.page.locator("img, iframe, video, canvas").count()) === 0, `${name}: no image, frame or media`);
  check((await ctx.page.getByRole("button", { name: /Play|Send|Next|Show/ }).count()) === 0, `${name}: no player, collection or contribution action`);
  check((await ctx.page.getByText(/Pick up to 6|Videos ·|Awakened/).count()) === 0, `${name}: no collection or video section`);
  const paths = ctx.log.requests.map((r) => new URL(r.url).pathname);
  check(!paths.some((p) => /characters|portraits|local-catalog/.test(p)), `${name}: no catalog or portrait was downloaded`);
  check(ctx.log.youtube.length === 0 && ctx.log.external.length === 0, `${name}: no video or external traffic`);
  const html = await ctx.page.content();
  check(!html.includes("Beat the Corrupted") && !html.includes("fixture-missing"), `${name}: no request-specific collection or video text in the document`);
  await finish(ctx, name);
}

/* ---------------------------------------------------------------- 7. unavailable parity, installation and transport */
if (runs("content")) {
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

/* ---------------------------------------------------------------- 8. sign-in, the way back, and its lifecycle */
if (runs("account")) {
  const account = (id) => ({
    account: { id, name: `Synthetic Traveller ${id}`, email: `${id}@example.test`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
    cloud: false,
  });
  const GUEST = { account: null, cloud: false };
  const marker = (page) => page.evaluate(() => sessionStorage.getItem("edenforge-request-return"));
  const welcome = (page) => page.evaluate(() => sessionStorage.getItem("edenforge-request-welcome"));
  const nonAuthWrites = (log) => log.apiWrites.filter((w) => !/\/api\/auth\//.test(w.path));

  /* 8a. the accepted happy path, and the first lifecycle rules around it */
  {
    const ctx = await open("open", { session: GUEST });
    const { page, token, state, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    check((await page.locator("main").innerText()).includes("I keep losing"), "guest: a guest can inspect an open request");
    check((await marker(page)) === null, "guest: nothing is remembered before the visitor acts");
    // a cancelled dialog leaves nothing behind
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    await page.getByRole("button", { name: "Continue with Google" }).waitFor();
    check((await marker(page)) === null, "cancelled dialog: opening the dialog writes no marker");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Continue with Google" }).waitFor({ state: "detached" });
    check((await marker(page)) === null, "cancelled dialog: closing it leaves no marker");
    check(new URL(page.url()).search === "" && page.url().endsWith(`#r=${token}`), "cancelled dialog: the address is unchanged");
    // choosing a provider is the point of no return: now, and only now, the way back is remembered
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    state.session = account("acct-a");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(`${origin}/r#r=${token}`, { timeout: 20000 });
    await settled(page);
    check(new URL(page.url()).search === "", "return: no query string carries the capability or the callback state");
    check(!log.requests.some((r) => r.url.includes(token)), "return: the capability appears in no request URL");
    await page.getByText("Welcome back").waitFor();
    check(/nothing has been sent/.test(await page.locator("main").innerText()), "return: the visitor is told nothing was sent");
    check(await page.getByRole("button", { name: "Next", exact: true }).isVisible(), "return: contributing needs an explicit action");
    check(nonAuthWrites(log).length === 0, `return: nothing was written after signing in (${JSON.stringify(nonAuthWrites(log))})`);
    check(log.resolves.every((r) => JSON.stringify(r.body) === JSON.stringify({ token, guests: true })), "return: every resolve call carries only the token");
    // one-time consumption: the marker and the welcome note are gone, and a reload says nothing more
    check((await marker(page)) === null && (await welcome(page)) === null, "return: the marker and the note are consumed");
    await page.reload();
    await settled(page);
    await page.getByRole("button", { name: "Next", exact: true }).waitFor();
    check((await page.getByText("Welcome back").count()) === 0, "return: a reload does not welcome the visitor back again");
    // explicit start: the P7 builder opens and nothing is sent
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
    check(nonAuthWrites(log).length === 0, "return: starting sends nothing");
    // another account: the notice belongs to the first one
    state.session = account("acct-b");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText(/Signed in as Synthetic Traveller acct-b/).waitFor();
    check((await page.locator("[aria-label='Formation']").count()) === 0, "account change: the first account's state is not inherited");
    state.session = account("acct-a");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText(/Signed in as Synthetic Traveller acct-a/).waitFor();
    check((await page.locator("[aria-label='Formation']").count()) === 0, "account change: A→B→A does not bring the builder back");
    state.session = GUEST;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "Or sign in to add videos" }).waitFor();
    check((await page.getByRole("button", { name: "Next", exact: true }).count()) === 0, "sign-out: the contribute action is gone");
    await finish(ctx, "sign-in and return", { console: false, failures: true });
  }

  /* 8b. a failed attempt, an explicit retry */
  {
    const ctx = await open("open", { session: GUEST });
    const { page, token, state } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    state.signInReturnsTo = `${origin}/?auth=error`;
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(/\/\?auth=error/, { timeout: 20000 });
    await page.getByText(/Sign-in couldn’t complete/).waitFor();
    check((await marker(page)) === null, "failed attempt: the page that reports it retires the marker");
    // the visitor decides to try again from the request itself
    state.signInReturnsTo = `${origin}/?auth=complete`;
    state.session = account("acct-a");
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    await page.getByRole("button", { name: "Next", exact: true }).waitFor();
    check((await page.getByText("Welcome back").count()) === 0, "failed attempt: a signed-in visit on its own is not a return");
    await finish(ctx, "failed attempt", { console: false, failures: true });
  }
  {
    // the retry itself: fail, then choose a provider again and come back
    const ctx = await open("open", { session: GUEST });
    const { page, token, state } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    state.signInReturnsTo = `${origin}/?auth=error`;
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(/\/\?auth=error/, { timeout: 20000 });
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    state.signInReturnsTo = `${origin}/?auth=complete`;
    state.session = account("acct-a");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(`${origin}/r#r=${token}`, { timeout: 20000 });
    await settled(page);
    await page.getByText("Welcome back").waitFor();
    check(true, "retry: an explicit second attempt returns to the request");
    await finish(ctx, "retry", { console: false, failures: true });
  }

  /* 8c. an abandoned attempt never reopens a request on a later, unrelated sign-in */
  {
    const ctx = await open("open", { session: GUEST });
    const { page, token, state } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    // the visitor chose a provider, then left for somewhere else instead of finishing
    state.signInReturnsTo = `${origin}/s`;
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(`${origin}/s`, { timeout: 20000 });
    await page.waitForTimeout(600);
    check((await marker(page)) === null, "abandoned: the next page load retires the marker");
    state.session = account("acct-a");
    await page.goto(`${origin}/?auth=complete`);
    await page.waitForTimeout(1500);
    check(new URL(page.url()).pathname === "/", `abandoned: a later unrelated sign-in stays on the start page (${page.url()})`);
    check((await welcome(page)) === null, "abandoned: and leaves no welcome note");
    await finish(ctx, "abandoned", { console: false, failures: true });
  }

  /* 8d. an expired marker, and one that does not validate */
  for (const [label, value] of [
    ["expired", (t) => JSON.stringify({ token: t, at: Date.now() - 31 * 60_000 })],
    ["tampered", () => JSON.stringify({ token: "../../evil", at: Date.now() })],
    ["not json", () => "{"],
  ]) {
    const ctx = await open("open", { session: account("acct-a") });
    const { page, token } = ctx;
    await page.goto(`${origin}/s`);
    await page.evaluate((v) => sessionStorage.setItem("edenforge-request-return", v), value(token));
    await page.goto(`${origin}/?auth=complete`);
    await page.waitForTimeout(1500);
    check(new URL(page.url()).pathname === "/", `${label} marker: sign-in stays on the start page (${page.url()})`);
    let consumed = false;
    for (let i = 0; i < 100 && !consumed; i++) {
      consumed = (await marker(page)) === null;
      if (!consumed) await page.waitForTimeout(50);
    }
    check(consumed, `${label} marker: it is consumed`);
    await finish(ctx, `${label} marker`, { console: false, failures: true });
  }

  /* 8e. storage that throws or is unavailable */
  {
    const ctx = await open("open", { session: GUEST });
    const { page, token, state } = ctx;
    await page.addInitScript(() => {
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.goto(`${origin}/r#r=${token}`);
    await settled(page);
    check((await stateOf(page)) === "open", "storage blocked: the request still opens");
    await page.getByRole("button", { name: "Or sign in to add videos" }).click();
    await page.getByRole("button", { name: "Continue with Google" }).waitFor();
    await page.getByText(/won’t let EdenForge remember this page/).waitFor();
    check(true, "storage blocked: the visitor is told before leaving");
    state.signInReturnsTo = `${origin}/?auth=complete`;
    state.session = account("acct-a");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/(\?.*)?$/, { timeout: 20000 });
    await page.waitForTimeout(1200);
    check(new URL(page.url()).pathname === "/", "storage blocked: the sign-in returns to the start page, not to a guess");
    await finish(ctx, "storage blocked", { console: false, failures: true });
    // and a partially working store: reads fine, writes throw
    const half = await open("open", { session: GUEST });
    await half.page.addInitScript(() => {
      Storage.prototype.setItem = function () {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      };
    });
    await half.page.goto(`${origin}/r#r=${half.token}`);
    await settled(half.page);
    await half.page.getByRole("button", { name: "Or sign in to add videos" }).click();
    await half.page.getByText(/won’t let EdenForge remember this page/).waitFor();
    check(true, "storage read-only: the same notice");
    await finish(half, "storage read-only", { console: false, failures: true });
  }

  /* 8f. the existing Team Sharing and Copy markers keep their behavior */
  {
    const teamToken = tokenFor("team-share");
    const seed = (page, entries) =>
      page.evaluate((e) => Object.entries(e).forEach(([k, v]) => sessionStorage.setItem(k, v)), entries);
    // copy marker alone: back to the shared team, as before
    let ctx = await open("open", { session: account("acct-a") });
    await ctx.page.goto(`${origin}/s`);
    await seed(ctx.page, { "edenforge-team-copy-return": JSON.stringify({ token: teamToken, at: Date.now() }) });
    await ctx.page.goto(`${origin}/?auth=complete`);
    await ctx.page.waitForURL((u) => u.pathname === "/t" && u.hash === `#s=${teamToken}`, { timeout: 20000 });
    check(true, "team sharing: a copy return still goes back to the shared team");
    await finish(ctx, "copy marker", { console: false, failures: true });
    // share marker alone: back to the teams
    ctx = await open("open", { session: account("acct-a") });
    await ctx.page.goto(`${origin}/s`);
    await seed(ctx.page, { "edenforge-team-share-return": JSON.stringify({ libraryId: "device", teamId: "t1", revision: 1, at: Date.now() }) });
    await ctx.page.goto(`${origin}/?auth=complete`);
    await ctx.page.waitForURL((u) => u.pathname === "/teams", { timeout: 20000 });
    check(true, "team sharing: a share return still goes back to the teams");
    await finish(ctx, "share marker", { console: false, failures: true });
    // an expired request marker does not shadow a live copy marker
    ctx = await open("open", { session: account("acct-a") });
    await ctx.page.goto(`${origin}/s`);
    await seed(ctx.page, {
      "edenforge-request-return": JSON.stringify({ token: tokenFor("open"), at: Date.now() - 40 * 60_000 }),
      "edenforge-team-copy-return": JSON.stringify({ token: teamToken, at: Date.now() }),
    });
    await ctx.page.goto(`${origin}/?auth=complete`);
    await ctx.page.waitForURL((u) => u.pathname === "/t" && u.hash === `#s=${teamToken}`, { timeout: 20000 });
    check(true, "team sharing: an expired request marker does not shadow the copy return");
    await finish(ctx, "expired shadow", { console: false, failures: true });
    // a live request marker is the freshest intent: it wins over a stale copy marker
    ctx = await open("open", { session: account("acct-a") });
    await ctx.page.goto(`${origin}/s`);
    await seed(ctx.page, {
      "edenforge-request-return": JSON.stringify({ token: tokenFor("open"), at: Date.now() }),
      "edenforge-team-copy-return": JSON.stringify({ token: teamToken, at: Date.now() - 20 * 60_000 }),
    });
    await ctx.page.goto(`${origin}/?auth=complete`);
    await ctx.page.waitForURL(`${origin}/r#r=${tokenFor("open")}`, { timeout: 20000 });
    check(true, "request return: a live marker wins over a stale copy marker");
    await finish(ctx, "request wins", { console: false, failures: true });
    // loading a page that is not the return retires only the request marker, not Team Sharing's
    ctx = await open("open", { session: GUEST });
    await ctx.page.goto(`${origin}/s`);
    await seed(ctx.page, {
      "edenforge-request-return": JSON.stringify({ token: tokenFor("open"), at: Date.now() }),
      "edenforge-team-copy-return": JSON.stringify({ token: teamToken, at: Date.now() }),
      "edenforge-team-share-return": JSON.stringify({ libraryId: "device", teamId: "t1", revision: 1, at: Date.now() }),
    });
    await ctx.page.goto(`${origin}/teams`);
    await ctx.page.waitForTimeout(800);
    const left = await ctx.page.evaluate(() => ({
      request: sessionStorage.getItem("edenforge-request-return"),
      copy: sessionStorage.getItem("edenforge-team-copy-return") !== null,
      share: sessionStorage.getItem("edenforge-team-share-return") !== null,
    }));
    check(left.request === null && left.copy && left.share, `page load: only the request marker is retired (${JSON.stringify(left)})`);
    await finish(ctx, "markers coexist", { console: false, failures: true });
  }
}

/* ---------------------------------------------------------------- 9. reduced motion */
if (runs("content")) {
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

/* ---------------------------------------------------------------- 10. the document CSP (route-scoped until P10-A) */
if (runs("documents")) {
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
  // P10-A: players also render inside /requests, and a policy belongs to the document, so every document carries it.
  const served = cspMode === "enforce" ? "content-security-policy" : "content-security-policy-report-only";
  for (const p of ["/s", "/t", "/", "/teams", "/requests"]) {
    const h = await fetchHeaders(p);
    check(h[served] === hr[served] && !h[cspMode === "enforce" ? "content-security-policy-report-only" : "content-security-policy"], `csp: ${p} carries the same document policy`);
  }
  const api = await request.post(origin + "/api/strategy-requests/resolve", { data: {} });
  check(!api.headers()["content-security-policy"] && !api.headers()["content-security-policy-report-only"], "csp: an API response is not a document and has no policy");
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
/* ---------------------------------------------------------------- 11. document boundaries under the document policy */
if (runs("documents")) {
  const header = cspMode === "enforce" ? "content-security-policy" : "content-security-policy-report-only";
  const disposition = cspMode === "enforce" ? "enforce" : "report";
  // a foreign frame is what the policy exists to refuse; the event says whether a policy is in force in THIS document
  const foreign = (page) =>
    page.evaluate(async () => {
      const seen = [];
      const listener = (e) => seen.push(e.effectiveDirective + ":" + e.disposition);
      document.addEventListener("securitypolicyviolation", listener);
      const f = document.createElement("iframe");
      f.src = "https://example.invalid/blocked";
      document.body.appendChild(f);
      await new Promise((r) => setTimeout(r, 400));
      f.remove();
      document.removeEventListener("securitypolicyviolation", listener);
      window.__violations = [];
      return seen;
    });
  const hasPolicy = async (page) => (await foreign(page)).some((v) => v.startsWith("frame-src") && v.endsWith(disposition));
  const GUEST = { account: null, cloud: false };

  const ctx = await open("open", { session: GUEST });
  const { page, token, state } = ctx;
  const doc = (url) => (r) => r.request().resourceType() === "document" && new URL(r.url()).pathname === url;

  // A normal EdenForge document entering /r by a full navigation receives the /r policy.
  await page.goto(`${origin}/`);
  await page.waitForLoadState("load");
  check(await hasPolicy(page), "boundary: the start page carries the document policy (P10-A)");
  await page.evaluate(() => (window.__doc = "start"));
  const [entered] = await Promise.all([
    page.waitForResponse(doc("/r")),
    page.evaluate((u) => location.assign(u), `${origin}/r#r=${token}`),
  ]);
  check(entered.headers()[header] === requestCsp({}) || (cspMode === "enforce" && /frame-src https:\/\/www\.youtube-nocookie\.com/.test(entered.headers()[header] ?? "")), "boundary: entering /r by a full navigation is served with its policy");
  await settled(page);
  check((await page.evaluate(() => window.__doc)) === undefined, "boundary: it is a new document, not a client transition");
  check(await hasPolicy(page), "boundary: and that document enforces the /r policy");

  // Leaving /r through the page's own links is a full navigation too, so the policy does not follow the visitor.
  await page.evaluate(() => (window.__doc = "request"));
  await page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await page.locator("iframe").waitFor();
  const [left] = await Promise.all([page.waitForResponse(doc("/")), page.getByRole("link", { name: "Open EdenForge" }).click()]);
  await page.waitForURL(`${origin}/`);
  check(!!left.headers()[header], "boundary: the page it leads to is served with the same document policy");
  check((await page.evaluate(() => window.__doc)) === undefined, "boundary: leaving /r is a new document");
  check(await hasPolicy(page), "boundary: another route keeps the policy");
  check((await page.locator("iframe").count()) === 0, "boundary: no player survives leaving");

  // Back returns to /r as a document that carries its policy and does not resume playback.
  await page.goBack();
  await settled(page);
  check(await hasPolicy(page), "boundary: Back to /r has the /r policy");
  check((await page.locator("iframe").count()) === 0, "boundary: Back does not resume playback");
  check((await page.getByRole("button", { name: /^Play video from 1:15/ }).count()) === 1, "boundary: Back asks for Play again");
  // Forward and Back once more
  await page.goForward();
  await page.waitForURL(`${origin}/`);
  check(await hasPolicy(page), "boundary: Forward to the start page has the policy");
  await page.goBack();
  await settled(page);
  check(await hasPolicy(page), "boundary: Back again has the /r policy");

  // A hash-only change stays in the same document, and so under the same policy.
  await page.evaluate(() => (window.__doc = "same"));
  const other = tokenFor("boundary-other");
  state.resolve[other] = () => ({ body: { ...fixtures.open(), title: "Another request" } });
  await page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await page.locator("iframe").waitFor();
  await page.evaluate((t) => (location.hash = "#r=" + t), other);
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Another request");
  check((await page.evaluate(() => window.__doc)) === "same", "boundary: a hash-only change keeps the document");
  check(await hasPolicy(page), "boundary: and its policy");
  check((await page.locator("iframe").count()) === 0, "boundary: a hash-only change removes a playing player");

  // A client-side transition keeps the policy of the document it started in. Every document has the same one, so a
  // player reached by a transition (into /r, or into a reader in /requests) is under it (P10-A).
  await page.goto(`${origin}/s`);
  await page.waitForLoadState("load");
  const clientEntered = engine === "webkit" ? "skipped" : await page.evaluate((t) => {
    const router = window.next?.router;
    if (!router) return "no-router";
    router.push("/r#r=" + t);
    return "pushed";
  }, token);
  if (clientEntered === "pushed" && engine !== "webkit") {
    // An illustration of the premise, not a requirement of the page: an engine whose router does not complete the
    // transition in time simply does not illustrate it (the source guard is what enforces the rule).
    const arrived = await page
      .waitForFunction(() => location.pathname === "/r", undefined, { timeout: 15000 })
      .then(() => true, () => false);
    if (arrived) {
      await page.waitForTimeout(500);
      check(await hasPolicy(page), "premise: a client-side transition into /r keeps the document policy");
    } else results.notes.push("premise: the client-side transition did not complete in this engine; not illustrated");
  } else results.notes.push("premise: window.next.router is not exposed by this build; the source guard covers it");
  ctx.log.external.length = 0; // the foreign-frame probes are deliberate
  await finish(ctx, "document boundaries");

  // bfcache: a page restored from the back/forward cache must not show or resume a player (Chromium only; the
  // default automation flags disable the cache, so it is enabled for this one browser).
  if (engine === "chromium") {
    const bf = await browserType.launch({
      headless: true,
      ignoreDefaultArgs: ["--disable-back-forward-cache"],
      args: ["--enable-features=BackForwardCache"],
    });
    const context = await bf.newContext({ viewport: { width: 1280, height: 900 } });
    const installed = await install(context, origin, { resolve: { [token]: () => ({ body: fixtures.open() }) }, session: GUEST });
    const p = await context.newPage();
    await p.goto(`${origin}/r#r=${token}`);
    await settled(p);
    await p.evaluate(() => (window.__doc = "cached"));
    await p.getByRole("button", { name: /^Play video from 1:15/ }).click();
    await p.locator("iframe").waitFor();
    await p.evaluate(() => {
      window.__events = [];
      addEventListener("pageshow", (e) => window.__events.push("pageshow:" + e.persisted));
    });
    await p.getByRole("link", { name: "Open EdenForge" }).click();
    await p.waitForURL(`${origin}/`);
    await p.goBack();
    await settled(p);
    const restored = await p.evaluate(() => window.__doc === "cached");
    check((await p.locator("iframe").count()) === 0, `bfcache: no player after Back (${restored ? "restored from the cache" : "reloaded"})`);
    check((await p.getByRole("button", { name: /^Play video from 1:15/ }).count()) === 1, "bfcache: Play is required again");
    results.notes.push(`bfcache: Back ${restored ? "was" : "was not"} served from the back/forward cache in this run`);
    check(installed.log.youtube.length >= 1 && installed.log.external.length === 0, "bfcache: no traffic beyond the one explicit Play");
    await context.close();
    await bf.close();
  }
}

/* ---------------------------------------------------------------- 12. a team without an account */
if (runs("guests")) {
  /** The same request on every visit, as a real link gives: what this browser keeps is kept by request. */
  const openSame = (options = {}) => {
    const body = fixtures.open();
    return open("open", { ...options, resolve: { [tokenFor("open")]: () => ({ body }) } });
  };
  const tile = (page, i) => page.locator("[data-form-id]").nth(i);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const sentNote = (page) => page.getByRole("heading", { name: "Team sent. Thank you!" });
  const commands = (log) => log.guest.filter((g) => g.body.command).map((g) => g.body.command.operation);
  const said = (page, text) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
  const inTeam = (page) => page.locator("[data-form-id][aria-pressed=true]").count();
  const audited = async (page, width, label) => {
    const problems = await page.evaluate(audit, width);
    check(problems.length === 0, `${label}: ${problems.join("; ")}`);
  };

  /* 12a. the whole way on a phone: pick, say why, send, come back, change, take back */
  for (const theme of themes) {
    const width = theme === "light" ? 390 : 320;
    const label = `guest ${width}px ${theme}`;
    const ctx = await openSame({ width, height: 844, theme });
    const { page, token, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    check(await button(page, "Next").isDisabled(), `${label}: Next waits for the first character`);
    for (const i of [0, 3, 4]) await tile(page, i).click();
    check((await inTeam(page)) === 3 && /In your team, Front 3\./.test(await tile(page, 4).getAttribute("aria-label")), `${label}: a tap puts them in the next free position (${await tile(page, 4).getAttribute("aria-label")})`);
    await tile(page, 3).click();
    check((await inTeam(page)) === 2, `${label}: a second tap takes them out`);
    check(log.guest.length === 0, `${label}: picking sends nothing`);
    await audited(page, width, `${label}: picking`);
    await tile(page, 24).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 400));
    const search = page.getByLabel("Search characters");
    const reach = await search.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    check(reach >= 0 && reach < 30, `${label}: the search stays in reach down the list (${reach})`);
    await search.fill("no such character");
    check(await page.getByText("Nobody matches.").first().isVisible(), `${label}: and says when nobody is found`);
    await search.fill("");
    await button(page, "Next").click();
    check(await page.evaluate(() => document.activeElement?.textContent === "Your team for them"), `${label}: focus moves to the send screen`);
    await page.getByText(/You’ll appear as Guest [0-9A-F]{4}/).waitFor();
    const note = page.getByLabel(/Why this team/);
    await note.fill("Watch https://example.test/video first");
    check(await button(page, "Send team").isDisabled() && (await page.getByText(/Guests can’t send links/).count()) === 1, `${label}: a link is refused before it is sent`);
    await note.fill("Two healers keep everyone standing.");
    await audited(page, width, `${label}: sending`);
    await page.screenshot({ path: path.join(shots, `guest-send-${width}-${theme}.png`) });
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    check(await page.evaluate(() => document.activeElement?.textContent === "Team sent. Thank you!"), `${label}: focus moves to the answer`);
    await audited(page, width, `${label}: sent`);
    await page.screenshot({ path: path.join(shots, `guest-sent-${width}-${theme}.png`) });
    const [submit] = commands(log);
    const secret = log.guest.at(-1).body.secret;
    check(submit.kind === "submit" && submit.token === token && /^Guest [0-9A-F]{4}$/.test(submit.alias), `${label}: one submit, under the name that was shown`);
    const envelope = JSON.stringify(submit.content);
    check(envelope.includes("Two healers") && !/https?:/.test(envelope) && !envelope.includes(secret), `${label}: the team and its explanation, and nothing else`);
    check(log.guest.every((g) => g.referer === null) && log.requests.every((r) => !r.url.includes(secret) && !r.url.includes(token)), `${label}: neither the link nor the key is in an address or a Referer`);
    check(log.apiWrites.every((w) => /\/api\/(strategy-requests\/guest|usage)/.test(w.path)), `${label}: nothing else was written (${JSON.stringify(log.apiWrites)})`);
    // a new visit from the same browser finds it again
    await page.reload();
    await sentNote(page).waitFor();
    await button(page, "Change my team").click();
    await button(page, "Save changes").waitFor();
    check((await note.inputValue()) === "Two healers keep everyone standing.", `${label}: changing starts from what they have`);
    await page.locator('[data-seat="5"]:visible').click();
    await said(page, "Reserve 2: pick who goes there.");
    check(await page.evaluate(() => document.activeElement?.id === "pick"), `${label}: an empty position leads to the characters`);
    await page.waitForTimeout(450); // a tap right after the screen changed is the second half of the first one
    await tile(page, 6).click();
    check(!/: empty/.test(await page.locator('[data-seat="5"]:visible').getAttribute("aria-label")), `${label}: and the next one goes there`);
    await button(page, "Next").click();
    await button(page, "Save changes").click();
    await sentNote(page).waitFor();
    const changed = commands(log).at(-1);
    check(changed.kind === "revise" && changed.expectedRevision === 1 && changed.proposalId === submit.proposalId, `${label}: a change replaces the same team`);
    await button(page, "Change my team").click();
    await button(page, "Leave it as it was").click();
    await sentNote(page).waitFor();
    check(commands(log).length === 2, `${label}: leaving it as it was sends nothing`);
    await button(page, "Take it back").click();
    await sentNote(page).waitFor({ state: "detached" });
    check(commands(log).at(-1).kind === "withdraw" && (await inTeam(page)) === 3, `${label}: taken back, with the characters still picked`);
    await button(page, "Next").click();
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    check(commands(log).at(-1).kind === "submit" && commands(log).at(-1).proposalId !== submit.proposalId, `${label}: and it can be sent again`);
    await finish(ctx, label);
  }

  /* 12b. a computer: characters and team side by side, a full team, and whoever is already there in another style */
  {
    const ctx = await openSame();
    const { page, token } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    // one form per character, so none of the six replaces another
    const distinct = await page.locator("[data-form-id]").evaluateAll((all) => {
      const seen = new Set();
      return all.flatMap((e, i) => {
        const name = e.getAttribute("aria-label").split(",")[0];
        return seen.has(name) ? [] : (seen.add(name), [i]);
      });
    });
    for (const i of distinct.slice(0, 6)) await tile(page, i).click();
    await said(page, /^6 of 6 · .* added$/);
    await tile(page, distinct[6]).click();
    await said(page, "6 of 6 · Tap who to replace first");
    check((await inTeam(page)) === 6, "computer: a seventh character changes nothing");
    // a position is pressed to move, replace or take out who is there
    const seat = (n) => page.locator(`[data-seat="${n}"]:visible`);
    const who = async () => (await Promise.all([0, 1, 2, 3, 4, 5].map((n) => seat(n).getAttribute("aria-label")))).map((l) => l.split(": ")[1]);
    const before = await who();
    const top = () => seat(0).evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const still = await top();
    await seat(0).click();
    check((await seat(0).getAttribute("aria-pressed")) === "true" && (await top()) === still, "computer: holding someone moves nothing");
    await seat(4).click();
    let now = await who();
    check(now[0] === before[4] && now[4] === before[0] && (await inTeam(page)) === 6, "computer: two positions trade their characters");
    await said(page, /^6 of 6 · .* and .* swapped$/);
    await seat(4).click();
    await tile(page, distinct[4]).click();
    check(JSON.stringify(await who()) === JSON.stringify(before), "computer: pressing the other one in the list trades them too");
    await seat(2).click();
    await tile(page, distinct[6]).click();
    now = await who();
    check(now[2] !== before[2] && now.filter((n, i) => n === before[i]).length === 5, "computer: someone else takes the place of who is held");
    await seat(2).click();
    await seat(2).click();
    check((await seat(2).getAttribute("aria-pressed")) === "false" && (await inTeam(page)) === 6, "computer: pressing again lets go");
    await seat(1).click();
    await button(page, "Take out").click();
    check((await inTeam(page)) === 5 && (await seat(1).getAttribute("aria-label")).endsWith(": empty"), "computer: and they can be taken out");
    check(await button(page, "Send team").isEnabled(), "computer: five are enough to send");
    for (const height of [900, 650]) {
      await page.setViewportSize({ width: 1280, height });
      const at = await button(page, "Send team").evaluate((el) => {
        const panel = el.closest("aside").getBoundingClientRect();
        const block = el.parentElement.getBoundingClientRect();
        const note = el.closest("aside").querySelector("textarea").getBoundingClientRect();
        return { below: Math.round(panel.bottom - block.bottom), clear: Math.round(block.top - note.bottom), shown: el.getBoundingClientRect().bottom <= innerHeight };
      });
      check(at.shown && at.below <= 1 && (height < 900 || at.clear > 0), `computer: Send is always in view, and covers the note only on a low screen (${height}: ${JSON.stringify(at)})`);
    }
    // on a low screen the note comes out from under it, by keyboard and by mouse
    const note = page.getByLabel(/Why this team/);
    const over = () => note.evaluate((el) => (el === document.activeElement ? Math.round(el.closest("aside").querySelector("[data-send]").getBoundingClientRect().top - el.getBoundingClientRect().bottom) : null));
    await seat(5).focus();
    await page.keyboard.press("Tab");
    check((await over()) >= 0, `computer: the note is in view when Tab reaches it (${await over()})`);
    await page.locator("aside").evaluate((el) => (document.activeElement.blur(), (el.scrollTop = 0)));
    await note.click({ position: { x: 20, y: 6 } });
    check((await over()) >= 0, `computer: and when it is clicked (${await over()})`);
    await page.setViewportSize({ width: 1280, height: 900 });
    // keyboard only
    await tile(page, distinct[1]).focus();
    await page.keyboard.press("Enter");
    check((await inTeam(page)) === 6, "computer: Enter picks too");
    // a reload keeps what was picked, and nobody has been told
    await page.reload();
    await tile(page, 0).waitFor();
    await page.locator("[data-form-id][aria-pressed=true]").first().waitFor();
    check((await inTeam(page)) === 6 && ctx.log.guest.length === 0, "computer: the picks are kept on this device only");
    // taking people out one after another with the keyboard
    for (const n of [0, 5]) {
      await seat(n).focus();
      await page.keyboard.press("Enter");
      await button(page, "Take out").focus();
      await page.keyboard.press("Enter");
      const at = await page.evaluate(() => document.activeElement?.getAttribute("data-seat"));
      check((await inTeam(page)) === (n ? 4 : 5) && at === String(n), `computer: the keyboard goes on from the place they leave (${at})`);
    }
    // the search is done once someone is found by name, and the keyboard goes back to it for the next one
    const search = page.getByLabel("Search characters");
    await search.fill((await tile(page, distinct[7]).getAttribute("aria-label")).split(",")[0]);
    await page.locator("[data-form-id][aria-pressed=false]").first().click();
    check((await search.inputValue()) === "" && (await search.evaluate((el) => el === document.activeElement)) && (await inTeam(page)) === 5, "computer: the search empties for the next one");
    // one press filters by element, another shows everyone again; the search stays in reach
    const all = await page.locator("[data-form-id]").count();
    const elements = page.getByRole("toolbar", { name: "Filter by element" }).getByRole("button");
    const fire = elements.first();
    await fire.focus();
    await page.keyboard.press("ArrowRight");
    check(await elements.nth(1).evaluate((el) => el === document.activeElement && el.tabIndex === 0) && (await fire.evaluate((el) => el.tabIndex)) === -1, "computer: arrows move among the elements, one stop for Tab");
    await fire.click();
    check((await fire.getAttribute("aria-pressed")) === "true" && (await page.locator("[data-form-id]").count()) < all, "computer: an element narrows the characters");
    await fire.click();
    check((await page.locator("[data-form-id]").count()) === all, "computer: and shows everyone again");
    await finish(ctx, "guest computer");
  }

  /* 12c. every refusal says why and keeps the team; a lost answer is looked up, not guessed */
  {
    const ctx = await openSame();
    const { page, token, state, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    await tile(page, 0).click();
    for (const [code, status, copy, signIn] of [
      ["guests-full", 409, null, true],
      ["guests-paused", 429, /can’t take more teams without an account today/, true],
      ["guests-not-accepted", 403, null, true],
      ["guest-check-failed", 403, null, true],
      ["not-accepting", 403, /isn’t accepting teams from you right now/, false],
      ["rate-limited", 429, null, false],
      ["request-closed", 409, /This request closed/, false],
    ]) {
      state.guestRefusal = { status, body: { error: code } };
      await button(page, "Send team").click();
      const notice = page.getByRole("alert").filter({ hasText: copy ?? /\S/ }).first();
      await notice.waitFor();
      const text = await notice.innerText();
      check(!text.includes(code) && text.length > 25, `refused (${code}): it says why in words (${text.replace(/\s+/g, " ")})`);
      check(((await notice.getByRole("button", { name: "Sign in" }).count()) === 1) === signIn, `refused (${code}): signing in is offered only where it helps`);
      check((await inTeam(page)) === 1, `refused (${code}): the team is still here`);
    }
    state.guestRefusal = "abort";
    await button(page, "Send team").click();
    await page.getByText(/Your team wasn’t sent. Try again/).waitFor();
    check(state.guestTeams.size === 0, "no answer: the page looked and says it was not sent");
    const before = commands(log).length;
    state.guestRefusal = "lost";
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    check(state.guestTeams.size === 1 && commands(log).length === before + 1, "lost answer: the team is found, not sent twice");
    await finish(ctx, "guest refusals", { expected: [/status of (403|409|429)/, /Failed to load resource/], failures: true });
  }

  /* 12d. a request that takes teams only from accounts */
  {
    const label = "accounts only";
    const t = tokenFor(label);
    const ctx = await open("open", { resolve: { [t]: () => ({ body: openRequest("open", { acceptsGuests: false }) }) } });
    const { page, log } = ctx;
    await page.goto(`${origin}/r#r=${t}`);
    await tile(page, 0).waitFor();
    await tile(page, 0).click();
    check(await button(page, "Sign in to send").isVisible(), `${label}: the way to send is to sign in`);
    check((await button(page, "Send team").count()) === 0 && (await page.getByText(/No account needed/).count()) === 0, `${label}: nothing promises otherwise`);
    check(log.guest.length === 0, `${label}: no guest call is made`);
    await finish(ctx, label);
  }

  /* 12e. the characters picked before signing in are there afterwards, in the full builder */
  {
    const session = { account: null, cloud: false };
    const ctx = await openSame({ session });
    const { page, token, state, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    for (const i of [0, 3]) await tile(page, i).click();
    const picked = await page.locator("[data-form-id][aria-pressed=true]").evaluateAll((all) => all.map((e) => e.getAttribute("data-form-id")).sort());
    const names = await page.locator("[data-form-id][aria-pressed=true]").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label").split(",")[0]));
    await button(page, "Or sign in to add videos").click();
    state.session = {
      account: { id: "acct-a", name: "Synthetic Traveller", email: "a@example.test", expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
      cloud: false,
    };
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.getByText("Welcome back").waitFor({ timeout: 20000 });
    await page.getByText(/Your team is still here/).waitFor();
    const kept = await page.locator("[data-form-id][aria-pressed=true]").evaluateAll((all) => all.map((e) => e.getAttribute("data-form-id")).sort());
    check(JSON.stringify(kept) === JSON.stringify(picked), `signing in: the same characters are picked (${kept})`);
    await button(page, "Next").click();
    await page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
    const formation = await page.locator("[aria-label='Formation']").first().evaluate((el) => el.innerHTML);
    check(names.length === 2 && names.every((name) => formation.includes(name)), `signing in: the full builder starts from them (${names})`);
    check(log.guest.length === 0, "signing in: an account never sends as a guest");
    await finish(ctx, "picks through sign-in", { console: false, failures: true });
  }

  /* 12f. two tabs are one guest: neither replaces what the other sent before saying so */
  {
    const ctx = await openSame();
    const { page: one, token, state, log } = ctx;
    const two = await ctx.context.newPage();
    for (const page of [one, two]) {
      await page.goto(`${origin}/r#r=${token}`);
      await tile(page, 0).waitFor();
    }
    const told = (page) => page.getByRole("alert").filter({ hasText: "You already sent them a team from this browser" }).waitFor();
    const held = () => [...state.guestTeams.values()].map((team) => [team.revision, team.content.team.slots.filter((slot) => slot.assignment).length]);
    await tile(one, 0).click();
    await button(one, "Send team").click();
    await sentNote(one).waitFor();
    for (const i of [3, 4]) await tile(two, i).click();
    await button(two, "Send team").click();
    await told(two);
    check(commands(log).length === 1 && (await inTeam(two)) === 2, "two tabs: the second one is told first, and keeps its picks");
    await button(two, "Save changes").click();
    await sentNote(two).waitFor();
    check(JSON.stringify(held()) === "[[2,2]]", `two tabs: then it replaces the same team (${JSON.stringify(held())})`);
    await button(one, "Change my team").click();
    for (const i of [5, 6]) await tile(one, i).click();
    await button(one, "Save changes").click();
    await told(one);
    check(JSON.stringify(held()) === "[[2,2]]", "two tabs: a change made in the other one is not undone unseen");
    await button(one, "Save changes").click();
    await sentNote(one).waitFor();
    check(JSON.stringify(held()) === "[[3,3]]", `two tabs: the person decides (${JSON.stringify(held())})`);
    await finish(ctx, "two tabs");
  }

  /* 12g. a change that was not saved survives a reload, and leaving it as it was forgets it */
  {
    const ctx = await openSame({ width: 390, height: 844 });
    const { page, token, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    await tile(page, 0).click();
    await button(page, "Next").click();
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    await button(page, "Change my team").click();
    await button(page, "Back to characters").click();
    await tile(page, 3).click();
    await page.reload();
    await tile(page, 0).waitFor();
    await page.locator("[data-form-id][aria-pressed=true]").first().waitFor();
    await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.endsWith("/guest/teams")));
    await page.waitForTimeout(300);
    check((await inTeam(page)) === 2 && (await sentNote(page).count()) === 0, "unsaved change: a reload keeps it, even once the team that was sent is known");
    for (const i of [0, 3]) await tile(page, i).click();
    check(await button(page, "Next").isEnabled(), "unsaved change: with nobody picked there is still a way to the team that was sent");
    await button(page, "Next").click();
    await button(page, "Leave it as it was").click();
    await sentNote(page).waitFor();
    await page.reload();
    await sentNote(page).waitFor();
    check(commands(log).length === 1, "unsaved change: leaving it as it was sends nothing, and the next visit shows what they have");
    await finish(ctx, "unsaved change");
  }

  /* 12h. an account's picks survive a reload too, and the full builder does not call them an old draft */
  {
    const account = { id: "acct-r", name: "Synthetic Traveller", email: "r@example.test", expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
    const ctx = await openSame({ session: { account, cloud: false } });
    const { page, token, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    await page.getByText("Signed in as Synthetic Traveller").waitFor();
    for (const i of [0, 3]) await tile(page, i).click();
    await page.reload();
    await page.locator("[data-form-id][aria-pressed=true]").first().waitFor();
    check((await inTeam(page)) === 2, "signed in: a reload keeps the characters");
    await button(page, "Next").click();
    await page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
    check((await page.getByText("was restored from this device").count()) === 0, "signed in: what they just picked is not announced as a restored draft");
    check(log.guest.length === 0, "signed in: nothing is sent as a guest");
    await finish(ctx, "signed in reload", { console: false, failures: true });
  }

  /* 12i. their own team is a starting point only while nobody is picked, and nothing moves when it is taken */
  {
    const team = catalogForms.slice(0, 3).map((form) => form.id);
    const body = openRequest("open", { team });
    const ctx = await open("open", { resolve: { [tokenFor("open")]: () => ({ body }) } });
    const { page, token } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    const top = () => page.locator("#pick").evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY));
    const before = await top();
    await button(page, "Start from it").focus();
    await page.keyboard.press("Enter");
    check((await inTeam(page)) === 3, "their team: it is where the new one starts");
    check(await page.evaluate(() => document.activeElement?.id === "pick"), "their team: the keyboard goes on to the characters");
    check((await button(page, "Start from it").count()) === 0 && (await top()) === before, "their team: it is not offered over someone's own picks, and nothing moves");
    for (let i = 0; i < 3; i++) {
      await page.locator(`[data-seat="${i}"]:visible`).click();
      await button(page, "Take out").click();
    }
    check(await button(page, "Start from it").isVisible(), "their team: and it comes back once nobody is picked");
    await finish(ctx, "their team");
  }

  /* 12k. a hurried finger, a page that stays where it is, and the room between the two bars */
  {
    const ctx = await openSame({ width: 390, height: 844, touch: true });
    const { page, token } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    const search = page.getByLabel("Search characters");
    const name = (await tile(page, 5).getAttribute("aria-label")).split(",")[0];
    const middle = async (at) => {
      const box = await at.boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const twice = async (at) => {
      const [x, y] = await middle(at);
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(120);
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(100);
    };
    await search.fill(name);
    await twice(tile(page, 0));
    check((await inTeam(page)) === 1 && (await search.inputValue()) === "", `hurried: a double tap on someone found adds one, not two (${await inTeam(page)})`);
    await page.waitForTimeout(400);
    await page.locator('[data-seat="0"]:visible').click();
    await twice(button(page, "Take out"));
    check((await inTeam(page)) === 0 && (await page.locator("#pick").isVisible()), "hurried: a double tap on Take out does not go on to the next screen");
    await page.waitForTimeout(400);
    await tile(page, 0).click();
    await button(page, "Next").click();
    await twice(page.locator('[data-seat="4"]:visible'));
    check((await inTeam(page)) === 1, "hurried: a double tap on an empty position picks nobody");
    // typing brings the search to the top once, and then nothing moves
    await page.evaluate(() => scrollTo(0, 0));
    await search.focus();
    await page.keyboard.type(name[0]);
    const at = () => page.evaluate(() => ({ y: Math.round(scrollY), search: Math.round(document.querySelector("[data-tools]").getBoundingClientRect().top), first: Math.round(document.querySelector("[data-form-id]").getBoundingClientRect().top) }));
    const first = await at();
    await page.keyboard.type(name.slice(1));
    const last = await at();
    check(first.search <= 1 && last.search === first.search && last.first < 210, `typing: what is found starts right under the search (${JSON.stringify([first, last])})`);
    await search.fill("");
    // the keyboard never lands behind a bar
    await search.focus();
    const hidden = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      // Safari's engine scrolls to what has the focus a frame or two later
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
      hidden.push(await page.evaluate(() => {
        const el = document.activeElement;
        const box = el.getBoundingClientRect();
        if (el.closest("[data-tools], [data-team]")) return null;
        const top = document.querySelector("[data-tools]").getBoundingClientRect().bottom;
        const bottom = [...document.querySelectorAll("[data-team]")].find((e) => e.offsetParent).getBoundingClientRect().top;
        return box.top >= top - 1 && box.bottom <= bottom + 1 ? null : [Math.round(box.top), Math.round(box.bottom), Math.round(top), Math.round(bottom)];
      }));
    }
    check(hidden.every((h) => h === null), `focus: 40 stops of the Tab key are all in view (${JSON.stringify(hidden.filter(Boolean).slice(0, 4))})`);
    // held sideways, or enlarged to 200% and 400%, whole characters still fit
    for (const [width, height] of [[844, 390], [667, 375], [720, 430], [320, 256]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      await tile(page, 12).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 10));
      const free = await page.evaluate(() => {
        const tools = document.querySelector("[data-tools]").getBoundingClientRect();
        const bar = [...document.querySelectorAll("[data-team]")].find((e) => e.offsetParent).getBoundingClientRect();
        return Math.round(bar.top - Math.max(0, tools.bottom));
      });
      const tall = (await tile(page, 12).boundingBox()).height;
      check(free > tall, `low ${width}x${height}: a whole character fits between the bars (${free} for ${Math.round(tall)})`);
      await audited(page, width, `low ${width}x${height}`);
    }
    await finish(ctx, "hurried");
  }

  /* 12l. whose each character is, and whether they are awakened, is never left to guess */
  for (const characters of ["owned", "any"]) {
    const only = characters === "owned";
    const name = "whose-" + characters;
    const body = openRequest(name, { characters });
    // two styles of the same character: one of theirs, not awakened yet, and one they did not list
    const [mine, other] = catalogForms.flatMap((a) => catalogForms.filter((b) => b.name === a.name && b.id !== a.id).map((b) => [a, b]))[0];
    const rest = catalogForms.filter((c) => !c.name.includes(mine.name));
    const [star, unmarked] = rest.filter((c) => c.stellar === true);
    const unlisted = rest.find((c) => c.stellar === undefined);
    // Marking someone as owned records nothing about awakening: that is `unmarked`, and what nearly everyone is.
    const entry = (form, awakened) => ({ formId: form.id, awakened, rarity: null, points: null });
    body.snapshot.forms = [entry(star, true), entry(unmarked, null), entry(unlisted, null), entry(mine, false)].sort((a, b) => (a.formId < b.formId ? -1 : 1));
    const ctx = await open(name, { width: 390, height: 844, touch: true, resolve: { [tokenFor(name)]: { body } } });
    const { page, token } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    const of = (id) => page.locator(`[data-form-id="${id}"]`);
    const stars = await Promise.all([star, mine, unmarked, unlisted].map(({ id }) => id).map((id) => of(id).locator("[data-star]").evaluateAll((l) => l.map((e) => e.dataset.star).join())));
    check(JSON.stringify(stars) === JSON.stringify(["awakened", "not-marked", "not-marked", ""]), `${name}: a full star, an empty one for whoever could be awakened and is not marked, and none for the rest (${JSON.stringify(stars)})`);
    check(/Not awakened/.test(await of(mine.id).getAttribute("aria-label")) && /Not marked as awakened/.test(await of(unmarked.id).getAttribute("aria-label")), `${name}: and it is said aloud, each as it was recorded`);
    const key = await page.getByText("Not marked as awakened").boundingBox();
    check(key && key.y + key.height <= (await tile(page, 0).boundingBox()).y, `${name}: what the stars mean is above the first of them`);
    check((await page.getByText(only ? /^They own these 4 characters\./ : /^Theirs come first\. Others are fine\./).count()) === 1, `${name}: it says whose the characters are`);
    check((await page.locator("[data-form-id]").count()) === 4 && (await page.locator("[data-apart]").count()) === 0, `${name}: only theirs at first`);
    const search = page.getByLabel("Search characters");
    await search.fill(mine.name);
    const apart = page.locator("[data-apart]");
    await apart.getByRole("heading", { name: /^Not on their list/ }).waitFor();
    check((await page.getByRole("heading", { name: "They have 1" }).count()) === 1 && (await apart.locator(`[data-form-id="${mine.id}"]`).count()) === 0, `${name}: a name splits into the ones they have and the ones they do not list`);
    check(((await apart.locator("button").count()) === 0) === only, `${name}: the others can be picked only when they are welcome`);
    await audited(page, 390, `${name}: both groups`);
    await search.fill(`${mine.name} ${mine.style.toLowerCase()}`);
    check((await page.locator("[data-form-id]").first().getAttribute("data-form-id")) === mine.id && (await of(other.id).count()) === 0, `${name}: the badge of a style can be typed`);
    await search.fill(mine.name);
    if (only) {
      check((await apart.getByRole("img", { name: new RegExp(`^${mine.name}, .*Not on their list\\.$`) }).count()) > 0, `${name}: and they are named aloud all the same`);
      await search.fill("");
      check((await page.getByRole("button", { name: /not on their list$/ }).count()) === 0, `${name}: nobody else is offered`);
    } else {
      // low on the tile, where the button that brings the others comes once the search empties
      const low = await of(other.id).boundingBox();
      for (const wait of [140, 100]) {
        await page.touchscreen.tap(low.x + low.width / 2, low.y + low.height - 12);
        await page.waitForTimeout(wait);
      }
      check(!/: empty/.test(await page.locator('[data-seat="0"]:visible').getAttribute("aria-label")) && (await apart.count()) === 0, `${name}: someone else joins the team and the list goes back to theirs, even with a double tap`);
      await page.waitForTimeout(450); // a tap right after the search emptied is the second half of the first one
      await button(page, "Next").click();
      check(await page.getByText(new RegExp(`^Not on their list: ${mine.name}`)).isVisible(), `${name}: before sending, it says who is not theirs`);
      await button(page, "Back to characters").click();
      await page.getByRole("button", { name: /^Show \d+ not on their list$/ }).click();
      await page.waitForTimeout(150);
      const seen = await page.evaluate(() => {
        const box = document.activeElement.getBoundingClientRect();
        const bar = [...document.querySelectorAll("[data-team]")].find((e) => e.offsetParent).getBoundingClientRect();
        return { apart: Boolean(document.activeElement.closest("[data-apart]")), over: Math.round(box.top - document.querySelector("[data-tools]").getBoundingClientRect().bottom), under: Math.round(bar.top - box.bottom) };
      });
      check(seen.apart && seen.over >= -1 && seen.under >= -1, `${name}: everyone else is one press away, and the focus goes there in full view (${JSON.stringify(seen)})`);
    }
    await finish(ctx, name);
  }

  /* 12m. a team that is not all recorded as owned: counted for what it is, and no list means no outsiders */
  for (const [name, forms, says] of [["team-some", 3, /^They own 3 of these\. The rest are in their team\./], ["team-none", 0, /^They haven’t shared any characters, so choose from the whole game\./]]) {
    const team = catalogForms.slice(10, 14).map((form) => form.id);
    const body = openRequest(name, { forms, team, characters: "owned" });
    const ctx = await open(name, { width: 390, height: 844, resolve: { [tokenFor(name)]: { body } } });
    const { page, token } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    check((await page.getByText(says).count()) === 1, `${name}: it says what was shared`);
    check((await page.getByRole("heading", { name: /^They have|not on their list/i }).count()) === 0 && (await page.getByRole("button", { name: /not on their list$/ }).count()) === 0, `${name}: and claims nothing else`);
    if (forms === 0) check((await page.locator("[data-form-id]").count()) === 48 && team.includes(await tile(page, 0).getAttribute("data-form-id")) && (await page.getByText("Stellar Awakened").count()) === 0, `${name}: one list, the team they use first, and no key for stars nobody has`);
    await finish(ctx, name);
  }

  /* 12n. gear, for whoever wants to say it: folded until asked for, with the requester's own already on */
  for (const theme of themes) {
    const width = theme === "light" ? 320 : 390;
    const label = `gear ${width}px ${theme}`;
    const [mine, other] = [...new Map(catalogForms.slice(0, 40).map((form) => [form.name, form.id])).values()];
    const body = openRequest("open", { team: [mine, other], disclosure: { stellar: true, rarity: true, points: true } });
    for (const form of body.snapshot.forms) form.points = form.formId === mine ? 105 : null;
    const item = (domain, id) => ({ kind: "catalog", domain, id });
    const ring = { catalogVersion: "fixture", armor: [item("armor", "subspace-ring")] };
    body.snapshot.team.slots[0].assignment.build = { ...ring, notes: "Theirs alone" };
    const ctx = await open("open", { width, height: 844, theme, resolve: { [tokenFor("open")]: () => ({ body }) } });
    const { page, token, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    await button(page, "Start from it").click();
    await button(page, "Next").click();
    const toggle = page.locator("[data-section-toggle]", { hasText: "Gear" });
    check((await toggle.getAttribute("aria-expanded")) === "false" && /For 1 of 2 characters/.test(await toggle.innerText()), `${label}: folded, and it says their own gear came along (${await toggle.innerText()})`);
    // The screen that is loaded when it is opened may not arrive.
    await ctx.context.setOffline(true);
    await toggle.click();
    const card = (id) => page.locator(`[data-gear="${id}"]`);
    await card(other).click();
    await page.getByText(/The gear screen didn’t load/).waitFor();
    await ctx.context.setOffline(false);
    await card(other).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Add weapon/ }).waitFor();
    check((await page.getByText(/The gear screen didn’t load/).count()) === 0, `${label}: a screen that didn’t load is asked for again`);
    check(/every slot is open/.test(await dialog.innerText()) && (await dialog.getByText(/^Reach \d+/).count()) === 0, `${label}: with points they didn’t share, nothing is locked and it says so`);
    await audited(page, width, `${label}: the gear screen`);
    await dialog.getByRole("button", { name: /^Add weapon/ }).click();
    const search = dialog.getByRole("searchbox").or(dialog.getByRole("textbox")).first();
    await search.fill("www.example.test");
    await dialog.getByRole("button", { name: /as a typed name/ }).click();
    await dialog.getByText(/Guests can’t send links/).waitFor();
    check(true, `${label}: a link in a name is refused where it is typed`);
    await search.fill("Their best weapon");
    await dialog.getByRole("button", { name: /as a typed name/ }).click();
    await dialog.getByText("Their best weapon").first().waitFor();
    await dialog.getByRole("button", { name: /^Add Grasta, slot 4/ }).click();
    await dialog.getByRole("searchbox").or(dialog.getByRole("textbox")).first().fill("power of pain");
    await page.keyboard.press("Enter");
    await dialog.getByText(/Power of Pain/).first().waitFor();
    await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.waitFor({ state: "detached" });
    check(await card(other).evaluate((el) => el === document.activeElement), `${label}: closing it goes back to the character`);
    check(/2 items$/.test(await card(other).innerText()) && /For 2 of 2 characters/.test(await toggle.innerText()), `${label}: what they carry is counted (${(await card(other).innerText()).replace(/\s+/g, " ")})`);
    // someone whose points were shared
    await card(mine).focus();
    await page.keyboard.press("Enter");
    await dialog.getByText(/^Reach 120/).waitFor();
    check((await dialog.getByText(/^Reach \d+/).count()) === 2 && /Subspace Ring/.test(await dialog.innerText()) && !/Theirs alone/.test(await dialog.innerText()), `${label}: with 105 points the second badge and the fourth Grasta are locked`);
    await page.keyboard.press("Escape");
    await audited(page, width, `${label}: the characters`);
    await page.screenshot({ path: path.join(shots, `guest-gear-${width}-${theme}.png`) });
    // a new visit before sending keeps it
    await page.reload();
    await button(page, "Next").click();
    check(/For 2 of 2 characters/.test(await toggle.innerText()), `${label}: it is kept in this browser until it is sent`);
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    const builds = (operation) => operation.content.team.slots.map((slot) => slot.assignment?.build ?? null);
    const [first, second, ...others] = builds(commands(log)[0]);
    check(JSON.stringify(first) === JSON.stringify(ring) && second?.weapon.name === "Their best weapon" && second.grastas.length === 1 && others.every((build) => build === null), `${label}: it is sent with each character, without their notes (${JSON.stringify([first, second])})`);
    check((await page.getByText(/^With gear for .+, .+\.$/).count()) === 1, `${label}: the answer names who carries something`);
    await audited(page, width, `${label}: sent`);
    // changed later, and taken off
    await page.reload();
    await button(page, "Change my team").click();
    await toggle.click();
    await card(mine).click();
    await dialog.getByRole("button", { name: /^Remove Subspace Ring/ }).click();
    await dialog.getByRole("button", { name: /^Add armor/ }).waitFor();
    await page.keyboard.press("Escape");
    await button(page, "Save changes").click();
    await sentNote(page).waitFor();
    const changed = commands(log).at(-1);
    check(changed.kind === "revise" && builds(changed)[0] === null && builds(changed)[1]?.weapon.name === "Their best weapon", `${label}: taking it off reaches them too (${JSON.stringify(builds(changed).slice(0, 2))})`);
    // whoever is taken out takes their gear along
    await button(page, "Change my team").click();
    await page.locator('[data-seat="1"]:visible').click();
    await button(page, "Take out").click();
    check((await card(other).count()) === 0 && /Weapons, badges and Grastas/.test(await toggle.innerText()), `${label}: gear leaves with its character`);
    await page.locator('[data-seat="0"]:visible').click();
    await button(page, "Take out").click();
    check((await toggle.count()) === 0, `${label}: with nobody picked there is nothing to equip`);
    await finish(ctx, label, { expected: [/ERR_INTERNET_DISCONNECTED|Failed to load|internet connection|Load failed|preload/i], failures: true });
  }

  /* 12o. the gear screen on a slow connection: it never opens over whoever has moved on, nor where it can't be seen */
  {
    const team = [...new Map(catalogForms.slice(0, 40).map((form) => [form.name, form.id])).values()].slice(0, 2);
    const late = {
      "went back": { width: 390, away: (page) => button(page, "Back to characters").click(), after: async (page) => { await tile(page, 5).click(); return (await inTeam(page)) === 3; } },
      folded: { width: 1280, away: (page) => page.locator("[data-section-toggle]", { hasText: "Gear" }).click(), after: async (page) => { await button(page, "Send team").click(); await sentNote(page).waitFor(); return true; } },
      "took them out": {
        width: 390,
        away: async (page) => { await page.locator('[data-seat="0"]:visible').click(); await button(page, "Take out").click(); },
        after: async (page) => { await button(page, "Back to characters").click(); await page.locator(`[data-form-id="${team[0]}"]`).click(); await tile(page, 5).click(); return (await inTeam(page)) === 3; },
      },
      waited: { width: 390, away: async () => {}, after: async (page) => { await page.getByRole("dialog").getByRole("button", { name: /^Add weapon/ }).waitFor(); return true; } },
    };
    for (const [name, { width, away, after }] of Object.entries(late)) {
      const body = openRequest("open", { team });
      const ctx = await open("open", { width, height: 844, resolve: { [tokenFor("open")]: () => ({ body }) } });
      const { page, token } = ctx;
      await page.goto(`${origin}/r#r=${token}`);
      await tile(page, 0).waitFor();
      await button(page, "Start from it").click();
      if (width < 1024) await button(page, "Next").click();
      let release;
      const held = new Promise((resolve) => (release = resolve));
      let asked = 0;
      await ctx.context.route("**/_next/static/**/*.js", async (route) => { asked++; await held; await route.fallback(); });
      await page.locator("[data-section-toggle]", { hasText: "Gear" }).click();
      const card = page.locator(`[data-gear="${team[0]}"]`);
      await card.click();
      await card.getByText("Opening…").waitFor();
      await away(page);
      release();
      if (name !== "waited") await page.waitForTimeout(700);
      const right = await after(page).catch(() => false);
      const dialogs = await page.locator("dialog[open]").count();
      check(asked > 0 && right && dialogs === (name === "waited" ? 1 : 0), `gear late, ${name}: the page is never held by a screen nobody sees (${asked}, ${right}, ${dialogs})`);
      await finish(ctx, `gear late, ${name}`);
    }
  }

  /* 12p. a hurried finger on the gear screen, and gear of theirs that a guest can't send */
  {
    const [mine] = catalogForms.map((form) => form.id);
    const body = openRequest("open", { team: [mine], disclosure: { stellar: true, rarity: true, points: true } });
    for (const form of body.snapshot.forms) form.points = 240;
    const typed = (name) => ({ kind: "user-defined", name });
    body.snapshot.team.slots[0].assignment.build = { catalogVersion: "fixture", weapon: typed("Katana from www.example.test"), armor: [typed("See www.example.test")], badges: [{ kind: "catalog", domain: "badges", id: "spd-plus-35-spd-plus-35" }, typed("Second badge")] };
    const ctx = await open("open", { width: 390, height: 844, touch: true, resolve: { [tokenFor("open")]: () => ({ body }) } });
    const { page, token, log } = ctx;
    await page.goto(`${origin}/r#r=${token}`);
    await tile(page, 0).waitFor();
    await button(page, "Start from it").click();
    await button(page, "Next").click();
    await button(page, "Send team").click();
    await page.getByText(/There is one in the gear of .+: take it off/).waitFor();
    check(log.guest.every((g) => !g.body.command), "gear with a link: nothing is sent, and it says whose gear has it");
    await page.locator("[data-section-toggle]", { hasText: "Gear" }).click();
    const card = page.locator(`[data-gear="${mine}"]`);
    await card.click();
    const dialog = page.getByRole("dialog");
    const twice = async (locator) => {
      await locator.scrollIntoViewIfNeeded();
      await page.waitForTimeout(600);
      const box = await locator.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.click(x, y);
      await page.waitForTimeout(120);
      await page.mouse.click(x, y);
      await page.waitForTimeout(400);
    };
    await twice(dialog.getByRole("button", { name: /^Remove See/ }));
    await twice(dialog.getByRole("button", { name: /^Remove Katana/ }));
    check((await dialog.getByRole("button", { name: /^Remove/ }).count()) === 2, "gear, double tap: taking something off takes off one thing, a link too");
    await twice(dialog.getByRole("button", { name: /^Add weapon/ }));
    check(await dialog.getByText("Choose weapon").isVisible(), "gear, double tap: opening a list chooses nothing from it");
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: /^Add weapon/ }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await button(page, "Send team").click();
    await sentNote(page).waitFor();
    const build = commands(log)[0].content.team.slots[0].assignment.build;
    check(!build.weapon && !build.armor && build.badges.length === 2, `gear with a link: without it the team is sent (${JSON.stringify(build)})`);
    await finish(ctx, "gear, double tap");
  }

  /* 12j. the bot check, which the page leaves out on localhost itself: check.localhost is the same server. A blocked
     script is said, and the next press loads it again. --live-check runs Vercel's own script instead of a stand-in. */
  if (engine === "chromium") {
    const named = `http://check.localhost:${new URL(origin).port}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const body = fixtures.open();
    const token = tokenFor("open");
    const { log, state } = await install(context, named, { resolve: { [token]: () => ({ body }) } });
    let blocked = true;
    let loads = 0;
    const script = process.argv.includes("--live-check")
      ? await fetch("https://edenforge.vercel.app/149e9513-01fa-4fb0-aad4-566afd725d1b/2d206a39-8ed7-437e-a3be-862e0f06eea3/a-4-a/c.js?i=0&v=3&h=edenforge.vercel.app&t=1").then((r) => r.text())
      : "(window.V_C = window.V_C || []).push(() => ({ b: 1, d: 0, answer: 'stand-in' }));";
    await context.route("**/149e9513-01fa-4fb0-aad4-566afd725d1b/**", (route) => {
      loads++;
      return blocked ? route.abort("blockedbyclient") : route.fulfill({ contentType: "text/javascript", body: script });
    });
    const page = await context.newPage();
    const problems = await watch(page);
    const signed = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/strategy-requests/guest") signed.push(request.headers()["x-is-human"] ?? null);
    });
    await page.goto(`${named}/r#r=${token}`);
    await tile(page, 0).waitFor();
    check(loads === 0, "bot check: reading a request does not load it");
    await tile(page, 0).click();
    await button(page, "Send team").click();
    await page.getByText(/Your team wasn’t sent. Try again. If you block ads/).waitFor({ timeout: 20000 });
    check(state.guestTeams.size === 0 && signed.length === 0 && loads === 1, `bot check: a blocked script sends nothing and says so (${loads})`);
    blocked = false;
    await button(page, "Send team").click();
    await sentNote(page).waitFor({ timeout: 20000 });
    check(loads === 2 && signed.length === 1 && !!signed[0], `bot check: the next press loads it again, and the team carries its answer (${loads}, ${String(signed[0]).slice(0, 40)})`);
    const violations = await problems.collect();
    violationsAll.push(...violations);
    check(violations.length === 0 && problems.pageErrors.length === 0, `bot check: nothing in it breaks the page's policy (${JSON.stringify(violations.slice(0, 3))} ${problems.pageErrors.join("|").slice(0, 200)})`);
    check(log.external.length === 0, "bot check: it stays on this site");
    await context.close();
  }
}

check(violationsAll.length === 0, `csp: ${violationsAll.length} violation(s) across every scenario: ${JSON.stringify(violationsAll.slice(0, 5))}`);

await browser.close();
console.log(JSON.stringify({ engine, csp: cspMode, passed: results.passed, failed: results.failed.length, notes: results.notes }, null, 0));
if (results.failed.length) {
  console.log("FAILED:\n" + results.failed.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
