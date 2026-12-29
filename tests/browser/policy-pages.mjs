// Usage: node tests/browser/policy-pages.mjs <origin> [--label=after] [--observe]
// A0 checks for the policy pages and the report reference, against a running production server. Synthetic data only:
// the three public resolvers and the session are answered here, so nothing reaches a database or Neon Auth.
// `--observe` records what happens without failing, to capture the behaviour of an earlier commit for comparison.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { catalogForms, chromium, fixtures, install, tokenFor, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/, "Usage: policy-pages.mjs http://127.0.0.1:<port>");
const label = process.argv.find((a) => a.startsWith("--label="))?.split("=")[1] ?? "after";
const observe = process.argv.includes("--observe");
const out = path.resolve(".playwright-cli/a0", label);
fs.mkdirSync(out, { recursive: true });

const sha = (value) => createHash("sha256").update(value).digest("hex");
const A = tokenFor("a0-first");
const B = tokenFor("a0-second");
const ids = catalogForms.slice(0, 6).map((form) => form.id);
const bodies = {
  collection: {
    version: 1,
    collection: { forms: Object.fromEntries(ids.map((id) => [id, { owned: true }])), points: {} },
    privacy: { stellar: false, rarity: false, points: false },
  },
  team: {
    projection: {
      version: 1,
      name: "Synthetic team",
      slots: [{ assignment: { formId: ids[0] } }, ...Array.from({ length: 5 }, () => ({ assignment: null }))],
      sidekicks: { main: null, sub: null },
    },
    expiresAt: null,
  },
};
const kinds = {
  collection: { path: "/s", fragment: "#s=", api: "/api/shares/resolve" },
  team: { path: "/t", fragment: "#s=", api: "/api/team-shares/resolve" },
  request: { path: "/r", fragment: "#r=", api: "/api/strategy-requests/resolve" },
};
const link = (kind, token) => `${origin}${kinds[kind].path}${kinds[kind].fragment}${token}`;
const reportLink = 'nav[aria-label="Policies"] a[href^="/contact"]';
const GUEST = { account: null, cloud: false };

const observed = {};
const failed = [];
const record = (name, value, expected) => {
  observed[name] = value;
  if (expected !== undefined && JSON.stringify(value) !== JSON.stringify(expected))
    failed.push(`${name}: ${JSON.stringify(value)} (expected ${JSON.stringify(expected)})`);
};

const browser = await chromium.launch();
/** `digest` controls crypto.subtle.digest in the page: per-call delays in order, or a forced failure. */
async function open({ width = 1280, height = 900, theme = "light", digest, clipboard = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  if (clipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const installed = await install(context, origin, {
    session: GUEST,
    resolve: { [A]: () => ({ body: fixtures.open() }), [B]: () => ({ body: fixtures.open() }) },
  });
  const page = await context.newPage();
  const sent = [];
  page.on("request", (request) => sent.push({ url: request.url(), body: request.postData() ?? "" }));
  for (const kind of ["collection", "team"])
    await page.route(`**${kinds[kind].api}`, (route) =>
      route.fulfill({ status: 200, json: bodies[kind], headers: { "cache-control": "private, no-store" } }),
    );
  if (digest)
    await page.addInitScript((config) => {
      const real = crypto.subtle.digest.bind(crypto.subtle);
      const delays = [...(config.delays ?? [])];
      crypto.subtle.digest = async (algorithm, data) => {
        const wait = delays.shift() ?? 0;
        if (wait) await new Promise((done) => setTimeout(done, wait));
        if (config.fail) throw new Error("synthetic digest failure");
        return real(algorithm, data);
      };
    }, digest);
  const problems = await watch(page);
  return { context, page, sent, problems, ...installed };
}
// The shell renders the row twice (sidebar and mobile); only one is displayed at a given width.
const shown = (page) => page.locator(`${reportLink}:visible`).first();
const href = (page) => page.getAttribute(reportLink, "href");
const pendingLink = 'nav[aria-label="Policies"] a[data-report="pending"]:visible';
const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const close = async (ctx, name) => {
  record(`${name}: console errors`, ctx.problems.console, []);
  record(`${name}: page errors`, ctx.problems.pageErrors, []);
  record(`${name}: external requests`, ctx.log.external, []);
  await ctx.context.close();
};

/* 1. Each hosted link kind: the reference, where the token travels, and the copy control. */
for (const kind of ["collection", "team", "request"]) {
  const ctx = await open({ clipboard: true });
  const { page } = ctx;
  const expected = `${kind}-${sha(A)}`;
  await page.goto(link(kind, A));
  await page.waitForSelector(`${reportLink}:has-text("Report or contact")`);
  await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("href")?.includes("#ref="), reportLink);
  record(`${kind}: report link`, await href(ctx.page), `/contact#ref=${expected}`);
  const carriers = ctx.sent.filter((r) => r.url.includes(A) || r.body.includes(A));
  record(`${kind}: requests carrying the raw token`, carriers.map((r) => new URL(r.url).pathname), [kinds[kind].api]);
  const before = ctx.sent.length;
  await shown(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, `${kind}-footer-1280-light.png`) });
  await shown(page).click();
  await page.waitForURL(/\/contact#ref=/);
  record(`${kind}: reference shown on Contact`, await page.textContent("[data-reference]").catch(() => null), expected);
  await page.getByRole("button", { name: "Copy reference" }).click();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.trim());
  record(`${kind}: copy status`, (await page.textContent('[role="status"]')).trim(), "Copied.");
  record(`${kind}: clipboard`, await page.evaluate(() => navigator.clipboard.readText()), expected);
  const after = ctx.sent.slice(before).filter((r) => [A, sha(A)].some((s) => r.url.includes(s) || r.body.includes(s)));
  record(`${kind}: requests carrying the token or reference after reporting`, after.map((r) => r.url), []);
  await close(ctx, kind);
}

/* 2. Links with nothing to reference: guest snapshots and malformed fragments. */
for (const [name, url] of [
  ["guest snapshot", `${origin}/s#collection=1.${"A".repeat(40)}`],
  ["short token", `${origin}/t#s=${A.slice(1)}`],
  ["wrong fragment", `${origin}/r#s=${A}`],
  ["trailing data", `${origin}/t#s=${A}&x=1`],
]) {
  const ctx = await open();
  await ctx.page.goto(url);
  await ctx.page.waitForSelector("h1, h2");
  await ctx.page.waitForTimeout(600);
  // The closed states of /t and /r render no policy row; wherever one is rendered it must carry no reference.
  record(`${name}: links carrying a reference`, await ctx.page.locator('a[href*="#ref="]').count(), 0);
  record(`${name}: "Report or contact" offered`, await ctx.page.getByRole("link", { name: "Report or contact" }).count(), 0);
  await ctx.context.close();
}

/* 3. Hash transitions. */
{
  // The page watches hrefs from the moment the fragment changes, after React has handled the same event.
  const trace = (page, change) =>
    page.evaluate(
      async ({ change, selector, ms }) => {
        const seen = [];
        const read = () => seen.push(document.querySelector(selector)?.getAttribute("href"));
        await new Promise((done) => {
          const started = () => {
            read();
            const end = performance.now() + ms;
            const tick = () => (read(), performance.now() < end ? requestAnimationFrame(tick) : done());
            requestAnimationFrame(tick);
          };
          if (change.push) {
            history.pushState(null, "", change.hash);
            dispatchEvent(new PopStateEvent("popstate"));
            // React applies the store change in a microtask; read in the next task, still before any paint.
            setTimeout(started, 0);
          } else {
            addEventListener("hashchange", started, { once: true });
            location.hash = change.hash;
          }
        });
        return [...new Set(seen)];
      },
      { change, selector: reportLink, ms: 1500 },
    );
  const refA = `/contact#ref=team-${sha(A)}`;
  const refB = `/contact#ref=team-${sha(B)}`;

  let ctx = await open();
  await ctx.page.goto(link("team", A));
  await ctx.page.waitForFunction((s) => document.querySelector(s)?.getAttribute("href")?.includes("#ref="), reportLink);
  let seen = await trace(ctx.page, { hash: `#s=${B}` });
  record("transition (hashchange): previous reference shown for the new link", seen.includes(refA), false);
  record("transition (hashchange): final link", seen.at(-1), refB);
  seen = await trace(ctx.page, { hash: `#s=${A}`, push: true });
  record("transition (pushState): previous reference shown for the new link", seen.includes(refB), false);
  record("transition (pushState): final link", seen.at(-1), refA);
  seen = await trace(ctx.page, { hash: "#s=malformed" });
  // The page switches to its closed state, which renders no policy row.
  record("transition to a malformed fragment: reference still offered", seen.at(-1) ?? null, null);
  await close(ctx, "transition");

  // The first digest is slow and finishes after the second, faster one.
  ctx = await open({ digest: { delays: [900, 0] } });
  await ctx.page.goto(link("team", A));
  await ctx.page.waitForSelector(reportLink);
  seen = await trace(ctx.page, { hash: `#s=${B}` });
  record("late digest: old reference ever shown for the new link", seen.includes(refA), false);
  record("late digest: final link", seen.at(-1), refB);
  await close(ctx, "late digest");
}

/* 4. Activating the link while the digest is still pending. */
{
  const ctx = await open({ digest: { delays: [1500] } });
  await ctx.page.goto(link("request", A));
  await ctx.page.waitForSelector(pendingLink);
  const pending = ctx.page.locator(pendingLink).first();
  record("pending: the link has no address", await pending.getAttribute("href"), null);
  record("pending: announced as an unavailable link", [await pending.getAttribute("role"), await pending.getAttribute("aria-disabled")], ["link", "true"]);
  const pages = ctx.context.pages().length;
  await pending.click({ force: true });
  await pending.click({ force: true, modifiers: ["ControlOrMeta"] }).catch(() => {});
  await pending.click({ force: true, button: "middle" }).catch(() => {});
  // The reader leaves for another page before the digest finishes; nothing may pull them to Contact later.
  await ctx.page.goto(`${origin}/privacy`);
  await ctx.page.waitForTimeout(2200);
  record("pending: clicks, modified clicks and middle clicks open nothing", [new URL(ctx.page.url()).pathname, ctx.context.pages().length - pages], ["/privacy", 0]);
  await ctx.page.goto(link("request", A));
  await ctx.page.waitForFunction((s) => document.querySelector(s)?.getAttribute("href"), reportLink);
  record("pending: once computed, the address carries the reference", await href(ctx.page), `/contact#ref=request-${sha(A)}`);
  await close(ctx, "pending");
}

/* 5. The digest fails. */
{
  const ctx = await open({ digest: { fail: true } });
  await ctx.page.goto(link("collection", A));
  await ctx.page.waitForSelector(`${reportLink}:has-text("Report or contact")`);
  await ctx.page.waitForTimeout(500);
  record("failure: link", await href(ctx.page), "/contact#ref=unavailable");
  await shown(ctx.page).click();
  await ctx.page.waitForURL(/\/contact/);
  const text = await ctx.page.textContent("main");
  record("failure: Contact says a reference could not be created", /could not be created/.test(text), true);
  record("failure: no reference is displayed", await ctx.page.locator("[data-reference]").count(), 0);
  await close(ctx, "failure");
}

/* 6. The copied status belongs to the reference it was about. */
{
  const ctx = await open({ clipboard: true });
  const first = `team-${"a".repeat(64)}`;
  const second = `request-${"b".repeat(64)}`;
  await ctx.page.goto(`${origin}/contact#ref=${first}`);
  await ctx.page.getByRole("button", { name: "Copy reference" }).click();
  await ctx.page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent?.trim());
  await ctx.page.evaluate((hash) => (location.hash = hash), `#ref=${second}`);
  await ctx.page.waitForFunction((r) => document.querySelector("[data-reference]")?.textContent === r, second).catch(() => {});
  record("copy: reference after the fragment changes", await ctx.page.textContent("[data-reference]").catch(() => null), second);
  record("copy: status after the reference changes", (await ctx.page.textContent('[role="status"]')).trim(), "");
  await ctx.page.evaluate(() => (location.hash = "#ref=team-nothex"));
  await ctx.page.waitForTimeout(200);
  record("copy: a malformed reference is not displayed", await ctx.page.locator("[data-reference]").count(), 0);
  await close(ctx, "copy");
}

/* 7. Keyboard: skip link, focus ring, navigation between the policy pages. */
{
  const ctx = await open();
  const { page } = ctx;
  const active = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return {
        text: (el.textContent ?? "").trim().slice(0, 40),
        id: el.id,
        ring: el.matches(":focus-visible") && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2,
      };
    });
  await page.goto(`${origin}/privacy`);
  await page.keyboard.press("Tab");
  record("keyboard: first stop", (await active()).text, "Skip to content");
  await page.keyboard.press("Enter");
  record("keyboard: skip link moves focus to the content", (await active()).id, "content");
  await page.goto(`${origin}/privacy`);
  const stops = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    stops.push(await active());
  }
  record("keyboard: header order", stops.map((s) => s.text), ["Skip to content", "EdenForge", "Privacy", "Guidelines", "Credits", "How it's built"]);
  record("keyboard: every stop shows a focus ring", stops.every((s) => s.ring), true);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/guidelines$/);
  record("navigation: Guidelines by keyboard", await page.textContent("h1"), "Community guidelines");
  await page.getByRole("navigation", { name: "Policies" }).getByRole("link", { name: "Contact" }).click();
  await page.waitForURL(/\/contact$/);
  record("navigation: Contact", await page.textContent("h1"), "Contact and reporting");
  record("contact: private Reddit messages, no email, limitation stated", await page.evaluate(() => {
    const main = document.querySelector("main");
    const reddit = [...main.querySelectorAll('a[href^="https://www.reddit.com/user/"]')];
    const text = main.textContent;
    return [
      reddit.length >= 3 && reddit.every((a) => /^u\/[A-Za-z0-9_-]{3,20}$/.test(a.textContent) && a.href.endsWith("/" + a.textContent.slice(2) + "/")),
      main.querySelectorAll('a[href^="mailto:"]').length,
      /Send the reference in a private Reddit message/.test(text),
      /No subreddit is an EdenForge support service/.test(text),
      /does not show that you own an EdenForge account/.test(text),
      /Never send a password, session cookie or sign-in code/.test(text),
      !!main.querySelector('[data-contact="limitation"]'),
      main.querySelector('a[href^="https://www.reddit.com/message/compose/?to="]')?.href.split("to=")[1] === reddit[0]?.textContent.slice(2),
    ];
  }), [true, 0, true, true, true, true, true, true]);
  await page.getByRole("navigation", { name: "Policies" }).getByRole("link", { name: "Credits" }).click();
  await page.waitForURL(/\/credits$/);
  record("navigation: Credits", await page.textContent("h1"), "Sources and credits");
  record("credits: unofficial, unresolved artwork permission and correction channel stated", await page.evaluate(() => {
    const text = document.querySelector("main").textContent;
    return [/unofficial fan project/.test(text), /Permission to redistribute them has not been obtained/.test(text), !!document.querySelector('main a[href^="https://www.reddit.com/user/"]'), !!document.querySelector('main a[href="/contact"]')];
  }), [true, true, true, true]);
  await page.getByRole("navigation", { name: "Policies" }).getByRole("link", { name: "Privacy" }).click();
  await page.waitForURL(/\/privacy$/);
  record("navigation: Privacy", await page.textContent("h1"), "Privacy notice");
  await page.getByRole("link", { name: "EdenForge" }).first().click();
  await page.waitForURL(`${origin}/`);
  record("navigation: back to the app", new URL(page.url()).pathname, "/");
  await close(ctx, "keyboard");
}

/* 8. Sign-in dialog links, and layout at both sizes in both themes. */
for (const [width, height] of [[390, 844], [1280, 900]])
  for (const theme of ["light", "dark"]) {
    const tag = `${width}-${theme}`;
    const ctx = await open({ width, height, theme });
    const { page } = ctx;
    await page.goto(origin);
    await page.getByRole("button", { name: /^(Guest|Account)/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("link", { name: "Privacy notice" }).waitFor();
    record(`dialog ${tag}: links`, [await dialog.getByRole("link", { name: "Privacy notice" }).getAttribute("href"), await dialog.getByRole("link", { name: "Community guidelines" }).getAttribute("href")], ["/privacy", "/guidelines"]);
    record(`dialog ${tag}: horizontal overflow`, await overflow(page), 0);
    await page.screenshot({ path: path.join(out, `dialog-${tag}.png`) });
    if (width === 1280 && theme === "light") {
      let reached = false;
      for (let i = 0; i < 20 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() => document.activeElement?.getAttribute("href") === "/privacy" && !!document.activeElement.closest("dialog, [role=dialog]"));
      }
      record("dialog: Privacy notice reachable by Tab inside the dialog", reached, true);
      record("dialog: focus ring on the link", await page.evaluate(() => { const el = document.activeElement; const style = getComputedStyle(el); return el.matches(":focus-visible") && style.outlineStyle !== "none"; }), true);
      await page.keyboard.press("Enter");
      const opened = await page.waitForURL(/\/privacy$/, { timeout: 8000 }).then(() => true, () => false);
      record("dialog: Enter opens the Privacy notice", opened && (await page.textContent("h1")), "Privacy notice");
    }
    for (const [name, url] of [
      ["privacy", `${origin}/privacy`],
      ["guidelines", `${origin}/guidelines`],
      ["credits", `${origin}/credits`],
      ["contact", `${origin}/contact#ref=team-${sha(A)}`],
      ["collection", link("collection", A)],
      ["team", link("team", A)],
      ["request", link("request", A)],
    ]) {
      await page.goto("about:blank");
      await page.goto(url);
      await page.waitForSelector(name in kinds ? `${reportLink}:visible` : "h1");
      await page.waitForTimeout(500);
      record(`layout ${name} ${tag}: horizontal overflow`, await overflow(page), 0);
      record(`layout ${name} ${tag}: no mention of GitHub`, await page.evaluate(() => /github/i.test(document.documentElement.outerHTML)), false);
      const targets = await page.evaluate((min) => [...document.querySelectorAll('nav[aria-label="Policies"] a')].filter((a) => a.getBoundingClientRect().height > 0).map((a) => Math.round(a.getBoundingClientRect().height)).filter((h) => h < min), width < 1024 ? 44 : 36);
      record(`layout ${name} ${tag}: policy links below the target size`, targets, []);
      if (name in kinds) await shown(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(out, `${name}-${tag}.png`) });
    }
    await ctx.context.close();
  }

await browser.close();
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ origin, label, observed, failed }, null, 1));
console.log(`${Object.keys(observed).length} observations, ${failed.length} differ from the expected behaviour`);
for (const line of failed) console.log(" - " + line);
process.exit(failed.length && !observe ? 1 : 0);
