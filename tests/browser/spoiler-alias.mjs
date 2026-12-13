// Usage: node tests/browser/spoiler-alias.mjs <origin> [--engines=chromium,firefox,webkit] [--artwork=<origin>]
// For a build with artwork on, give the artwork origin (or set NEXT_PUBLIC_ARTWORK_BASE_URL as the build did): only
// that origin is let through, and the portraits must really load. Asset URLs carry catalog IDs such as `vares`; those
// are public identifiers, not displayed text, so the absence checks cover what can be perceived and not `src`.
// GD1-A F52-01: the form `vares` is shown as "Azure Retainer"; its search alias "Vares" is never displayed, while
// Alter titles still are. Runs against a local production build with synthetic data only. Strategy Request and
// shared-team API answers are mocked in the browser (strategy-public-harness.mjs); nothing reaches a database.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { install, openRequest, tokenFor } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Give a local origin.");
const engines = (process.argv.find((a) => a.startsWith("--engines="))?.split("=")[1] ?? "chromium").split(",");
const require = createRequire(
  process.env.PLAYWRIGHT_CORE_DIR ??
    path.join(process.env.APPDATA ?? "", "npm/node_modules/@playwright/cli/node_modules/playwright-core/"),
);
const playwright = require("playwright-core");
function installed(engine) {
  const cache = path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  const pick = { firefox: ["firefox-", "firefox/firefox.exe"], webkit: ["webkit-", "Playwright.exe"] }[engine];
  if (!pick || !fs.existsSync(cache)) return undefined;
  const dir = fs.readdirSync(cache).filter((d) => d.startsWith(pick[0])).sort().reverse().find((d) => fs.existsSync(path.join(cache, d, pick[1])));
  return dir ? path.join(cache, dir, pick[1]) : undefined;
}

const artworkBase =
  process.argv.find((a) => a.startsWith("--artwork="))?.split("=")[1] ?? process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
const artwork = artworkBase ? new URL(artworkBase).origin : null;
const catalog = JSON.parse(fs.readFileSync("public/data/characters.v1.json", "utf8"));
const alter = catalog.forms.find((f) => f.style === "AC" && f.alias);
const shots = path.resolve(".playwright-cli/spoiler-alias");
fs.mkdirSync(shots, { recursive: true });
const results = [];
const check = (ok, name) => {
  results.push({ ok: Boolean(ok), name });
  if (!ok) console.log("FAIL", name);
};

/** Everything a visitor or assistive technology can perceive: text, labels, titles, alt text, placeholders. */
const perceivable = (page) =>
  page.evaluate(() => {
    // textContent includes hidden and not-yet-rendered text, so the absence checks are stricter than what is on screen.
    const parts = [document.title, document.body.innerText, document.body.textContent];
    for (const el of document.querySelectorAll("*"))
      for (const name of ["aria-label", "title", "alt", "placeholder", "aria-description"]) {
        const value = el.getAttribute(name);
        if (value) parts.push(value);
      }
    return parts.join("\n");
  });

/** Every portrait on screen has loaded, and Azure Retainer's own portrait is among them. */
async function expectPortraits(page, where) {
  if (!artwork) return;
  // Portraits are lazy, so bring the one on screen into view as a visitor would, then wait until every image in view
  // has finished. Leaving mid-load would cut a download off, which Firefox reports as a corrupt image.
  const loaded = await page
    .waitForFunction(
      (origin) => {
        const own = [...document.images].filter((i) => i.src.startsWith(origin + "/vares.") && i.getClientRects().length);
        if (!own.length) return false;
        // In view means its middle is inside the area that actually scrolls: a few pixels under the bottom navigation
        // are inside the window but not visible, and a lazy image there has rightly not started.
        const inView = (i) => {
          const r = i.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          const box = i.closest("[data-scroller]")?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
          return x > 0 && x < innerWidth && y > Math.max(0, box.top) && y < Math.min(innerHeight, box.bottom);
        };
        if (!own.some(inView)) own.at(-1).scrollIntoView({ block: "center" });
        const visible = [...document.images].filter((i) => i.src.startsWith(origin) && i.getClientRects().length && inView(i));
        return own.some((i) => i.complete && i.naturalWidth > 0) && visible.every((i) => i.complete);
      },
      artwork,
      { timeout: 20000, polling: 250 },
    )
    .then(() => true, () => false);
  check(loaded, `${where}: the Azure Retainer portrait loads`);
  const broken = await page.evaluate((origin) => [...document.images].filter((i) => i.src.startsWith(origin) && i.complete && i.naturalWidth === 0).map((i) => i.src), artwork);
  check(broken.length === 0, `${where}: no portrait failed to load (${broken.slice(0, 3).join(" ")})`);
}

async function expectSafe(page, where, { alias = true } = {}) {
  await expectPortraits(page, where);
  const text = await perceivable(page);
  check(!/Vares/.test(text), `${where}: "Vares" is not displayed`);
  check(text.includes("Azure Retainer"), `${where}: "Azure Retainer" is displayed`);
  if (alias) check(text.includes(alter.alias), `${where}: Alter title "${alter.alias}" still displayed`);
}

for (const engine of engines) {
  let browser;
  try {
    browser = await playwright[engine].launch({ headless: true });
  } catch (error) {
    const executablePath = installed(engine);
    if (!executablePath) throw error;
    browser = await playwright[engine].launch({ headless: true, executablePath });
  }
  console.log(`== ${engine} ${browser.version()} ==`);
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const tag = `${engine} ${viewport.width}`;
    const context = await browser.newContext({ viewport });
    const requestToken = tokenFor("spoiler-request");
    const teamToken = tokenFor("spoiler-team");
    const request = openRequest("spoiler", { forms: 0, videos: [] });
    request.snapshot.forms = [alter.id, "aldo", "vares"].sort().map((formId, i) => ({
      formId,
      awakened: i % 2 === 0,
      rarity: 5,
      points: null,
    }));
    const { log } = await install(context, origin, { resolve: { [requestToken]: { body: request } } });
    await context.route(`${origin}/api/team-shares/resolve`, (route) =>
      route.fulfill({
        status: 200,
        json: {
          expiresAt: null,
          projection: {
            version: 1,
            name: "Synthetic Vares team",
            strategyNotes: "Vares opens the fight.",
            slots: [
              { assignment: { formId: "vares", notes: "Vares buffs first" } },
              { assignment: { formId: alter.id } },
              { assignment: null },
              { assignment: null },
              { assignment: null },
              { assignment: null },
            ],
            sidekicks: { main: null, sub: null },
          },
        },
      }),
    );
    // Registered after the harness, so it takes precedence for this one origin; everything else stays blocked.
    const portraits = { ok: 0, bad: [] };
    if (artwork) {
      await context.route(`${artwork}/**`, (route) => route.continue());
      context.on("response", (r) => {
        if (!r.url().startsWith(artwork)) return;
        if (r.status() < 400) portraits.ok++;
        else portraits.bad.push(`${r.status()} ${r.url()}`);
      });
    }
    await context.addInitScript(() => {
      window.__violations = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(`${e.effectiveDirective} ${e.blockedURI}`));
    });
    const violations = [];
    const takeViolations = async () => violations.push(...(await page.evaluate(() => window.__violations.splice(0))));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" && !/report-only mode, but does not specify a 'report-to'/.test(m.text())) errors.push(m.text());
    });

    // Collection: search by the spoiler alias, then the detail view.
    await page.goto(origin + "/");
    await page.locator("input[type=search]").fill("Vares");
    await page.getByRole("button", { name: /^Details for Azure Retainer/ }).first().waitFor();
    await expectSafe(page, `${tag} collection search`, { alias: false });
    await page.locator("input[type=search]").fill(alter.alias);
    await page.getByRole("button", { name: new RegExp(`^Details for .*${alter.alias}`) }).first().waitFor();
    check((await perceivable(page)).includes(alter.alias), `${tag} collection: Alter title shown`);
    await page.locator("input[type=search]").fill("Vares");
    await page.getByRole("button", { name: /^Details for Azure Retainer/ }).first().click();
    await page.getByRole("heading", { name: "Azure Retainer" }).waitFor();
    await expectSafe(page, `${tag} character detail`, { alias: false });

    await takeViolations();

    // Team Builder: seat Azure Retainer (found by "Vares") and the Alter form.
    await page.goto(origin + "/teams");
    await page.getByRole("button", { name: "Create a team" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Create team" }).click();
    for (const [slot, query, pick] of [
      ["Front 1: empty.", "Vares", /Azure Retainer/],
      ["Front 2: empty.", alter.alias, new RegExp(alter.alias)],
    ]) {
      await page.getByRole("button", { name: slot }).click();
      await page.locator("button:has-text('Choose a traveller')").first().click();
      await page.locator("input[aria-label='Search by name, style or alias']").fill(query);
      // A dialog on small screens, an inline panel on wide ones.
      const option = page.getByRole("button", { name: pick }).first();
      await option.waitFor({ timeout: 10000 }).catch(async (error) => {
        await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-roster-failure.png`) });
        console.log(await page.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].map((b) => b.getAttribute("aria-label") || b.innerText).slice(0, 15)));
        throw error;
      });
      check(!/Vares/.test(await perceivable(page)), `${tag} roster search "${query}": "Vares" not displayed`);
      await option.click();
      await page.waitForTimeout(400);
      if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
    }
    await page.waitForTimeout(300);
    await expectSafe(page, `${tag} team builder seats`);
    await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-teams.png`), fullPage: true });

    await takeViolations();

    // Shared team (read-only page; same presentation model as the owner preview).
    await page.goto(`${origin}/t#s=${teamToken}`);
    await page.waitForFunction(() => { window.scrollTo(0, document.body.scrollHeight); return document.body.innerText.includes("Azure Retainer"); }, null, { timeout: 20000 }).catch(async (error) => {
      await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-shared-team-failure.png`) });
      console.log("shared-team:", (await page.evaluate(() => document.body.innerText)).slice(0, 400));
      throw error;
    });
    const shared = await perceivable(page);
    check(shared.includes("Vares buffs first") && shared.includes("Vares opens the fight."), `${tag} shared team: player-authored text kept`);
    const sharedCatalogText = shared.replaceAll("Synthetic Vares team", "").replaceAll("Vares buffs first", "").replaceAll("Vares opens the fight.", "");
    check(!/Vares/.test(sharedCatalogText), `${tag} shared team: catalog alias "Vares" not displayed`);
    check(shared.includes("Azure Retainer") && shared.includes(alter.alias), `${tag} shared team: name and Alter title shown`);
    await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-shared-team.png`), fullPage: true });

    await expectPortraits(page, `${tag} shared team`);
    await takeViolations();

    // Strategy Request public page: collection tiles from the request snapshot.
    await page.goto(`${origin}/r#r=${requestToken}`);
    await page.waitForFunction(() => { window.scrollTo(0, document.body.scrollHeight); return document.body.innerText.includes("Azure Retainer"); }, null, { timeout: 20000 }).catch(async (error) => {
      await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-request-failure.png`) });
      console.log("request:", (await page.evaluate(() => document.body.innerText)).slice(0, 400));
      throw error;
    });
    await expectSafe(page, `${tag} strategy request public collection`);
    await page.screenshot({ path: path.join(shots, `${engine}-${viewport.width}-request.png`), fullPage: true });

    await takeViolations();
    check(violations.length === 0, `${tag}: no CSP violation (${violations.slice(0, 3).join(" | ")})`);
    if (artwork) check(portraits.ok > 0 && portraits.bad.length === 0, `${tag}: every artwork response succeeded (${portraits.ok} ok; ${portraits.bad.slice(0, 3).join(" ")})`);
    check(errors.length === 0, `${tag}: no console errors (${errors.join(" | ")})`);
    check(log.external.length === 0, `${tag}: no unexpected external requests (${log.external.slice(0, 3).join(" ")})`);
    check(log.sameOriginFailures.length === 0, `${tag}: no failed requests`);
    await context.close();
  }
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`artwork: ${artwork ?? "off"}`);
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
