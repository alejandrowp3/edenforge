// Usage: node tests/browser/strategy-save-journey.mjs <origin>
//   (started by: node tests/browser/run-strategy-contribution.mjs <port> --script=tests/browser/strategy-save-journey.mjs)
// P9b journeys over the real /requests route and Team Builder of a production build: the requester saves a proposal
// to their own Cloud teams. The session, the P3/P4 requester API and /api/teams are deterministic fixtures answered
// inside the browser (mocked UI evidence; no database: the transaction, authorization and race guarantees are proven
// by tests/strategy-requests-p9b.integration.ts, not here). The fake keeps the observable rules of mutateTeams for
// import-proposal: generation first, then the receipt (same identity and bytes replay the original answer), then the
// origin (an existing copy of the revision is returned), then eligibility, then the tombstone confirmation, then
// capacity. Markers never move a watermark back. Synthetic data only, local origins only.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { catalogForms, checker, chromium, install, openRequest, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const out = path.resolve(".playwright-cli/p9b");
const shots = path.join(out, "screenshots");
fs.mkdirSync(shots, { recursive: true });
const { results, check } = checker();
const only = process.env.JOURNEY_ONLY ? new Set(process.env.JOURNEY_ONLY.split(",")) : null;
const browser = await chromium.launch({ headless: true });
const future = new Date(Date.now() + 3_600_000).toISOString();
const person = (id, cloud = true) => ({ account: { id, name: `Traveller ${id}`, email: `${id}@example.test`, expiresAt: future }, cloud });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const distinct = [...new Map(catalogForms.slice(0, 40).map((f) => [f.identityId ?? f.id, f.id])).values()];
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function uuidv7() {
  const b = Buffer.from(randomUUID().replace(/-/g, ""), "hex");
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** One request of `owner`, its proposals, and the owner's Cloud teams library. */
function service(owner) {
  const base = openRequest("p9b", { videos: [] });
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
  const receipts = new Map();
  const teamReceipts = new Map();
  /** The owner's Cloud teams: teamId -> {team, revision, origin}. */
  const library = new Map();
  /** origin → the ids of its deleted copies, as team_deletions keeps them. */
  const tombstones = new Map();
  const log = { copies: [], markers: [], moderation: [], teamPosts: [], external: [], reads: [] };
  // copyFail: "drop" | "after-commit" | {status, code}; copyDelay ms; markerFail likewise; beforeCopy: hook run
  // just before the copy is decided (another writer committing first).
  // copyHold ms: the copy is decided at once, its answer arrives late (a late success after cleanup).
  // copyLatch / markerLatch: a promise the test resolves; the command is decided first and answered when it settles
  // (deterministic late answers, R2). markerLatchFail: the late marker answer is this failure instead.
  // holdReads: { kinds: Set<"overview"|"proposals"|"contributors">, promise } — those reads wait for the promise and
  // are then answered in the generation current at that moment, so the screen keeps its cached copy meanwhile.
  const control = { holdReads: null, copyFail: null, copyDelay: 0, copyHold: 0, copyLatch: null, markerFail: null, markerDelay: 0, markerLatch: null, markerLatchFail: null, beforeCopy: null };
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
    earlierSnapshot: false,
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

  function marker(account, cmd) {
    if (account !== owner) return [404, { error: "request-unavailable" }];
    if (cmd.generation !== generation) return [409, { error: "stale-generation" }];
    const raw = JSON.stringify(cmd);
    const held = receipts.get(cmd.commandId);
    if (held) return held.raw === raw ? [200, held.receipt] : [409, { error: "command-conflict" }];
    const op = cmd.operation;
    const p = proposals.get(op.proposalId);
    if (!p) return [404, { error: "proposal-unavailable" }];
    if (op.revision > p.revision) return [409, { error: "proposal-conflict" }];
    // R1 F42-3: a saved marker needs this account's copy of that revision, or its tombstone.
    if (op.kind === "save") {
      const o = originOf({ requestId: op.requestId, proposalId: op.proposalId, revision: op.revision });
      if (![...library.values()].some((t) => t.origin === o) && !tombstones.has(o)) return [409, { error: "copy-missing" }];
    }
    let changed = op.revision > p.seenRevision;
    p.seenRevision = Math.max(p.seenRevision, op.revision);
    if (op.kind === "save") {
      changed = changed || p.savedRevision === null || op.revision > p.savedRevision;
      p.savedRevision = Math.max(p.savedRevision ?? 0, op.revision);
      p.savedAt = now();
    }
    const receipt = { kind: op.kind, generation, commandId: cmd.commandId, requestId: request.id, proposalId: p.proposalId, revision: op.revision, seenRevision: p.seenRevision, savedRevision: p.savedRevision, savedAt: p.savedAt, changed };
    receipts.set(cmd.commandId, { raw, receipt });
    return [200, receipt];
  }

  function moderation(account, cmd) {
    if (account !== owner) return [404, { error: "request-unavailable" }];
    if (cmd.generation !== generation) return [409, { error: "stale-generation" }];
    const op = cmd.operation;
    if (op.expectedRevision !== request.revision) return [409, { error: "revision-conflict" }];
    if (op.kind === "hide" || op.kind === "restore") proposals.get(op.proposalId).hidden = op.kind === "hide";
    else if (op.kind === "block") blocks.set(op.handle, now());
    else blocks.delete(op.handle);
    touch();
    return [200, { kind: op.kind, generation, commandId: cmd.commandId, requestId: request.id, revision: request.revision, snapshotVersion: request.snapshotVersion, linkGeneration: request.linkGeneration }];
  }

  const originOf = (op) => hash(["strategy-proposal", op.requestId, op.proposalId, op.revision]);
  // R1 F42-2: bound to every deletion of the revision's copies.
  const confirmationOf = (o) => hash(["strategy-proposal-again", owner, o, ...[...(tombstones.get(o) ?? [])].sort()]);
  /** mutateTeams, as far as this journey needs it. */
  function teams(account, cmd) {
    if (account !== owner) return [404, { error: "proposal-unavailable" }];
    if (cmd.generation !== generation) return [409, { error: "stale-generation" }];
    const raw = JSON.stringify(cmd);
    const held = teamReceipts.get(cmd.commandId);
    if (held) return held.raw === raw ? [200, held.receipt] : [409, { error: "command-id-reused" }];
    const op = cmd.operation;
    let result;
    if (op.kind === "import-proposal") {
      const o = originOf(op);
      const kept = [...library.entries()].find(([, t]) => t.origin === o);
      if (kept) result = { copy: "existing", teams: [{ teamId: kept[0], revision: kept[1].revision }] };
      else {
        control.beforeCopy?.();
        control.beforeCopy = null;
        const p = proposals.get(op.proposalId);
        if (op.requestId !== request.id || !p || p.state !== "active" || p.hidden || blocks.has(p.handle)) return [404, { error: "proposal-unavailable" }];
        if (p.revision !== op.revision) return [409, { error: "proposal-conflict" }];
        if (tombstones.has(o) && op.confirmation !== confirmationOf(o)) return [409, { error: "copy-confirmation", confirmation: confirmationOf(o), findings: [{ previous: true }] }];
        if (library.size + 1 > 50) return [409, { error: "team-capacity" }];
        const id = randomUUID();
        const t = p.content.team;
        library.set(id, {
          origin: o,
          revision: 1,
          team: {
            version: 1,
            id,
            name: t.name,
            ...(t.strategyNotes ? { strategyNotes: t.strategyNotes } : {}),
            slots: t.slots.map((s) => ({ assignment: s.assignment ? { id: randomUUID(), formId: s.assignment.formId } : null })),
            sidekicks: t.sidekicks,
          },
        });
        result = { copy: "created", teams: [{ teamId: id, revision: 1 }] };
      }
    } else return [400, { error: "invalid-command" }];
    const receipt = { generation, commandId: cmd.commandId, ...result };
    teamReceipts.set(cmd.commandId, { raw, receipt });
    return [200, receipt];
  }

  const hold = async (kind) => {
    const h = control.holdReads;
    if (h?.kinds.has(kind)) await h.promise;
  };
  async function strategyHandler(route, url, req) {
    const account = req.headers()["x-edenforge-account"];
    const method = req.method();
    const p = url.pathname;
    if (p === "/api/strategy-requests" && method === "GET") {
      await hold("overview");
      log.reads.push({ filter: "overview", generation });
      return route.fulfill({ json: { generation, openLimit: 3, retainedLimit: 20, unread: account === owner ? summary().unread : 0, requests: account === owner ? [summary()] : [] } });
    }
    const body = method === "POST" ? JSON.parse(req.postData() ?? "{}") : null;
    const m = p.match(/^\/api\/strategy-requests\/([0-9a-f-]{36})(\/[a-z]+)?$/);
    if (!m) return null;
    if (m[1] !== request.id || account !== owner) return route.fulfill({ status: 404, json: { error: "request-unavailable" } });
    if (!m[2] && method === "GET") return route.fulfill({ json: detail() });
    if (m[2] === "/proposals" && method === "GET") {
      const filter = url.searchParams.get("filter") ?? "all";
      await hold("proposals");
      log.reads.push({ filter, generation });
      const rows = [...proposals.values()].filter((x) => visible(x, filter)).sort((a, b) => (a.proposalId < b.proposalId ? 1 : -1)).map(row);
      return route.fulfill({ json: { generation, requestId: request.id, revision: request.revision, snapshotVersion: request.snapshotVersion, filter, proposals: rows, nextBefore: null, activeLimit: 100, perContributorLimit: 3 } });
    }
    if (m[2] === "/contributors" && method === "GET") {
      await hold("contributors");
      log.reads.push({ filter: "contributors", generation });
      const contributors = [...new Set([...proposals.values()].map((x) => x.handle))].map((handle) => {
        const mine = [...proposals.values()].filter((x) => x.handle === handle);
        return { handle, guest: mine[0].guest ?? false, alias: mine.at(-1).alias, aliasHistory: [mine.at(-1).alias], blocked: blocks.has(handle), blockedAt: blocks.get(handle) ?? null, proposals: mine.filter((x) => x.state === "active").length, firstSeenAt: mine[0].createdAt };
      });
      return route.fulfill({ json: { generation, requestId: request.id, revision: request.revision, contributors } });
    }
    if (m[2] === "/moderation" && method === "POST") {
      const kind = body.command.operation.kind;
      if (kind === "seen" || kind === "save") {
        log.markers.push(body.command);
        if (kind === "save") {
          const fail = control.markerFail;
          const d = control.markerDelay;
          control.markerFail = null;
          control.markerDelay = 0;
          if (d) await wait(d);
          if (fail === "drop") return route.abort("failed");
          if (fail) return route.fulfill({ status: fail.status, json: { error: fail.code } });
        }
        const [status, json] = marker(account, body.command);
        if (kind === "save" && control.markerLatch) {
          const latch = control.markerLatch;
          const lateFail = control.markerLatchFail;
          control.markerLatch = null;
          control.markerLatchFail = null;
          await latch;
          if (lateFail) return route.fulfill({ status: lateFail.status, json: { error: lateFail.code } });
        }
        return route.fulfill({ status, json });
      }
      log.moderation.push(body.command);
      const [status, json] = moderation(account, body.command);
      return route.fulfill({ status, json });
    }
    return null;
  }

  async function teamsHandler(route, req) {
    const account = req.headers()["x-edenforge-account"];
    if (req.method() === "GET")
      return route.fulfill({ json: { generation, teams: account === owner ? [...library.values()].map(({ team, revision }) => ({ team, revision })) : [] } });
    const cmd = JSON.parse(req.postData() ?? "{}");
    log.teamPosts.push(cmd);
    if (cmd.operation?.kind === "import-proposal") log.copies.push(cmd);
    const fail = control.copyFail;
    const d = control.copyDelay;
    control.copyFail = null;
    control.copyDelay = 0;
    if (d) await wait(d);
    if (fail === "drop") return route.abort("failed");
    if (fail && typeof fail === "object") return route.fulfill({ status: fail.status, json: { error: fail.code } });
    const [status, json] = teams(account, cmd);
    const hold = control.copyHold;
    control.copyHold = 0;
    if (hold) await wait(hold);
    if (control.copyLatch) {
      const latch = control.copyLatch;
      const lateFail = control.copyLatchFail;
      control.copyLatch = null;
      control.copyLatchFail = null;
      await latch;
      if (lateFail) return route.fulfill({ status: lateFail.status, json: { error: lateFail.code } });
    }
    // "after-commit": the copy committed, but its answer was lost.
    if (fail === "after-commit") return route.fulfill({ status: 502, body: "Bad gateway" });
    return route.fulfill({ status, json });
  }

  function seed(alias, name, over = {}) {
    const handle = over.handle ?? ++handles;
    const formIds = distinct.slice(handle % 5, (handle % 5) + 4);
    const p = {
      proposalId: uuidv7(),
      handle,
      alias,
      content: {
        version: 1,
        team: {
          version: 1,
          name,
          strategyNotes: over.notes ?? "Break the barrier, then burst.",
          slots: Array.from({ length: 6 }, (_, i) => ({ assignment: formIds[i] ? { formId: formIds[i] } : null })),
          sidekicks: { main: null, sub: null },
        },
        guidance: { phases: [{ title: "Opening", steps: [{ text: "Shield first", turn: 1 }, { text: "Burst on turn three", turn: 3 }] }] },
        videos: [{ id: "dQw4w9WgXcQ", note: "The opening" }],
      },
      snapshotVersion: request.snapshotVersion,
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
    library,
    tombstones,
    blocks,
    log,
    control,
    seed,
    strategyHandler,
    teamsHandler,
    originOf,
    restore: () => void (generation = randomUUID()),
    get generation() {
      return generation;
    },
    edit: (p, name) => {
      p.content = { ...p.content, team: { ...p.content.team, name } };
      p.revision += 1;
      p.updatedAt = now();
    },
    withdraw: (p) => {
      p.state = "withdrawn";
      p.revision += 1;
    },
    deleteTeam: (teamId) => {
      const o = library.get(teamId).origin;
      tombstones.set(o, [...(tombstones.get(o) ?? []), teamId]);
      library.delete(teamId);
    },
    fill: (n) => {
      for (let i = 0; i < n; i++) {
        const id = randomUUID();
        library.set(id, { origin: null, revision: 1, team: { version: 1, id, name: `Filler ${i + 1}`, slots: Array.from({ length: 6 }, () => ({ assignment: null })), sidekicks: { main: null, sub: null } } });
      }
    },
  };
}

async function start({ width = 1280, height = 900, account = "owner-a", cloud = true, api } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  api ??= service(account);
  const installed = await install(context, origin, { resolve: {}, session: person(account, cloud) });
  await context.route(/\/api\/strategy-requests(\/[^?]*)?(\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/strategy-requests/contributions") || url.pathname === "/api/strategy-requests/resolve") return route.fallback();
    const done = await api.strategyHandler(route, url, route.request());
    if (done === null) return route.fallback();
  });
  await context.route(/\/api\/teams(\?.*)?$/, (route) => api.teamsHandler(route, route.request()));
  // Teams reads the Cloud collection on entry.
  await context.route("**/api/collection", (route) => route.fulfill({ json: { revision: 1, collection: { forms: {}, points: {} } } }));
  const page = await context.newPage();
  const problems = await watch(page);
  return { context, page, problems, api, ...installed };
}

const finish = async (ctx, label) => {
  await ctx.problems.collect();
  // P10-A: every document carries the CSP, so every flow of this journey runs under it.
  check(ctx.problems.violations.length === 0, `${label}: CSP violations ${JSON.stringify(ctx.problems.violations).slice(0, 300)}`);
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors.join("|").slice(0, 300)}`);
  const unexpected = ctx.problems.console.filter((l) => !/502|503|Bad Gateway|401|403|409|404|429|ERR_FAILED/.test(l));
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

const openReader = async (ctx, p) => {
  await ctx.page.goto(`${origin}/requests?r=${ctx.api.request.id}&proposal=${p.proposalId}`);
  await ctx.page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
};
const settle = async (page) => {
  await page.waitForFunction(() => !document.body.textContent.includes("Checking for the latest version"), null, { timeout: 20000 }).catch(() => {});
  await wait(900);
};
const until = async (fn, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await fn()) return true;
  return false;
};
const saveButton = (page) => page.locator("[data-save]");
const dialog = (page) => page.getByRole("dialog");
const openSave = async (page) => {
  await page.waitForFunction(() => document.querySelector("[data-save]") && !document.querySelector("[data-save]").disabled, null, { timeout: 15000 });
  await saveButton(page).click();
  await dialog(page).waitFor();
};
const confirmSave = async (page) => {
  await page.locator("[data-save-confirm]").click();
};
const outcome = async (page) => {
  await page.waitForFunction(() => document.querySelector("[data-save-outcome]"), null, { timeout: 20000 });
  return page.locator("[data-save-outcome]").first().getAttribute("data-save-outcome");
};
const closeDialog = async (page) => {
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await wait(300);
};
const saves = (api) => api.log.markers.filter((m) => m.operation.kind === "save");
const reread = async (page) => {
  await page.reload();
  await settle(page);
};

/* ------------------------------------------------ 1. authorized save: confirm, copy, marker, navigation */
await run("save", "P9b 1 save", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Lantern Scholar", "Barrier break, then burst");
  await openReader(ctx, p);
  await settle(page);
  const bar = page.locator(".sticky").filter({ hasText: "private to you and them" });
  const labels = await bar.getByRole("button").allInnerTexts();
  check(labels.join("|") === "Hide|Block|Save to my teams", `1: the action bar offers Hide, Block and the primary Save (${labels.join("|")})`);
  check((await saveButton(page).getAttribute("class")).includes("primary") || (await saveButton(page).evaluate((b) => getComputedStyle(b).backgroundImage !== "none")), "1: Save is the primary action");
  await openSave(page);
  const text = (await dialog(page).innerText()).replace(/\s+/g, " ");
  check(/Copied Formation, gear, Main and Sub Sidekick and the “why this team” explanation/.test(text), "1: the dialog says what is copied");
  check(/Stays with the proposal Combat guidance \(2 steps\) and 1 video reference/.test(text), `1: the dialog says guidance and videos stay with the proposal (${text.slice(0, 260)})`);
  check(/Cloud teams/.test(text) && !/This device|Guest library/.test(text), "1: Cloud teams only, no Guest library destination");
  check(await page.evaluate(() => !!document.activeElement?.closest("dialog")), "1: focus moves into the dialog");
  check(api.log.copies.length === 0, "1: opening the dialog sends nothing");
  await closeDialog(page);
  check(api.log.copies.length === 0, "1: Escape cancels without a copy");
  check(await page.evaluate(() => document.activeElement?.hasAttribute("data-save")), "1: focus returns to Save");
  await openSave(page);
  await wait(600);
  await page.screenshot({ path: path.join(shots, "save-confirm-1280-light.png") });
  await confirmSave(page);
  check((await outcome(page)) === "created", "1: the first save reports Saved");
  check(await until(() => saves(api).length === 1), "1: one saved marker follows the copy");
  const copy = api.log.copies[0];
  check(api.log.copies.length === 1 && Object.keys(copy.operation).sort().join() === "kind,proposalId,requestId,revision", `1: the copy command names only request, proposal and revision (${Object.keys(copy.operation)})`);
  check(copy.operation.revision === p.revision && saves(api)[0].operation.revision === p.revision, "1: copy and marker name the revision on screen");
  check(copy.generation === saves(api)[0].generation, "1: copy and marker share the reader's generation");
  check(api.library.size === 1, "1: the library holds one new team");
  const [team] = [...api.library.values()];
  check(!JSON.stringify(team.team).includes("Shield first") && !JSON.stringify(team.team).includes("dQw4w9WgXcQ"), "1: D15: guidance and videos stay with the proposal");
  check(team.team.strategyNotes === "Break the barrier, then burst.", "1: D15: the explanation is copied");
  const dialogText = await dialog(page).innerText();
  check(/independent team in your Cloud teams/.test(dialogText) && /stays even if the proposal is withdrawn/.test(dialogText), "1: the outcome explains the independent Cloud copy");
  await wait(500);
  await page.screenshot({ path: path.join(shots, "save-done-1280-light.png") });
  await closeDialog(page);
  await page.waitForFunction(() => document.querySelector("[data-save]")?.getAttribute("data-save") === "again", null, { timeout: 15000 });
  const chips = await page.locator("[data-reader-chips]").innerText();
  check(/Saved rev 1/.test(chips) && !/Updated since saved/.test(chips), `1: the reader shows Saved rev 1 (${chips.replace(/\s+/g, " ")})`);
  check((await saveButton(page).innerText()).trim() === "Save again", "1: the action becomes Save again");
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "existing", "1: saving the same revision again reports Already saved");
  check(api.library.size === 1, "1: no second copy");
  await page.getByRole("button", { name: "Open in Team Builder" }).click();
  await page.waitForURL(/\/teams/, { timeout: 20000 });
  await page.getByText("Barrier break, then burst").filter({ visible: true }).first().waitFor({ timeout: 20000 });
  check(true, "1: Open in Team Builder shows the saved team");
});

/* ------------------------------------------------ 2. lost response: the same command again, never a second copy */
await run("lost", "P9b 2 lost response", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Lantern Scholar", "Lost answer team");
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  api.control.copyFail = "after-commit";
  await confirmSave(page);
  check((await outcome(page)) === "uncertain", "2: a lost answer is reported as unconfirmed");
  check(api.library.size === 1 && saves(api).length === 0, "2: the copy committed, no marker was sent for an unconfirmed copy");
  const text = await dialog(page).innerText();
  check(/couldn’t confirm the save/.test(text) && /can’t create a second copy/.test(text), "2: the message says a retry is safe");
  await page.getByRole("button", { name: "Try again" }).click();
  check((await outcome(page)) === "created", "2: the retry replays the original answer");
  check(api.log.copies.length === 2 && api.log.copies[0].commandId === api.log.copies[1].commandId && JSON.stringify(api.log.copies[0]) === JSON.stringify(api.log.copies[1]), "2: the retry repeats the exact command");
  check(api.library.size === 1, "2: still one team");
  check(await until(() => saves(api).length === 1), "2: the marker follows the confirmed copy");
  // A dropped connection before the server ran anything, then a new reader after a reload.
  await closeDialog(page);
  const q = api.seed("Tidecaller", "Dropped then reloaded");
  await openReader(ctx, q);
  await settle(page);
  await openSave(page);
  api.control.copyFail = "after-commit";
  await confirmSave(page);
  check((await outcome(page)) === "uncertain", "2: unconfirmed again");
  await page.reload();
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "existing", "2: after a reload a fresh command finds the copy the lost one made");
  check([...api.library.values()].filter((t) => t.origin === api.originOf({ requestId: api.request.id, proposalId: q.proposalId, revision: 1 })).length === 1, "2: one team for that revision");
});

/* ------------------------------------------------ 3. marker failure: partial outcome, safe repair */
await run("marker", "P9b 3 marker failure", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Lantern Scholar", "Marker trouble");
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  check((await outcome(page)) === "created", "3: the copy is reported as saved");
  await page.locator("[data-save-marker]").waitFor({ timeout: 10000 });
  const text = await dialog(page).innerText();
  check(/Saved, not marked/.test(text) && /Your team isn’t affected/.test(text), "3: the partial outcome is explained, not reported as a failed copy");
  check(p.savedRevision === null, "3: the watermark did not move");
  await wait(400);
  await page.screenshot({ path: path.join(shots, "save-partial-1280-light.png") });
  await page.getByRole("button", { name: "Mark as saved" }).click();
  await page.waitForFunction(() => !document.querySelector("[data-save-marker]") && document.querySelector("[data-save-outcome]"), null, { timeout: 10000 });
  check(api.log.copies.length === 1, "3: repairing the marker never sends the copy again");
  check(saves(api).length === 2 && saves(api)[0].commandId === saves(api)[1].commandId, "3: an unknown marker outcome is retried with the same identity");
  check(p.savedRevision === 1, "3: the marker now records revision 1");
  await closeDialog(page);
  // Quota: no automatic repair offered; the team stays.
  const q = api.seed("Tidecaller", "Out of markers");
  await openReader(ctx, q);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 429, code: "quota-exceeded" };
  await confirmSave(page);
  await page.locator("[data-save-marker]").waitFor({ timeout: 10000 });
  check(/today’s limit/.test(await dialog(page).innerText()), "3: a marker quota refusal is explained");
  check((await page.getByRole("button", { name: "Mark as saved" }).count()) === 0, "3: no repair is offered past the quota");
  await closeDialog(page);
  // Repair later: the copy exists, the marker is missing; saving again returns it and marks it.
  await reread(page);
  check((await saveButton(page).getAttribute("data-save")) === "save", "3: the reader still offers Save: the marker is not proof either way");
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "existing", "3: saving again returns the existing copy");
  check(await until(() => q.savedRevision === 1), "3: and repairs the marker");
  check([...api.library.values()].length === 2, "3: still one team per proposal");
});

/* ------------------------------------------------ 4. a newer revision, the proposal moving during repair, deletion */
await run("revisions", "P9b 4 revisions and tombstones", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Lantern Scholar", "Version one", { savedRevision: null });
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "4: revision 1 saved");
  await closeDialog(page);
  const first = [...api.library.keys()][0];
  api.library.get(first).team.name = "My own edit";
  api.library.get(first).revision = 3;
  api.edit(p, "Version two");
  await reread(page);
  const chips = await page.locator("[data-reader-chips]").innerText();
  check(/Saved rev 1/.test(chips) && /Updated since saved/.test(chips), "4: Updated since saved after the contributor edits");
  check((await saveButton(page).getAttribute("data-save")) === "save", "4: Save to my teams is offered for the new revision");
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "4: revision 2 is a new, independent copy");
  check(api.library.size === 2 && api.library.get(first).team.name === "My own edit" && api.library.get(first).revision === 3, "4: the owner's edits to the first copy are kept");
  check(await until(() => p.savedRevision === 2), "4: the watermark moves to the copied revision 2");
  await closeDialog(page);
  // The copied team is deleted: saving again needs an explicit decision.
  const second = [...api.library.entries()].find(([, t]) => t.team.name === "Version two")[0];
  api.deleteTeam(second);
  await reread(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "deleted-before", "4: a deleted copy is not brought back silently");
  check(api.library.size === 1, "4: nothing was created yet");
  await wait(300);
  await page.screenshot({ path: path.join(shots, "save-deleted-1280-light.png") });
  await page.getByRole("button", { name: "Save a new copy" }).click();
  check((await outcome(page)) === "created", "4: the confirmed decision makes one new copy");
  check(api.library.size === 2 && !api.library.has(second), "4: a new team, not the deleted one");
  const confirmed = api.log.copies.at(-1);
  check(typeof confirmed.operation.confirmation === "string" && confirmed.commandId !== api.log.copies.at(-2).commandId, "4: the confirmation is a new command");
});

/* ------------------------------------------------ 5. refusals: full, stale, withdrawn, generation */
await run("refusals", "P9b 5 refusals", async (ctx) => {
  const { page, api } = ctx;
  api.fill(50);
  const p = api.seed("Lantern Scholar", "No room");
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "library-full", "5: a full library is reported");
  check(/50 teams/.test(await dialog(page).innerText()) && saves(api).length === 0, "5: it names the limit, and no marker is sent");
  await wait(300);
  await page.screenshot({ path: path.join(shots, "save-full-1280-light.png") });
  await closeDialog(page);
  for (const id of [...api.library.keys()].slice(0, 3)) api.library.delete(id);

  // The proposal moves between the read and the decision.
  await openSave(page);
  api.control.beforeCopy = () => api.edit(p, "Moved on");
  await confirmSave(page);
  check((await outcome(page)) === "stale-revision", "5: a revision that moved on is refused");
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.getByRole("heading", { name: "Moved on" }).waitFor({ timeout: 15000 });
  check(true, "5: Read it again shows the newer revision");
  await settle(page);

  // Withdrawn while deciding.
  await openSave(page);
  api.control.beforeCopy = () => api.withdraw(p);
  await confirmSave(page);
  check((await outcome(page)) === "unavailable", "5: a withdrawn proposal can't be saved");
  await page.getByRole("button", { name: "Read it again" }).click();
  await page.locator("[data-proposal-gone]").waitFor({ timeout: 15000 });
  check(true, "5: the reader then says it is gone");

  // Hidden elsewhere while deciding.
  const h = api.seed("Tidecaller", "Hidden elsewhere");
  await openReader(ctx, h);
  await settle(page);
  await openSave(page);
  api.control.beforeCopy = () => (h.hidden = true);
  await confirmSave(page);
  check((await outcome(page)) === "unavailable", "5: hidden in another tab: refused");

  // A restore between the read and the decision.
  const g = api.seed("Quiet One", "Restored meanwhile");
  await openReader(ctx, g);
  await settle(page);
  await openSave(page);
  api.restore();
  await confirmSave(page);
  check((await outcome(page)) === "generation-changed", "5: a restored service refuses the old generation");
  check(/restored from a backup/.test(await dialog(page).innerText()), "5: and says so");
  const before = api.library.size;
  check(before === 47, `5: none of the refusals wrote a team (${before})`);
});

/* ------------------------------------------------ 6. hidden, blocked, Guest and stale reads never offer a copy */
await run("eligibility", "P9b 6 eligibility", async (ctx) => {
  const { page, api } = ctx;
  const hidden = api.seed("Loud One", "Hidden team", { hidden: true });
  const blocked = api.seed("Blocked One", "Blocked team");
  api.blocks.set(blocked.handle, now());
  for (const p of [hidden, blocked]) {
    await openReader(ctx, p);
    await settle(page);
    check((await saveButton(page).count()) === 0, `6: no Save for a ${p === hidden ? "hidden" : "blocked"} proposal`);
  }
  // Copy made, then hidden: the team stays.
  const kept = api.seed("Night Owl", "Saved then hidden");
  await openReader(ctx, kept);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  await outcome(page);
  await closeDialog(page);
  kept.hidden = true;
  api.withdraw(kept);
  check(api.library.size === 1, "6: a copy survives a later hide and withdrawal");
});
await run("guest", "P9b 6 no Cloud teams", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Night Owl", "No cloud here");
  await openReader(ctx, p);
  await settle(page);
  check((await saveButton(page).count()) === 0, "6: without Cloud teams for the account there is no Save");
  const labels = await page.locator(".sticky").filter({ hasText: "private to you and them" }).getByRole("button").allInnerTexts();
  check(labels.join("|") === "Hide|Block", "6: the P9a bar is unchanged");
}, { cloud: false });

/* ------------------------------------------------ 7. pending work: navigation, A→B→A */
await run("pending", "P9b 7 pending work", async (ctx) => {
  const { page, api } = ctx;
  const a = api.seed("Lantern Scholar", "Team A");
  const b = api.seed("Tidecaller", "Team B");
  await openReader(ctx, a);
  await settle(page);
  await openSave(page);
  api.control.copyDelay = 5000;
  await confirmSave(page);
  await page.locator('[data-save-phase="working"]').waitFor();
  check(await dialog(page).getByRole("button", { name: /close/i }).isDisabled().catch(() => true), "7: the dialog can't be dismissed while the copy is in flight");
  // A→B→A: the reader is left through history while the copy is still on its way.
  await page.evaluate((id) => {
    const u = new URL(location.href);
    u.searchParams.set("proposal", id);
    history.pushState(null, "", u);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, b.proposalId);
  await page.locator(`[data-proposal-reader="${b.proposalId}"]`).waitFor({ timeout: 15000 });
  check((await dialog(page).count()) === 0, "7: the other proposal opens without the dialog");
  await page.goBack();
  await page.locator(`[data-proposal-reader="${a.proposalId}"]`).waitFor({ timeout: 15000 });
  await settle(page);
  await openSave(page);
  const phase = await page.locator("[data-save-phase]").getAttribute("data-save-phase");
  check(phase === "working" || phase === "result", `7: opening Save again joins the running save (${phase})`);
  check((await outcome(page)) === "created", "7: it reports the one copy");
  check(api.log.copies.length === 1 && api.library.size === 1, "7: one command, one team");
  check(await until(() => saves(api).length === 1 && a.savedRevision === 1), "7: one marker, for A");
  check(b.savedRevision === null, "7: B was not touched");
});


/* ------------------------------------------------ R1 F42-1. retired save work stays inert */
const switchTo = async (ctx, account) => {
  ctx.state.session = person(account);
  const read = ctx.page.waitForResponse((r) => r.url().endsWith("/api/auth/session"), { timeout: 15000 });
  await ctx.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await read;
  await wait(800);
};
const expired = async (page) => (await page.getByText(/Session expired/i).count()) > 0;
const backOnA = async (ctx, p) => {
  await switchTo(ctx, "owner-b");
  await until(async () => (await ctx.page.locator(`[data-proposal-reader="${p.proposalId}"]`).count()) === 0, 15000);
  check((await ctx.page.getByText(p.content.team.name).count()) === 0, "F42-1: B sees nothing of A's proposal");
  await switchTo(ctx, "owner-a");
  await ctx.page.locator(`[data-proposal-reader="${p.proposalId}"]`).waitFor({ timeout: 30000 });
};
await run("f421", "R1 F42-1", async (ctx) => {
  const { page, api } = ctx;
  // 1. A → B → A while the copy's acknowledgment is pending; it arrives late, successful.
  const p = api.seed("Lantern Scholar", "Late copy team");
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  api.control.copyHold = 6000;
  await confirmSave(page);
  await page.locator('[data-save-phase="working"]').waitFor();
  check(await until(() => api.log.copies.length === 1), "F42-1 1: the copy is out");
  await backOnA(ctx, p);
  await wait(6500);
  check(api.library.size === 1, "F42-1 1: the server made the copy");
  check(saves(api).length === 0, `F42-1 1: the late copy acknowledgment after cleanup sends no marker (${saves(api).length})`);
  check(p.savedRevision === null, "F42-1 1: nothing marked the proposal saved");
  check(!(await expired(page)), "F42-1 1: the new A session is not expired");
  // The new session recovers the copy and marks it itself.
  await settle(page);
  await openSave(page);
  check((await page.locator("[data-save-phase]").getAttribute("data-save-phase")) === "confirm", "F42-1 1: the new session asks for its own decision");
  await confirmSave(page);
  check((await outcome(page)) === "existing", "F42-1 1: the new session recovers the existing copy");
  check(await until(() => saves(api).length === 1 && p.savedRevision === 1), "F42-1 1: and marks it once");
  await closeDialog(page);

  // 2. A late copy refusal (401) after cleanup does not expire the new session.
  const q = api.seed("Tidecaller", "Late refusal team");
  await openReader(ctx, q);
  await settle(page);
  await openSave(page);
  api.control.copyDelay = 5000;
  api.control.copyFail = { status: 401, code: "unauthenticated" };
  await confirmSave(page);
  await page.locator('[data-save-phase="working"]').waitFor();
  await backOnA(ctx, q);
  await wait(5500);
  check(!(await expired(page)), "F42-1 2: a late 401 for the old session does not expire the new one");
  check(api.library.size === 1 && saves(api).length === 1, "F42-1 2: nothing else was copied or marked");

  // 3. Late marker success, and a late marker 401, after cleanup.
  for (const [label, fail] of [["success", null], ["401", { status: 401, code: "unauthenticated" }]]) {
    const r = api.seed("Quiet One", `Late marker ${label}`);
    await openReader(ctx, r);
    await settle(page);
    await openSave(page);
    const before = saves(api).length;
    api.control.markerDelay = 6000;
    api.control.markerFail = fail;
    await confirmSave(page);
    check(await until(() => saves(api).length === before + 1), `F42-1 3 ${label}: the marker is out`);
    await backOnA(ctx, r);
    await wait(6500);
    check(!(await expired(page)), `F42-1 3 ${label}: the late marker answer does not expire the new session`);
    check(saves(api).length === before + 1, `F42-1 3 ${label}: nothing further was sent`);
    check(!(await page.getByText("Saved, not marked").count()), `F42-1 3 ${label}: no old outcome surfaces in the new session`);
  }

  // 4–6. Recovery G1 → G2 with the same revision while G1's copy is pending.
  const g = api.seed("Ember Ward", "Generation team");
  const other = api.seed("Ash Ward", "Somewhere else");
  await openReader(ctx, g);
  await settle(page);
  await openSave(page);
  const copiesBefore = api.log.copies.length;
  const marksBefore = saves(api).length;
  // G1's answer is held past the moment the G2 reader can save again (P9a's authority takes ~15 s after a restore).
  api.control.copyHold = 25000;
  const heldFrom = Date.now();
  await confirmSave(page);
  await page.locator('[data-save-phase="working"]').waitFor();
  check(await until(() => api.log.copies.length === copiesBefore + 1), "F42-1 4: G1's copy is out");
  const g1 = api.log.copies.at(-1).generation;
  await page.evaluate((id) => {
    const u = new URL(location.href);
    u.searchParams.set("proposal", id);
    history.pushState(null, "", u);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, other.proposalId);
  await page.locator(`[data-proposal-reader="${other.proposalId}"]`).waitFor({ timeout: 15000 });
  api.restore();
  await page.goBack();
  await page.locator(`[data-proposal-reader="${g.proposalId}"]`).waitFor({ timeout: 15000 });
  await settle(page);
  // After a restore P9a's moderation authority settles only once its other reads (detail, overview) are read
  // again; the tab being shown again does that, as it would for a requester coming back to it.
  const enabled = () => page.evaluate(() => !!document.querySelector("[data-save]") && !document.querySelector("[data-save]").disabled);
  for (const end = Date.now() + 30000; !(await enabled()) && Date.now() < end; ) {
    await page.evaluate(async () => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
      }
    });
    await wait(1500);
  }
  await openSave(page);
  check(Date.now() - heldFrom < 24000 && api.log.copies.length === copiesBefore + 1, "F42-1 5: G1's copy is still unanswered when the G2 reader opens Save");
  const phase = await page.locator("[data-save-phase]").getAttribute("data-save-phase");
  check(phase === "confirm", `F42-1 5: the G2 reader does not join G1's running save (${phase})`);
  await closeDialog(page);
  await wait(Math.max(0, 25500 - (Date.now() - heldFrom)) + 1500);
  check(saves(api).length === marksBefore, `F42-1 6: G1's late success sends no marker into G2 (${saves(api).length - marksBefore})`);
  check(!(await expired(page)), "F42-1 6: and expires nothing");
  await openSave(page);
  await confirmSave(page);
  const g2 = api.log.copies.at(-1);
  check(g2.generation !== g1 && g2.commandId !== api.log.copies.at(-2).commandId, "F42-1 6: G2 sends its own command, in its own generation");
  check((await outcome(page)) === "existing", "F42-1 6: G2 recovers the copy G1 made");
  check(await until(() => saves(api).length === marksBefore + 1 && g.savedRevision === 1), "F42-1 6: and marks it once");
  await closeDialog(page);

  // 8–9. A current-session marker failure stays recoverable, and Mark as saved never copies.
  const m = api.seed("Lamp Keeper", "Marker repair team");
  await openReader(ctx, m);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  await page.locator("[data-save-marker]").waitFor({ timeout: 20000 });
  check((await page.locator("[data-save-marker]").getAttribute("data-save-marker")) === "uncertain", "F42-1 8: the marker failure is reported as a partial outcome");
  const copies = api.log.copies.length;
  const [teamId] = [...api.library.entries()].find(([, t]) => t.origin === api.originOf({ requestId: api.request.id, proposalId: m.proposalId, revision: 1 }));
  api.deleteTeam(teamId);
  await page.getByRole("button", { name: "Mark as saved" }).click();
  check(await until(() => m.savedRevision === 1), "F42-1 8: Mark as saved repairs the marker in the current session");
  check(api.log.copies.length === copies, "F42-1 9: Mark as saved sent no copy, even with the team since deleted");
  check(![...api.library.values()].some((t) => t.origin === api.originOf({ requestId: api.request.id, proposalId: m.proposalId, revision: 1 })), "F42-1 9: and created none");
});

/* ------------------------------------------------ R1 F42-4. the dialog describes the revision it saves */
const advance = (p, name) => {
  // Revision 2: a new name, three guidance steps instead of two, two videos instead of one.
  p.content = {
    ...p.content,
    team: { ...p.content.team, name },
    guidance: { phases: [{ title: "Opening", steps: [{ text: "Shield first", turn: 1 }, { text: "Hold", turn: 2 }, { text: "Burst", turn: 3 }] }] },
    videos: [{ id: "dQw4w9WgXcQ", note: "The opening" }, { id: "abcdefghijk", note: "The finish" }],
  };
  p.revision += 1;
  p.updatedAt = new Date().toISOString();
};
const advancedWhileOpen = async (page, p, name) => {
  advance(p, name);
  // TanStack Query reads again on focus once the 15 s stale time has passed: a real background read.
  await wait(15500);
  // The tab is hidden, then shown again: the focus manager only reacts to a change.
  await page.evaluate(async () => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
    }
  });
  return until(async () => (await page.getByText(name).count()) > 0, 10000);
};
await run("f424", "R1 F42-4", async (ctx) => {
  const { page, api } = ctx;
  // An existing copy of revision 1; the proposal advances while Save is open again.
  const p = api.seed("Lantern Scholar", "Revision one team");
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "F42-4: revision 1 is saved");
  await closeDialog(page);
  await settle(page);
  await openSave(page);
  const before = await dialog(page).innerText();
  check(before.includes("2 steps") && before.includes("1 video reference"), "F42-4: the confirmation describes revision 1");
  check(await advancedWhileOpen(page, p, "Revision two team"), "F42-4: a background read brought revision 2 into the reader");
  await wait(1000);
  const after = await dialog(page).innerText();
  check(after.includes("2 steps") && after.includes("1 video reference") && !after.includes("3 steps"), `F42-4: the open confirmation still describes revision 1 (${after.includes("3 steps") ? "moved to revision 2" : "kept"})`);
  await page.screenshot({ path: path.join(shots, "f424-pinned.png") });
  await confirmSave(page);
  check((await outcome(page)) === "existing", "F42-4: the decision recovers the revision-1 copy");
  const told = await dialog(page).innerText();
  check(told.includes("Revision one team") && !told.includes("Revision two team"), `F42-4: the receipt names the revision that was copied (${told.includes("Revision two team") ? "names revision 2" : "names revision 1"})`);
  check(api.log.copies.at(-1).operation.revision === 1, "F42-4: the command names revision 1, never retargeted");
  await closeDialog(page);
  // No copy yet: the stale decision is refused and nothing is created.
  const q = api.seed("Tidecaller", "Unsaved revision one");
  await openReader(ctx, q);
  await settle(page);
  await openSave(page);
  check(await advancedWhileOpen(page, q, "Unsaved revision two"), "F42-4: q advanced while open");
  const size = api.library.size;
  await confirmSave(page);
  check((await outcome(page)) === "stale-revision", "F42-4: the stale decision is refused");
  check(api.log.copies.at(-1).operation.revision === 1 && api.library.size === size, "F42-4: nothing was created and the command was not retargeted");
});

/* ------------------------------------------------ R2 F42-5. a stale dialog cannot reactivate a retired generation */
const latch = () => {
  let open;
  const promise = new Promise((r) => (open = r));
  return { promise, open };
};
/** Restores the service (G2) and lets the reader's ordinary background re-read observe it. */
const observeG2 = async (ctx) => {
  const { page, api } = ctx;
  api.restore();
  const from = api.log.reads.length;
  const g2 = api.generation;
  const seen = () => ["all", "hidden"].every((filter) => api.log.reads.slice(from).some((r) => r.filter === filter && r.generation === g2));
  for (const end = Date.now() + 40000; !seen() && Date.now() < end; ) {
    await page.evaluate(async () => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
      }
    });
    await until(seen, 1500);
  }
  check(seen(), "F42-5: the reader read the proposals in G2");
  await wait(800); // the read is applied and its effect has run
  return g2;
};
const postsIn = (list, generation) => list.filter((c) => (c.generation ?? c.command?.generation) === generation).length;
await run("f425", "R2 F42-5", async (ctx) => {
  const { page, api } = ctx;
  // 1. An unconfirmed G1 dialog, G2 observed, then confirmed: no G1 POST at all.
  const a = api.seed("Lantern Scholar", "Stale confirm");
  await openReader(ctx, a);
  await settle(page);
  const g1 = api.generation;
  await openSave(page);
  await observeG2(ctx);
  const c1 = postsIn(api.log.copies, g1);
  await confirmSave(page);
  await page.locator("[data-save-outcome]").first().waitFor({ timeout: 20000 }).catch(() => {});
  check(postsIn(api.log.copies, g1) === c1, `F42-5 1: confirming a stale G1 dialog sends no G1 copy (${postsIn(api.log.copies, g1) - c1})`);
  check(api.library.size === 0, "F42-5 1: nothing was created");
  await closeDialog(page).catch(() => {});
  // 6. A valid current-generation save still works.
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "F42-5 6: a G2 save works");
  check(await until(() => a.savedRevision === 1), "F42-5 6: and is marked");
  await closeDialog(page);

  // 2. A deletion-confirmation dialog in G1, then G2 observed.
  const b = api.seed("Tidecaller", "Stale recreation");
  await openReader(ctx, b);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "F42-5 2: b saved");
  await closeDialog(page);
  const [bId] = [...api.library.entries()].find(([, t]) => t.origin === api.originOf({ requestId: api.request.id, proposalId: b.proposalId, revision: 1 }));
  api.deleteTeam(bId);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "deleted-before", "F42-5 2: the recreation confirmation is asked");
  const g1b = api.generation;
  await observeG2(ctx);
  const c2 = postsIn(api.log.copies, g1b);
  await dialog(page).getByRole("button", { name: /save a new copy/i }).click();
  await wait(1500);
  check(postsIn(api.log.copies, g1b) === c2, `F42-5 2: the stale recreation sends no G1 copy (${postsIn(api.log.copies, g1b) - c2})`);
  check(![...api.library.values()].some((t) => t.origin === api.originOf({ requestId: api.request.id, proposalId: b.proposalId, revision: 1 })), "F42-5 2: nothing recreated");
  await closeDialog(page).catch(() => {});

  // 3. An uncertain copy in G1, then G2 observed, then Try again.
  const c = api.seed("Quiet One", "Stale retry");
  await openReader(ctx, c);
  await settle(page);
  await openSave(page);
  api.control.copyFail = "drop";
  await confirmSave(page);
  check((await outcome(page)) === "uncertain", "F42-5 3: the copy outcome is unknown");
  const g1c = api.generation;
  await observeG2(ctx);
  const c3 = postsIn(api.log.copies, g1c);
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  await wait(1500);
  check(postsIn(api.log.copies, g1c) === c3, `F42-5 3: the stale retry sends no G1 copy (${postsIn(api.log.copies, g1c) - c3})`);
  await closeDialog(page).catch(() => {});

  // 5. Late G1 answers (success, 401, 403) once G2 is observed.
  for (const late of ["success", "401", "403"]) {
    const d = api.seed("Ember Ward", `Late G1 ${late}`);
    await openReader(ctx, d);
    await settle(page);
    await openSave(page);
    const gate = latch();
    api.control.copyLatch = gate.promise;
    if (late !== "success") api.control.copyLatchFail = { status: Number(late), code: "unauthorized" };
    const g1d = api.generation;
    const m0 = postsIn(api.log.markers.filter((m) => m.operation.kind === "save"), g1d);
    await confirmSave(page);
    check(await until(() => api.log.copies.at(-1)?.operation.proposalId === d.proposalId), `F42-5 5 ${late}: G1's copy is out`);
    await observeG2(ctx);
    gate.open();
    await until(async () => (await dialog(page).count()) === 0, 5000);
    await wait(500);
    check(postsIn(api.log.markers.filter((m) => m.operation.kind === "save"), g1d) === m0, `F42-5 5 ${late}: G1 sends no marker`);
    check(!(await page.getByText(/Session expired/i).count()), `F42-5 5 ${late}: the G2 session is not expired`);
    check(await page.locator(`[data-proposal-reader="${d.proposalId}"]`).isVisible(), `F42-5 5 ${late}: the G2 reader stays`);
    await closeDialog(page).catch(() => {});
  }

  // 7. The generation changes while the marker is pending.
  const e = api.seed("Lamp Keeper", "Marker across generations");
  await openReader(ctx, e);
  await settle(page);
  await openSave(page);
  const gate = latch();
  api.control.markerLatch = gate.promise;
  await confirmSave(page);
  check(await until(() => api.log.markers.some((m) => m.operation.kind === "save" && m.operation.proposalId === e.proposalId)), "F42-5 7: the marker is out");
  await observeG2(ctx);
  gate.open();
  await until(async () => (await dialog(page).count()) === 0, 5000);
  check(!(await page.getByText(/Session expired/i).count()), "F42-5 7: nothing expired");
  check(await page.locator(`[data-proposal-reader="${e.proposalId}"]`).isVisible(), "F42-5 7: the G2 reader stays");
  await closeDialog(page).catch(() => {});
});

/* ------------------------------------------------ R2 F42-6. a new Save consults the server */
await run("f426", "R2 F42-6", async (ctx) => {
  const { page, api } = ctx;
  const p = api.seed("Lantern Scholar", "Deleted after partial save");
  const originP = api.originOf({ requestId: api.request.id, proposalId: p.proposalId, revision: 1 });
  const copiesOf = () => [...api.library.values()].filter((t) => t.origin === originP);
  await openReader(ctx, p);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  await page.locator("[data-save-marker]").waitFor({ timeout: 20000 });
  check((await page.locator("[data-save-marker]").getAttribute("data-save-marker")) === "uncertain", "F42-6 1: copy saved, marker failed");
  await closeDialog(page);
  const [t1] = [...api.library.entries()].find(([, t]) => t.origin === originP);
  api.deleteTeam(t1);
  const posts = api.log.copies.length;
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  const asked = await outcome(page);
  check(asked === "deleted-before", `F42-6 2: the new Save asks to recreate (${asked})`);
  check(api.log.copies.length === posts + 1, `F42-6 2: it asked the server (${api.log.copies.length - posts} copy POSTs)`);
  await dialog(page).getByRole("button", { name: "Cancel" }).click().catch(() => {});
  await wait(400);
  check(copiesOf().length === 0, "F42-6 3: Cancel creates nothing");
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  if ((await outcome(page)) === "deleted-before") await dialog(page).getByRole("button", { name: /save a new copy/i }).click();
  await page.waitForFunction(() => ["created", "existing"].includes(document.querySelector("[data-save-outcome]")?.getAttribute("data-save-outcome")), null, { timeout: 20000 });
  check(copiesOf().length === 1 && !api.library.has(t1), "F42-6 4: the explicit confirmation creates one independent team");
  await closeDialog(page);
  // 5. Not deleted: a new Save recovers the existing copy without duplication.
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "existing" && copiesOf().length === 1, "F42-6 5: a new Save recovers the live copy, no duplicate");
  await closeDialog(page);
  // 6. Mark as saved never creates a team; 7. an unknown outcome retries the exact command.
  const q = api.seed("Tidecaller", "Repair and retry");
  const originQ = api.originOf({ requestId: api.request.id, proposalId: q.proposalId, revision: 1 });
  await openReader(ctx, q);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  await page.locator("[data-save-marker]").waitFor({ timeout: 20000 });
  const [tq] = [...api.library.entries()].find(([, t]) => t.origin === originQ);
  api.deleteTeam(tq);
  const before6 = api.log.copies.length;
  await page.getByRole("button", { name: "Mark as saved" }).click();
  check(await until(() => q.savedRevision === 1), "F42-6 6: Mark as saved repairs the historical marker");
  check(api.log.copies.length === before6 && ![...api.library.values()].some((t) => t.origin === originQ), "F42-6 6: and creates no team");
  // The dialog cannot be closed while it is still settling the marker: wait for the client, not only the server.
  await page.locator('[data-save-phase="result"]').waitFor({ timeout: 15000 });
  await closeDialog(page);
  const r = api.seed("Quiet One", "Exact retry");
  await openReader(ctx, r);
  await settle(page);
  await openSave(page);
  api.control.copyFail = "after-commit";
  await confirmSave(page);
  check((await outcome(page)) === "uncertain", "F42-6 7: unknown outcome");
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  check((await outcome(page)) === "created", "F42-6 7: the retry gets the original answer");
  const [lost, again] = api.log.copies.slice(-2);
  check(JSON.stringify(lost) === JSON.stringify(again), "F42-6 7: the retry repeats the exact command identity and bytes");
});

/* ------------------------------------------------ Integration with the shared generation authority (P9a F41-6) */
/** Restores the service and toggles focus until a read of `filter` is answered in the new generation. */
const observeOnly = async (ctx, filter) => {
  const { page, api } = ctx;
  api.restore();
  const from = api.log.reads.length;
  const next = api.generation;
  const seen = () => api.log.reads.slice(from).some((r) => r.filter === filter && r.generation === next);
  for (const end = Date.now() + 40000; !seen() && Date.now() < end; ) {
    await page.evaluate(async () => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
      }
    });
    await until(seen, 1500);
  }
  check(seen(), `integration: a ${filter} read was answered in the new generation`);
  await wait(500);
  return next;
};
await run("int", "Integration (shared authority)", async (ctx) => {
  const { page, api } = ctx;
  // 1. A fresh overview observes G2 while the reader still holds its G1 proposals and contributors.
  const a = api.seed("Lantern Scholar", "Overview first");
  await openReader(ctx, a);
  await settle(page);
  const g1 = api.generation;
  await openSave(page);
  const held1 = latch();
  api.control.holdReads = { kinds: new Set(["proposals", "contributors"]), promise: held1.promise };
  await observeOnly(ctx, "overview");
  check(!api.log.reads.some((r) => ["all", "hidden", "contributors"].includes(r.filter) && r.generation === api.generation), "integration 1: no proposals or contributors read has been answered in G2 (the reader holds G1)");
  const c1 = postsIn(api.log.copies, g1);
  await confirmSave(page);
  check((await outcome(page)) === "generation-changed", "integration 1: the G1 dialog is refused locally");
  check(postsIn(api.log.copies, g1) === c1 && api.library.size === 0, `integration 1: no G1 POST (${postsIn(api.log.copies, g1) - c1})`);
  await closeDialog(page).catch(() => {});
  api.control.holdReads = null;
  held1.open();
  await settle(page);

  // 2. A fresh proposals read observes G3 while the overview is still the cached G2 copy.
  const b = api.seed("Tidecaller", "Proposals first");
  await openReader(ctx, b);
  await settle(page);
  const g2 = api.generation;
  await openSave(page);
  const held2 = latch();
  api.control.holdReads = { kinds: new Set(["overview"]), promise: held2.promise };
  await observeOnly(ctx, "all");
  const c2 = postsIn(api.log.copies, g2);
  await confirmSave(page);
  check((await outcome(page)) === "generation-changed", "integration 2: the G2 dialog is refused locally");
  check(postsIn(api.log.copies, g2) === c2, `integration 2: no G2 POST (${postsIn(api.log.copies, g2) - c2})`);
  await closeDialog(page).catch(() => {});
  api.control.holdReads = null;
  held2.open();
  await settle(page);

  // 8. A receipt already shown when its generation is retired cannot open or remember the obsolete team.
  const c = api.seed("Quiet One", "Receipt across generations");
  await openReader(ctx, c);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "integration 8: saved in the current generation");
  check((await page.evaluate(() => sessionStorage.getItem("edenforge-team-open"))) === null, "integration 8: showing the receipt remembers nothing (F42-8)");
  await observeOnly(ctx, "all");
  await page.getByRole("button", { name: "Open in Team Builder" }).click();
  await until(async () => (await dialog(page).count()) === 0, 5000);
  await wait(800);
  check(!/\/teams/.test(new URL(page.url()).pathname), `integration 8: no navigation to Team Builder (${new URL(page.url()).pathname})`);
  check((await page.evaluate(() => sessionStorage.getItem("edenforge-team-open"))) === null, "integration 8: the obsolete team is forgotten");
  check(await page.locator(`[data-proposal-reader="${c.proposalId}"]`).isVisible(), "integration 8: the reader stays and reads again");

  // 9. In the current generation, save and marker repair still work.
  const d = api.seed("Ember Ward", "Current generation");
  await openReader(ctx, d);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  check((await outcome(page)) === "created", "integration 9: a current save works");
  await dialog(page).getByRole("button", { name: "Mark as saved" }).click();
  check(await until(() => d.savedRevision === d.revision), "integration 9: Mark as saved repairs the marker");
  await page.locator('[data-save-phase="result"]').waitFor({ timeout: 15000 });
  check([...api.library.values()].filter((t) => t.team.name === "Current generation").length === 1, "integration 9: marker repair created no team");
  await closeDialog(page).catch(() => {});
});

/* ------------------------------------------------ Integration review F42-8: settlement awaits its own refresh */
const openTeamStored = (page) => page.evaluate(() => sessionStorage.getItem("edenforge-team-open"));
await run("f428", "Integration F42-8", async (ctx) => {
  const { page, api } = ctx;
  // 1-4. Copy and marker acknowledged in G1; the refresh reads are held; restore to G2; release.
  const a = api.seed("Lantern Scholar", "Refresh across generations");
  await openReader(ctx, a);
  await settle(page);
  await openSave(page);
  const held = latch();
  api.control.holdReads = { kinds: new Set(["overview", "proposals", "contributors"]), promise: held.promise };
  await confirmSave(page);
  check(await until(() => a.savedRevision === 1), "F42-8 1: copy and marker acknowledged in G1");
  await wait(800);
  api.restore();
  api.control.holdReads = null;
  held.open();
  await until(async () => (await dialog(page).count()) === 0 || (await page.locator("[data-save-outcome]").count()) > 0, 15000);
  await wait(1500);
  const shown1 = await page.locator('[data-save-outcome="created"]').count();
  check(shown1 === 0, `F42-8 4: no obsolete success is published (${shown1})`);
  check((await openTeamStored(page)) === null, "F42-8 4: no team identifier is remembered");
  await closeDialog(page).catch(() => {});
  await settle(page);

  // 5. The same for marker repair.
  const b = api.seed("Tidecaller", "Repair across generations");
  await openReader(ctx, b);
  await settle(page);
  await openSave(page);
  api.control.markerFail = { status: 503, code: "strategy-requests-unavailable" };
  await confirmSave(page);
  await page.locator('[data-save-phase="result"]').waitFor({ timeout: 20000 });
  check((await openTeamStored(page)) === null, "F42-8 6: a displayed receipt remembers nothing");
  const held2 = latch();
  api.control.holdReads = { kinds: new Set(["overview", "proposals", "contributors"]), promise: held2.promise };
  await dialog(page).getByRole("button", { name: "Mark as saved" }).click();
  check(await until(() => b.savedRevision === 1), "F42-8 5: the repair is acknowledged in G2's predecessor");
  await wait(800);
  api.restore();
  api.control.holdReads = null;
  held2.open();
  await until(async () => (await dialog(page).count()) === 0 || (await page.locator('[data-save-phase="result"]').count()) > 0, 15000);
  await wait(1500);
  check((await dialog(page).count()) === 0, "F42-8 5: no obsolete repair success is published (the receipt is withdrawn)");
  check((await openTeamStored(page)) === null, "F42-8 5: nothing remembered");
  await closeDialog(page).catch(() => {});
  await settle(page);

  // 6-7. A receipt shown, its generation retired, then Stay here: no stale selection for later navigation.
  const c = api.seed("Quiet One", "Stay here after restore");
  await openReader(ctx, c);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "F42-8 6: saved in the current generation");
  await observeOnly(ctx, "all");
  await dialog(page).getByRole("button", { name: "Stay here" }).click().catch(() => {});
  await until(async () => (await dialog(page).count()) === 0, 5000);
  check((await openTeamStored(page)) === null, "F42-8 7: no selection remains after Stay here");

  // 8. A current receipt opens the correct team; 9. same-generation success is intact.
  const d = api.seed("Ember Ward", "Current receipt");
  await openReader(ctx, d);
  await settle(page);
  await openSave(page);
  await confirmSave(page);
  check((await outcome(page)) === "created", "F42-8 9: a same-generation save succeeds");
  check(await until(() => d.savedRevision === 1), "F42-8 9: and is marked");
  await page.getByRole("button", { name: "Open in Team Builder" }).click();
  await page.waitForURL(/\/teams/, { timeout: 20000 });
  await page.getByText("Current receipt").first().waitFor({ timeout: 20000 });
  check(true, "F42-8 8: Open in Team Builder opens the saved team");
});

/* ------------------------------------------------ 8. layouts, themes, keyboard */
for (const [width, height] of [[320, 740], [390, 844], [820, 1180], [1280, 900]])
  for (const theme of ["light", "dark"])
    await run("layout", `P9b 8 ${width} ${theme}`, async (ctx) => {
      const { page, api } = ctx;
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const p = api.seed("Wandering Lantern Scholar", "A team name long enough to wrap on the narrowest supported width", { revision: 2, seenRevision: 1, savedRevision: 1 });
      await openReader(ctx, p);
      await settle(page);
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check((await overflow()) <= 0, `8 ${width} ${theme}: the reader has no horizontal overflow`);
      const box = await saveButton(page).boundingBox();
      check(box && box.height >= 44 - 0.5, `8 ${width} ${theme}: Save is at least 44px tall`);
      const barHeight = await page.locator(".sticky").filter({ hasText: "private to you and them" }).evaluate((e) => e.getBoundingClientRect().height);
      check(barHeight <= (width < 768 ? 190 : 90), `8 ${width} ${theme}: the action bar stays compact (${Math.round(barHeight)}px)`);
      const covered = await page.evaluate(async () => {
        const owner = [...document.querySelectorAll(".sticky")].find((e) => e.textContent.includes("private to you and them"));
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
        return bad.length;
      });
      check(covered === 0, `8 ${width} ${theme}: nothing draws over the action bar`);
      await page.screenshot({ path: path.join(shots, `reader-${width}-${theme}.png`) });
      // Keyboard: Save opens the dialog, focus moves in and stays, Escape returns it and sends nothing.
      await saveButton(page).focus();
      await page.keyboard.press("Enter");
      await dialog(page).waitFor();
      check(await page.evaluate(() => !!document.activeElement?.closest("dialog")), `8 ${width} ${theme}: focus moves into the dialog`);
      for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
      check(await page.evaluate(() => !!document.activeElement?.closest("dialog")), `8 ${width} ${theme}: Tab stays inside the dialog`);
      check((await overflow()) <= 0, `8 ${width} ${theme}: the dialog has no horizontal overflow`);
      await wait(500);
      await page.screenshot({ path: path.join(shots, `save-dialog-${width}-${theme}.png`) });
      await page.keyboard.press("Escape");
      await dialog(page).waitFor({ state: "detached" });
      await wait(300);
      check(await page.evaluate(() => document.activeElement?.hasAttribute("data-save")), `8 ${width} ${theme}: focus returns to Save`);
      check(api.log.copies.length === 0, `8 ${width} ${theme}: Escape sends nothing`);
      // The outcome, through the keyboard.
      await saveButton(page).focus();
      await page.keyboard.press("Enter");
      await page.locator("[data-save-confirm]").focus();
      await page.keyboard.press("Enter");
      check((await outcome(page)) === "created", `8 ${width} ${theme}: saved through the keyboard`);
      await wait(500);
      check((await overflow()) <= 0, `8 ${width} ${theme}: the outcome has no horizontal overflow`);
      await page.screenshot({ path: path.join(shots, `save-outcome-${width}-${theme}.png`) });
    }, { width, height });

await browser.close();
console.log(`\n${results.passed} passed, ${results.failed.length} failed`);
for (const f of results.failed) console.log("  FAIL " + f);
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
process.exit(results.failed.length ? 1 : 0);
