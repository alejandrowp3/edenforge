// Usage: node tests/browser/strategy-public-rehearsal.mjs <origin-with-feature> <origin-without-feature> <fixtures.json>
// Started by run-strategy-public-rehearsal.ts. Real HTTP evidence: the resolver is NOT mocked here; every answer is the
// real route over a real, synthetic database. Only the player host is a placeholder and everything else off-machine is
// blocked. Local origins only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { audit, chromium, checker, install, shots, watch } from "./strategy-public-harness.mjs";

const [on, off, file] = process.argv.slice(2);
for (const o of [on, off]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(o).hostname), "Only local origins are allowed.");
const fixtures = JSON.parse(fs.readFileSync(file, "utf8"));
const { results, check } = checker();
const browser = await chromium.launch({ headless: true });
const evidence = { origin: "real HTTP: next start + real resolver + real database", states: {}, headers: {}, notes: [] };

async function visit(origin, token, { width = 1280, height = 900, theme = "light" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  const { log } = await install(context, origin, { real: true });
  const page = await context.newPage();
  const problems = await watch(page);
  // The real answer is read from inside the page, from a clone of the response the page itself received.
  await page.addInitScript(() => {
    const original = window.fetch;
    window.__resolves = [];
    window.fetch = async (...args) => {
      const response = await original(...args);
      try {
        if (String(args[0]).includes("/api/strategy-requests/resolve"))
          window.__resolves.push({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            text: await response.clone().text(),
          });
      } catch {}
      return response;
    };
  });
  const started = Date.now();
  await page.goto(token ? `${origin}/r#r=${token}` : `${origin}/r`);
  await page.waitForSelector("[data-public-state]:not([data-public-state=loading])", { timeout: 30000 });
  const responses = (await page.evaluate(() => window.__resolves ?? [])).map((r) => {
    let body = null;
    try {
      body = JSON.parse(r.text);
    } catch {}
    return { status: r.status, headers: r.headers, body };
  });
  const state = await page.getAttribute("[data-public-state]", "data-public-state");
  return { context, page, log, problems, responses, state, ms: Date.now() - started };
}
const done = async (v, label, { expect404 = false } = {}) => {
  await v.problems.collect();
  check(v.problems.pageErrors.length === 0, `${label}: page errors`);
  check(v.problems.violations.length === 0, `${label}: CSP violations ${JSON.stringify(v.problems.violations.slice(0, 3))}`);
  check(v.log.external.length === 0, `${label}: external requests ${v.log.external}`);
  const noise = v.problems.console.filter((l) => !(expect404 && /status of (404|503)/.test(l)));
  check(noise.length === 0, `${label}: console ${noise.join("|").slice(0, 200)}`);
  await v.context.close();
};
const shape = (page) => page.locator("main").evaluate((m) => m.innerHTML.replace(/\s+/g, " "));

/* ---------- open */
{
  const v = await visit(on, fixtures.open.token);
  check(v.state === "open", "open: state");
  if (v.state !== "open") {
    console.log("DIAGNOSTIC state", v.state, JSON.stringify(v.responses[0]), (await v.page.locator("main").innerText()).slice(0, 300), v.problems.console);
    process.exit(1);
  }
  await v.page.locator("[aria-label='Shared characters'] li").first().waitFor({ timeout: 15000 }).catch(async () => {
    console.log("DIAGNOSTIC no tiles:", (await v.page.locator("main").innerText()).slice(0, 500), JSON.stringify(v.log.requests.filter((r) => /characters|portraits/.test(r.url))), v.problems.console, v.log.sameOriginFailures);
    process.exit(1);
  });
  const text = await v.page.locator("main").evaluate((m) => m.textContent ?? "");
  check(text.includes("Synthetic request for the P6 real-HTTP rehearsal."), "open: description from the real database");
  check(text.includes("No healer in the formation"), "open: constraints");
  check(text.includes(`Characters shared with you · ${fixtures.open.forms}`), "open: collection count matches the stored snapshot");
  check(/Awakened/.test(text) && /Points unknown/.test(text), "open: disclosure respected (points undisclosed)");
  check((await v.page.getByRole("button", { name: /^Play video/ }).count()) === 2, "open: two videos, idle");
  check(v.log.youtube.length === 0, "open: no YouTube traffic before Play");
  const r = v.responses[0];
  check(r?.status === 200, "open: the real resolver answered 200");
  check(r?.headers["cache-control"] === "private, no-store", "open: no-store on the real response");
  check(r?.headers["referrer-policy"] === "no-referrer" && /noindex/.test(r?.headers["x-robots-tag"] ?? ""), "open: no-referrer and noindex on the real response");
  const keys = Object.keys(r?.body ?? {}).sort();
  check(JSON.stringify(keys) === JSON.stringify(["constraints", "description", "expiresAt", "id", "snapshot", "snapshotVersion", "status", "title", "videos"]), `open: the response has exactly the public fields (${keys})`);
  check(!JSON.stringify(r?.body).includes("p6-requester"), "open: no requester identity in the response");
  evidence.states.open = { status: r?.status, ms: v.ms, bytes: JSON.stringify(r?.body).length, forms: r?.body?.snapshot?.forms?.length };
  await v.page.screenshot({ path: path.join(shots, "real-open-1280-light.png") });
  const page = v.page;
  await page.getByRole("button", { name: /^Play video from 1:15/ }).click();
  await page.locator("iframe").waitFor();
  check(v.log.youtube.length === 1 && v.log.youtube[0] === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=75", "open: Play requests only the embed URL (placeholder player)");
  const doc = (await v.context.request.get(`${on}/r`)).headers();
  evidence.headers.r = { "referrer-policy": doc["referrer-policy"], "x-robots-tag": doc["x-robots-tag"], csp: doc["content-security-policy"] ?? null, cspReportOnly: doc["content-security-policy-report-only"] ?? null };
  check(doc["referrer-policy"] === "no-referrer", "headers: real /r no-referrer");
  await done(v, "open");
}
{
  const v = await visit(on, fixtures.open.token, { width: 390, height: 844, theme: "dark" });
  await v.page.locator("[aria-label='Shared characters'] li").first().waitFor();
  const problems = await v.page.evaluate(audit, 390);
  check(problems.length === 0, `open 390 dark: ${problems.join("; ")}`);
  await v.page.screenshot({ path: path.join(shots, "real-open-390-dark.png") });
  await done(v, "open 390");
}
/* ---------- hidden disclosure */
{
  const v = await visit(on, fixtures.hidden.token);
  await v.page.locator("[aria-label='Shared characters'] li").first().waitFor();
  const text = await v.page.locator("main").evaluate((m) => m.textContent ?? "");
  check(/Awakening unknown/.test(text) && /Rarity unknown/.test(text) && /Points unknown/.test(text), "hidden: undisclosed stays unknown over the real route");
  await done(v, "hidden");
}
/* ---------- closed and expired */
for (const name of ["closed", "expired"]) {
  const v = await visit(on, fixtures[name].token);
  check(v.state === name, `${name}: state`);
  const text = await v.page.locator("main").innerText();
  check(text.includes(fixtures[name].title), `${name}: title`);
  check(Object.keys(v.responses[0]?.body ?? {}).sort().join() === "status,title", `${name}: the real response is a status and a title only (${Object.keys(v.responses[0]?.body ?? {})})`);
  check(!v.log.requests.some((r) => /characters|portraits/.test(r.url)), `${name}: no catalog or portrait download`);
  check((await v.page.locator("img, iframe").count()) === 0, `${name}: no image or frame`);
  evidence.states[name] = { status: v.responses[0]?.status, ms: v.ms };
  await v.page.screenshot({ path: path.join(shots, `real-${name}-1280-light.png`) });
  await done(v, name);
}
/* ---------- replaced, deleted, unknown, malformed: one page */
const shapes = [];
for (const [label, token] of [
  ["replaced (old link)", fixtures.replacedOld.token],
  ["deleted", fixtures.deleted.token],
  ["unknown", fixtures.unknown.token],
]) {
  const v = await visit(on, token);
  check(v.state === "unavailable", `${label}: unavailable page`);
  check(v.responses[0]?.status === 404 && JSON.stringify(v.responses[0].body) === JSON.stringify({ error: "request-unavailable" }), `${label}: the real resolver answers the same 404 body`);
  shapes.push(await shape(v.page));
  evidence.states[label] = { status: v.responses[0]?.status, ms: v.ms };
  if (label.startsWith("replaced")) await v.page.screenshot({ path: path.join(shots, "real-unavailable-1280-light.png") });
  await done(v, label, { expect404: true });
}
{
  const v = await visit(on, "x".repeat(10));
  check(v.responses.length === 0, "malformed: never reaches the real resolver");
  shapes.push(await shape(v.page));
  await done(v, "malformed");
}
check(new Set(shapes).size === 1, "replaced, deleted, unknown and malformed capabilities render identical markup over the real route");
{
  const v = await visit(on, fixtures.replacedNew.token);
  check(v.state === "open", "replaced: the new link opens the same request");
  await done(v, "replaced new");
}
/* ---------- the installation is off */
{
  const v = await visit(off, fixtures.open.token);
  check(v.state === "installation", "feature off: the installation-wide page");
  check(v.responses[0]?.status === 503 && JSON.stringify(v.responses[0].body) === JSON.stringify({ error: "strategy-requests-unavailable" }), "feature off: the real resolver answers 503");
  const text = await v.page.locator("main").innerText();
  check(!/closed|replaced|removed/.test(text), "feature off: does not call the link bad");
  evidence.states.featureOff = { status: v.responses[0]?.status, ms: v.ms };
  await v.page.screenshot({ path: path.join(shots, "real-installation-1280-light.png") });
  await done(v, "feature off", { expect404: true });
}
await browser.close();
fs.writeFileSync(path.join(shots, "..", "rehearsal-evidence.json"), JSON.stringify({ ...evidence, passed: results.passed, failed: results.failed }, null, 2));
console.log(JSON.stringify({ rehearsal: "real HTTP", passed: results.passed, failed: results.failed.length }));
if (results.failed.length) {
  console.log("FAILED:\n" + results.failed.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
