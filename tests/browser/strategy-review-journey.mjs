// Usage: node tests/browser/strategy-review-journey.mjs <origin>
//   (started by: node tests/browser/run-strategy-contribution.mjs <port> --script=tests/browser/strategy-review-journey.mjs)
// P9a journeys over the real /requests route of a production build: the requester reads, marks and moderates the
// proposals of one request. The session and the P3/P4 requester API are deterministic fixtures answered inside the
// browser (mocked UI evidence; no database). The fake service keeps the observable rules of
// strategy_request_command and strategy_marker_command: the generation is checked first, then the receipt (same
// identity and bytes replay the original answer, other bytes conflict), then the expected request revision; markers
// never move a watermark back. Synthetic data only, local origins only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { catalogForms, checker, chromium, install, openRequest, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const out = path.resolve(".playwright-cli/p9a");
const shots = path.join(out, "screenshots");
fs.mkdirSync(shots, { recursive: true });
const { results, check } = checker();
const only = process.env.JOURNEY_ONLY ? new Set(process.env.JOURNEY_ONLY.split(",")) : null;
const browser = await chromium.launch({ headless: true });
const future = new Date(Date.now() + 3_600_000).toISOString();
const person = (id) => ({ account: { id, name: `Traveller ${id}`, email: `${id}@example.test`, expiresAt: future }, cloud: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const distinct = [...new Map(catalogForms.slice(0, 40).filter((f) => !["akane", "dewey"].includes(f.identityId ?? f.id)).map((f) => [f.identityId ?? f.id, f.id])).values()];

function uuidv7() {
  const b = Buffer.from(randomUUID().replace(/-/g, ""), "hex");
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A fake requester service for one request owned by `owner`. */
function service(owner) {
  const base = openRequest("p9a", { videos: [] });
  let generation = randomUUID();
  const request = {
    id: uuidv7(),
    title: "Beat the Corrupted Guardian without healing",
    description: base.description,
    constraints: base.constraints,
    acceptGuests: true,
    status: "open",
    createdAt: now(),
    updatedAt: now(),
    expiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    revision: 1,
    snapshotVersion: 3,
    linkGeneration: 1,
    snapshot: base.snapshot,
    snapshotRefreshedAt: now(),
  };
  const proposals = new Map();
  const blocks = new Map();
  const aliases = new Map();
  const receipts = new Map();
  const log = { moderation: [], commands: [], markers: [], reads: [] };
  // failNext/postDelay apply to request and moderation commands, markerFail/markerDelay to markers.
  // readDelay/readFail/beforeRead are one-shot per read ("all", "new", "hidden", "contributors").
  const control = { failNext: null, postDelay: 0, lateMs: 4000, quota: false, capacity: false, markerDelay: 0, markerFail: null, readDelay: {}, readFail: {}, beforeRead: {} };
  log.byAccount = [];
  log.lateAnswers = [];
  control.markerHold = 0;
  // Controlled ordering (F41-6 reopened): promises the test settles, instead of fixed delays.
  // markerLatch: the marker is decided on arrival and answered when the promise settles; with markerLatchFail the
  // late answer is that failure instead and nothing is committed.
  // readGate[key]: the read waits for the promise before it is computed. readHold[key] = { promise, computed }:
  // the read is computed on arrival (computed() is then called) and delivered when the promise settles.
  control.markerLatch = null;
  control.markerLatchFail = null;
  control.readGate = {};
  control.readHold = {};
  // postLatch: a request or moderation command is decided on arrival and answered when the promise settles; with
  // postLatchFail the late answer is that failure instead and nothing is committed (F43-1).
  control.postLatch = null;
  control.postLatchFail = null;
  let handles = 0;

  const unreadOf = (p) => p.state === "active" && p.revision > p.seenRevision;
  const summary = () => ({
    id: request.id,
    title: request.title,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    expiresAt: request.expiresAt,
    revision: request.revision,
    snapshotVersion: request.snapshotVersion,
    linkGeneration: request.linkGeneration,
    unread: [...proposals.values()].filter(unreadOf).length,
    proposals: [...proposals.values()].filter((p) => p.state === "active").length,
  });
  const detail = () => ({
    ...summary(),
    description: request.description,
    constraints: request.constraints,
    acceptGuests: request.acceptGuests,
    videos: [],
    snapshot: request.snapshot,
    snapshotRefreshedAt: request.snapshotRefreshedAt,
    snapshotHistory: [],
    keyVersionAvailable: true,
  });
  const row = (p) => ({
    proposalId: p.proposalId,
    handle: p.handle,
    alias: p.alias,
    guest: p.guest ?? false,
    content: p.state === "withdrawn" ? { version: 1, withdrawn: true } : p.content,
    snapshotVersion: p.snapshotVersion,
    revision: p.revision,
    state: p.state,
    earlierSnapshot: p.snapshotVersion < request.snapshotVersion,
    unread: unreadOf(p),
    seenRevision: p.seenRevision,
    savedRevision: p.savedRevision,
    savedAt: p.savedAt,
    hidden: p.hidden,
    blocked: blocks.has(p.handle),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  });
  const visible = (p, filter) => {
    const blocked = blocks.has(p.handle);
    if (filter === "hidden") return p.hidden || blocked;
    if (filter === "new") return !p.hidden && !blocked && p.state === "active" && p.revision > p.seenRevision;
    return !p.hidden && !blocked;
  };
  const touch = () => {
    request.revision += 1;
    request.updatedAt = now();
  };

  /** One P3/P4 command under the receipt contract. Returns [status, json, commit?]. */
  function command(account, body, kind) {
    const cmd = body.command;
    if (account !== owner) return [404, { error: "request-unavailable" }];
    if (cmd.generation !== generation) return [409, { error: "stale-generation" }];
    const raw = JSON.stringify(cmd);
    const held = receipts.get(cmd.commandId);
    if (held) return held.raw === raw ? [200, held.receipt] : [409, { error: "command-conflict" }];
    const op = cmd.operation;
    // strategy_marker_command: 24 hours; strategy_request_command: 168 hours (migration 0015).
    const issued = Number.parseInt(cmd.commandId.slice(0, 8) + cmd.commandId.slice(9, 13), 16);
    if (issued + (kind === "marker" ? 24 : 168) * 3_600_000 <= Date.now()) return [409, { error: "command-expired" }];
    if (kind === "marker") {
      const p = proposals.get(op.proposalId);
      if (!p || p.state !== "active") return [404, { error: "proposal-unavailable" }];
      if (op.revision > p.revision) return [409, { error: "proposal-conflict" }];
      const changed = op.revision > p.seenRevision;
      p.seenRevision = Math.max(p.seenRevision, op.revision);
      const receipt = { kind: "seen", generation, commandId: cmd.commandId, requestId: request.id, proposalId: p.proposalId, revision: op.revision, seenRevision: p.seenRevision, savedRevision: p.savedRevision, savedAt: p.savedAt, changed };
      receipts.set(cmd.commandId, { raw, receipt });
      return [200, receipt];
    }
    if (op.expectedRevision !== request.revision) return [409, { error: "revision-conflict" }];
    if (control.quota) return [429, { error: "quota-exceeded" }];
    if (control.capacity) return [429, { error: "receipt-capacity" }];
    // A command whose target state already holds commits a receipt without moving the revision (changed=false).
    let changed = true;
    if (kind === "moderation") {
      if (op.kind === "hide" || op.kind === "restore") {
        const p = proposals.get(op.proposalId);
        if (!p || p.state !== "active") return [404, { error: "proposal-unavailable" }];
        changed = p.hidden !== (op.kind === "hide");
        p.hidden = op.kind === "hide";
      } else {
        if (![...proposals.values()].some((p) => p.handle === op.handle)) return [404, { error: "contributor-unavailable" }];
        changed = blocks.has(op.handle) !== (op.kind === "block");
        if (op.kind === "block") blocks.set(op.handle, blocks.get(op.handle) ?? now());
        else blocks.delete(op.handle);
      }
    } else if (op.kind === "edit") {
      request.title = op.metadata.title;
      request.description = op.metadata.description;
      request.constraints = op.metadata.constraints ?? [];
      request.acceptGuests = op.metadata.acceptGuests ?? request.acceptGuests;
    } else if (op.kind === "close") {
      changed = request.status === "open";
      request.status = "closed";
    } else return [400, { error: "invalid-input" }];
    if (changed) touch();
    const receipt =
      kind === "moderation"
        ? { kind: op.kind, generation, commandId: cmd.commandId, requestId: request.id, revision: request.revision, snapshotVersion: request.snapshotVersion, linkGeneration: request.linkGeneration }
        : { generation, commandId: cmd.commandId, requestId: request.id, revision: request.revision, snapshotVersion: request.snapshotVersion, linkGeneration: request.linkGeneration, deleted: false };
    receipts.set(cmd.commandId, { raw, receipt });
    return [200, receipt];
  }

  async function handler(route, url, req) {
    const account = req.headers()["x-edenforge-account"];
    const method = req.method();
    const p = url.pathname;
    log.byAccount.push(`${account} ${method} ${p.replace(/[0-9a-f-]{36}/g, ":id")}${url.search}`);
    const readKey = p.endsWith("/proposals")
      ? (url.searchParams.get("filter") ?? "all")
      : p.endsWith("/contributors")
        ? "contributors"
        : p === "/api/strategy-requests"
          ? "overview"
          : /^\/api\/strategy-requests\/[0-9a-f-]{36}$/.test(p)
            ? "detail"
            : null;
    if (readKey && method === "GET") {
      const delay = control.readDelay[readKey];
      delete control.readDelay[readKey];
      if (delay) await wait(delay);
      const gate = control.readGate[readKey];
      delete control.readGate[readKey];
      if (gate) await gate;
      const hold = control.readHold[readKey];
      delete control.readHold[readKey];
      if (hold) {
        const real = route;
        route = {
          fulfill: async (response) => {
            hold.computed?.();
            await hold.promise;
            return real.fulfill(response);
          },
        };
      }
      const hook = control.beforeRead[readKey];
      delete control.beforeRead[readKey];
      hook?.();
      if (control.readFail[readKey]) {
        delete control.readFail[readKey];
        return route.fulfill({ status: 502, body: "Bad gateway" });
      }
    }
    if (p === "/api/strategy-requests" && method === "GET")
      return route.fulfill({
        json: { generation, openLimit: 3, retainedLimit: 20, unread: account === owner ? summary().unread : 0, requests: account === owner ? [summary()] : [] },
      });
    const body = method === "POST" ? JSON.parse(req.postData() ?? "{}") : null;
    if (p === "/api/strategy-requests" && method === "POST") {
      if (body.action === "link")
        return account === owner
          ? route.fulfill({ json: { requestId: request.id, linkGeneration: request.linkGeneration, url: `${origin}/r#r=${"x".repeat(32)}` } })
          : route.fulfill({ status: 404, json: { error: "request-unavailable" } });
      if (body.action !== "command") return null;
      log.commands.push(JSON.stringify(body.command));
      return answer(route, () => command(account, body, "request"));
    }
    const m = p.match(/^\/api\/strategy-requests\/([0-9a-f-]{36})(\/[a-z]+)?$/);
    if (!m) return null;
    if (m[1] !== request.id || account !== owner) return route.fulfill({ status: 404, json: { error: "request-unavailable" } });
    if (!m[2] && method === "GET") return route.fulfill({ json: detail() });
    if (m[2] === "/proposals" && method === "GET") {
      const filter = url.searchParams.get("filter") ?? "all";
      log.reads.push(filter);
      const rows = [...proposals.values()].filter((x) => visible(x, filter)).sort((a, b) => (a.proposalId < b.proposalId ? 1 : -1)).map(row);
      return route.fulfill({ json: { generation, requestId: request.id, revision: request.revision, snapshotVersion: request.snapshotVersion, filter, proposals: rows, nextBefore: null, activeLimit: 100, perContributorLimit: 3 } });
    }
    if (m[2] === "/contributors" && method === "GET") {
      const contributors = [...new Set([...proposals.values()].map((x) => x.handle))].map((handle) => {
        const mine = [...proposals.values()].filter((x) => x.handle === handle);
        return { handle, guest: mine[0].guest ?? false, alias: mine.at(-1).alias, aliasHistory: [...aliases.get(handle)].filter((alias) => alias !== mine.at(-1).alias).slice(-3), blocked: blocks.has(handle), blockedAt: blocks.get(handle) ?? null, proposals: mine.filter((x) => x.state === "active").length, firstSeenAt: mine[0].createdAt };
      });
      return route.fulfill({ json: { generation, requestId: request.id, revision: request.revision, contributors } });
    }
    if (m[2] === "/moderation" && method === "POST") {
      const kind = body.command.operation.kind === "seen" ? "marker" : "moderation";
      (kind === "marker" ? log.markers : log.moderation).push(JSON.stringify(body.command));
      if (kind === "marker") {
        // Captured when the request arrives, so a later marker is not affected by this one's controls.
        const d = control.markerDelay;
        const fail = control.markerFail;
        const hold = control.markerHold;
        const latch = control.markerLatch;
        const latchFail = control.markerLatchFail;
        control.markerDelay = 0;
        control.markerFail = null;
        control.markerHold = 0;
        control.markerLatch = null;
        control.markerLatchFail = null;
        if (latch) {
          const decided = latchFail ? [latchFail.status, { error: latchFail.code }] : command(account, body, kind);
          await latch;
          log.lateAnswers.push(Date.now());
          return route.fulfill({ status: decided[0], json: decided[1] });
        }
        if (d) await wait(d);
        if (fail === "drop") return route.abort("failed");
        if (fail) return route.fulfill({ status: fail.status, json: { error: fail.code } });
        // markerHold: the server commits now; its answer reaches the browser later.
        const [status, json] = command(account, body, kind);
        if (hold) {
          await wait(hold);
          log.lateAnswers.push(Date.now());
        }
        return route.fulfill({ status, json });
      }
      return answer(route, () => command(account, body, kind));
    }
    return null;
  }
  async function answer(route, run) {
    const fail = control.failNext;
    control.failNext = null;
    const latch = control.postLatch;
    const latchFail = control.postLatchFail;
    control.postLatch = null;
    control.postLatchFail = null;
    if (latch) {
      const decided = latchFail ? [latchFail.status, { error: latchFail.code }] : run();
      await latch;
      return route.fulfill({ status: decided[0], json: decided[1] });
    }
    if (control.postDelay) {
      const d = control.postDelay;
      control.postDelay = 0;
      await wait(d);
    }
    // "drop": the connection failed before the server ran anything.
    if (fail === "drop") return route.abort("failed");
    // "edge429": the Vercel firewall refused the request before the function ran: no API body (F44-1).
    if (fail === "edge429") return route.fulfill({ status: 429, body: "" });
    // "late": the connection failed, but the request is still on its way and commits later.
    if (fail === "late") {
      setTimeout(run, control.lateMs);
      return route.abort("failed");
    }
    const [status, json] = run();
    // "after-commit": it ran, but the answer was lost.
    if (fail === "after-commit") return route.fulfill({ status: 502, body: "Bad gateway" });
    // "commit-408": it ran, and an intermediary answered a body-less 408 (F44-3): not the service's answer.
    if (fail === "commit-408") return route.fulfill({ status: 408, body: "" });
    return route.fulfill({ status, json });
  }
  function seed(handle, alias, name, over = {}) {
    if (handle === undefined) handle = ++handles;
    if (!aliases.has(handle)) aliases.set(handle, new Set());
    aliases.get(handle).add(alias);
    const formIds = over.forms ?? distinct.slice(handle % 5, (handle % 5) + 4);
    const p = {
      proposalId: uuidv7(),
      handle,
      alias,
      guest: over.guest ?? false,
      content: {
        version: 1,
        team: {
          version: 1,
          name,
          slots: Array.from({ length: 6 }, (_, i) => ({ assignment: formIds[i] ? { formId: formIds[i], ...(over.builds?.[i] ? { build: over.builds[i] } : {}) } : null })),
          sidekicks: { main: null, sub: null },
          ...(over.notes ? { strategyNotes: over.notes } : {}),
        },
        ...(over.guidance ? { guidance: over.guidance } : {}),
        ...(over.videos ? { videos: over.videos } : {}),
      },
      snapshotVersion: over.snapshotVersion ?? request.snapshotVersion,
      revision: over.revision ?? 1,
      seenRevision: over.seenRevision ?? 0,
      savedRevision: over.savedRevision ?? null,
      savedAt: over.savedRevision ? now() : null,
      hidden: over.hidden ?? false,
      state: "active",
      createdAt: now(),
      updatedAt: now(),
    };
    proposals.set(p.proposalId, p);
    return p;
  }
  return {
    request,
    proposals,
    log,
    control,
    seed,
    handler,
    get generation() {
      return generation;
    },
    restore: () => void (generation = randomUUID()),
    edit: (p, name) => {
      p.content = { ...p.content, team: { ...p.content.team, name } };
      p.revision += 1;
      p.updatedAt = now();
    },
    withdraw: (p) => {
      p.state = "withdrawn";
      p.revision += 1;
    },
    /** Someone else (another tab, another device) moves the request. */
    hideElsewhere: (p) => {
      p.hidden = true;
      touch();
    },
    bump: touch,
  };
}

async function start({ width = 1280, height = 900, account = "owner-a", api } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  api ??= service(account);
  const installed = await install(context, origin, { resolve: {}, session: person(account) });
  await context.route(/\/api\/strategy-requests(\/[^?]*)?(\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/strategy-requests/contributions") || url.pathname === "/api/strategy-requests/resolve") return route.fallback();
    const done = await api.handler(route, url, route.request());
    if (done === null) return route.fallback();
  });
  const page = await context.newPage();
  const problems = await watch(page);
  return { context, page, problems, api, ...installed };
}

const finish = async (ctx, label) => {
  await ctx.problems.collect();
  // P10-A: every document carries the CSP, so every flow of this journey runs under it.
  check(ctx.problems.violations.length === 0, `${label}: CSP violations ${JSON.stringify(ctx.problems.violations).slice(0, 300)}`);
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors.join("|").slice(0, 300)}`);
  const unexpected = ctx.problems.console.filter((l) => !/502|503|Bad Gateway|401|403|408|409|404|429|ERR_FAILED/.test(l));
  check(unexpected.length === 0, `${label}: console errors ${unexpected.join("|").slice(0, 300)}`);
  check(ctx.log.external.length === 0, `${label}: external requests ${ctx.log.external.join(",")}`);
  await ctx.context.close();
};
const run = async (key, label, body, opts) => {
  if (only && !only.has(key)) return;
  const ctx = await start(opts);
  try {
    await body(ctx);
  } catch (error) {
    check(false, `${label}: threw ${String(error?.stack ?? error).slice(0, 600)}`);
    await ctx.page.screenshot({ path: path.join(shots, `fail-${key}.png`) }).catch(() => {});
  }
  await finish(ctx, label);
};

const openDetail = async (ctx) => {
  await ctx.page.goto(`${origin}/requests?r=${ctx.api.request.id}`);
  await ctx.page.locator("[data-proposal-list]").waitFor({ timeout: 30000 });
};
const openReader = async (ctx, p) => {
  await ctx.page.goto(`${origin}/requests?r=${ctx.api.request.id}&proposal=${p.proposalId}`);
  await ctx.page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
};
const rows = (page) => page.locator("[data-proposal-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-proposal-row")));
const filterTo = async (page, f) => {
  await page.locator(`[data-filter="${f}"]`).click();
  await page.waitForFunction((f) => document.querySelector(`[data-filter="${f}"]`)?.getAttribute("aria-pressed") === "true", f);
  await page.waitForFunction(() => !document.body.textContent.includes("Loading proposals…"));
};
// Past the 15 s staleTime, then a focus return: the way a real tab picks up changes.
const refocus = async (page) => {
  await wait(15_500);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
};
// waitForLoadState("networkidle") resolves at once after a client navigation, so wait for the reader's own fresh
// read to finish and leave time for the marker or command it triggers.
const settle = async (page) => {
  await page.waitForFunction(() => !document.body.textContent.includes("Checking for the latest version"), null, { timeout: 20000 }).catch(() => {});
  await wait(1200);
};
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (fn()) return true;
  return false;
};
const ops = (list) => list.map((raw) => JSON.parse(raw));
const moderate = async (page, kind) => {
  await page.locator(`[data-moderate="${kind}"]`).click();
  await page.locator(`[data-moderation-dialog="${kind}"]`).waitFor();
};
// Waits for the reader to say its reads disagree or failed, and asks for a coherent reread. Returns whether it did.
const reread = async (page, reason) => {
  const shown = await page.locator(`[data-authority=${reason}]`).waitFor({ timeout: 8000 }).then(() => true, () => false);
  if (shown) await page.getByRole("button", { name: "Read it again" }).first().click();
  return shown;
};
const markersFor = (api, p) => ops(api.log.markers).filter((m) => m.operation.proposalId === p.proposalId);
const backTo = async (page, p) => {
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).click();
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 20000 });
};
const confirmButton = (page) => page.getByRole("dialog").getByRole("button").last();

/* ------------------------------------------------ 1. filters, rows and the unread arithmetic */
await run("filters", "P9a 1 filters", async (ctx) => {
  const { page, api } = ctx;
  const fresh = api.seed(undefined, "Night Owl", "Shieldwall opener");
  const updated = api.seed(undefined, "Tidecaller", "Burst on turn four", { revision: 2, seenRevision: 1, savedRevision: 1 });
  const read = api.seed(undefined, "Quiet One", "Slow and steady", { seenRevision: 1 });
  const hidden = api.seed(undefined, "Loud One", "Hidden team", { hidden: true });
  const withdrawn = api.seed(undefined, "Gone", "Withdrawn team");
  api.withdraw(withdrawn);
  await openDetail(ctx);
  const all = await rows(page);
  check(all.length === 3 && [fresh, updated, read].every((p) => all.includes(p.proposalId)), `1: All lists the three visible active proposals (${all.length})`);
  check(!all.includes(withdrawn.proposalId) && !(await page.content()).includes("Withdrawn team"), "1: a withdrawn proposal never reaches the list");
  const header = await page.locator("#proposals-heading").innerText();
  check(/Proposals · 4/.test(header) && /3 unread/.test(header), `1: the header shows the server's counts (${header.replace(/\s+/g, " ")})`);
  const chipsOf = (p) => page.locator(`[data-proposal-row="${p.proposalId}"]`).innerText();
  check(/\bNew\b/.test(await chipsOf(fresh)), "1: a never-read proposal is New");
  const u = await chipsOf(updated);
  check(/Updated/.test(u) && /Saved rev 1/.test(u) && /Updated since saved/.test(u), `1: an edited, saved proposal says Updated and Updated since saved (${u.replace(/\s+/g, " ")})`);
  check((await page.locator(`[data-proposal-row="${fresh.proposalId}"]`).getAttribute("data-unread")) === "true", "1: unread rows are marked");
  check((await page.locator(`[data-proposal-row="${read.proposalId}"]`).getAttribute("data-unread")) === null, "1: read rows are not");
  check(/by Night Owl · Contributor \d+/.test(await chipsOf(fresh)), "1: rows show alias and stable handle");
  await filterTo(page, "new");
  const fresh2 = await rows(page);
  check(fresh2.length === 2 && fresh2.includes(fresh.proposalId) && fresh2.includes(updated.proposalId), `1: New lists exactly the unread visible ones (${fresh2.length})`);
  await filterTo(page, "hidden");
  const h = await rows(page);
  check(h.length === 1 && h[0] === hidden.proposalId, "1: Hidden lists the hidden one");
  for (const p of api.proposals.values()) p.hidden = false;
  for (const p of [...api.proposals.values()]) api.proposals.delete(p.proposalId);
  await page.reload();
  await page.locator("[data-proposal-list]").waitFor();
  await page.locator("[data-empty=all]").waitFor({ timeout: 15000 });
  check(true, "1: the empty state is shown with nothing to read");
  // No account identifier anywhere on screen or in a proposals response.
  check(!(await page.content()).includes("owner-a@example") && !(await page.content()).includes("contributorId"), "1: no account identifier on screen");
});

/* ------------------------------------------------ 2-4. exact-revision seen markers, edits after seen, no extra markers */
await run("seen", "P9a 2-4 seen", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  const other = api.seed(undefined, "Tidecaller", "Other team");
  await openDetail(ctx);
  check(ctx.api.log.markers.length === 0, "2: listing proposals sends no marker");
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).click();
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor();
  await page.waitForFunction(() => !document.body.textContent.includes("Checking for the latest version"));
  await settle(page);
  let m = ops(api.log.markers);
  check(m.length === 1 && m[0].operation.proposalId === p.proposalId && m[0].operation.revision === 1, `2: opening marks exactly the revision shown (${JSON.stringify(m.map((x) => x.operation))})`);
  // Re-render, refocus, remount: nothing more.
  await refocus(page);
  await settle(page);
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator("[data-proposal-list]").waitFor();
  await page.goBack();
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor();
  await settle(page);
  check(api.log.markers.length === 1, `4: refocus and remount send no extra marker (${api.log.markers.length})`);
  // Edited after seen: the next open marks the new revision, never more.
  api.edit(p, "Shieldwall opener v2");
  await openReader(ctx, p);
  await page.waitForFunction(() => document.body.textContent.includes("Shieldwall opener v2"));
  await settle(page);
  m = ops(api.log.markers);
  check(m.length === 2 && m[1].operation.revision === 2, `3: an edit after seen is marked at its new revision (${m.map((x) => x.operation.revision)})`);
  check(api.proposals.get(p.proposalId).seenRevision === 2, "3: the watermark is at the revision shown");
  // Delayed marker: leave before it is answered; nothing is sent twice and the late answer changes nothing visible.
  api.control.markerDelay = 2500;
  await openReader(ctx, other);
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator("[data-proposal-list]").waitFor();
  await page.locator(`[data-proposal-row="${other.proposalId}"]`).click();
  await page.locator(`[data-proposal-reader="${other.proposalId}"]`).waitFor();
  await wait(3000);
  await settle(page);
  const forOther = ops(api.log.markers).filter((x) => x.operation.proposalId === other.proposalId);
  check(forOther.length === 1, `3: a delayed marker is not sent again on reopen (${forOther.length})`);
  check(api.proposals.get(other.proposalId).seenRevision === 1, "3: the delayed marker still lands once");
  // Stale cache: a proposal edited after the list was cached is marked at the revision the reader read fresh.
  api.edit(other, "Other team v2");
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${other.proposalId}"]`).click();
  await page.waitForFunction(() => document.body.textContent.includes("Other team v2"));
  await until(() => ops(api.log.markers).some((x) => x.operation.proposalId === other.proposalId && x.operation.revision === 2));
  await settle(page);
  const last = ops(api.log.markers).at(-1).operation;
  check(last.proposalId === other.proposalId && last.revision === 2, `2: the marker names the freshly read revision, not the cached one (${JSON.stringify(ops(api.log.markers).map((x) => [x.operation.proposalId.slice(-4), x.operation.revision]))} reads ${api.log.reads.join(",")})`);
});

/* ------------------------------------------------ 5, 8. hide and restore, with an uncertain outcome replayed exactly */
await run("hide", "P9a 5 hide", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  api.control.failNext = "after-commit";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("The outcome of your last attempt is unknown").waitFor({ timeout: 20000 });
  check((await confirmButton(page).innerText()) === "Retry the same attempt", "5: an unknown outcome offers the same attempt");
  check(api.proposals.get(p.proposalId).hidden === true, "5: (fixture) the lost answer's change did land");
  await confirmButton(page).click();
  await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 });
  const sent = api.log.moderation;
  check(sent.length === 2 && sent[0] === sent[1], "8: the retry sent the identical command, byte for byte");
  check(api.request.revision === 2, `5: the retry did not run twice (revision ${api.request.revision})`);
  await page.locator('[data-moderate="restore"]').waitFor();
  check(/You hid this proposal/.test(await page.locator("main").innerText()), "5: the reader says it is hidden");
  await moderate(page, "restore");
  await confirmButton(page).click();
  await page.getByText("Proposal restored.").waitFor({ timeout: 20000 });
  check(api.proposals.get(p.proposalId).hidden === false && ops(api.log.moderation).at(-1).operation.expectedRevision === 2, "5: restore targets the current revision");
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).waitFor();
  check(true, "5: restored proposal is back in All");
});

/* ------------------------------------------------ PR 44 F44-1: an edge refusal of the retry never releases the unknown attempt */
await run("f441", "F44-1 edge refusal of a retry", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  api.control.failNext = "after-commit";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("The outcome of your last attempt is unknown").waitFor({ timeout: 20000 });
  // The retry is refused at the edge: it never reached the service.
  api.control.failNext = "edge429";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText(/Too many attempts\. Your earlier attempt is still unconfirmed/).waitFor({ timeout: 20000 });
  await page.screenshot({ path: path.join(shots, "f44-1-after-requester.png") });
  check((await confirmButton(page).innerText()) === "Retry the same attempt", "F44-1: after an edge 429 the same attempt is still offered");
  check(api.request.revision === 2, `F44-1: the edge refusal ran nothing (revision ${api.request.revision})`);
  await confirmButton(page).click();
  await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 });
  const sent = api.log.moderation;
  check(sent.length >= 2 && sent.every((x) => x === sent[0]), `F44-1: every attempt carried the one identity (${sent.length})`);
  check(api.request.revision === 2, `F44-1: the change landed once (revision ${api.request.revision})`);
});
await run("f441", "F44-1 edge refusal of a first attempt", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  api.control.failNext = "edge429";
  await confirmButton(page).click();
  await page.getByText("Too many attempts. Try again in a minute.").first().waitFor({ timeout: 20000 });
  check(!(await page.getByText("The outcome of your last attempt is unknown").count()), "F44-1: a refused first attempt is not reported as unknown");
  check(api.proposals.get(p.proposalId).hidden !== true && api.request.revision === 1, "F44-1: nothing ran");
});

await run("f443", "F44-3 ambiguous first-attempt answer", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  // The service applied the hide; a body-less 408 came back instead of its answer.
  api.control.failNext = "commit-408";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("The outcome of your last attempt is unknown").waitFor({ timeout: 20000 });
  check(!(await page.getByText(/Something went wrong|Too many attempts/).count()), "F44-3: an ambiguous 408 is not reported as a refusal");
  check((await confirmButton(page).innerText()) === "Retry the same attempt", "F44-3: the same attempt is offered");
  // A second ambiguous answer does not mint a new identity either.
  api.control.failNext = "commit-408";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("The outcome of your last attempt is unknown").waitFor({ timeout: 20000 });
  await confirmButton(page).click();
  await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 });
  const sent = api.log.moderation;
  check(sent.length === 3 && sent.every((x) => x === sent[0]), `F44-3: every attempt carried the one identity (${sent.length})`);
  check(api.request.revision === 2, `F44-3: the hide landed once (revision ${api.request.revision})`);
});

/* ------------------------------------------------ 6. block and unblock across proposals and aliases; hide survives unblock */
await run("block", "P9a 6 block", async (ctx) => {
  const { page, api } = ctx;
  const a = api.seed(7, "Night Owl", "First alias team");
  const b = api.seed(7, "Day Lark", "Second alias team");
  const c = api.seed(7, "Day Lark", "Hidden on its own", { hidden: true });
  const other = api.seed(8, "Someone Else", "Unrelated team");
  await openReader(ctx, a);
  await moderate(page, "block");
  const op = ops([await (async () => { await confirmButton(page).click(); await page.getByText("Contributor 7 blocked.").waitFor({ timeout: 20000 }); return api.log.moderation.at(-1); })()])[0].operation;
  check(op.kind === "block" && op.handle === 7 && !("alias" in op) && !("proposalId" in op), `6: block names the handle only (${JSON.stringify(op)})`);
  await openDetail(ctx);
  const all = await rows(page);
  check(all.length === 1 && all[0] === other.proposalId, "6: every proposal of the blocked handle, under every alias, leaves All");
  await filterTo(page, "hidden");
  const h = await rows(page);
  check([a, b, c].every((p) => h.includes(p.proposalId)), "6: they are all in Hidden");
  const card = page.locator("[data-blocked-handle='7']");
  const text = await card.innerText();
  check(/Contributor 7/.test(text) && /Night Owl/.test(text) && /Day Lark/.test(text), `6: the blocked card lists the handle with its aliases (${text.replace(/\s+/g, " ")})`);
  await card.getByRole("button", { name: "Unblock" }).click();
  await page.locator("[data-moderation-dialog=unblock]").waitFor();
  check(/stays hidden/.test(await page.getByRole("dialog").innerText()), "6: unblock says an independent hide stays");
  await confirmButton(page).click();
  await page.getByText("Contributor 7 unblocked.").waitFor({ timeout: 20000 });
  await filterTo(page, "all");
  await page.locator(`[data-proposal-row="${a.proposalId}"]`).waitFor({ timeout: 20000 });
  await settle(page);
  const after = await rows(page);
  check(after.includes(a.proposalId) && after.includes(b.proposalId) && !after.includes(c.proposalId), "6: unblock returns them, except the one hidden on its own");
});

/* ------------------------------------------------ teams sent without an account: their own group, their name, the switch */
await run("guests", "guests", async (ctx) => {
  const { page, api } = ctx;
  const item = (domain, id) => ({ kind: "catalog", domain, id });
  const build = { catalogVersion: "fixture", armor: [item("armor", "subspace-ring")], weapon: { kind: "user-defined", name: "Their best weapon" }, grastas: [{ ...item("grastas", "boost-proficiency"), ore: item("ores", "dormant-ore") }] };
  const guest = api.seed(1, "Guest 4F2A", "Team from Guest 4F2A", { guest: true, notes: "Two healers keep everyone standing.", builds: [null, build] });
  const second = api.seed(2, "Guest 91BC", "Team from Guest 91BC", { guest: true });
  const member = api.seed(3, "Night Owl", "Shieldwall opener");
  // one of the four with points, so the cards have both kinds
  api.request.snapshot.disclosure.points = true;
  api.request.snapshot.forms.find((f) => f.formId === guest.content.team.slots[1].assignment.formId).points = 120;
  await openDetail(ctx);
  await page.locator(`[data-proposal-row="${member.proposalId}"]`).waitFor();
  check((await rows(page))[0] === member.proposalId, "guests: people who signed in come first, even when a guest is newer");
  await page.getByRole("heading", { name: "Teams from guests · 2" }).waitFor();
  const text = await page.locator(`[data-proposal-row="${guest.proposalId}"]`).innerText();
  check(/by Guest 4F2A/.test(text) && !/Contributor/.test(text) && /No account/.test(text) && /Two healers/.test(text), `guests: a row says who, that they have no account, and why (${text.replace(/\s+/g, " ")})`);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `guests: no horizontal scroll at ${width}px`);
    await page.screenshot({ path: path.join(shots, `guests-${width}.png`), fullPage: true });
  }
  // the switch acts at once and sends the rest of the request unchanged
  const accept = page.getByRole("switch", { name: /Accept teams without an account/ });
  check((await accept.getAttribute("aria-checked")) === "true", "guests: requests accept them from the start");
  await accept.click();
  await page.getByText("Only people who sign in can send you teams now.", { exact: false }).waitFor({ timeout: 20000 });
  const { operation } = JSON.parse(api.log.commands.at(-1));
  check(operation.kind === "edit" && operation.metadata.acceptGuests === false && operation.metadata.title === api.request.title && api.request.acceptGuests === false, `guests: one edit turns them off (${JSON.stringify(operation).slice(0, 200)})`);
  check(api.request.constraints.length > 0, "guests: and the rules are still there");
  await page.locator(`[data-proposal-row="${guest.proposalId}"]`).waitFor();
  await accept.click();
  await page.getByText("Anyone with the link can send you a team now.").waitFor({ timeout: 20000 });
  check(api.request.acceptGuests === true, "guests: and back on");
  // block one
  await openReader(ctx, guest);
  check(/Guest 4F2A/.test(await page.locator("main").innerText()) && !/Contributor 1/.test(await page.locator("main").innerText()), "guests: the reader names them the same way");
  // the team is a board of portraits, and each seat says in words what its card shows
  const board = page.locator("[aria-labelledby='contribution-team']");
  await board.getByText("Front line", { exact: true }).waitFor({ timeout: 30000 });
  const seats = await board.locator("li:not([data-contribution-gear] *)").allInnerTexts();
  check(seats.length === 6 && seats.slice(0, 4).every((t, i) => new RegExp(`^Front ${i + 1}: .+, (Normal|Another|Extra|Alter) `).test(t)) && seats.slice(4).every((t, i) => t.startsWith(`Reserve ${i + 1}: empty`)), `guests: six seats, four of them with who and which style (${JSON.stringify(seats).slice(0, 300)})`);
  check(/Why this team\s+Two healers/.test(await board.innerText()) && !/Not among the characters you shared/.test(await board.innerText()), "guests: the explanation is under the team, and nobody is called missing when all were shared");
  // what they shared about each one is on its card: the star and the points, and neither when it was not recorded
  const shared = seats.slice(0, 4).map((said, i) => ({ said, entry: api.request.snapshot.forms.find((f) => f.formId === guest.content.team.slots[i].assignment.formId) }));
  check(shared.every(({ said, entry }) => /Stellar Awakened/.test(said) === (entry.awakened === true) && (entry.points == null ? !/\d points/.test(said) : said.includes(`. ${entry.points} points`))) && shared.some(({ entry }) => entry.awakened) && shared.some(({ entry }) => entry.points != null), `guests: each card has the star and points they shared (${JSON.stringify(shared.map(({ said, entry }) => [said.slice(0, 80), entry.awakened, entry.points]))})`);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const fit = await board.evaluate((el) => ({ page: document.documentElement.scrollWidth <= innerWidth, cut: [...el.querySelectorAll("li span")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).position !== "absolute" && e.clientWidth > 1).length }));
    check(fit.page && fit.cut === 0, `guests: the team fits at ${width}px and no name is cut (${JSON.stringify(fit)})`);
  }
  // what each one carries is listed after the reasons, only for who carries something
  const gear = page.locator("[data-contribution-gear]");
  await gear.getByText("Subspace Ring").waitFor({ timeout: 20000 });
  const carried = await gear.innerText();
  check((await gear.getByRole("listitem").count()) >= 1 && /Their best weapon/.test(carried) && /Boost: Proficiency/.test(carried) && /Dormant Ore/i.test(carried), `guests: the gear of the one who carries some is listed (${carried.replace(/\s+/g, " ")})`);
  await gear.scrollIntoViewIfNeeded();
  await gear.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: path.join(shots, "guests-gear.png") });
  check(await gear.evaluate((el) => !!(document.querySelector("[aria-labelledby='contribution-team']").compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)), "guests: the gear comes after the team");
  await page.screenshot({ path: path.join(shots, "guests-reader.png"), fullPage: true });
  await moderate(page, "block");
  const dialog = await page.getByRole("dialog").innerText();
  check(/Block Guest 4F2A\?/.test(dialog) && /from the browser they used/.test(dialog), "guests: the dialog says how far a block on a guest reaches");
  await page.screenshot({ path: path.join(shots, "guests-block.png") });
  await confirmButton(page).click();
  await page.getByText("Guest 4F2A blocked.").waitFor({ timeout: 20000 });
  check(ops(api.log.moderation).at(-1).operation.handle === 1, "guests: the block names the handle, as for anyone");
  await openDetail(ctx);
  await page.getByRole("heading", { name: "Teams from guests · 1" }).waitFor();
  check((await rows(page)).includes(second.proposalId) && !(await rows(page)).includes(guest.proposalId), "guests: only that guest leaves the list");
  await filterTo(page, "hidden");
  const card = page.locator("[data-blocked-handle='1']");
  check(/Guest 4F2A/.test(await card.innerText()), "guests: the blocked card names them");
  await card.getByRole("button", { name: "Unblock" }).click();
  await page.locator("[data-moderation-dialog=unblock]").waitFor();
  await confirmButton(page).click();
  await page.getByText("Guest 4F2A unblocked.").waitFor({ timeout: 20000 });
  // someone outside the list is named under the team
  const outsider = catalogForms.find((f) => !api.request.snapshot.forms.some((x) => x.formId === f.id) && !(api.request.snapshot.team?.slots ?? []).some((x) => x.assignment?.formId === f.id));
  check((await page.locator("[data-contribution-gear]").count()) === 0, "guests: the list has no gear in it");
  const stray = api.seed(4, "Guest 77AA", "Team by Guest 77AA", { guest: true, forms: [outsider.id] });
  await openReader(ctx, stray);
  await page.getByText(/^Not among the characters you shared: /).waitFor({ timeout: 30000 });
  check((await page.getByText(/^Not among the characters you shared: /).innerText()).includes(outsider.name), "guests: a character the requester did not share is named under the team");
  // with nobody shared the whole game was on offer, so nobody is out of place
  const forms = api.request.snapshot.forms;
  api.request.snapshot.forms = [];
  await page.reload();
  await page.locator("[aria-labelledby='contribution-team']").getByText("Front line", { exact: true }).waitFor({ timeout: 30000 });
  check((await page.getByText(/^Not among the characters you shared/).count()) === 0, "guests: nobody is out of place when no characters were shared");
  api.request.snapshot.forms = forms;
});

/* ------------------------------------------------ 7. concurrent edit + moderation: the commandLanded regression */
await run("landed", "P9a 7 commandLanded", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  const q = api.seed(undefined, "Tidecaller", "Other team");
  const editOnce = async (text, fail) => {
    await openDetail(ctx);
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByLabel("What is going wrong?").fill(text);
    api.control.failNext = fail;
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("button", { name: "Retry the same attempt" }).first().waitFor({ timeout: 20000 });
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
  };
  // A: the edit never ran; a hide elsewhere moved the revision. Before P9a this read as "saved".
  await editOnce("An edit that never reached the server.", "drop");
  api.hideElsewhere(p);
  const before = api.log.commands.length;
  await page.getByRole("button", { name: "Reload the current state" }).first().click();
  await page.locator("[data-reconcile-verdict]").waitFor({ timeout: 20000 });
  check((await page.locator("[data-reconcile-verdict]").getAttribute("data-reconcile-verdict")) === "absent", "7: a revision moved by moderation is not reported as this edit");
  check(api.request.description !== "An edit that never reached the server.", "7: (fixture) the edit is not on the server");
  const replay = api.log.commands.slice(before);
  check(replay.length === 1 && replay[0] === api.log.commands[before - 1], "7: reconciliation replayed the held edit once, byte for byte, and committed nothing new");
  check(!(await page.content()).includes("An edit that never reached the server."), "7: the screen shows the server's description");
  // B: the edit did land, then a hide moved the revision again: the receipt proves it.
  await editOnce("An edit whose answer was lost.", "after-commit");
  api.hideElsewhere(q);
  await page.getByRole("button", { name: "Reload the current state" }).first().click();
  await page.locator("[data-reconcile-verdict=committed]").waitFor({ timeout: 20000 });
  check(api.request.description === "An edit whose answer was lost.", "7: the committed edit is confirmed through its receipt");
  // C: the receipt window is gone (another recovery generation): nothing is claimed either way.
  await editOnce("An edit across a restore.", "drop");
  api.bump();
  api.restore();
  await page.getByRole("button", { name: "Reload the current state" }).first().click();
  await page.locator("[data-reconcile-verdict=unattributed]").waitFor({ timeout: 20000 });
  check(true, "7: a moved revision that cannot be attributed is reported as unconfirmed");
});

/* ------------------------------------------------ 9. stale revision, stale generation, quota and receipt capacity */
await run("stale", "P9a 9 stale", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  api.bump();
  await refocus(page);
  await page.getByRole("dialog").getByText("This request has changed").waitFor({ timeout: 20000 });
  check(await confirmButton(page).isDisabled(), "9: a dialog pinned to an older revision cannot send");
  check(api.log.moderation.length === 0, "9: nothing was sent against the old revision");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // Quota.
  api.control.quota = true;
  await moderate(page, "hide");
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText(/many changes today/).waitFor({ timeout: 20000 });
  check(api.proposals.get(p.proposalId).hidden === false, "9: quota-exceeded is reported, and nothing changed");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  api.control.quota = false;
  // Receipt capacity (429, as service.ts answers it).
  api.control.capacity = true;
  await moderate(page, "hide");
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("Changes are paused for now").waitFor({ timeout: 20000 });
  check(api.proposals.get(p.proposalId).hidden === false && !(await confirmButton(page).innerText()).includes("Retry"), "9: receipt capacity is a named refusal: nothing changed, no retry of a spent identity is offered");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  api.control.capacity = false;
  // Stale generation.
  await page.goto(`${origin}/requests?r=${api.request.id}&proposal=${p.proposalId}`);
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor();
  await settle(page);
  await moderate(page, "hide");
  api.restore();
  await confirmButton(page).click();
  await page.waitForFunction(() => !document.querySelector("[role=dialog] [aria-busy=true]"));
  await wait(1500);
  check(api.proposals.get(p.proposalId).hidden === false, "9: a stale generation commits nothing");
  const text = await page.locator("body").innerText();
  check(!/Proposal hidden/.test(text) && /restored from a backup/.test(text), "9: a stale generation is reported, not shown as success");
});

/* ------------------------------------------------ 10-11. navigation while pending; account switch with a late answer */
await run("pending", "P9a 10-11 pending", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  const q = api.seed(undefined, "Tidecaller", "Other team");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  api.control.postDelay = 3000;
  await confirmButton(page).click();
  await page.goBack().catch(() => {});
  await page.goto(`${origin}/requests?r=${api.request.id}&proposal=${q.proposalId}`);
  await page.locator(`[data-proposal-reader="${q.proposalId}"]`).waitFor();
  await wait(3500);
  await settle(page);
  check(await page.locator('[data-moderate="hide"]').isEnabled(), "10: after navigating away, the other proposal's controls are not left locked");
  // Account switch: B sees nothing of A's request, and A's data is gone from B's screen.
  ctx.state.session = person("owner-b");
  await page.goto(`${origin}/requests?r=${api.request.id}&proposal=${p.proposalId}`);
  await page.getByText(/can’t be shown|not available/).first().waitFor({ timeout: 30000 });
  check(!(await page.content()).includes("Shieldwall opener"), "11: account B sees none of A's proposal");
  ctx.state.session = person("owner-a");
  await page.goto(`${origin}/requests?r=${api.request.id}&proposal=${q.proposalId}`);
  await page.locator(`[data-proposal-reader="${q.proposalId}"]`).waitFor({ timeout: 30000 });
  // The reader appears as soon as the proposal is read; its actions wait for the other reads (F41-3).
  const usable = await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 }).then(() => true, () => false);
  check(usable, "11: back on A, the reader is usable");
});

/* ------------------------------------------------ 12-14. withdrawal while open; closed request; cross-account 404 */
await run("withdraw", "P9a 12-14 lifecycle", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  api.withdraw(p);
  await refocus(page);
  await page.locator("[data-proposal-gone]").waitFor({ timeout: 20000 });
  check(!(await page.content()).includes("Shieldwall opener"), "12: a proposal withdrawn while open leaves the reader");
  const q = api.seed(undefined, "Tidecaller", "Closed-request team");
  api.request.status = "closed";
  api.bump();
  await openReader(ctx, q);
  // As in step 11: the actions wait for the other reads, so wait for them instead of sampling at once.
  const moderable = await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 }).then(() => true, () => false);
  const text = await page.locator("main").innerText();
  check(/This request is closed/.test(text) && moderable, "13: a closed request is still readable and moderable");
  api.request.status = "open";
  // Cross-account: a second browser context for another account.
  const other = await start({ account: "owner-b", api });
  await other.page.goto(`${origin}/requests?r=${api.request.id}&proposal=${q.proposalId}`);
  await other.page.getByText(/can’t be shown|not available/).first().waitFor({ timeout: 30000 });
  check(!(await other.page.content()).includes("Closed-request team"), "14: another account gets the request as unavailable (404)");
  await finish(other, "P9a 14 other account");
});

/* ------------------------------------------------ 15. shared reader with explicit YouTube consent */
await run("reader", "P9a 15 reader", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Guided team", {
    notes: "Open with the shield, then burst.",
    guidance: { phases: [{ title: "Opening", steps: [{ text: "Shield first", turn: 1 }] }] },
    videos: [{ id: "dQw4w9WgXcQ", note: "Watch the break", start: 30 }],
  });
  await openReader(ctx, p);
  await page.locator("[data-contribution-guidance]").waitFor();
  check((await page.locator("iframe").count()) === 0 && ctx.log.youtube.length === 0, "15: nothing loads from YouTube before Play");
  await page.locator("[data-contribution-videos]").getByRole("button", { name: /Play/ }).first().click();
  await page.locator("[data-contribution-videos] iframe").waitFor({ timeout: 15000 });
  const src = await page.locator("[data-contribution-videos] iframe").getAttribute("src");
  check(src?.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), `15: Play loads the privacy-enhanced player (${src})`);
  check((await page.locator("h1").count()) === 1 && (await page.locator("h1").innerText()) === "Guided team", "15: one page heading names the team");
});

/* ------------------------------------------------ P10-A F-P10A-1: the signed-in reader's player under the document CSP */
const cspMode = process.env.EDENFORGE_REQUEST_CSP === "enforce" ? "enforce" : "report-only";
await run("csp", `F-P10A-1 document CSP (${cspMode})`, async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Guided team", {
    guidance: { phases: [{ title: "Opening", steps: [{ text: "Shield first", turn: 1 }] }] },
    videos: [{ id: "dQw4w9WgXcQ", note: "Watch the break", start: 30 }],
  });
  const header = cspMode === "enforce" ? "content-security-policy" : "content-security-policy-report-only";
  const other = cspMode === "enforce" ? "content-security-policy-report-only" : "content-security-policy";
  // Every document is served with the one policy, in the mode this build was made with.
  const policies = [];
  for (const path of ["/", "/requests", "/teams", "/r", "/s", "/t"]) {
    const h = (await ctx.context.request.get(origin + path)).headers();
    policies.push(h[header]);
    check(!!h[header] && !h[other], `csp: ${path} is served with the ${cspMode} policy`);
  }
  check(new Set(policies).size === 1 && /frame-src https:\/\/www\.youtube-nocookie\.com(;|$)/.test(policies[0]) && !/unsafe-eval/.test(policies[0]), "csp: one policy everywhere, one frame origin, no unsafe-eval");
  // Enter by a full load of the start page, then reach the reader only by client transitions.
  await page.goto(`${origin}/`);
  await page.waitForLoadState("load");
  await page.evaluate(() => (window.__doc = "start"));
  await page.getByRole("link", { name: "Requests" }).first().click();
  await page.waitForURL(/\/requests/);
  await page.getByText(api.request.title).first().click();
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).click();
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
  check((await page.evaluate(() => window.__doc)) === "start", "csp: the reader was reached by client transitions in the start document");
  await page.locator("[data-contribution-guidance]").waitFor();
  check(ctx.log.youtube.length === 0 && (await page.locator("iframe").count()) === 0, "csp: nothing is requested from YouTube before Play");
  await page.locator("[data-contribution-videos]").getByRole("button", { name: /Play/ }).first().click();
  await page.locator("[data-contribution-videos] iframe").waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  check(ctx.log.youtube.length === 1 && ctx.log.youtube[0].startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), `csp: Play loads only the approved player (${ctx.log.youtube.join(",")})`);
  const after = await ctx.problems.collect();
  check(after.length === 0, `csp: no violation in the reader, including after Play (${JSON.stringify(after)})`);
  // zod still validates under the policy: a parse ran (the reader rendered) and the compiler stayed off.
  check((await (async () => {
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
    })()) === (cspMode === "enforce" ? "blocked" : "allowed"), "csp: eval from a page script is refused only when enforced");
  // Negative control in this document: another frame origin and another connection are refused (or reported).
  const control = await page.evaluate(async () => {
    const seen = [];
    const listener = (e) => seen.push(e.effectiveDirective + ":" + e.disposition);
    document.addEventListener("securitypolicyviolation", listener);
    const f = document.createElement("iframe");
    f.src = "https://example.invalid/blocked";
    document.body.appendChild(f);
    try {
      await fetch("https://example.invalid/x", { mode: "no-cors" });
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
    f.remove();
    document.removeEventListener("securitypolicyviolation", listener);
    window.__violations = [];
    return seen;
  });
  const want = cspMode === "enforce" ? "enforce" : "report";
  check(control.some((v) => v === "frame-src:" + want) && control.some((v) => v === "connect-src:" + want), `csp: a foreign frame and connection are ${want === "enforce" ? "blocked" : "reported"} in /requests (${control.join(",")})`);
  ctx.problems.violations.length = 0;
  ctx.log.external.length = 0;
  // Leaving the reader by a client transition removes the player.
  await page.getByRole("link", { name: "Team Builder" }).first().click();
  await page.waitForURL(/\/teams/);
  check((await page.locator("iframe").count()) === 0, "csp: no player survives leaving the reader");
  check((await page.evaluate(() => window.__doc)) === "start", "csp: still the same document");
  // The negative control is meant to fail: its own console lines are not the page's.
  ctx.problems.console = ctx.problems.console.filter((l) => !/example\.invalid|ERR_BLOCKED_BY_CLIENT|Content Security Policy|Refused to/i.test(l));
});

/* ------------------------------------------------ R1 F41-1. no premature release; no-op receipts; generation first */
const switchTo = async (ctx, account) => {
  ctx.state.session = person(account);
  await ctx.page.evaluate(() => window.dispatchEvent(new Event("focus")));
};
const editHeld = async (ctx, text, fail) => {
  const { page, api } = ctx;
  await openDetail(ctx);
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByLabel("What is going wrong?").fill(text);
  api.control.failNext = fail;
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Retry the same attempt" }).first().waitFor({ timeout: 20000 });
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
};
const reloadState = (page) => page.getByRole("button", { name: "Reload the current state" }).first().click();

await run("f411", "R1 F41-1", async (ctx) => {
  const { page, api } = ctx;
  api.seed(undefined, "Night Owl", "Shieldwall opener");
  // (a) The original POST is still on its way: an unmoved revision keeps it held, then its receipt settles it.
  api.control.lateMs = 5000;
  await editHeld(ctx, "An edit that arrives late.", "late");
  const sentBefore = api.log.commands.length;
  await reloadState(page);
  await page.locator("[data-settle-message]").waitFor({ timeout: 20000 });
  check(/can’t confirm your last change yet/.test(await page.locator("[data-settle-message]").innerText()), "F41-1a: an unmoved revision is reported as unconfirmed, not absent");
  check(api.log.commands.length === sentBefore, "F41-1a: nothing is replayed while the expected revision still matches");
  check(await page.getByRole("button", { name: "Retry the same attempt" }).first().isVisible(), "F41-1a: the identity stays held for an explicit retry");
  await wait(5500);
  check(api.request.description === "An edit that arrives late.", "F41-1a: (fixture) the original attempt committed afterwards");
  await reloadState(page);
  await page.locator("[data-reconcile-verdict=committed]").waitFor({ timeout: 20000 });
  const replays = api.log.commands.slice(sentBefore);
  check(replays.length === 1 && replays[0] === api.log.commands[sentBefore - 1], "F41-1a: the later reload replayed the same bytes and got the original receipt");

  // (b) An explicit retry while the original is still on its way sends the identical command; it commits once.
  await editHeld(ctx, "A retried edit.", "late");
  const rev = api.request.revision;
  const before = api.log.commands.length;
  await page.getByRole("button", { name: "Retry the same attempt" }).first().click();
  await page.locator("text=The outcome of the last change is unknown").waitFor({ state: "detached", timeout: 20000 });
  await wait(5500);
  check(api.log.commands[before] === api.log.commands[before - 1], "F41-1b: the explicit retry sent the exact identity and payload");
  check(api.request.revision === rev + 1, `F41-1b: the change committed once (revision ${rev} → ${api.request.revision})`);

  // (c) A recovery generation change at the same revision: no replay, nothing claimed.
  await editHeld(ctx, "An edit across a restore.", "drop");
  api.restore();
  const n = api.log.commands.length;
  await reloadState(page);
  await page.locator("[data-reconcile-verdict=unattributed]").waitFor({ timeout: 20000 });
  check(api.log.commands.length === n, "F41-1c: after a restore the old identity is never replayed");
});

await run("f411noop", "R1 F41-1 no-op", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  await openReader(ctx, p);
  await settle(page);
  // Fixture: the target state already holds on the server, at the same revision the screen was read at.
  api.proposals.get(p.proposalId).hidden = true;
  const rev = api.request.revision;
  await moderate(page, "hide");
  api.control.failNext = "after-commit";
  await confirmButton(page).click();
  await page.getByRole("dialog").getByText("The outcome of your last attempt is unknown").waitFor({ timeout: 20000 });
  check(api.request.revision === rev, "F41-1 no-op: (fixture) the hide committed a receipt without moving the revision");
  await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
  await page.getByRole("dialog").getByText(/can’t confirm your last change yet/).waitFor({ timeout: 20000 });
  check(!(await page.locator("[data-reconcile-verdict=absent]").count()), "F41-1 no-op: a successful no-op is never reported absent");
  await confirmButton(page).click();
  await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 });
  const sent = api.log.moderation;
  check(sent.length === 2 && sent[0] === sent[1] && api.request.revision === rev, "F41-1 no-op: the retry replayed the original receipt");
});

/* ------------------------------------------------ R1 F41-2. markers owned by the account lifecycle */
await run("f412", "R1 F41-2", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  // A → B → A, live, while A's marker is pending.
  api.control.markerDelay = 6000;
  await openReader(ctx, p);
  check(await until(() => api.log.markers.length === 1), "F41-2: A's first marker is in flight");
  await switchTo(ctx, "owner-b");
  await page.getByText(/can’t be shown|not available|Sign in/).first().waitFor({ timeout: 30000 });
  check(!(await page.content()).includes("Shieldwall opener"), "F41-2: live switch to B retires A's proposal");
  await switchTo(ctx, "owner-a");
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
  check(await until(() => api.log.markers.length === 2), `F41-2: back on A, the obsolete pending entry is not inherited (${api.log.markers.length})`);
  const [m1, m2] = ops(api.log.markers);
  check(m1.commandId !== m2.commandId && m2.operation.revision === 1, "F41-2: A's new session marks under a new identity, at the revision shown");
  await wait(6500);
  check(api.log.markers.length === 2, "F41-2: the late success changes nothing and sends nothing");
  check(api.proposals.get(p.proposalId).seenRevision === 1, "F41-2: the watermark is right");

  // Late refusal after cleanup.
  const q = api.seed(undefined, "Tidecaller", "Other team");
  api.control.markerDelay = 5000;
  api.control.markerFail = { status: 429, code: "quota-exceeded" };
  await openReader(ctx, q);
  check(await until(() => api.log.markers.length === 3), "F41-2: q's marker is in flight");
  await switchTo(ctx, "owner-b");
  await page.getByText(/can’t be shown|not available|Sign in/).first().waitFor({ timeout: 30000 });
  await switchTo(ctx, "owner-a");
  await page.locator(`[data-proposal-reader="${q.proposalId}"]`).waitFor({ timeout: 30000 });
  check(await until(() => api.log.markers.length === 4), "F41-2: a late refusal for the old session does not defer the new one");
  await wait(5500);
  check(api.proposals.get(q.proposalId).seenRevision === 1, "F41-2: q is marked by the new session");

  // Same-account navigation during a marker whose answer is lost: recoverable under the same identity.
  const r = api.seed(undefined, "Quiet One", "Third team");
  api.control.markerFail = "drop";
  await openReader(ctx, r);
  check(await until(() => api.log.markers.length === 5), "F41-2: r's marker was sent");
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${r.proposalId}"]`).click();
  check(await until(() => api.log.markers.length === 6), "F41-2: reopening retries the lost marker");
  const [lost, again] = ops(api.log.markers.slice(4));
  check(lost.commandId === again.commandId, "F41-2: the retry keeps the original identity");

  // Recovery generation changes: equal and lower proposal revisions are marked again, in the new generation.
  for (const [label, change] of [
    ["equal", (x) => { x.seenRevision = 0; }],
    ["lower", (x) => { x.revision = 1; x.seenRevision = 0; }],
  ]) {
    const x = api.seed(undefined, "Restored", `Restored ${label}`, { revision: label === "lower" ? 2 : 1 });
    await openReader(ctx, x);
    check(await until(() => ops(api.log.markers).some((m) => m.operation.proposalId === x.proposalId)), `F41-2 ${label}: marked once`);
    api.restore();
    change(api.proposals.get(x.proposalId));
    await page.getByRole("button", { name: "Request", exact: true }).click();
    await page.locator("[data-proposal-list]").waitFor();
    await page.locator(`[data-proposal-row="${x.proposalId}"]`).click();
    await wait(1500);
    const stale = page.locator("[data-authority=mismatch], [data-authority=failed]");
    if (await stale.count()) await page.getByRole("button", { name: "Read it again" }).first().click();
    const marked = await until(() => ops(api.log.markers).some((m) => m.operation.proposalId === x.proposalId && m.generation === api.generation), 15000);
    check(marked, `F41-2 ${label}: after a restore the revision is marked again under the new generation`);
  }
});

/* ------------------------------------------------ R2 F41-6 (reopened). an earlier generation's marker owns nothing */
// Every ordering here is controlled: a marker or a read is answered when the test settles its promise, never after a
// fixed delay. The only bounded waits are observation windows for something that must NOT happen.
const latch = () => {
  let open;
  const promise = new Promise((r) => (open = r));
  return { promise, open };
};
const gets = (api) => api.log.byAccount.filter((l) => l.includes(" GET ")).length;
const overviewGets = (api) => api.log.byAccount.filter((l) => / GET \/api\/strategy-requests$/.test(l)).length;
const markerAnswer = (page) => page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/moderation"), { timeout: 20000 });
const readAnswer = (page, filter) => page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes(`/proposals?filter=${filter}`), { timeout: 20000 });
/** Whether the session ended within the window after an answer the page has already received. */
const sessionEnded = (page, ms = 2500) => page.getByText(/session expired/i).first().waitFor({ timeout: ms }).then(() => true, () => false);
/** Holds the next marker; its late answer is a success (committed on arrival) or the named refusal. */
const holdMarker = (api, late) => {
  const held = latch();
  api.control.markerLatch = held.promise;
  if (late !== "success") api.control.markerLatchFail = { status: Number(late), code: "unauthorized" };
  return held;
};
/** Delivers a held marker answer and waits until the page has received it. */
const deliver = async (page, held) => {
  const answered = markerAnswer(page);
  held.open();
  await answered;
};
/** After a coherent reread, exactly one marker went out for `p`: the displayed revision, in the current generation. */
const marksDisplayed = async (ctx, p, label) => {
  const { page, api } = ctx;
  check(await until(() => markersFor(api, p).length === 1), `${label}: the coherent G2 reader sends its marker`);
  await settle(page);
  const sent = markersFor(api, p);
  const shown = Number(await page.locator(`[data-proposal-reader="${p.proposalId}"]`).count());
  check(sent.length === 1 && shown === 1, `${label}: exactly one marker for the proposal on screen (${sent.length})`);
  check(sent[0]?.generation === api.generation, `${label}: under the current generation`);
  check(sent[0]?.operation.revision === p.revision && api.proposals.get(p.proposalId).seenRevision === p.revision, `${label}: for exactly the displayed revision`);
};

// Cases 1, 3, 4, 5, 10. The overview (and the detail) on screen are still the G1 copies while a fresh proposals read
// has observed G2. The late G1 answer — success, 401 or 403 — owns nothing.
for (const late of ["success", "401", "403"]) {
  await run("f416", `R2 F41-6 late ${late}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F41-6 late G1 ${late}`;
    const old = api.seed(undefined, "Earlier", `G1 ${late}`);
    const next = api.seed(undefined, "Current", `G2 after ${late}`);
    const held = holdMarker(api, late);
    await openReader(ctx, old);
    check(await until(() => markersFor(api, old).length === 1), `${label}: the earlier generation's marker is in flight`);
    const g1 = api.generation;
    const overviewBefore = overviewGets(api);
    api.restore();
    // Same account, no sign-out. Reopening through the request reads the proposals again (G2); nothing asks for the
    // overview, so its cached G1 copy stays.
    await backTo(page, next);
    await page.locator("[data-authority=mismatch]").waitFor({ timeout: 20000 });
    check(overviewGets(api) === overviewBefore, `${label}: (fixture) the overview on screen is still the G1 copy`);
    check(api.log.reads.length >= 4, `${label}: (fixture) a fresh proposals read observed G2`);
    check(markersFor(api, next).length === 0, `${label}: no marker is sent while the reader's reads disagree`);
    const before = gets(api);
    await deliver(page, held);
    check(!(await sessionEnded(page)), `${label}: the late G1 answer did not end the current session`);
    check(gets(api) === before, `${label}: and refreshed nothing in G2 (${gets(api) - before} reads)`);
    check(await page.locator(`[data-proposal-reader="${next.proposalId}"]`).isVisible(), `${label}: the reader stays`);
    check(markersFor(api, next).length === 0, `${label}: and still authorizes no marker`);
    check(await reread(page, "mismatch"), `${label}: the disagreement is still shown, with a reread`);
    await marksDisplayed(ctx, next, label);
    const earlier = markersFor(api, old);
    check(earlier.length === 1 && earlier[0].generation === g1, `${label}: the G1 marker was never sent again`);
  });
}

// Case 2. The detail on screen is still the G1 copy (its reread is held) while the overview and the proposals have
// been read again in G2.
await run("f416", "R2 F41-6 detail", async (ctx) => {
  const { page, api } = ctx;
  const label = "F41-6 stale detail";
  const old = api.seed(undefined, "Earlier", "G1 detail");
  const next = api.seed(undefined, "Current", "G2 detail");
  const held = holdMarker(api, "401");
  await openReader(ctx, old);
  check(await until(() => markersFor(api, old).length === 1), `${label}: the earlier generation's marker is in flight`);
  api.restore();
  api.bump();
  await backTo(page, next);
  await page.locator("[data-authority=mismatch]").waitFor({ timeout: 20000 });
  const detail = latch();
  const computed = latch();
  api.control.readHold.detail = { promise: detail.promise, computed: computed.open };
  const overviewBefore = overviewGets(api);
  const lists = Promise.all([readAnswer(page, "all"), readAnswer(page, "hidden"), page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === "/api/strategy-requests")]);
  await page.getByRole("button", { name: "Read it again" }).first().click();
  await lists;
  await computed.promise;
  check(overviewGets(api) > overviewBefore, `${label}: (fixture) the overview and the proposals were read again in G2`);
  await page.locator("[data-authority=checking]").waitFor({ timeout: 20000 });
  check(markersFor(api, next).length === 0, `${label}: no marker while the detail is still being read`);
  await deliver(page, held);
  check(!(await sessionEnded(page)), `${label}: the late G1 401 did not end the current session`);
  check(markersFor(api, next).length === 0, `${label}: and no marker went out on an incoherent reader`);
  detail.open();
  await marksDisplayed(ctx, next, label);
});

// Case 6. G2 is observed first; then a proposals read computed in G1 arrives. It cannot bring G1 back.
await run("f416", "R2 F41-6 old read", async (ctx) => {
  const { page, api } = ctx;
  const label = "F41-6 out-of-order read";
  const old = api.seed(undefined, "Earlier", "G1 old read");
  const next = api.seed(undefined, "Current", "G2 old read");
  const held = holdMarker(api, "401");
  await openReader(ctx, old);
  check(await until(() => markersFor(api, old).length === 1), `${label}: the earlier generation's marker is in flight`);
  const g1 = api.generation;
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${next.proposalId}"]`).waitFor();
  // The reader reads All and Hidden again. All is computed in G1 and held back; the service is restored; Hidden is
  // computed in G2 and delivered first.
  const allComputed = latch();
  const allHeld = latch();
  api.control.readHold.all = { promise: allHeld.promise, computed: allComputed.open };
  api.control.readGate.hidden = allComputed.promise;
  api.control.beforeRead.hidden = () => api.restore();
  const hiddenRead = readAnswer(page, "hidden");
  await page.locator(`[data-proposal-row="${next.proposalId}"]`).click();
  await hiddenRead;
  check(api.generation !== g1, `${label}: (fixture) the Hidden read was answered in G2 while All is still on its way`);
  const allRead = readAnswer(page, "all");
  allHeld.open();
  await allRead;
  await page.locator("[data-authority=mismatch]").waitFor({ timeout: 20000 });
  check(markersFor(api, next).length === 0, `${label}: the reads disagree, so no marker is sent`);
  const before = gets(api);
  await deliver(page, held);
  check(!(await sessionEnded(page)), `${label}: the old G1 read did not give the G1 marker its authority back`);
  check(gets(api) === before, `${label}: the late G1 401 refreshed nothing (${gets(api) - before} reads)`);
  check(await reread(page, "mismatch"), `${label}: the disagreement is shown with a reread`);
  await marksDisplayed(ctx, next, label);
  check(markersFor(api, old).length === 1, `${label}: the G1 marker was never sent again`);
});

// Case 7. An authorization failure of the current generation still ends the session — in the first generation the
// account sees, and in G2 after G1 was retired.
for (const status of ["401", "403"]) {
  await run("f416", `R2 F41-6 current ${status}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F41-6 current ${status}`;
    const first = api.seed(undefined, "First", `Read in G1 ${status}`);
    const second = api.seed(undefined, "Second", `Read in G2 ${status}`);
    await openReader(ctx, first);
    check(await until(() => api.proposals.get(first.proposalId).seenRevision === 1), `${label}: G1 marks normally`);
    await settle(page);
    api.restore();
    const held = holdMarker(api, status);
    await backTo(page, second);
    check(await reread(page, "mismatch"), `${label}: the restore is noticed and read again`);
    check(await until(() => markersFor(api, second).length === 1), `${label}: the G2 marker is in flight`);
    check(markersFor(api, second)[0].generation === api.generation, `${label}: (fixture) it is a current-generation marker`);
    check(!(await sessionEnded(page, 500)), `${label}: (fixture) the session is alive before the answer`);
    await deliver(page, held);
    check(await sessionEnded(page, 20000), `${label}: a current-generation ${status} still ends the session`);
  });
}

// Case 8. Same-account navigation while a marker is pending: nothing is sent twice, and its answer is still its own.
await run("f416", "R2 F41-6 navigation", async (ctx) => {
  const { page, api } = ctx;
  const label = "F41-6 same-account navigation";
  const p = api.seed(undefined, "Night Owl", "Pending while navigating");
  const q = api.seed(undefined, "Tidecaller", "Other team");
  const held = holdMarker(api, "success");
  await openReader(ctx, p);
  check(await until(() => markersFor(api, p).length === 1), `${label}: p's marker is in flight`);
  await backTo(page, q);
  check(await until(() => api.proposals.get(q.proposalId).seenRevision === 1), `${label}: another proposal is marked meanwhile`);
  await settle(page);
  await backTo(page, p);
  await settle(page);
  check(markersFor(api, p).length === 1, `${label}: reopening sends nothing while the first is pending (${markersFor(api, p).length})`);
  const before = gets(api);
  await deliver(page, held);
  check(await until(() => gets(api) > before), `${label}: the current-generation success reads the counts back`);
  await settle(page);
  check(markersFor(api, p).length === 1 && api.proposals.get(p.proposalId).seenRevision === 1, `${label}: one marker, one watermark`);
  check(!(await sessionEnded(page, 500)), `${label}: the session is untouched`);
});

// Case 9. A → B → A while A's marker is pending: the first session's late 401 lands in nobody's session.
await run("f416", "R2 F41-6 accounts", async (ctx) => {
  const { page, api } = ctx;
  const label = "F41-6 A→B→A";
  const p = api.seed(undefined, "Night Owl", "Across accounts");
  const held = holdMarker(api, "401");
  await openReader(ctx, p);
  check(await until(() => markersFor(api, p).length === 1), `${label}: A's marker is in flight`);
  await switchTo(ctx, "owner-b");
  await page.getByText(/can’t be shown|not available|Sign in/).first().waitFor({ timeout: 30000 });
  check(!(await page.content()).includes("Across accounts"), `${label}: B sees nothing of A`);
  const asB = api.log.byAccount.filter((l) => l.startsWith("owner-b ")).length;
  await switchTo(ctx, "owner-a");
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
  check(await until(() => markersFor(api, p).length === 2), `${label}: A's new session marks for itself (${markersFor(api, p).length})`);
  await settle(page);
  const [m1, m2] = markersFor(api, p);
  check(m1.commandId !== m2.commandId && m2.operation.revision === p.revision, `${label}: under a new identity, at the revision shown`);
  const before = gets(api);
  await deliver(page, held);
  check(!(await sessionEnded(page)), `${label}: the first session's late 401 does not end the new one`);
  check(gets(api) === before && markersFor(api, p).length === 2, `${label}: and reads or sends nothing`);
  check(await page.locator(`[data-proposal-reader="${p.proposalId}"]`).isVisible(), `${label}: the reader stays`);
  check(api.log.byAccount.filter((l) => l.startsWith("owner-b ")).length >= asB, `${label}: (fixture) B was served separately`);
});

/* ------------------------------------------------ R1 F43-1. a retired generation authorizes no moderation */
// The same controlled ordering as F41-6. The G2 observation is produced by a held G1 seen marker: released after the
// restore, it is still its generation's own answer, so it reads the proposals again — and that read is answered in G2.
// The overview's reread is gated, so the copy on screen stays the G1 one.
const never = () => latch();
/** Reader open on an unread proposal with its marker held, in G1. */
const readerWithHeldMarker = async (ctx, name) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", name);
  const marker = holdMarker(api, "success");
  await openReader(ctx, p);
  check(await until(() => markersFor(api, p).length === 1), `${name}: (fixture) the G1 marker is in flight`);
  await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 });
  return { p, marker };
};
/** Restores the service; a fresh proposals read observes G2 while the overview on screen stays the G1 copy. */
const observeG2BehindOverview = async (ctx, marker, label) => {
  const { page, api } = ctx;
  const gate = never();
  const before = overviewGets(api);
  api.restore();
  api.control.readGate.overview = gate.promise;
  const lists = Promise.all([readAnswer(page, "all"), readAnswer(page, "hidden")]);
  marker.open();
  await lists;
  check(await until(() => overviewGets(api) === before + 1), `${label}: (fixture) the overview reread is on its way, unanswered`);
  return gate;
};
const holdPost = (api, fail) => {
  const held = latch();
  api.control.postLatch = held.promise;
  if (fail) api.control.postLatchFail = fail;
  return held;
};
const unknownOutcome = (page) => page.getByRole("dialog").getByText("The outcome of your last attempt is unknown");

// Cases 1, 2, 8. A confirmation opened in G1 sends nothing once G2 is observed; a fresh coherent G2 one works.
for (const kind of ["hide", "block"]) {
  await run("f431", `R1 F43-1 pinned ${kind}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F43-1 pinned ${kind}`;
    const { p, marker } = await readerWithHeldMarker(ctx, `Pinned ${kind}`);
    await moderate(page, kind);
    const gate = await observeG2BehindOverview(ctx, marker, label);
    const confirm = confirmButton(page);
    const stopped = await page.getByRole("dialog").getByText(/changed somewhere else/).waitFor({ timeout: 4000 }).then(() => true, () => false);
    check(stopped, `${label}: the open confirmation says the service moved on`);
    if (await confirm.isEnabled()) await confirm.click();
    await until(() => api.log.moderation.length > 0, 1500);
    check(api.log.moderation.length === 0, `${label}: the G1 confirmation sends no moderation (${api.log.moderation.length} sent)`);
    check(await confirm.isDisabled(), `${label}: and cannot be confirmed`);
    check(api.proposals.get(p.proposalId).hidden === false, `${label}: nothing changed`);
    // Case 8: read again, coherently, in G2 — the same action works and is not the old command retargeted.
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    gate.open();
    const ready = page.locator(`[data-moderate="${kind}"]:not([disabled])`);
    if (!(await ready.waitFor({ timeout: 4000 }).then(() => true, () => false))) await reread(page, "mismatch");
    await ready.waitFor({ timeout: 20000 });
    await moderate(page, kind);
    await confirmButton(page).click();
    await page.getByText(kind === "hide" ? "Proposal hidden." : /Contributor \d+ blocked\./).waitFor({ timeout: 20000 });
    const sent = ops(api.log.moderation);
    check(sent.length === 1 && sent[0].generation === api.generation && sent[0].operation.kind === kind, `${label}: a fresh coherent G2 confirmation sends one command, in G2`);
  });
}

// Cases 4, 5. A moderation sent in G1 and answered after G2 was observed: its answer is not the current state's.
for (const late of ["success", "401"]) {
  await run("f431", `R1 F43-1 late ${late}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F43-1 late G1 moderation ${late}`;
    const { marker } = await readerWithHeldMarker(ctx, `Late ${late}`);
    await moderate(page, "hide");
    const post = holdPost(api, late === "success" ? null : { status: 401, code: "unauthorized" });
    await confirmButton(page).click();
    check(await until(() => api.log.moderation.length === 1), `${label}: (fixture) the G1 hide is in flight`);
    const gate = await observeG2BehindOverview(ctx, marker, label);
    const answered = markerAnswer(page);
    post.open();
    await answered;
    if (late === "success") {
      const claimed = await page.getByText("Proposal hidden.").waitFor({ timeout: 3000 }).then(() => true, () => false);
      check(!claimed, `${label}: is not presented as a success of the current generation`);
    } else check(!(await sessionEnded(page)), `${label}: does not end the G2 session`);
    check(await unknownOutcome(page).waitFor({ timeout: 5000 }).then(() => true, () => false), `${label}: the attempt is kept as unaccounted for, under its own identity`);
    // Honest reconciliation: the receipt belongs to G1, so nothing is replayed and nothing is claimed.
    gate.open();
    await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
    await page.locator("[data-reconcile-verdict=unattributed]").waitFor({ timeout: 20000 });
    check(api.log.moderation.length === 1, `${label}: reconciliation replays nothing in G2 (${api.log.moderation.length} sent)`);
    check(!(await sessionEnded(page, 500)), `${label}: the session is intact`);
  });
}

// Case 6. A current-generation authorization failure of a moderation keeps its handling.
await run("f431", "R1 F43-1 current 401", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Current 401");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  const post = holdPost(api, { status: 401, code: "unauthorized" });
  await confirmButton(page).click();
  check(await until(() => api.log.moderation.length === 1), "F43-1 current 401: (fixture) the hide is in flight");
  check(ops(api.log.moderation)[0].generation === api.generation, "F43-1 current 401: (fixture) in the current generation");
  post.open();
  check(await sessionEnded(page, 20000), "F43-1 current 401: a current-generation 401 still ends the session");
});

// Case 7. A held G1 moderation is never replayed once another read has retired G1 — whether that happens while the
// reconciliation's overview read is on its way (a), or between that read and the replay (b).
for (const when of ["overview", "detail"]) {
  await run("f431", `R1 F43-1 reconcile ${when}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F43-1 reconcile (${when} read)`;
    const { p, marker } = await readerWithHeldMarker(ctx, `Held ${when}`);
    await moderate(page, "hide");
    api.control.failNext = "after-commit";
    await confirmButton(page).click();
    await unknownOutcome(page).waitFor({ timeout: 20000 });
    check(api.log.moderation.length === 1 && api.proposals.get(p.proposalId).hidden, `${label}: (fixture) the G1 hide committed and its answer was lost`);
    // The reconciliation's own read is computed in G1 and held back.
    const computed = latch();
    const held = latch();
    api.control.readHold[when] = { promise: held.promise, computed: computed.open };
    await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
    await computed.promise;
    api.restore();
    const lists = Promise.all([readAnswer(page, "all"), readAnswer(page, "hidden")]);
    marker.open();
    await lists;
    held.open();
    if (when === "overview") {
      // Nothing was established by an answer from a retired generation: the attempt stays held.
      await page.waitForFunction(() => !document.querySelector("[role=dialog] [aria-busy=true]"));
      await until(() => api.log.moderation.length > 1, 2000);
      check(api.log.moderation.length === 1, `${label}: the held G1 command is not replayed (${api.log.moderation.length} sent)`);
      check(await unknownOutcome(page).isVisible(), `${label}: and stays held under its own identity`);
      await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
    }
    await page.locator("[data-reconcile-verdict=unattributed]").waitFor({ timeout: 20000 });
    check(api.log.moderation.length === 1, `${label}: reconciliation ends without a replay (${api.log.moderation.length} sent)`);
    check(!(await sessionEnded(page, 500)), `${label}: the session is intact`);
  });
}

/* ------------------------------------------------ R2 F43-3. the generation is retired while a command settles */
// The answer arrives while G1 is in force; G2 is established by the reads that settlement itself starts. Those reads
// are gated, so the restore happens after the answer was accepted and before any of them is computed.
const arrivals = (api, filter) => api.log.byAccount.filter((l) => l.includes(`/proposals?filter=${filter}`)).length;
const gateReads = (api, keys) => {
  const gate = latch();
  for (const key of keys) api.control.readGate[key] = gate.promise;
  return gate;
};
const verdictShown = async (page) => {
  await page.locator("[data-reconcile-verdict]").first().waitFor({ timeout: 20000 });
  return page.locator("[data-reconcile-verdict]").first().getAttribute("data-reconcile-verdict");
};
const heldHide = async (ctx, p) => {
  const { page, api } = ctx;
  await moderate(page, "hide");
  api.control.failNext = "after-commit";
  await confirmButton(page).click();
  await unknownOutcome(page).waitFor({ timeout: 20000 });
  check(api.log.moderation.length === 1 && api.proposals.get(p.proposalId).hidden, "(fixture) the G1 hide committed and its answer was lost");
};

// Cases 1-3. A success, or a named refusal that asks for a review, acknowledged in G1; the refresh establishes G2.
for (const [name, fail] of [["success", null], ["refusal", { status: 409, code: "revision-conflict" }]]) {
  await run("f433", `R2 F43-3 settle ${name}`, async (ctx) => {
    const { page, api } = ctx;
    const label = `F43-3 settlement of a G1 ${name}`;
    const p = api.seed(undefined, "Night Owl", `Settle ${name}`);
    await openReader(ctx, p);
    await settle(page);
    await moderate(page, "hide");
    const post = holdPost(api, fail);
    await confirmButton(page).click();
    check(await until(() => api.log.moderation.length === 1), `${label}: (fixture) the G1 hide is in flight`);
    const g1 = api.generation;
    const refresh = gateReads(api, ["overview", "detail", "all", "hidden", "contributors"]);
    const before = arrivals(api, "all");
    const acknowledged = markerAnswer(page);
    post.open();
    await acknowledged;
    check(api.generation === g1, `${label}: (fixture) the answer arrived while G1 was in force`);
    check(await until(() => arrivals(api, "all") > before), `${label}: (fixture) settlement is reading the state back`);
    api.restore();
    refresh.open();
    if (name === "success") {
      const claimed = await page.getByText("Proposal hidden.").waitFor({ timeout: 3000 }).then(() => true, () => false);
      check(!claimed, `${label}: is not presented as a success of the restored state`);
    }
    check(await unknownOutcome(page).waitFor({ timeout: 5000 }).then(() => true, () => false), `${label}: the attempt is kept as unaccounted for, under its own identity`);
    await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
    check((await verdictShown(page)) === "unattributed", `${label}: and is then reported as unattributed`);
    check(api.log.moderation.length === 1, `${label}: nothing is sent again (${api.log.moderation.length} sent)`);
    check(!(await sessionEnded(page, 500)), `${label}: the session is intact`);
  });
}

// Case 4. The reconciliation's replay is sent while G1 is in force; G2 is observed before its answer arrives.
await run("f433", "R2 F43-3 replay pending", async (ctx) => {
  const { page, api } = ctx;
  const label = "F43-3 replay answered after G2";
  const { p, marker } = await readerWithHeldMarker(ctx, "Replay pending");
  await heldHide(ctx, p);
  const post = holdPost(api);
  const g1 = api.generation;
  await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
  check(await until(() => api.log.moderation.length === 2), `${label}: (fixture) the held command is replayed while G1 is in force`);
  check(ops(api.log.moderation)[1].generation === g1 && api.log.moderation[0] === api.log.moderation[1], `${label}: (fixture) under its own identity and bytes`);
  api.restore();
  const lists = Promise.all([readAnswer(page, "all"), readAnswer(page, "hidden")]);
  marker.open();
  await lists;
  post.open();
  check((await verdictShown(page)) === "unattributed", `${label}: its receipt is not presented as a verdict for the restored state`);
  check(api.log.moderation.length === 2, `${label}: nothing more is sent`);
  check(!(await sessionEnded(page, 500)), `${label}: the session is intact`);
});

// Case 5. The verdict is reached in G1; the reconciliation's final refresh establishes G2 before the identity is released.
await run("f433", "R2 F43-3 verdict refresh", async (ctx) => {
  const { page, api } = ctx;
  const label = "F43-3 verdict before a G2 refresh";
  const p = api.seed(undefined, "Night Owl", "Verdict refresh");
  await openReader(ctx, p);
  await settle(page);
  await heldHide(ctx, p);
  const refresh = gateReads(api, ["all", "hidden", "contributors"]);
  const before = arrivals(api, "all");
  const g1 = api.generation;
  await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
  check(await until(() => api.log.moderation.length === 2), `${label}: (fixture) the replay was answered in G1`);
  check(await until(() => arrivals(api, "all") > before) && api.generation === g1, `${label}: (fixture) the verdict's final refresh is on its way, still in G1`);
  api.restore();
  refresh.open();
  check((await verdictShown(page)) === "unattributed", `${label}: a verdict reached in G1 is not published for the restored state`);
  check(api.log.moderation.length === 2, `${label}: nothing more is sent`);
});

// Case 7. Inside one generation nothing changes: a success is a success, and a lost answer reconciles as committed.
await run("f433", "R2 F43-3 same generation", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Same generation");
  const q = api.seed(undefined, "Tidecaller", "Same generation, lost answer");
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "hide");
  const post = holdPost(api);
  await confirmButton(page).click();
  check(await until(() => api.log.moderation.length === 1), "F43-3 same generation: (fixture) the hide is in flight");
  post.open();
  await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 });
  check(api.proposals.get(p.proposalId).hidden, "F43-3 same generation: a success is presented as one");
  await openReader(ctx, q);
  await settle(page);
  await moderate(page, "hide");
  api.control.failNext = "after-commit";
  await confirmButton(page).click();
  await unknownOutcome(page).waitFor({ timeout: 20000 });
  await page.getByRole("dialog").getByRole("button", { name: "Reload the current state" }).click();
  check((await verdictShown(page)) === "committed", "F43-3 same generation: a lost answer reconciles as committed");
  check(api.log.moderation.length === 3 && api.log.moderation[1] === api.log.moderation[2], "F43-3 same generation: through one exact replay");
});

/* ------------------------------------------------ R1 F41-3. coherent context before moderation */
await run("f413", "R1 F41-3", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  const q = api.seed(undefined, "Tidecaller", "Other team");
  // Unread proposals for the R2 marker checks (F41-5).
  const r = api.seed(undefined, "Lantern", "Revision split");
  const g = api.seed(undefined, "Marsh", "Generation split");
  const t = api.seed(undefined, "Harbor", "Overview failure");
  // Cached proposal opened after withdrawal.
  await openDetail(ctx);
  api.withdraw(p);
  api.control.readDelay.all = 2500;
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).click();
  await page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor();
  check(await page.locator('[data-moderate="hide"]').isDisabled(), "F41-3: a cached proposal cannot authorize a moderation");
  await page.locator("[data-proposal-gone]").waitFor({ timeout: 20000 });
  check(api.log.markers.length === 0 && api.log.moderation.length === 0, "F41-3: no marker or moderation from withdrawn cached content");

  // Failed fresh read with cached data.
  await openDetail(ctx);
  api.control.readFail.all = true;
  await page.locator(`[data-proposal-row="${q.proposalId}"]`).click();
  await page.locator("[data-authority=failed]").waitFor({ timeout: 20000 });
  check(await page.locator('[data-moderate="hide"]').isDisabled(), "F41-3: a failed refresh disables moderation");
  check(api.log.markers.length === 0, "F41-3: and sends no marker");
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 });
  check(await until(() => api.log.markers.length === 1), "F41-3: a successful read restores the marker and the actions");

  // All and Hidden read across a moderation elsewhere; r is unread and its All read matches the overview.
  await page.getByRole("button", { name: "Request", exact: true }).click();
  api.control.readDelay.hidden = 1200;
  // Another tab moderates between the All read and the Hidden read.
  api.control.beforeRead.hidden = () => api.bump();
  await page.locator(`[data-proposal-row="${r.proposalId}"]`).click();
  await wait(3000);
  check(markersFor(api, r).length === 0, `F41-5: lists at different revisions send no marker (${markersFor(api, r).length})`);
  check(await page.locator('[data-moderate="hide"]').isDisabled(), "F41-3: lists read at different revisions disable moderation");
  check(await reread(page, "mismatch"), "F41-5: the disagreement is shown with a reread");
  await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 });
  check(await until(() => markersFor(api, r).length === 1), "F41-5: the coherent reread sends the marker");
  await settle(page);
  check(markersFor(api, r).length === 1 && markersFor(api, r)[0].operation.revision === r.revision, "F41-5: exactly one marker, for the displayed revision");
  await moderate(page, "hide");
  check(ops([await (async () => { await confirmButton(page).click(); await page.getByText("Proposal hidden.").waitFor({ timeout: 20000 }); return api.log.moderation.at(-1); })()])[0].operation.expectedRevision === api.request.revision - 1, "F41-3: coherent refreshed data authorizes the action at the current revision");

  // All and Hidden read across a restore; g is unread and its All read matches the cached overview.
  await page.getByRole("button", { name: "Request", exact: true }).click();
  api.control.readDelay.hidden = 1200;
  api.control.beforeRead.hidden = () => api.restore();
  await page.locator(`[data-proposal-row="${g.proposalId}"]`).click();
  await wait(3000);
  check(markersFor(api, g).length === 0, `F41-5: lists from different generations send no marker (${markersFor(api, g).length})`);
  check(await reread(page, "mismatch"), "F41-5: the generation split is shown with a reread");
  await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 });
  check(await until(() => markersFor(api, g).length === 1), "F41-5: after a coherent reread the marker goes out");
  check(markersFor(api, g)[0].generation === api.generation, "F41-5: under the generation the reads agree on");

  // A failed overview refresh with its cached copy on screen: nothing new is authorized.
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator("[data-proposal-list]").waitFor();
  api.control.readFail.overview = true;
  const overviewReads = api.log.byAccount.filter((l) => / GET \/api\/strategy-requests$/.test(l)).length;
  await refocus(page);
  check(await until(() => api.log.byAccount.filter((l) => / GET \/api\/strategy-requests$/.test(l)).length > overviewReads), "(fixture) the overview was read again and failed");
  await page.locator(`[data-proposal-row="${t.proposalId}"]`).click();
  await wait(3000);
  check(markersFor(api, t).length === 0, `F41-5: a failed overview refresh authorizes no marker (${markersFor(api, t).length})`);
  check(await page.locator('[data-moderate="hide"]').isDisabled(), "F41-5: nor a moderation");
  check(await reread(page, "failed"), "F41-5: the failed overview is shown with a reread");
  await page.locator('[data-moderate="hide"]:not([disabled])').waitFor({ timeout: 20000 });
  check(await until(() => markersFor(api, t).length === 1), "F41-5: a successful reread restores the marker and the actions");

  // Recovery generation changing between reads.
  await page.getByRole("button", { name: "Request", exact: true }).click();
  api.control.readDelay.hidden = 1200;
  api.control.beforeRead.hidden = () => api.restore();
  await page.locator("[data-filter=hidden]").click();
  await page.locator(`[data-proposal-row="${r.proposalId}"]`).click();
  await page.locator("[data-authority=mismatch]").waitFor({ timeout: 20000 });
  check(await page.locator('[data-moderate="restore"]').isDisabled(), "F41-3: reads from different generations disable moderation");
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.locator('[data-moderate="restore"]:not([disabled])').waitFor({ timeout: 20000 });
  await moderate(page, "restore");
  await confirmButton(page).click();
  await page.getByText("Proposal restored.").waitFor({ timeout: 20000 });
  check(ops(api.log.moderation).at(-1).generation === api.generation, "F41-3: the command carries the generation the coherent reads agree on");
});

await run("f413roster", "R1 F41-3 roster", async (ctx) => {
  const { page, api } = ctx;
  api.seed(7, "Night Owl", "Blocked team");
  await openDetail(ctx);
  // Block contributor 7 from the reader first, so the card has someone to unblock.
  const p = [...api.proposals.values()][0];
  await openReader(ctx, p);
  await settle(page);
  await moderate(page, "block");
  await confirmButton(page).click();
  await page.getByText("Contributor 7 blocked.").waitFor({ timeout: 20000 });
  // The roster is read at a revision the detail on screen has not reached.
  api.control.beforeRead.contributors = () => api.bump();
  await openDetail(ctx);
  await page.locator("[data-blocked-handle='7']").waitFor({ timeout: 20000 });
  await page.locator("[data-authority=mismatch]").waitFor({ timeout: 20000 });
  check(await page.locator("[data-unblock='7']").isDisabled(), "F41-3: a roster that disagrees with the request detail cannot unblock");
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.locator("[data-unblock='7']:not([disabled])").waitFor({ timeout: 20000 });
  await page.locator("[data-unblock='7']").click();
  await confirmButton(page).click();
  await page.getByText("Contributor 7 unblocked.").waitFor({ timeout: 20000 });
  check(ops(api.log.moderation).at(-1).operation.expectedRevision === api.request.revision - 1, "F41-3: unblock is pinned to the coherent revision");
});

/* ------------------------------------------------ R1 F41-4. temporary marker refusals */
await run("f414", "R1 F41-4", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed(undefined, "Night Owl", "Shieldwall opener");
  api.control.markerFail = { status: 429, code: "quota-exceeded" };
  await openReader(ctx, p);
  check(await until(() => api.log.markers.length === 1), "F41-4: the marker was sent and refused");
  // Remounts and a focus refetch inside the deferral send nothing more.
  await page.getByRole("button", { name: "Request", exact: true }).click();
  await page.locator(`[data-proposal-row="${p.proposalId}"]`).click();
  await refocus(page);
  await settle(page);
  check(api.log.markers.length === 1, `F41-4: no automatic retry loop after quota-exceeded (${api.log.markers.length})`);
  check(api.proposals.get(p.proposalId).seenRevision === 0, "F41-4: the revision stays unread, as the server reports");
  const already = api.seed(undefined, "Tidecaller", "Already seen", { seenRevision: 1 });
  await openReader(ctx, already);
  await settle(page);
  check(!ops(api.log.markers).some((m) => m.operation.proposalId === already.proposalId), "F41-4: an already-seen revision emits no command");
});

/* ------------------------------------------------ P10-A performance at the largest realistic shape */
// 40 active proposals (the per-request cap) and a reader holding the maximum guidance (6 phases, 40 steps of
// 400 characters, 3 videos). Timings are recorded, not judged: no threshold is set here (P10-A brief §5). Only
// correctness is checked: every row and every step renders.
await run("perf", "P10-A perf", async (ctx) => {
  const { page, api } = ctx;
  const step = (p, s) => ({ text: `Phase ${p + 1}, step ${s + 1}: ${"Hold the line and rotate buffs before the burst. ".repeat(8)}`.slice(0, 400), turn: s + 1, actors: [s % 6] });
  const guidance = { phases: Array.from({ length: 6 }, (_, p) => ({ title: `Phase ${p + 1}`, steps: Array.from({ length: p < 4 ? 7 : 6 }, (_, s) => step(p, s)) })) };
  const videos = [{ id: "abcdefghijk" }, { id: "bcdefghijkl", start: 30 }, { id: "cdefghijklm", start: 95 }];
  const seeded = Array.from({ length: 40 }, (_, i) => api.seed(undefined, `Alias ${i + 1}`, `Team ${i + 1} with a long enough name to wrap`, i === 0 ? { guidance, videos, notes: "x".repeat(4000) } : { notes: "Burst on four." }));
  const cdp = await ctx.context.newCDPSession(page);
  const sample = async (fn) => { const t0 = Date.now(); await fn(); return Date.now() - t0; };
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const timings = {};
  for (const [label, rate, viewport] of [["desktop-1x", 1, { width: 1280, height: 900 }], ["mobile-4x-cpu", 4, { width: 390, height: 844 }]]) {
    await page.setViewportSize(viewport);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const list = [], reader = [], filter = [];
    for (let i = 0; i < 5; i++) {
      list.push(await sample(async () => {
        await openDetail(ctx);
        await page.waitForFunction(() => document.querySelectorAll("[data-proposal-row]").length === 40, null, { timeout: 30000 });
      }));
      filter.push(await sample(async () => { await filterTo(page, "new"); await filterTo(page, "all"); }));
      reader.push(await sample(async () => {
        await openReader(ctx, seeded[0]);
        await page.waitForFunction(() => document.body.textContent.includes("Phase 6, step 6"), null, { timeout: 30000 });
      }));
    }
    timings[label] = { detailWith40RowsMs: { samples: list, median: median(list) }, filterNewAndBackMs: { samples: filter, median: median(filter) }, readerMaxGuidanceMs: { samples: reader, median: median(reader) } };
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await openDetail(ctx);
  check((await rows(page)).length === 40, "P10-A perf: all 40 active proposals are listed");
  await openReader(ctx, seeded[0]);
  for (const p of [1, 6]) check((await page.getByText(`Phase ${p}, step 6`, { exact: false }).count()) >= 1, `P10-A perf: phase ${p} steps render`);
  fs.writeFileSync(path.join(out, "perf.json"), JSON.stringify(timings, null, 2));
});

/* ------------------------------------------------ 16-17. layouts, themes, keyboard and dialog focus */
for (const [width, height] of [[320, 740], [390, 844], [820, 1180], [1280, 900]])
  for (const theme of ["light", "dark"])
    await run("layout", `P9a 16 ${width} ${theme}`, async (ctx) => {
      const { page, api } = ctx;
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      api.seed(undefined, "Wandering Lantern Scholar", "A team name long enough to wrap on the narrowest supported width", { revision: 2, seenRevision: 1, savedRevision: 1, snapshotVersion: 2 });
      const p = api.seed(7, "Night Owl", "Shieldwall opener", { guidance: { phases: [{ title: "Opening", steps: [{ text: "Shield first" }] }] }, videos: [{ id: "dQw4w9WgXcQ" }] });
      api.seed(9, "Blocked Person", "Blocked team");
      await openDetail(ctx);
      await settle(page);
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check((await overflow()) <= 0, `16 ${width} ${theme}: the detail has no horizontal overflow`);
      check(!/could not be read/.test(await page.locator("body").innerText()), `16 ${width} ${theme}: every read on the detail succeeded`);
      const small = await page.locator("[data-filter]").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).length);
      check(small === 0, `16 ${width} ${theme}: filter targets are at least 44px`);
      await page.screenshot({ path: path.join(shots, `detail-${width}-${theme}.png`), fullPage: true });
      await openReader(ctx, p);
      await settle(page);
      check((await overflow()) <= 0, `16 ${width} ${theme}: the reader has no horizontal overflow`);
      const bar = await page.evaluate(async () => {
        const owner = [...document.querySelectorAll(".sticky")].find((e) => e.textContent.includes("private to you and them"));
        if (!owner) return "no bar";
        const bad = [];
        for (let y = 0; y < document.scrollingElement.scrollHeight; y += 97) {
          window.scrollTo(0, y);
          await new Promise((r) => requestAnimationFrame(r));
          const r = owner.getBoundingClientRect();
          for (const x of [r.left + 12, r.left + r.width / 2, r.right - 12]) {
            const hit = document.elementFromPoint(x, r.top + 4);
            if (hit && !owner.contains(hit)) bad.push(y);
          }
        }
        window.scrollTo(0, 0);
        return bad.length ? `covered at ${bad.slice(0, 5)}` : "ok";
      });
      check(bar === "ok", `16 ${width} ${theme}: nothing draws over the reader's action bar (${bar})`);
      await page.screenshot({ path: path.join(shots, `reader-${width}-${theme}.png`), fullPage: true });
      if (width === 390 || width === 1280) {
        // 17: keyboard: the action opens its dialog, focus moves inside, Escape returns it.
        const hide = page.locator('[data-moderate="hide"]');
        await hide.focus();
        await page.keyboard.press("Enter");
        await page.locator("[data-moderation-dialog=hide]").waitFor();
        const inside = await page.evaluate(() => !!document.activeElement?.closest("dialog"));
        check(inside, `17 ${width} ${theme}: focus moves into the dialog`);
        await wait(600);
        await page.screenshot({ path: path.join(shots, `dialog-${width}-${theme}.png`) });
        for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
        check(await page.evaluate(() => !!document.activeElement?.closest("dialog")), `17 ${width} ${theme}: Tab stays inside the dialog`);
        await page.keyboard.press("Escape");
        await page.locator("[data-moderation-dialog=hide]").waitFor({ state: "detached" });
        await wait(400);
        check(await page.evaluate(() => document.activeElement?.getAttribute("data-moderate") === "hide"), `17 ${width} ${theme}: focus returns to the action`);
        check(api.log.moderation.length === 0, `17 ${width} ${theme}: Escape sends nothing`);
      }
    }, { width, height });

await browser.close();
console.log(`\n${results.passed} passed, ${results.failed.length} failed`);
for (const f of results.failed) console.log("  FAIL " + f);
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
process.exit(results.failed.length ? 1 : 0);
