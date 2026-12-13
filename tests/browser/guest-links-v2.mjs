// Usage: node tests/browser/guest-links-v2.mjs <origin> [--engines=chromium,firefox,webkit] [--runs=5]
// Compact Guest links (UX1-A, Release A) in real browsers against a local production build (`pnpm build`, then
// `pnpm start --hostname 127.0.0.1 --port <port>`). Synthetic collections only; nothing is stored or sent anywhere.
// For each engine it checks CompressionStream support, compresses each v2 body in the browser, opens v1 and v2 links
// in fresh contexts, checks the shared view shows the expected number of owned forms and writes nothing to storage,
// confirms the public share action still produces a v1 link, and reports URL lengths and timings.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { catalogSchema } from "../../src/features/catalog/schema.ts";
import { encodeShare, snapshotOf } from "../../src/features/collection/share.ts";
import { encodeBodyV2, encodeShareV2 } from "../../src/features/collection/share-v2.ts";
import { shareDictionaries } from "../../src/features/collection/share-dictionary.ts";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Give a local origin.");
const flag = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const engines = flag("engines", "chromium,firefox,webkit").split(",");
const runs = Number(flag("runs", "5"));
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

// ------------------------------------------------------------ synthetic data
const catalog = catalogSchema.parse(JSON.parse(fs.readFileSync("public/data/characters.v1.json", "utf8")));
const identityOf = (id) => catalog.forms.find((f) => f.id === id)?.identityId;
const dictionary = shareDictionaries[1];
let seed = 1213;
const next = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
function collection({ owned, unowned = 0, spread = false, full = false, escapes = 0 }) {
  const forms = {};
  const ids = [...dictionary.forms];
  const order = spread ? ids.filter((_, i) => i % Math.ceil(ids.length / owned) === 0) : ids;
  for (const id of order.slice(0, owned))
    forms[id] = full
      ? { owned: true, rarity: 5, stellar: true }
      : { owned: true, ...(next() < 0.7 ? { rarity: 3 + Math.floor(next() * 3) } : {}), ...(next() < 0.5 ? { stellar: next() < 0.8 } : {}) };
  for (const id of ids.filter((id) => !forms[id]).slice(0, unowned)) forms[id] = { owned: false, rarity: 4, stellar: false };
  for (let i = 0; i < escapes; i++) forms[`retired-form-${String(i).padStart(2, "0")}`] = { owned: true, rarity: 5 };
  const points = {};
  for (const id of Object.keys(forms)) {
    const identity = identityOf(id);
    if (identity && (full || next() < 0.6)) points[identity] = full ? 255 : Math.floor(next() * 120);
  }
  return { forms, points };
}
const cases = [
  ["small (40 owned)", collection({ owned: 40 })],
  ["medium (150 owned)", collection({ owned: 150 })],
  ["dense (300 owned, every field)", collection({ owned: 300, full: true })],
  ["sparse (28 owned spread across the dictionary)", collection({ owned: 30, spread: true })],
  ["escapes (100 owned + 10 unknown IDs)", collection({ owned: 100, escapes: 10 })],
  ["whole catalog, every field", collection({ owned: dictionary.forms.length, full: true })],
];
// What the share action publishes: the snapshot policy, unchanged.
const shared = cases.map(([name, c]) => [name, snapshotOf(c, true, identityOf)]);
// The codec's full contract, not used by the share action: unowned entries with progress.
const contract = ["full contract (120 owned + 50 unowned with progress)", collection({ owned: 120, unowned: 50 })];

const base = origin.replace(/\/$/, "") + "/";
const rows = [];
for (const [name, snap] of [...shared, contract]) {
  const v1 = name === contract[0] ? null : await encodeShare(snap, base);
  const v2 = await encodeShareV2(snap, base);
  const v2raw = await encodeShareV2(snap, base, { compress: false });
  rows.push({ name, snap, v1, v2, v2raw, body: encodeBodyV2(snap) });
}

// ------------------------------------------------------------ browser run
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
// The collection header counts owned catalog forms; unknown IDs are kept but not counted there.
const known = new Set(catalog.forms.map((f) => f.id));
const owned = (snap) => Object.entries(snap.forms).filter(([id, p]) => p.owned && known.has(id)).length;
const report = { origin, date: new Date().toISOString(), engines: {} };

async function openLink(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // WebKit reports the app's existing report-only CSP (no report-to) as a console error; it is unrelated to links.
  const known = (text) => /was delivered in report-only mode, but does not specify a 'report-to'/.test(text);
  page.on("console", (m) => m.type() === "error" && !known(m.text()) && errors.push(m.text()));
  const start = Date.now();
  await page.goto(url);
  await page.waitForFunction(
    () => !document.body.innerText.includes("Opening the shared collection") && /\d+\s*\/\s*\d+/.test(document.body.innerText),
    null,
    { timeout: 20000 },
  );
  const elapsed = Date.now() - start;
  const result = await page.evaluate(() => ({
    href: location.href.length,
    unavailable: document.body.innerText.includes("Collection link unavailable"),
    count: Number(/(\d+)\s*\/\s*\d+/.exec(document.body.innerText)?.[1]),
    stored: Object.keys(localStorage).filter((k) => k.startsWith("edenforge-collection")),
  }));
  await context.close();
  return { ...result, elapsed, errors };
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
  const out = { version: browser.version(), cases: [] };
  report.engines[engine] = out;
  console.log(`\n== ${engine} ${browser.version()} ==`);

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(base);
  out.support = await page.evaluate(() =>
    Object.fromEntries(
      ["gzip", "deflate", "deflate-raw"].map((format) => {
        try {
          new CompressionStream(format);
          new DecompressionStream(format);
          return [format, true];
        } catch {
          return [format, false];
        }
      }),
    ),
  );
  console.log("CompressionStream support", out.support);
  assert.ok(out.support.deflate, "v2 compression needs the zlib \"deflate\" format");

  // The public share action, unchanged: seed a synthetic Guest collection and create a link.
  await page.evaluate((c) => localStorage.setItem("edenforge-collection", JSON.stringify({ state: { collection: c }, version: 1 })), shared[0][1]);
  await page.reload();
  await page.getByRole("button", { name: "Share collection" }).first().click();
  const create = page.getByRole("button", { name: "Create link" });
  if (await create.count()) await create.first().click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Snapshot link"]')?.value, null, { timeout: 15000 });
  out.shareAction = await page.inputValue('input[aria-label="Snapshot link"]');
  assert.ok(new URL(out.shareAction).hash.startsWith("#collection=1."), "the share action must still produce v1 links");
  console.log("share action emits", new URL(out.shareAction).hash.slice(0, 14));
  await context.close();

  for (const row of rows) {
    // Browser-side compression of the same body, for size and cost.
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(base);
    const compressed = await p.evaluate(async ({ body, runs }) => {
      const bytes = Uint8Array.from(body);
      const times = [];
      let size = 0;
      for (let i = 0; i < runs; i++) {
        const t = performance.now();
        const out = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
        times.push(performance.now() - t);
        size = out.length;
      }
      return { size, ms: times.sort((a, b) => a - b)[Math.floor(times.length / 2)] };
    }, { body: [...row.body], runs });
    await ctx.close();

    const expected = owned(row.snap);
    const results = {};
    for (const [label, url] of [["v1", row.v1], ["v2", row.v2], ["v2 uncompressed", row.v2raw]]) {
      if (!url) continue;
      const times = [];
      let last;
      for (let i = 0; i < runs; i++) {
        last = await openLink(browser, url);
        assert.ok(!last.unavailable, `${engine} ${row.name} ${label}: link unavailable`);
        assert.equal(last.count, expected, `${engine} ${row.name} ${label}: owned count`);
        assert.deepEqual(last.stored, [], `${engine} ${row.name} ${label}: the shared view wrote to storage`);
        assert.deepEqual(last.errors, [], `${engine} ${row.name} ${label}: console errors`);
        times.push(last.elapsed);
      }
      results[label] = { href: last.href, openMs: median(times) };
    }
    out.cases.push({ name: row.name, owned: expected, body: row.body.length, browserDeflate: compressed, ...results });
    console.log(
      row.name.padEnd(54),
      `v1 ${results.v1?.href ?? "—"}`.padEnd(10),
      `v2 ${results.v2.href}`.padEnd(9),
      `raw ${results["v2 uncompressed"].href}`.padEnd(10),
      `open v1 ${results.v1?.openMs ?? "—"} ms / v2 ${results.v2.openMs} ms`,
      `deflate ${compressed.ms.toFixed(2)} ms`,
    );
  }
  await browser.close();
}
fs.mkdirSync(".playwright-cli", { recursive: true });
fs.writeFileSync(".playwright-cli/guest-links-v2-report.json", JSON.stringify(report, null, 2));
console.log("\nReport: .playwright-cli/guest-links-v2-report.json");
