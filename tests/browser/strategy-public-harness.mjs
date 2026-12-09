// Shared by the P6 browser checks. Synthetic data only; every external request is blocked and recorded.
// Chromium via playwright-core from the global @playwright/cli install.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(
  process.env.PLAYWRIGHT_CORE_DIR ??
    path.join(
      process.env.APPDATA ?? "",
      "npm/node_modules/@playwright/cli/node_modules/playwright-core/",
    ),
);
export const { chromium } = require("playwright-core");

export const out = path.resolve(".playwright-cli/p6");
export const shots = path.join(out, "screenshots");
fs.mkdirSync(shots, { recursive: true });

const demo = JSON.parse(fs.readFileSync("public/data/characters.v1.json", "utf8"));
export const catalogForms = demo.forms;

/** A deterministic 32-character base64url capability. */
export const tokenFor = (name) =>
  createHash("sha256").update("p6-fixture-" + name).digest("base64url").slice(0, 32);

// PostgreSQL writes a timestamptz inside jsonb with microseconds and a numeric offset, never a bare "Z".
const future = (days) => new Date(Date.now() + days * 86_400_000).toISOString().replace("Z", "789+00:00");

function snapshotOf(ids, disclosure, extraUnknown = 0) {
  const forms = ids.map((formId, i) => ({
    formId,
    awakened: disclosure.stellar ? i % 3 === 0 : null,
    rarity: disclosure.rarity ? 2 + (i % 4) : null,
    points: disclosure.points ? (i * 7) % 256 : null,
  }));
  for (let i = 0; i < extraUnknown; i++)
    forms.push({
      formId: `fixture-missing-form-${i}`,
      awakened: disclosure.stellar ? false : null,
      rarity: disclosure.rarity ? 3 : null,
      points: disclosure.points ? 1 : null,
    });
  return { version: 1, disclosure, forms };
}

const videoA = { id: "dQw4w9WgXcQ", start: 75, note: "How the first phase should look" };
const videoB = { id: "9bZkp7q19f0", note: "Second phase, no timestamp" };
const videoC = { id: "M7lc1UVf-VE", start: 3725 };

export function openRequest(name, over = {}) {
  const ids = catalogForms.slice(0, over.forms ?? 40).map((f) => f.id);
  return {
    status: "open",
    id: randomUUID(),
    title: over.title ?? "Beat the Corrupted Guardian without healing",
    description:
      over.description ??
      "I keep losing at phase three.\n\nThe party has to survive two enrages with no healer, so I need guidance on order and timing.",
    constraints: over.constraints ?? [
      "No healer in the formation",
      "Only forms from this list",
      "Must clear under 25 turns",
    ],
    videos: over.videos ?? [videoA, videoB],
    snapshot: snapshotOf(
      ids,
      over.disclosure ?? { stellar: true, rarity: true, points: false },
      over.unknown ?? 0,
    ),
    snapshotVersion: 3,
    expiresAt: future(20),
  };
}

const longWord = "Supercalifragilisticexpialidocious".repeat(4);
export const fixtures = {
  open: () => openRequest("open"),
  long: () =>
    openRequest("long", {
      title: ("Unbreakable " + longWord).slice(0, 120),
      description: ("A very long paragraph about the strategy. " + longWord + " ").repeat(40).slice(0, 2000),
      constraints: Array.from({ length: 8 }, (_, i) => `Constraint ${i + 1}: ${longWord}`.slice(0, 120)),
      videos: [videoA, videoB, videoC],
    }),
  large: () => openRequest("large", { forms: catalogForms.length, unknown: 300 }),
  none: () => openRequest("none", { forms: 0, videos: [] }),
  hidden: () => openRequest("hidden", { disclosure: { stellar: false, rarity: false, points: false } }),
  badVideo: () => openRequest("bad", { videos: [videoA, { id: "short" }, "nonsense"] }),
  closed: () => ({ status: "closed", title: "A request that has been closed by its author" }),
  expired: () => ({ status: "expired", title: "A request that reached its end date" }),
};

export const cookieFree = { stellar: true };

const embedPage = (url) =>
  `<!doctype html><title>synthetic player</title><body style="margin:0;display:grid;place-items:center;height:100vh;font:14px system-ui">Synthetic player placeholder<br><small>${url}</small></body>`;

/**
 * Installs the network model on a context:
 *  - same-origin requests pass, except the API routes below which are answered from fixtures;
 *  - the exact embed host is answered with a placeholder page (no real playback);
 *  - everything else is aborted and recorded in `log.external`.
 */
export async function install(context, origin, options = {}) {
  const log = {
    external: [],
    youtube: [],
    resolves: [],
    apiWrites: [],
    requests: [],
    sameOriginFailures: [],
  };
  const state = {
    /** token -> {status, body} or a function */
    resolve: options.resolve ?? {},
    session: options.session ?? { account: null, cloud: false },
    resolveDelay: 0,
    signInReturnsTo: null,
  };
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    log.requests.push({ method: request.method(), url: url.origin + url.pathname, resource: request.resourceType() });
    if (url.origin === origin) {
      if (url.pathname === "/api/strategy-requests/resolve") {
        let body = {};
        try {
          body = JSON.parse(request.postData() ?? "{}");
        } catch {}
        log.resolves.push({
          method: request.method(),
          url: request.url(),
          body,
          referer: request.headers().referer ?? null,
          credentials: request.headers().cookie ? "cookie" : "none",
        });
        // `real` leaves the resolver alone: the answer is the real route over the real database.
        if (options.real) return route.continue();
        const entry = state.resolve[body.token];
        if (state.resolveDelay) await new Promise((r) => setTimeout(r, state.resolveDelay));
        const e = typeof entry === "function" ? entry() : entry;
        if (e === "abort") return route.abort("failed");
        if (!e) return route.fulfill({ status: 404, json: { error: "request-unavailable" } });
        return route.fulfill({
          status: e.status ?? 200,
          headers: { "cache-control": "private, no-store" },
          json: e.body,
        });
      }
      if (url.pathname === "/api/auth/session")
        return route.fulfill({ status: 200, json: state.session, headers: { "cache-control": "no-store" } });
      if (url.pathname === "/api/auth/sign-in/social") {
        log.apiWrites.push({ method: request.method(), path: url.pathname });
        return route.fulfill({
          status: 200,
          json: { url: state.signInReturnsTo ?? `${origin}/?auth=complete`, redirect: true },
        });
      }
      if (url.pathname.startsWith("/api/") && request.method() !== "GET")
        log.apiWrites.push({ method: request.method(), path: url.pathname });
      return route.continue();
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.origin === "https://www.youtube-nocookie.com" && url.pathname.startsWith("/embed/")) {
      log.youtube.push(url.href);
      return route.fulfill({ status: 200, contentType: "text/html", body: embedPage(url.pathname) });
    }
    log.external.push(request.url());
    return route.abort("blockedbyclient");
  });
  context.on("requestfailed", (request) => {
    const url = new URL(request.url());
    // ERR_ABORTED (and WebKit's "Load request cancelled") is the page cancelling its own request (unmount, navigation), never a failure the visitor sees.
    if (url.origin === origin && !/ERR_ABORTED|cancelled|NS_BINDING_ABORTED/i.test(request.failure()?.errorText ?? ""))
      log.sameOriginFailures.push(`${request.method()} ${url.pathname} ${request.failure()?.errorText}`);
  });
  return { log, state };
}

/** Collects CSP violations and console problems inside the page. */
export async function watch(page) {
  const problems = { console: [], violations: [], pageErrors: [] };
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.__violations.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        disposition: event.disposition,
      }),
    );
  });
  page.on("console", (message) => {
    if (message.type() === "error") problems.console.push(message.text());
  });
  page.on("pageerror", (error) => problems.pageErrors.push(String(error)));
  problems.collect = async () => {
    const found = await page.evaluate(() => window.__violations ?? []).catch(() => []);
    problems.violations.push(...found);
    return problems.violations;
  };
  return problems;
}

/** In-page audit: overflow, names, touch targets. */
export const audit = (width) => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !el.closest("[hidden]") && !el.closest(".sr-only");
  };
  const nameOf = (el) => {
    const labelled = el.getAttribute("aria-labelledby");
    if (labelled)
      return labelled
        .split(" ")
        .map((i) => document.getElementById(i)?.textContent ?? "")
        .join(" ")
        .trim();
    return (el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || "").replace(/\s+/g, " ");
  };
  const problems = [];
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth + 1) problems.push(`horizontal scroll ${root.scrollWidth} > ${root.clientWidth}`);
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > width + 1 || r.left < -1) {
      const own = el.closest("[data-overflow-ok]");
      if (!own) problems.push(`outside viewport: <${el.tagName.toLowerCase()}> ${el.className?.toString().slice(0, 40)} ${Math.round(r.left)}-${Math.round(r.right)}`);
    }
  }
  const interactive = [...document.querySelectorAll("a[href],button,input,select,textarea,[role=button],[tabindex]:not([tabindex='-1'])")].filter(visible);
  for (const el of interactive) {
    const label = nameOf(el);
    if (!label) problems.push(`unnamed ${el.tagName.toLowerCase()}`);
    const r = el.getBoundingClientRect();
    const min = width < 1024 ? 44 : 36;
    if ((r.height < min - 0.5 || r.width < min - 0.5) && !el.closest("[data-target-ok]"))
      problems.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${label.slice(0, 40)}`);
  }
  return problems.slice(0, 12);
};

export function checker() {
  const results = { passed: 0, failed: [], notes: [] };
  const check = (ok, message) => {
    if (ok) results.passed++;
    else results.failed.push(message);
  };
  return { results, check };
}
