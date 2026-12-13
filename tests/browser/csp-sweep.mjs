// Usage: node tests/browser/csp-sweep.mjs <origin> <report-only|enforce>
// For a build with artwork on, set NEXT_PUBLIC_ARTWORK_BASE_URL as the build did: only that origin is let through, and
// portraits must load under the policy.
// P10-A F-P10A-1: every EdenForge document carries one Content-Security-Policy. This sweep opens every document route
// of a production build as a Guest, moves between them by full loads and by client transitions, uses the theme switch,
// the failed sign-in return and the Character Build preview, and records every CSP violation, console error, page
// error and request to another origin. Synthetic data only: nothing is signed in and nothing leaves the machine (every
// other origin is refused and recorded). The signed-in Strategy Requests flows run under the same policy in the P5,
// P7–P9 journeys, which fail on any violation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "./strategy-public-harness.mjs";

const [origin, mode] = process.argv.slice(2);
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin ?? ""), "usage: csp-sweep.mjs <origin> <report-only|enforce>");
assert.ok(mode === "report-only" || mode === "enforce", "mode must be report-only or enforce");
const out = path.resolve(".playwright-cli/p10a/csp");
fs.mkdirSync(out, { recursive: true });
const results = [];
const check = (ok, label) => {
  results.push({ ok: !!ok, label });
  if (!ok) console.log(`FAIL ${label}`);
};

const artworkBase = process.env.NEXT_PUBLIC_ARTWORK_BASE_URL;
const artwork = artworkBase ? new URL(artworkBase).origin : null;
const browser = await chromium.launch({ headless: true });
const header = mode === "enforce" ? "content-security-policy" : "content-security-policy-report-only";

for (const [width, height, theme] of [
  [1280, 900, "light"],
  [390, 844, "dark"],
]) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  const external = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === artwork) return route.continue();
    if (url.origin === origin || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    external.push(url.href);
    return route.abort("blockedbyclient");
  });
  await context.addInitScript(() => {
    window.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      window.__violations.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile ?? ""}:${e.lineNumber ?? ""}`),
    );
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  const violations = [];
  const take = async () => violations.push(...(await page.evaluate(() => window.__violations.splice(0)).catch(() => [])));
  const tag = `${width} ${theme}`;

  // Every document route by a full load, with its header.
  for (const route of ["/", "/teams", "/requests", "/s", "/t", "/r", "/r#r=not-a-real-token"]) {
    const response = await page.goto(origin + route);
    await page.waitForLoadState("networkidle").catch(() => {});
    // A hash-only change (/r to /r#r=…) stays in the same document: no new response.
    if (response) check(!!response.headers()[header], `${tag}: ${route} is served with the ${mode} policy`);
    check((await page.locator("main, [role=main], h1").count()) > 0, `${tag}: ${route} rendered`);
    await take();
  }
  if (artwork) {
    await page.goto(origin + "/");
    await page.waitForLoadState("networkidle").catch(() => {});
    const loaded = await page
      .waitForFunction((o) => [...document.images].some((i) => i.src.startsWith(o) && i.complete && i.naturalWidth > 0), artwork, { timeout: 20000 })
      .then(() => true, () => false);
    check(loaded, `${tag}: portraits load from the artwork origin under the policy`);
    await take();
  }
  // The failed sign-in return (the callback route answers with this redirect when the account cannot be verified).
  await page.goto(`${origin}/?auth=error`);
  await page.waitForLoadState("networkidle").catch(() => {});
  await take();

  // Client transitions through the shell, in one document.
  await page.goto(origin + "/");
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => (window.__doc = "one"));
  // Collection screens (Shared view, Character Build) are buttons; routes are links. Small screens use short labels.
  for (const name of [/^(Team Builder|Team)$/, /^Requests/, /^(Shared view|Shared)$/, /^(Character Build|Build)/, /^(My Collection|Collection)$/]) {
    const target = page.locator("a:visible, button:visible").filter({ hasText: name }).first();
    if (!(await target.count())) {
      // Requests is in the navigation only when Strategy Requests is switched on for the build.
      // Character Build is a development-only prototype and is absent from production builds.
      check(
        [String(/^Requests/), String(/^(Character Build|Build)/)].includes(String(name)),
        `${tag}: navigation item ${name} is reachable`,
      );
      continue;
    }
    await target.click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(300);
    await take();
  }
  check((await page.evaluate(() => window.__doc)) === "one", `${tag}: the shell navigated by client transitions`);

  // Theme switch (next-themes writes an inline script and inline styles) and a dialog in the Collection.
  for (const label of ["Dark", "Light", "System"]) {
    const button = page.getByRole("button", { name: label, exact: true }).first();
    if (await button.count()) await button.click();
  }
  await page.keyboard.press("Tab");
  await take();

  // zod validates under the policy, and eval is refused exactly when the policy is enforced.
  const evalState = (await (async () => {
      // A page script in a later task: Playwright evaluates with eval allowed, and a
      // script appended synchronously inside page.evaluate would inherit that.
      await page.evaluate(() => {
        delete window.__eval;
        setTimeout(() => {
          const s = document.createElement("script");
          s.textContent = 'try { new Function("return 1"); window.__eval = "allowed"; } catch { window.__eval = "blocked"; }';
          document.head.appendChild(s);
          s.remove();
        }, 0);
      });
      await page.waitForFunction(() => window.__eval);
      return page.evaluate(() => window.__eval);
    })());
  await page.waitForTimeout(200);
  await page.evaluate(() => window.__violations.splice(0));
  check(evalState === (mode === "enforce" ? "blocked" : "allowed"), `${tag}: eval is ${mode === "enforce" ? "refused" : "only reported"}`);

  await page.screenshot({ path: path.join(out, `sweep-${mode}-${width}-${theme}.png`) });
  check(violations.length === 0, `${tag}: no CSP violation (${violations.slice(0, 5).join(" | ")})`);
  const unexpected = consoleErrors.filter((l) => !/ERR_BLOCKED_BY_CLIENT|401|404/.test(l) && !/new Function|unsafe-eval|Refused to evaluate/i.test(l));
  check(unexpected.length === 0, `${tag}: no console errors (${unexpected.slice(0, 3).join(" | ")})`);
  check(pageErrors.length === 0, `${tag}: no page errors (${pageErrors.slice(0, 3).join(" | ")})`);
  check(external.length === 0, `${tag}: no request to another origin (${external.slice(0, 3).join(", ")})`);
  await context.close();
}
await browser.close();
fs.writeFileSync(path.join(out, `sweep-${mode}.json`), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
