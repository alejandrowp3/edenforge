// Usage: node tests/browser/strategy-contribution-journey.mjs <origin>   (started by run-strategy-contribution.mjs)
// P7 journeys over the real /r and /requests routes of a production build. The resolver, the session and the P4
// contributor API are deterministic fixtures answered inside the browser (mocked UI evidence; no database). The fake
// contributor service keeps P4's observable rules: command identity, exact-payload replay, expected snapshot version,
// expected revision and proposal existence. Synthetic data only, local origins only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { audit, catalogForms, checker, chromium, install, openRequest, tokenFor, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const shots = path.resolve(".playwright-cli/p7/screenshots");
fs.mkdirSync(shots, { recursive: true });
const { results, check } = checker();
// JOURNEY_ONLY=p8b runs only the P8-B strategy and video journeys; by default everything runs.
const only = process.env.JOURNEY_ONLY;
const p7 = only !== "p8b";
const browser = await chromium.launch({ headless: true });
const future = new Date(Date.now() + 3_600_000).toISOString();
const person = (id) => ({ account: { id, name: `Traveller ${id}`, email: `${id}@example.test`, expiresAt: future }, cloud: false });

// One form per identity among the shared ones, never an alter-style identity, so a pick never trips the identity rule.
const sharedIds = catalogForms.slice(0, 40);
const distinct = [...new Map(sharedIds.filter((f) => !["akane", "dewey"].includes(f.identityId ?? f.id)).map((f) => [f.identityId ?? f.id, f.id])).values()];
const [f1, f2, f3, f4] = distinct;

/** UUIDv7 for fixture ids. */
function uuidv7() {
  const b = Buffer.from(randomUUID().replace(/-/g, ""), "hex");
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A fake P4 contributor service, one per browser context. */
function service(request) {
  // The recovery generation: restore() replaces it, as a restored service does.
  let generation = randomUUID();
  const proposals = new Map();
  const receipts = new Map();
  const log = { commands: [], reads: [] };
  // listDelay/postDelay hold an answer; readFail answers a proposal read with "404" or a dropped connection ("abort");
  // onPost runs before a command is answered (the journey reads the device's storage there).
  const control = { failNext: null, listDelay: 0, postDelay: 0, readDelay: 0, readFail: new Map(), onPost: null };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let handle = 0;
  const now = () => new Date().toISOString();
  const statusOf = (p) => (p.state === "withdrawn" ? "withdrawn" : request.status === "open" ? "active" : `request-${request.status}`);
  const row = (p) => ({
    proposalId: p.proposalId,
    requestId: request.id,
    requestTitle: request.title,
    requestStatus: request.status,
    requestSnapshotVersion: request.snapshotVersion,
    requestExpiresAt: request.expiresAt.replace(/\d{3}\+00:00$/, "Z").replace(/\.(\d{3})\d*Z$/, ".$1Z"),
    handle: p.handle,
    alias: p.alias,
    content: p.content,
    snapshotVersion: p.snapshotVersion,
    revision: p.revision,
    state: p.state,
    status: statusOf(p),
    earlierSnapshot: p.snapshotVersion < request.snapshotVersion,
    editable: p.state === "active" && request.status === "open",
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  });
  function apply(account, operation) {
    const existing = proposals.get(operation.proposalId);
    if (existing && existing.account !== account) return [404, { error: "proposal-unavailable" }];
    if (operation.kind === "submit") {
      if (operation.token !== request.token) return [404, { error: "request-unavailable" }];
      if (existing) return [409, { error: "proposal-exists" }];
      if (operation.expectedSnapshotVersion !== request.snapshotVersion)
        return [409, { error: "snapshot-stale", currentVersion: request.snapshotVersion }];
      const p = {
        account,
        proposalId: operation.proposalId,
        handle: ++handle,
        alias: operation.alias,
        content: operation.content,
        snapshotVersion: operation.expectedSnapshotVersion,
        revision: 1,
        state: "active",
        createdAt: now(),
        updatedAt: now(),
      };
      proposals.set(p.proposalId, p);
      return [200, p];
    }
    if (!existing) return [404, { error: "proposal-unavailable" }];
    if (existing.revision !== operation.expectedRevision)
      return [409, { error: "proposal-conflict", currentRevision: existing.revision }];
    if (operation.kind === "revise") {
      if (operation.expectedSnapshotVersion !== request.snapshotVersion)
        return [409, { error: "snapshot-stale", currentVersion: request.snapshotVersion }];
      Object.assign(existing, {
        alias: operation.alias,
        content: operation.content,
        snapshotVersion: operation.expectedSnapshotVersion,
        revision: existing.revision + 1,
        updatedAt: now(),
      });
      return [200, existing];
    }
    Object.assign(existing, { state: "withdrawn", content: { version: 1, withdrawn: true }, revision: existing.revision + 1, updatedAt: now() });
    return [200, existing];
  }
  async function handler(route, url, request_) {
    const account = request_.headers()["x-edenforge-account"];
    if (url.pathname === "/api/strategy-requests" && request_.method() === "GET")
      return route.fulfill({ json: { generation, openLimit: 3, retainedLimit: 20, unread: 0, requests: [] } });
    if (url.pathname === "/api/strategy-requests/contributions" && request_.method() === "GET") {
      log.reads.push(url.pathname + url.search);
      if (control.listDelay) {
        const delay = control.listDelay;
        control.listDelay = 0;
        await wait(delay);
      }
      const contributions = [...proposals.values()].filter((p) => p.account === account).reverse().map(row);
      return route.fulfill({ json: { generation, contributions, nextBefore: null, perRequestLimit: 3 } });
    }
    if (url.pathname.startsWith("/api/strategy-requests/contributions/") && request_.method() === "GET") {
      log.reads.push(url.pathname);
      if (control.readDelay) {
        const delay = control.readDelay;
        const drop = control.readDropAfterDelay;
        control.readDelay = 0;
        control.readDropAfterDelay = false;
        await wait(delay);
        // Only the held read is dropped; a screen reading the proposal meanwhile is answered.
        if (drop) return route.abort("failed");
      }
      const wanted = decodeURIComponent(url.pathname.split("/").pop());
      const failing = control.readFail.get(wanted);
      if (failing === "abort") return route.abort("failed");

      if (failing === "404") return route.fulfill({ status: 404, json: { error: "proposal-unavailable" } });
      const p = proposals.get(wanted);
      if (!p || p.account !== account) return route.fulfill({ status: 404, json: { error: "proposal-unavailable" } });
      const r = row(p);
      delete r.requestSnapshotVersion;
      return route.fulfill({
        json: {
          generation,
          ...r,
          requestSnapshotVersion: request.snapshotVersion,
          request: r.editable
            ? { description: request.description, constraints: request.constraints, videos: request.videos, snapshot: request.snapshot }
            : null,
        },
      });
    }
    if (url.pathname === "/api/strategy-requests/contributions" && request_.method() === "POST") {
      const raw = request_.postData() ?? "";
      const body = JSON.parse(raw);
      const command = body.command;
      log.commands.push({ raw, account, url: url.href, referer: request_.headers().referer ?? null, command });
      if (control.onPost) await control.onPost(command);
      // "drop": the connection is lost before the service runs (nothing changed); "401": the session ended.
      // Both answer after postDelay, so a screen can be left while they are out.
      if (control.failNext === "drop" || control.failNext === "401") {
        const fail = control.failNext;
        control.failNext = null;
        if (control.postDelay) await wait(control.postDelay);
        return fail === "drop" ? route.abort("failed") : route.fulfill({ status: 401, json: { error: "unauthorized" } });
      }
      // P4: a command built against another recovery generation is refused before anything runs.
      if (command.generation !== generation) return route.fulfill({ status: 409, json: { error: "stale-generation" } });
      // "502-before-commit": the gateway failed before the service ran; nothing changed.
      if (control.failNext === "502-before-commit") {
        control.failNext = null;
        return route.fulfill({ status: 502, body: "Bad gateway" });
      }
      const seen = receipts.get(command.commandId);
      let status, json;
      if (seen) {
        // Same identity: the exact payload replays the receipt; anything else is refused.
        [status, json] = seen.raw === JSON.stringify(command) ? [200, seen.receipt] : [409, { error: "command-conflict" }];
      } else {
        const [code, result] = apply(account, command.operation);
        if (code !== 200) [status, json] = [code, result];
        else {
          const receipt = {
            generation,
            commandId: command.commandId,
            requestId: request.id,
            proposalId: result.proposalId,
            handle: result.handle,
            revision: result.revision,
            snapshotVersion: result.snapshotVersion,
            state: result.state,
            changed: true,
          };
          receipts.set(command.commandId, { raw: JSON.stringify(command), receipt });
          [status, json] = [200, receipt];
        }
      }
      if (control.postDelay) await wait(control.postDelay);
      const fail = control.failNext;
      control.failNext = null;
      // "after-commit": the change landed but the answer was lost — the outcome is unknown to the browser.
      if (fail === "after-commit") return route.fulfill({ status: 502, body: "Bad gateway" });
      return route.fulfill({ status, json });
    }
    return null;
  }
  /** A proposal this account already has, as if sent earlier. */
  function seed(account, name, formId, extra = {}) {
    const formIds = Array.isArray(formId) ? formId : [formId];
    const p = {
      account,
      proposalId: uuidv7(),
      handle: ++handle,
      alias: "Synthetic Strategist",
      content: {
        version: 1,
        team: {
          version: 1,
          name,
          slots: Array.from({ length: 6 }, (_, i) => ({
            assignment: formIds[i] ? { formId: formIds[i], ...(extra.notes?.[i] ? { notes: extra.notes[i] } : {}) } : null,
          })),
          sidekicks: { main: null, sub: null },
        },
        ...(extra.guidance ? { guidance: extra.guidance } : {}),
        ...(extra.videos ? { videos: extra.videos } : {}),
      },
      snapshotVersion: request.snapshotVersion,
      revision: 1,
      state: "active",
      createdAt: now(),
      updatedAt: now(),
    };
    proposals.set(p.proposalId, p);
    return p.proposalId;
  }
  /** Another device of the same author saves a different version. */
  function elsewhere(proposalId, name) {
    const p = proposals.get(proposalId);
    p.content = { ...p.content, team: { ...p.content.team, name } };
    p.revision += 1;
    p.updatedAt = now();
  }
  return {
    handler,
    log,
    control,
    proposals,
    get generation() {
      return generation;
    },
    restore: () => void (generation = randomUUID()),
    seed,
    elsewhere,
  };
}

async function start({ width = 1280, height = 900, account = "acct-a" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const request = { ...openRequest("p7", { videos: [] }), token: tokenFor("p7-" + randomUUID()) };
  const api = service(request);
  const resolveBody = () => {
    const { token, ...body } = request;
    return { body };
  };
  const installed = await install(context, origin, { resolve: { [request.token]: resolveBody }, session: person(account) });
  // Route the contributor API before the harness's catch-all (routes registered later win).
  await context.route(/\/api\/strategy-requests(\/contributions.*)?(\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    installed.log.requests.push({ method: route.request().method(), url: url.origin + url.pathname, resource: "fetch" });
    const done = await api.handler(route, url, route.request());
    if (done === null) return route.fallback();
  });
  const page = await context.newPage();
  const problems = await watch(page);
  return { context, page, problems, request, api, ...installed };
}

const tile = (page, id) => page.locator(`[aria-label='Characters'] [data-form-id="${id}"]`);
const slot = (page, i) => page.locator(`[data-slot="${i}"]`);
const startBuilder = async (ctx) => {
  await ctx.page.goto(`${origin}/r#r=${ctx.request.token}`);
  await ctx.page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  await ctx.page.getByRole("button", { name: "Next", exact: true }).click();
  await ctx.page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
  await tile(ctx.page, f1).waitFor({ timeout: 20000 });
};
const filled = (page) => page.locator("[data-slot]").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? "").split(": ")[1]));
const draftStorage = (page) =>
  page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith("edenforge-contribution-draft")).map((k) => [k, localStorage.getItem(k)])));
const finish = async (ctx, label, { console: consoleOk = true } = {}) => {
  await ctx.problems.collect();
  // P10-A: every document carries the CSP, so every flow of this journey runs under it.
  check(ctx.problems.violations.length === 0, `${label}: CSP violations ${JSON.stringify(ctx.problems.violations).slice(0, 300)}`);
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors.join("|").slice(0, 300)}`);
  if (consoleOk) {
    // A deliberately lost answer (502) is the browser's own console line, not the page's.
    const unexpected = ctx.problems.console.filter((l) => !/502|Bad Gateway|401|409|404|ERR_FAILED/.test(l));
    check(unexpected.length === 0, `${label}: console errors ${unexpected.join("|").slice(0, 300)}`);
  }
  check(ctx.log.external.length === 0, `${label}: external requests ${ctx.log.external.join(",")}`);
  check(!ctx.log.requests.some((r) => r.url.includes(ctx.request.token)), `${label}: the capability appears in no request URL`);
  await ctx.context.close();
};

/* ---------------------------------------------------------------- 1. build, keep a draft, send with an uncertain outcome */
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  await page.goto(`${origin}/r#r=${ctx.request.token}`);
  await page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  check((await page.locator("[aria-label='Formation']").count()) === 0, "entry: no builder before an explicit action");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
  await tile(page, f1).waitFor({ timeout: 20000 });
  check((await page.locator("[data-slot]").count()) === 6, "builder: six formation slots");
  // place three: each pick advances to the next empty slot
  await tile(page, f1).click();
  await tile(page, f2).click();
  await tile(page, f3).click();
  let names = await filled(page);
  check(names.slice(0, 3).every((n) => n && n !== "empty") && names[3] === "empty", `builder: picks fill slots in order (${names})`);
  check((await tile(page, f2).getAttribute("aria-pressed")) === "true", "builder: a used tile is pressed");
  // pressing a used tile removes it
  await tile(page, f2).click();
  names = await filled(page);
  check(names[1] === "empty", "builder: pressing a used tile removes it");
  // select a filled slot and replace it
  await slot(page, 0).click();
  await tile(page, f4).click();
  check((await tile(page, f4).getAttribute("aria-pressed")) === "true" && (await tile(page, f1).getAttribute("aria-pressed")) === "false", "builder: choosing with a filled slot selected replaces it");
  // clear, then rebuild with the keyboard
  await slot(page, 0).click();
  await page.getByRole("button", { name: "Clear team" }).click();
  names = await filled(page);
  check(names.every((n) => n === "empty"), "builder: Clear team empties the formation");
  // Undo is offered right after Clear team, and only while the formation is still empty.
  await page.getByRole("button", { name: "Undo clear" }).click();
  names = await filled(page);
  check(names.some((n) => n !== "empty"), "builder: Undo clear brings the cleared team back");
  check((await page.getByRole("button", { name: "Undo clear" }).count()) === 0, "builder: Undo clear is gone once the team is back");
  await slot(page, 0).click();
  await page.getByRole("button", { name: "Clear team" }).click();
  await slot(page, 0).click();
  await tile(page, f1).focus();
  await page.keyboard.press("Enter");
  await tile(page, f2).focus();
  await page.keyboard.press("Space");
  names = await filled(page);
  check(names[0] !== "empty" && names[1] !== "empty", "keyboard: Enter and Space place characters");
  // sidekicks follow the Team Builder rules via a native select
  const sidekickToggle = page.locator("summary", { hasText: "Sidekicks" });
  check((await sidekickToggle.count()) === 1, "sidekicks: one folded section");
  await sidekickToggle.click();
  const sidekick = page.locator("details select").first();
  if ((await sidekick.count()) > 0) {
    const options = await sidekick.locator("option").evaluateAll((o) => o.map((x) => x.value).filter((v) => v !== "none"));
    if (options.length) await sidekick.selectOption(options[0]);
    check(options.length > 0, "sidekicks: candidates are offered");
  }
  await page.getByLabel("Why this team?").fill("Break the barrier first, then burst before the second enrage.");
  // a send without a display name is refused before anything is sent
  await page.getByRole("button", { name: "Send proposal" }).click();
  check(await page.getByText("Add a display name to send.").isVisible(), "send: a display name is required first");
  check(api.log.commands.length === 0, "send: nothing is sent without a display name");
  await page.getByLabel("Display name").fill("Synthetic Strategist");
  await page.waitForTimeout(500);
  // the draft is kept per account and request, with no capability, snapshot or credential
  const stored = await draftStorage(page);
  const keys = Object.keys(stored);
  check(keys.length === 1 && keys[0].includes("acct-a") && keys[0].includes(ctx.request.id), `draft: one account- and request-scoped key (${keys})`);
  const text = Object.values(stored).join("");
  check(!text.includes(ctx.request.token), "draft: the capability is never stored");
  check(!/"(snapshot|forms|disclosure|token|email|description)"/.test(text), "draft: no snapshot, request text or private data is stored");
  await page.screenshot({ path: path.join(shots, "builder-1280.png"), fullPage: false });
  // a reload restores the draft only after an explicit start
  await page.reload();
  await page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  check((await page.locator("[aria-label='Formation']").count()) === 0, "reload: the builder needs a new explicit start");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByText("Your draft for this request was restored").waitFor({ timeout: 15000 });
  check((await page.getByLabel("Display name").inputValue()) === "Synthetic Strategist", "reload: the draft is restored");
  // send, and lose the answer after the server committed
  api.control.failNext = "after-commit";
  const send = page.getByRole("button", { name: "Send proposal" });
  await send.dblclick();
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 }).catch(async (e) => {
    console.log("DUMP", (await page.locator("body").innerText()).slice(0, 4000), JSON.stringify(api.log.commands.length));
    throw e;
  });
  check(api.log.commands.length === 1, `send: a double click sends one command (${api.log.commands.length})`);
  check(api.proposals.size === 1, "send: the server holds the proposal");
  await page.screenshot({ path: path.join(shots, "uncertain-1280.png") });
  await page.getByRole("button", { name: "Try the same attempt again" }).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  const [first, second] = api.log.commands;
  check(api.log.commands.length === 2 && first.raw === second.raw, "retry: the same command identity and the exact payload");
  check(api.proposals.size === 1, "retry: no duplicate proposal");
  check(first.command.operation.token === ctx.request.token && first.referer === null, "send: the capability travels only in the body, with no referrer");
  check(first.command.operation.expectedSnapshotVersion === 3, "send: against the reviewed snapshot version");
  const envelope = first.command.operation.content;
  check(envelope?.version === 1 && envelope.team?.slots?.filter(Boolean).length >= 2, "send: a v1 envelope with the team");
  check(Object.keys(await draftStorage(page)).length === 0, "sent: the local draft is removed");
  check((await page.getByRole("region", { name: "The team you sent" }).locator("li").count()) === 6, "sent: the confirmation shows the six places of the team that was sent");
  await page.screenshot({ path: path.join(shots, "sent-1280.png") });
  check(await page.getByRole("link", { name: "View my contributions" }).isVisible(), "sent: a plain link to My contributions");
  await finish(ctx, "build and send", { console: true });
}

/* ---------------------------------------------------------------- 2. snapshot rebase */
if (p7) {
  const ctx = await start();
  const { page, api, request } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await tile(page, f2).click();
  await page.getByLabel("Display name").fill("Rebase Tester");
  // the requester replaces the snapshot: f2 is no longer shared
  const ids = sharedIds.map((f) => f.id).filter((id) => id !== f2);
  request.snapshot = { ...request.snapshot, forms: request.snapshot.forms.filter((e) => ids.includes(e.formId)) };
  request.snapshotVersion = 4;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.locator("[data-rebase]").waitFor({ timeout: 20000 });
  const banner = await page.locator("[data-rebase]").innerText();
  check(/v3 → v4/.test(banner) && /1 of your characters/.test(banner), `rebase: explains the change and the affected selection (${banner.slice(0, 120)})`);
  check((await filled(page))[1] !== "empty", "rebase: nothing was swapped or removed for the contributor");
  check((await page.getByLabel("Display name").inputValue()) === "Rebase Tester", "rebase: the alias is kept");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(300);
  check(await page.getByText("Review the updated character list before sending.").isVisible(), "rebase: sending waits for an explicit review");
  check(api.log.commands.length === 1, "rebase: only the refused attempt was sent");
  await page.screenshot({ path: path.join(shots, "rebase-1280.png") });
  await page.getByRole("button", { name: "I’ve reviewed my team" }).click();
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  const last = api.log.commands.at(-1).command;
  check(last.operation.expectedSnapshotVersion === 4, "rebase: sent against the reviewed version");
  check(last.commandId !== api.log.commands[0].command.commandId, "rebase: a refused command is not reused for new content");
  await finish(ctx, "rebase", { console: true });
}

/* ---------------------------------------------------------------- 3. My contributions: list, edit, withdraw */
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Team name").fill("Barrier break");
  await page.getByLabel("Display name").fill("Synthetic Strategist");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  // guidance written elsewhere (P9) must survive an edit made here
  const proposal = [...api.proposals.values()][0];
  proposal.content = { ...proposal.content, guidance: { phases: [{ title: "Opening", steps: [{ text: "Break the barrier.", turn: 1 }] }] } };
  await page.getByRole("link", { name: "View my contributions" }).click();
  await page.getByRole("heading", { name: "Requests" }).waitFor({ timeout: 30000 });
  await page.getByText("Barrier break").waitFor({ timeout: 20000 }).catch(async (e) => {
    console.log("DUMP", page.url(), (await page.locator("body").innerText()).slice(0, 3000), JSON.stringify(api.log.reads), JSON.stringify(ctx.log.requests.filter((r) => r.url.includes("/api/")).slice(-10)));
    throw e;
  });
  await page.screenshot({ path: path.join(shots, "contributions-1280.png") });
  await page.getByText("Barrier break").click();
  await page.getByRole("button", { name: "Edit proposal" }).waitFor({ timeout: 20000 });
  await page.screenshot({ path: path.join(shots, "contribution-detail-1280.png") });
  await page.getByRole("button", { name: "Edit proposal" }).click();
  await page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
  check((await page.getByLabel("Team name").inputValue()) === "Barrier break", "edit: the stored proposal is loaded without the link");
  await page.getByLabel("Why this team?").fill("Updated: keep the burst for phase three.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 }).catch(async (e) => {
    console.log("DUMP", (await page.locator("main").innerText()).slice(0, 2500), JSON.stringify(api.log.commands.map((c) => c.command.operation.kind)));
    throw e;
  });
  const revise = api.log.commands.at(-1).command.operation;
  check(revise.kind === "revise" && revise.expectedRevision === 1 && !("token" in revise), "edit: a revise at the expected revision, with no capability");
  check(revise.content.guidance !== undefined, "edit: guidance written elsewhere is preserved");
  check(revise.content.team.explanation?.includes("Updated") || JSON.stringify(revise.content).includes("Updated"), "edit: the change is sent");
  // withdraw with an explicit confirmation
  await page.goto(`${origin}/requests?view=contributions`);
  await page.getByText("Barrier break").click();
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").waitFor();
  await page.screenshot({ path: path.join(shots, "withdraw-dialog-1280.png") });
  await page.getByRole("button", { name: "Keep it" }).click();
  check(api.log.commands.at(-1).command.operation.kind === "revise", "withdraw: Keep it sends nothing");
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await page.getByText("Proposal withdrawn.").waitFor({ timeout: 20000 });
  const withdraw = api.log.commands.at(-1).command.operation;
  check(withdraw.kind === "withdraw" && withdraw.expectedRevision === 2, "withdraw: at the expected revision");
  check((await page.getByRole("button", { name: "Edit proposal" }).count()) === 0, "withdraw: a withdrawn proposal can't be edited");
  await finish(ctx, "my contributions", { console: true });
}

/* ---------------------------------------------------------------- 4. A → B → A */
if (p7) {
  const ctx = await start();
  const { page, state } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  const refresh = async (session, text) => {
    state.session = session;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction((t) => document.body.innerText.includes(t), text, { timeout: 15000 });
  };
  await refresh(person("acct-b"), "Signed in as Traveller acct-b");
  check((await page.locator("[aria-label='Formation']").count()) === 0, "A→B: the builder is retired for another account");
  await refresh(person("acct-a"), "Signed in as Traveller acct-a");
  check((await page.locator("[aria-label='Formation']").count()) === 0, "A→B→A: the first account does not regain its active builder");
  check(await page.getByRole("button", { name: "Next", exact: true }).isVisible(), "A→B→A: contributing needs a new explicit start");
  await finish(ctx, "account change");
}

/* ---------------------------------------------------------------- PR 38 review: F38-1 pending command ownership */
const requestsPage = (ctx, query) => ctx.page.goto(`${origin}/requests?${query}`);
const formation = (page) => page.locator("[aria-label='Formation']");
const refocus = (page) => page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Team A", f1);
  const B = api.seed("acct-a", "Team B", f2);
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByLabel("Why this team?").fill("My edit of A");
  api.control.failNext = "after-commit";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 });
  check(api.proposals.get(A).revision === 2, "F38-1: the edit of A committed on the server, unknown to the browser");
  // Away from A, to B.
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("We couldn’t confirm your last edit").waitFor({ timeout: 20000 });
  check(true, "F38-1: A's own page offers to resume its unresolved edit");
  await page.getByRole("button", { name: "My contributions", exact: true }).click();
  await page.getByText("Team B", { exact: true }).click();
  await page.getByText("An earlier change isn’t confirmed").waitFor({ timeout: 20000 }).catch(async (e) => {
    console.log("DUMP", page.url(), (await page.locator("main").innerText()).slice(0, 1500));
    throw e;
  });
  check((await page.getByText("We couldn’t confirm your last edit").count()) === 0, "F38-1: B does not present A's outcome as its own");
  check((await page.getByRole("button", { name: "Try the same attempt again" }).count()) === 0, "F38-1: B offers no retry of A's command");
  await page.getByRole("button", { name: "Edit proposal" }).click();
  await formation(page).waitFor({ timeout: 20000 });
  await page.getByLabel("Why this team?").fill("My edit of B");
  await page.waitForTimeout(400);
  const before = api.log.commands.length;
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("An earlier attempt hasn’t been accounted for yet").waitFor({ timeout: 20000 });
  check(api.log.commands.length === before, "F38-1: nothing is sent for B while A is unresolved");
  check((await page.getByText("Proposal updated").count()) === 0, "F38-1: A's receipt is never B's success");
  const draftB = await page.evaluate((id) => Object.keys(localStorage).some((k) => k.endsWith(`p:${id}`)), B);
  check(draftB, "F38-1: B's draft is kept");
  check(api.proposals.get(B).revision === 1, "F38-1: B is unchanged on the server");
  // The way back to A's workflow.
  await page.getByRole("button", { name: "Open that proposal" }).click();
  await formation(page).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 });
  await page.screenshot({ path: path.join(shots, "review-resume-a-1280.png") });
  await page.getByRole("button", { name: "Try the same attempt again" }).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  const sentA = api.log.commands.filter((c) => c.command.operation.proposalId === A);
  check(sentA.length === 2 && sentA[0].raw === sentA[1].raw, "F38-1: A's retry replays A's exact command");
  check(api.proposals.get(A).revision === 2 && api.proposals.get(B).revision === 1, "F38-1: no duplicate change, B untouched");
  await finish(ctx, "F38-1 ownership");
}

/* ---------------------------------------------------------------- F38-2 durable identity and honest reconciliation */
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Durable");
  let storedAtPost = null;
  api.control.onPost = async () => {
    storedAtPost = await page.evaluate(() =>
      Object.entries(localStorage).find(([k]) => k.startsWith("edenforge-contribution-draft"))?.[1] ?? null,
    );
  };
  api.control.failNext = "after-commit";
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 });
  api.control.onPost = null;
  const sentId = api.log.commands[0].command.operation.proposalId;
  check(storedAtPost && JSON.parse(storedAtPost).proposalId === sentId, "F38-2: the proposal identity is on the device before the first POST");
  check(storedAtPost && !storedAtPost.includes(ctx.request.token) && !/commandId|"token"|"snapshot"/.test(storedAtPost), "F38-2: no capability, command or snapshot is stored");
  // Reload loses the held command but not the identity; later changes are not claimed as saved.
  await page.reload();
  await page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByText("Your draft for this request was restored").waitFor({ timeout: 15000 });
  await page.getByLabel("Why this team?").fill("A later change");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("already sent, but it doesn’t match your latest changes").waitFor({ timeout: 20000 });
  const resend = api.log.commands.at(-1).command.operation;
  check(resend.proposalId === sentId, "F38-2: the reload re-sends under the same proposal identity");
  check(api.proposals.size === 1, "F38-2: no second proposal");
  check((await page.getByText("Proposal sent").count()) === 0, "F38-2: an existing proposal is not proof the latest draft was saved");
  check(await page.getByRole("link", { name: "Open it in My contributions" }).isVisible(), "F38-2: the existing proposal can be opened");
  await finish(ctx, "F38-2 identity");
}
if (p7) {
  // A higher revision made elsewhere is not the held edit's success.
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Team A", f1);
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByLabel("Why this team?").fill("My careful edit");
  api.control.failNext = "502-before-commit";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Check what was saved" }).waitFor({ timeout: 20000 });
  api.elsewhere(A, "Renamed on another device");
  await page.getByRole("button", { name: "Check what was saved" }).click();
  await page.getByText("we can’t tell whether your change was saved").waitFor({ timeout: 20000 });
  check((await page.getByText("Proposal updated").count()) === 0, "F38-2: a moved revision is reported as uncertain, not as saved");
  await page.getByRole("button", { name: "Load the latest version" }).click();
  await page.locator("[data-earlier]").waitFor({ timeout: 20000 });
  await page.screenshot({ path: path.join(shots, "review-earlier-changes-1280.png") });
  check((await page.getByLabel("Team name").inputValue()) === "Renamed on another device", "F38-2: the latest version is loaded");
  await page.getByRole("button", { name: "Keep my changes" }).click();
  check((await page.getByLabel("Why this team?").inputValue()) === "My careful edit", "F38-4: the author's changes were kept, not discarded");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  check(api.log.commands.at(-1).command.operation.expectedRevision === 2, "F38-4: saved against the reviewed latest revision");
  await finish(ctx, "F38-2 attribution");
}
if (p7) {
  // An edit conflict offers the latest version without overwriting it or dropping the author's work.
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Team A", f1);
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByLabel("Why this team?").fill("Edit that will conflict");
  api.elsewhere(A, "Saved elsewhere first");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("saved somewhere else since you opened it").waitFor({ timeout: 20000 });
  check(api.proposals.get(A).content.team.name === "Saved elsewhere first", "F38-4: the newer revision was not overwritten");
  await page.getByRole("button", { name: "Load the latest version" }).click();
  await page.locator("[data-earlier]").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Discard them" }).click();
  check((await page.getByLabel("Why this team?").inputValue()) === "", "F38-4: discarding is the author's explicit choice");
  await finish(ctx, "F38-4 conflict");
}

/* ---------------------------------------------------------------- F38-3 account and async lifecycle */
if (p7) {
  const ctx = await start();
  const { page, api, state } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Slow network");
  api.control.listDelay = 2500;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(300);
  const switchTo = async (id) => {
    state.session = person(id);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText(`Signed in as Traveller ${id}`).waitFor({ timeout: 15000 });
  };
  await switchTo("acct-b");
  await page.waitForTimeout(3000);
  check(api.log.commands.length === 0, "F38-3: a delayed generation read followed by A→B starts no command");
  await switchTo("acct-a");
  await page.waitForTimeout(500);
  check(api.log.commands.length === 0, "F38-3: …and A→B→A does not resume it");
  check((await formation(page).count()) === 0, "F38-3: A does not regain its active builder");
  // Leaving the builder while the read is still out.
  api.control.listDelay = 2500;
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await formation(page).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Back to the request", exact: true }).click();
  await page.waitForTimeout(3000);
  check(api.log.commands.length === 0, "F38-3: leaving during the generation read starts no command");
  await finish(ctx, "F38-3 lifecycle");
}

/* ---------------------------------------------------------------- F38-4 authoritative reads and pinned withdrawal */
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Gone Team", f1);
  await requestsPage(ctx, `p=${A}`);
  await page.getByRole("button", { name: "Withdraw" }).waitFor({ timeout: 30000 });
  api.control.readFail.set(A, "404");
  await page.waitForTimeout(5300);
  await refocus(page);
  await page.getByText("This proposal isn’t available").waitFor({ timeout: 15000 });
  check((await page.getByRole("button", { name: "Withdraw" }).count()) === 0 && (await page.getByRole("button", { name: "Edit proposal" }).count()) === 0, "F38-4: a 404 retires the controls");
  check((await page.getByText("Gone Team").count()) === 0, "F38-4: a 404 retires the private content");

  const B = api.seed("acct-a", "Kept Team", f2);
  await requestsPage(ctx, `p=${B}`);
  await page.getByRole("button", { name: "Withdraw" }).waitFor({ timeout: 30000 });
  api.control.readFail.set(B, "abort");
  await page.waitForTimeout(5300);
  await refocus(page);
  await page.getByText("This may be out of date").waitFor({ timeout: 15000 });
  check(await page.getByRole("heading", { name: "Kept Team" }).first().isVisible(), "F38-4: a transport failure keeps what was read, labelled");
  api.control.readFail.delete(B);

  // The confirmation covers the revision it was opened for.
  const C = api.seed("acct-a", "Pinned Team", f3);
  await requestsPage(ctx, `p=${C}`);
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").waitFor();
  api.elsewhere(C, "Changed while confirming");
  await page.waitForTimeout(5300);
  await refocus(page);
  await page.getByRole("heading", { name: "Changed while confirming" }).first().waitFor({ timeout: 15000 });
  const sentBefore = api.log.commands.length;
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await page.getByText("changed while you were confirming").waitFor({ timeout: 15000 });
  check(api.log.commands.length === sentBefore, "F38-4: a confirmation for an older revision sends nothing");
  check(api.proposals.get(C).state === "active", "F38-4: the newer revision was not withdrawn");
  // Without a refresh in between, the server's revision check refuses it.
  const D = api.seed("acct-a", "Raced Team", f4);
  await requestsPage(ctx, `p=${D}`);
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").waitFor();
  api.elsewhere(D, "Raced elsewhere");
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await page.getByText("changed since you opened it").waitFor({ timeout: 15000 });
  check(api.log.commands.at(-1).command.operation.expectedRevision === 1, "F38-4: the withdrawal carried the confirmed revision");
  check(api.proposals.get(D).state === "active", "F38-4: nothing newer was withdrawn");
  await finish(ctx, "F38-4 reads and withdrawal");
}

/* ---------------------------------------------------------------- R2 F38-5: the recovery gate */
const recoveryOf = (page) => page.getByRole("button", { name: /Send proposal|Save changes/ }).getAttribute("data-recovery");
if (p7) {
  // An edit refused for a restored service sends nothing until the proposal is read again.
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Restored Team", f1);
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByLabel("Why this team?").fill("Written before the restore");
  const before = api.generation;
  api.restore();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("EdenForge was restored since you opened this proposal").waitFor({ timeout: 20000 });
  check(api.log.commands.length === 1 && api.log.commands[0].command.generation === before, "F38-5 edit: the refused save carried the old generation");
  check((await recoveryOf(page)) === "reload", "F38-5 edit: the gate is closed as soon as stale-generation arrives");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(800);
  check(api.log.commands.length === 1, "F38-5 edit: Save changes again without loading the latest version posts nothing");
  await page.getByRole("button", { name: "Dismiss" }).click();
  check((await page.getByText("EdenForge was restored since you opened this proposal").count()) === 0, "F38-5 edit: the warning can be dismissed");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("EdenForge was restored since you opened this proposal").waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  check(api.log.commands.length === 1, "F38-5 edit: dismissing the warning does not open the gate");
  check((await page.getByLabel("Why this team?").inputValue()) === "Written before the restore", "F38-5 edit: the author's changes are kept");
  // The explicit recovery: a successful read of the proposal. Same revision and snapshot version, new generation.
  await page.getByRole("button", { name: "Load the latest version" }).click();
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 });
  check((await recoveryOf(page)) === null, "F38-5 edit: a successful read of the proposal opens the gate");
  check((await page.getByLabel("Why this team?").inputValue()) === "Written before the restore", "F38-5 edit: the changes survive the reload");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  const saved = api.log.commands.at(-1).command;
  check(api.log.commands.length === 2 && saved.generation === api.generation && saved.generation !== before, "F38-5 edit: the save after the reload carries the new generation");
  check(saved.operation.expectedRevision === 1 && saved.operation.expectedSnapshotVersion === 3, "F38-5 edit: same numeric revision and snapshot version across generations");
  check(JSON.stringify(saved.operation.content).includes("Written before the restore"), "F38-5 edit: the author's change is what was saved");
  await finish(ctx, "F38-5 edit gate");
}
if (p7) {
  // A new proposal: a failed reread keeps the gate; a successful one still needs an explicit review.
  const ctx = await start();
  const { page, api, state, request } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Restored Sender");
  const resolver = state.resolve[request.token];
  const before = api.generation;
  // A new proposal reads its generation as it sends: the service is restored while that POST is out.
  api.control.onPost = async () => {
    api.control.onPost = null;
    api.restore();
    state.resolve[request.token] = "abort";
  };
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("The request couldn’t be read again").waitFor({ timeout: 20000 });
  check(api.log.commands.length === 1, "F38-5 new: only the refused attempt was sent");
  check((await recoveryOf(page)) === "reread", "F38-5 new: the gate holds although the reread failed");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(800);
  check(api.log.commands.length === 1, "F38-5 new: a send after a failed reread posts nothing");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("EdenForge was restored since you started. Read the request again").waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  check(api.log.commands.length === 1, "F38-5 new: dismissing the warning does not open the gate");
  state.resolve[request.token] = resolver;
  await page.getByRole("button", { name: "Read the request again" }).click();
  await page.locator("[data-rebase]").waitFor({ timeout: 20000 });
  check((await recoveryOf(page)) === null, "F38-5 new: a successful reread leaves only the review");
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(800);
  check(api.log.commands.length === 1, "F38-5 new: the review is still required before sending");
  await page.getByRole("button", { name: "I’ve reviewed my team" }).click();
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  const sent = api.log.commands.at(-1).command;
  check(api.log.commands.length === 2 && sent.generation === api.generation && sent.generation !== before, "F38-5 new: the explicit recovery sends under the new generation");
  check(sent.operation.expectedSnapshotVersion === 3, "F38-5 new: same snapshot version across generations");
  check(sent.commandId !== api.log.commands[0].command.commandId, "F38-5 new: a refused command is not reused");
  await finish(ctx, "F38-5 new gate");
}

/* ---------------------------------------------------------------- R2 F38-7: changes made while an attempt is out */
const explanationIn = (stored, key) => {
  const raw = stored[key];
  return raw ? JSON.parse(raw).explanation : undefined;
};
const proposalKey = (stored, id) => Object.keys(stored).find((k) => k.endsWith(`:p:${id}`));
const requestKey = (stored, ctx) => Object.keys(stored).find((k) => k.includes(`:r:${ctx.request.id}`));
if (p7) {
  // Submit A, edit to B while the receipt is delayed, then A is confirmed.
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Late Editor");
  await page.getByLabel("Why this team?").fill("Version A");
  api.control.postDelay = 2000;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Why this team?").fill("Version B");
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  const id = api.log.commands[0].command.operation.proposalId;
  check(JSON.stringify(api.log.commands[0].command.operation.content).includes("Version A"), "F38-7 submit: A was what was sent");
  check(await page.locator("[data-later-kept]").isVisible(), "F38-7 submit: the screen says later changes were kept");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  check(explanationIn(stored, requestKey(stored, ctx)) === "Version B", "F38-7 submit: B is kept on the device");
  const kept = proposalKey(stored, id) && JSON.parse(stored[proposalKey(stored, id)]);
  check(kept?.explanation === "Version B" && kept?.baseRevision === 1, "F38-7 submit: B is kept for the sent proposal at its confirmed revision");
  // The recovery path: editing the proposal opens with B.
  await requestsPage(ctx, `p=${id}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 });
  check((await page.getByLabel("Why this team?").inputValue()) === "Version B", "F38-7 submit: editing the proposal recovers B");
  await finish(ctx, "F38-7 submit");
}
if (p7) {
  // Revise A, edit to B while the receipt is delayed.
  const ctx = await start();
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Revise Team", f1);
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByLabel("Why this team?").fill("Revision A");
  api.control.postDelay = 2000;
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Why this team?").fill("Revision B");
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  check(api.proposals.get(A).revision === 2 && JSON.stringify(api.proposals.get(A).content).includes("Revision A"), "F38-7 revise: A was saved");
  check(await page.locator("[data-later-kept]").isVisible(), "F38-7 revise: the screen says later changes were kept");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, A)] ?? "null");
  check(kept?.explanation === "Revision B" && kept?.baseRevision === 2, "F38-7 revise: B is kept at the confirmed revision");
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 });
  check((await page.getByLabel("Why this team?").inputValue()) === "Revision B", "F38-7 revise: editing again recovers B");
  await finish(ctx, "F38-7 revise");
}
if (p7) {
  // An unknown outcome: B is written while reconciliation reads, and while a retry is out.
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Unknown Outcome");
  await page.getByLabel("Why this team?").fill("Settled A");
  api.control.failNext = "after-commit";
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByRole("button", { name: "Check what was saved" }).waitFor({ timeout: 20000 });
  const id = api.log.commands[0].command.operation.proposalId;
  api.control.readDelay = 2000;
  await page.getByRole("button", { name: "Check what was saved" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Why this team?").fill("Settled B");
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  check(await page.locator("[data-later-kept]").isVisible(), "F38-7 reconcile: the confirmed attempt is not taken for B");
  await page.waitForTimeout(500);
  let stored = await draftStorage(page);
  check(JSON.parse(stored[proposalKey(stored, id)] ?? "null")?.explanation === "Settled B", "F38-7 reconcile: B stays recoverable");
  await finish(ctx, "F38-7 reconcile");
}
if (p7) {
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Retry Outcome");
  await page.getByLabel("Why this team?").fill("Retried A");
  api.control.failNext = "502-before-commit";
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 });
  const id = api.log.commands[0].command.operation.proposalId;
  api.control.postDelay = 2000;
  await page.getByRole("button", { name: "Try the same attempt again" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Why this team?").fill("Retried B");
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  check(api.log.commands.length === 2 && api.log.commands[0].raw === api.log.commands[1].raw, "F38-7 retry: the retry replayed A exactly");
  check(await page.locator("[data-later-kept]").isVisible(), "F38-7 retry: the confirmed retry is not taken for B");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  check(JSON.parse(stored[proposalKey(stored, id)] ?? "null")?.explanation === "Retried B", "F38-7 retry: B stays recoverable");
  await finish(ctx, "F38-7 retry");
}
if (p7) {
  // The account cleanup wins over a late receipt: nothing of A's is written back.
  const ctx = await start();
  const { page, api, state } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Cleanup Wins");
  await page.getByLabel("Why this team?").fill("Before cleanup");
  api.control.postDelay = 2500;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.waitForTimeout(300);
  await page.getByLabel("Why this team?").fill("Typed during the send");
  state.session = person("acct-b");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Signed in as Traveller acct-b").waitFor({ timeout: 15000 });
  // What an explicit sign-out does on a shared device.
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("acct-a")).forEach((k) => localStorage.removeItem(k)));
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  const stored = await draftStorage(page);
  check(!Object.keys(stored).some((k) => k.includes("acct-a")), `F38-7 cleanup: no draft of the old account is written after cleanup (${Object.keys(stored)})`);
  check((await page.getByText("Proposal sent").count()) === 0, "F38-7 cleanup: the late receipt shows nothing to the new account");
  await finish(ctx, "F38-7 cleanup");
}
if (p7) {
  // An unchanged draft is still cleared after a confirmed send.
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Unchanged");
  api.control.postDelay = 1000;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  await page.waitForTimeout(500);
  check(Object.keys(await draftStorage(page)).length === 0, "F38-7: an unchanged draft is removed after confirmed success");
  check((await page.locator("[data-later-kept]").count()) === 0, "F38-7: no later-changes note when nothing changed");
  await finish(ctx, "F38-7 unchanged");
}

/* ---------------------------------------------------------------- R3 F38-8: leaving a screen within the same account */
// Every way out here is the app's own navigation, so the query cache (and the command slot in it) survives.
const leaveEditor = (page) => page.getByRole("button", { name: "Cancel" }).click();
const toList = (page) => page.getByRole("button", { name: "My contributions" }).first().click();
const openFromList = async (page, name) => {
  await page.getByText(name).first().click();
  await page.getByRole("button", { name: "Edit proposal" }).waitFor({ timeout: 20000 });
};
/** Edits another proposal from the list and reports whether it was saved (false when the slot is still locked). */
const editAnother = async (ctx, name, text) => {
  const { page } = ctx;
  await toList(page);
  await openFromList(page, name);
  await page.getByRole("button", { name: "Edit proposal" }).click();
  await formation(page).waitFor({ timeout: 20000 });
  await page.getByLabel("Why this team?").fill(text);
  await page.getByRole("button", { name: "Save changes" }).click({ timeout: 5000 }).catch(() => undefined);
  return page.getByText("Proposal updated").waitFor({ timeout: 8000 }).then(() => true, () => false);
};
const r3 = async (label, body) => {
  const ctx = await start();
  try {
    await body(ctx);
  } catch (error) {
    check(false, `${label}: stopped (${String(error.message).split("\n")[0]})`);
    console.log(`DUMP ${label} ${ctx.page.url()} ${(await ctx.page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 700)}`);
  }
  await finish(ctx, label);
};
const openEdit = async (ctx, id) => {
  await requestsPage(ctx, `p=${id}&edit=1`);
  await formation(ctx.page).waitFor({ timeout: 30000 });
};

if (p7) await r3("F38-8 revise receipt after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Left Team", f1);
  api.seed("acct-a", "Next Team", f2);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Saved after I left");
  api.control.postDelay = 2500;
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  check(api.proposals.get(A).revision === 2, "F38-8 1: the revise posted while the editor was open was applied");
  check(await editAnother(ctx, "Next Team", "Not blocked"), "F38-8 1: after the receipt the slot is released and another proposal can be edited");
});

if (p7) await r3("F38-8 revise transport failure after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Dropped Team", f1);
  api.seed("acct-a", "Other Team", f2);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Lost on the way");
  api.control.postDelay = 2500;
  api.control.failNext = "drop";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  await page.getByText("We couldn’t confirm your last edit").waitFor({ timeout: 10000 });
  const retry = page.getByRole("button", { name: "Try the same attempt again" });
  check(await retry.isEnabled(), "F38-8 2: the dropped attempt is recoverably uncertain, not permanently sending");
  check(api.proposals.get(A).revision === 1, "F38-8 2: nothing was applied by the dropped attempt");
  await retry.click();
  await page.getByText("Your edit was saved.").waitFor({ timeout: 15000 });
  const [first, again] = api.log.commands;
  check(api.log.commands.length === 2 && first.raw === again.raw, "F38-8 3: back on A the retry carries exactly the original identity and payload");
  check(api.proposals.get(A).revision === 2 && JSON.stringify(api.proposals.get(A).content).includes("Lost on the way"), "F38-8 3: the retried change is saved once");
  check(await editAnother(ctx, "Other Team", "Free again"), "F38-8 3: the slot is free afterwards");
});

if (p7) await r3("F38-8 reconciliation after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Settle Team", f1);
  api.seed("acct-a", "Free Team", f2);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Committed, answer lost");
  api.control.failNext = "after-commit";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Check what was saved" }).waitFor({ timeout: 20000 });
  api.control.readDelay = 2500;
  await page.getByRole("button", { name: "Check what was saved" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.waitForTimeout(3500);
  check((await page.getByText("We couldn’t confirm your last edit").count()) === 0, "F38-8 4: the reconciliation finished after the editor was left; no settling lock remains");
  check(await editAnother(ctx, "Free Team", "After settling"), "F38-8 4: another proposal can be edited");
});

if (p7) await r3("F38-8 reconciliation failure after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Unread Team", f1);
  api.seed("acct-a", "Later Team", f2);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Committed, check fails");
  api.control.failNext = "after-commit";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Check what was saved" }).waitFor({ timeout: 20000 });
  const sentRaw = api.log.commands[0].raw;
  api.control.readDelay = 2500;
  api.control.readDropAfterDelay = true;
  await page.getByRole("button", { name: "Check what was saved" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.waitForTimeout(3500);
  await page.getByText("We couldn’t confirm your last edit").waitFor({ timeout: 10000 });
  const checkAgain = page.getByRole("button", { name: "Check what was saved" }).first();
  check(await checkAgain.isEnabled(), "F38-8 5: a failed reconciliation leaves the attempt uncertain, not settling");
  check(await page.getByRole("button", { name: "Try the same attempt again" }).isEnabled(), "F38-8 5: the original attempt can still be replayed");
  await checkAgain.click();
  await page.getByText("Your earlier edit was saved", { exact: false }).or(page.getByText("was saved", { exact: false })).first().waitFor({ timeout: 15000 });
  check(api.log.commands.length === 1 && api.log.commands[0].raw === sentRaw, "F38-8 5: settling sent nothing new");
  check(await editAnother(ctx, "Later Team", "Unblocked"), "F38-8 5: another proposal can be edited");
});

if (p7) await r3("F38-8 withdrawal after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Withdraw Team", f1);
  api.seed("acct-a", "Stay Team", f2);
  await requestsPage(ctx, `p=${A}`);
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").waitFor();
  api.control.postDelay = 2500;
  api.control.failNext = "drop";
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await page.waitForTimeout(300);
  await toList(page);
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  await page.getByText("Withdraw Team").first().click();
  await page.getByText("We couldn’t confirm your withdrawal").waitFor({ timeout: 15000 });
  const retry = page.getByRole("button", { name: "Try the same attempt again" });
  check(await retry.isEnabled(), "F38-8 6: the withdrawal's outcome is recoverable after leaving the detail screen");
  await retry.click();
  await page.getByText("Proposal withdrawn.").waitFor({ timeout: 15000 });
  check(api.log.commands.length === 2 && api.log.commands[0].raw === api.log.commands[1].raw, "F38-8 6: the same withdrawal identity and payload");
  check(api.proposals.get(A).state === "withdrawn", "F38-8 6: withdrawn once");
  check(await editAnother(ctx, "Stay Team", "Not blocked by the withdrawal"), "F38-8 6: later commands are not blocked");
});

if (p7) await r3("F38-8 account switch while a left editor's POST is out", async (ctx) => {
  const { page, api, state } = ctx;
  const A = api.seed("acct-a", "Switch Team", f1);
  api.seed("acct-a", "Return Team", f2);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Out during the switch");
  api.control.postDelay = 3000;
  api.control.failNext = "401";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  // On /requests the account is not named on screen: wait for the session read itself.
  const switchTo = async (id) => {
    state.session = person(id);
    const read = page.waitForResponse((r) => r.url().endsWith("/api/auth/session"), { timeout: 15000 });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await read;
    await page.waitForTimeout(800);
  };
  await switchTo("acct-b");
  check((await page.getByText("Out during the switch").count()) === 0, "F38-8 7: B sees nothing of A");
  await switchTo("acct-a");
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  check((await page.getByText("Session expired").count()) === 0, "F38-8 7: A's late 401 does not expire the new A session (A → B → A)");
  await toList(page);
  await page.getByText("Return Team").first().waitFor({ timeout: 15000 });
  check(true, "F38-8 7: the new A session stays signed in and reads its own list");
  check(await editAnother(ctx, "Return Team", "New session"), "F38-8 7: the new session's commands are not blocked by old work");
  check(api.proposals.get(A).revision === 1, "F38-8 7: the old session's attempt changed nothing");
});

if (p7) await r3("F38-8 current-session 401 after leaving", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Expiring Team", f1);
  await openEdit(ctx, A);
  await page.getByLabel("Why this team?").fill("Session ends");
  api.control.postDelay = 2000;
  api.control.failNext = "401";
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.getByText("Session expired").first().waitFor({ timeout: 10000 }).catch(() => undefined);
  api.control.postDelay = 0;
  check((await page.getByText("Session expired").count()) > 0, "F38-8 8: a 401 that belongs to the current session still expires it after the editor was left");
});

/* ---------------------------------------------------------------- 5. layouts and targets */
if (p7) for (const [width, height] of [[320, 740], [390, 844], [1280, 900]]) {
  const ctx = await start({ width, height });
  const { page } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await tile(page, f2).click();
  await page.waitForTimeout(300);
  // The shared audit names controls by aria-label or text; form fields here are named by their <label>, checked below.
  const problems = (await page.evaluate(audit, width)).filter((p) => !/^unnamed (input|textarea|select)$/.test(p));
  const unlabelled = await page.evaluate(() =>
    [...document.querySelectorAll("main input, main textarea, main select")].filter((el) => !el.labels?.length && !el.getAttribute("aria-label")).length,
  );
  check(unlabelled === 0, `${width}px: every field has a label (${unlabelled} without)`);
  check(problems.length === 0, `${width}px builder: ${problems.join(" | ")}`);
  const bar = await page.getByRole("button", { name: "Send proposal" }).boundingBox();
  check(bar && bar.y + bar.height <= height + 1, `${width}px: the send action stays on screen (sticky)`);
  await page.screenshot({ path: path.join(shots, `builder-${width}.png`) });
  await page.screenshot({ path: path.join(shots, `builder-${width}-full.png`), fullPage: true });
  // The challenge stays one tap away: description and constraints without leaving the builder.
  const challenge = page.getByText("What they asked for");
  await page.evaluate(() => window.scrollTo(0, 0));
  const scroller = page.locator("[data-scroller]");
  if (await scroller.count()) await scroller.evaluate((el) => { el.scrollTop = 0; });
  check((await challenge.count()) === 1, `${width}px: the builder offers "What they asked for"`);
  await challenge.click();
  check((await page.locator("details[open] p").first().textContent())?.length > 0, `${width}px: opening it shows the request description`);
  await page.screenshot({ path: path.join(shots, `builder-${width}-challenge.png`) });
  await challenge.click();
  await finish(ctx, `${width}px`);
}

/* ================================================================ P8-B: strategy and video integration */
const p8shots = path.resolve(".playwright-cli/p8b/screenshots");
fs.mkdirSync(p8shots, { recursive: true });
const f5 = distinct[4];
const sentContent = (api, i = -1) => api.log.commands.at(i).command.operation.content;
const toggle = (page, name) => page.locator("[data-section-toggle]", { hasText: name });
const openSection = async (page, closed) => {
  const t = toggle(page, closed);
  if ((await t.count()) && (await t.getAttribute("aria-expanded")) === "false") await t.click();
};
const openGuidance = (page) => openSection(page, "Add combat guidance");
const openVideos = (page) => openSection(page, "Attach videos");
const stepText = (page, n) => page.getByLabel(`Step ${n} text`, { exact: true });
const actorChip = (page, key, slotIndex) => page.locator(`[data-step-key="${key}"] [data-actor-slot="${slotIndex}"]`);
const reviewPanel = (page) => page.locator("[data-guidance-review]");
const affectedSteps = (page) => page.locator("[data-guidance-affected]").evaluateAll((els) => els.map((e) => e.getAttribute("data-step-key")));
const linkField = (page) => page.getByLabel("Paste a YouTube link");
const startField = (page, i) => page.locator(`[data-video-start="${i}"]`);
const sendButton = (page) => page.getByRole("button", { name: /Send proposal|Save changes/ });
const activeIs = (page, selector) => page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector);
const replaceIn = async (page, i, formId) => {
  await slot(page, i).click();
  await tile(page, formId).click();
};
const removeFrom = async (page, i) => {
  await slot(page, i).click();
  await page.getByRole("button", { name: /^Remove .* from / }).click();
};
const P8_VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const P8_VIDEO_2 = "https://youtu.be/9bZkp7q19f0";
/** Slots 0–2 filled, alias, one phase with steps on slots 0 and 1. */
const authorTwoSteps = async (page, alias) => {
  await tile(page, f1).click();
  await tile(page, f2).click();
  await tile(page, f3).click();
  await page.getByLabel("Display name").fill(alias);
  await openGuidance(page);
  await page.locator("[data-add-phase]").click();
  await page.locator("[data-phase-title]").first().fill("Opening");
  await stepText(page, 1).fill("Break the barrier");
  await actorChip(page, "0-0", 0).click();
  await page.locator("[data-phase='0'] [data-add-step]").click();
  await stepText(page, 2).fill("Buff the team");
  await actorChip(page, "0-1", 1).click();
};
const seededGuidance = {
  phases: [
    { title: "Open", steps: [{ text: "Break", actors: [0], turn: 1 }, { anotherForce: true }] },
    { steps: [{ text: "Burst", actors: [1] }] },
  ],
};
const seededVideos = [{ id: "dQw4w9WgXcQ", note: "Watch the break", start: 30 }];
const reopenBuilder = async (page) => {
  await page.reload();
  await page.getByRole("button", { name: "Next", exact: true }).click({ timeout: 15000 }).catch(() => undefined);
  await formation(page).waitFor({ timeout: 20000 });
  await page.getByLabel("Display name").waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
};
/** A saved strategy opens with its phases collapsed (P8-A); the author opens them to edit. */
const expandPhases = async (page) => {
  const closed = page.locator("[data-guidance-editor] [data-phase] button[aria-expanded='false']");
  while (await closed.count()) await closed.first().click();
};
const openGuided = async (ctx, id) => {
  await openEdit(ctx, id);
  await expandPhases(ctx.page);
};
/** Whether the sticky bottom bar holding `text` is drawn above whatever scrolls beneath it, at several scroll positions. */
const barOnTop = (page, text) =>
  page.evaluate(async (needle) => {
    const owner = [...document.querySelectorAll(".sticky")].find((e) => e.textContent.includes(needle) && getComputedStyle(e).bottom === "0px");
    if (!owner) return "no bar";
    const scroller = document.querySelector("main") ?? document.scrollingElement;
    const bad = [];
    for (let y = 0; y < scroller.scrollHeight; y += 97) {
      scroller.scrollTop = y;
      window.scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(r));
      const r = owner.getBoundingClientRect();
      for (const x of [r.left + 12, r.left + r.width / 2, r.right - 12]) {
        const hit = document.elementFromPoint(x, r.top + 4);
        if (hit && !owner.contains(hit)) bad.push(y);
      }
    }
    scroller.scrollTop = 0;
    window.scrollTo(0, 0);
    return bad.length ? `covered at ${[...new Set(bad)].slice(0, 5)}` : "ok";
  }, text);
const p8 = async (label, body, opts) => {
  if (process.env.JOURNEY_GREP && !label.includes(process.env.JOURNEY_GREP)) return;
  const ctx = await start(opts);
  try {
    await body(ctx);
  } catch (error) {
    check(false, `${label}: stopped (${String(error.message).split("\n")[0]})`);
    console.log(`DUMP ${label} ${ctx.page.url()} ${(await ctx.page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 900)}`);
  }
  await finish(ctx, label);
};

await p8("P8-B 1 create, send and read guidance and videos", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  check((await toggle(page, "Add combat guidance").getAttribute("aria-expanded")) === "false", "P8-B 1: guidance starts closed and optional");
  await authorTwoSteps(page, "Guide Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  await startField(page, 0).fill("1:30");
  // gear is optional here too, with the same screen a guest gets
  await openSection(page, "Add gear");
  await page.locator("[data-gear]").first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Add armor/ }).click();
  await page.getByRole("dialog").getByRole("searchbox").or(page.getByRole("dialog").getByRole("textbox")).first().fill("my own ring");
  await page.getByRole("dialog").getByRole("button", { name: /as a typed name/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Remove my own ring/ }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.screenshot({ path: path.join(p8shots, "builder-guidance-1280.png"), fullPage: true });
  await sendButton(page).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  const content = sentContent(api);
  check(
    JSON.stringify(content.guidance) ===
      JSON.stringify({ phases: [{ title: "Opening", steps: [{ text: "Break the barrier", actors: [0] }, { text: "Buff the team", actors: [1] }] }] }),
    `P8-B 1: the guidance was sent as authored (${JSON.stringify(content.guidance)})`,
  );
  check(JSON.stringify(content.videos) === JSON.stringify([{ id: "dQw4w9WgXcQ", start: 90 }]), `P8-B 1: the video was sent with its start (${JSON.stringify(content.videos)})`);
  check(content.team.slots[0].assignment.build?.armor?.[0].name === "my own ring" && content.team.slots.slice(1).every((s) => !s.assignment?.build), `P8-B 1: the gear was sent with its character (${JSON.stringify(content.team.slots[0])})`);
  check((await page.locator("[data-later-kept]").count()) === 0, "P8-B 1: nothing changed after the send, so no later-changes note");
  await page.waitForTimeout(400);
  check(Object.keys(await draftStorage(page)).length === 0, "P8-B 1: the confirmed draft is removed");
  // Reader: My contributions shows the guidance and the video, with nothing loaded from YouTube until Play.
  const id = api.log.commands[0].command.operation.proposalId;
  await requestsPage(ctx, `p=${id}`);
  await page.locator("[data-contribution-guidance]").waitFor({ timeout: 30000 });
  const guide = await page.locator("[data-contribution-guidance]").innerText();
  check(/Break the barrier/.test(guide) && /Buff the team/.test(guide), "P8-B 14: the reader shows the authored steps");
  check(/my own ring/.test(await page.locator("[data-contribution-gear]").innerText()), "P8-B 14: and the gear");
  check((await page.locator("[data-contribution-videos] iframe").count()) === 0, "P8-B 14: no player before an explicit Play");
  check(ctx.log.external.length === 0, "P8-B 14: no YouTube request before Play");
  await page.screenshot({ path: path.join(p8shots, "reader-1280.png"), fullPage: true });
  await page.locator("[data-contribution-videos]").getByRole("button", { name: /Play/ }).first().click();
  await page.locator("[data-contribution-videos] iframe").first().waitFor({ timeout: 10000 });
  const src = await page.locator("[data-contribution-videos] iframe").first().getAttribute("src");
  check(src?.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ") && /start=90/.test(src), `P8-B 14: Play loads the privacy-enhanced player at the start (${src})`);
  await page.waitForTimeout(500);
  check(ctx.log.external.every((u) => u.startsWith("https://www.youtube-nocookie.com/")), "P8-B 14: only the consented player was requested");
  ctx.log.external.length = 0;
});

await p8("P8-B 2 edit existing guidance and keep unrelated fields", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Guided Team", [f1, f2], { guidance: seededGuidance, videos: seededVideos, notes: ["Lead the break"] });
  await openGuided(ctx, A);
  check((await toggle(page, "Combat guidance").getAttribute("aria-expanded")) === "true", "P8-B 2: existing guidance opens for editing");
  check((await stepText(page, 1).inputValue()) === "Break", "P8-B 2: the saved step is shown");
  check((await page.locator("[data-video-note='0']").inputValue()) === "Watch the break", "P8-B 2: the saved video note is shown");
  check((await reviewPanel(page).count()) === 0, "P8-B 2: an unchanged formation asks for no guidance review");
  await stepText(page, 1).fill("Break harder");
  await sendButton(page).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  const saved = api.proposals.get(A).content;
  check(saved.guidance.phases[0].steps[0].text === "Break harder", "P8-B 2: the edited step was saved");
  check(JSON.stringify(saved.guidance.phases[0].steps[1]) === JSON.stringify({ anotherForce: true }), "P8-B 2: the Another Force step is kept");
  check(JSON.stringify(saved.guidance.phases[1]) === JSON.stringify(seededGuidance.phases[1]), "P8-B 2: the untouched phase is kept");
  check(saved.guidance.phases[0].steps[0].turn === 1, "P8-B 2: the step's turn marker is kept");
  check(isDeepStrictEqual(saved.videos, seededVideos), "P8-B 2: videos, notes and starts are kept");
  check(saved.team.slots[0].assignment.notes === "Lead the break" && saved.team.name === "Guided Team", "P8-B 2: slot notes and the team name are kept");
});

await p8("P8-B 3-5 formation changes against referenced slots", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Formation Author");
  check((await reviewPanel(page).count()) === 0, "P8-B 3: guidance written for the current formation needs no review");
  // Replacement.
  await replaceIn(page, 0, f4);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  check(JSON.stringify(await affectedSteps(page)) === JSON.stringify(["0-0"]), "P8-B 3 replace: only the step on slot 1 is marked");
  check((await actorChip(page, "0-0", 0).getAttribute("aria-pressed")) === "true", "P8-B 3 replace: the step keeps its slot");
  await page.screenshot({ path: path.join(p8shots, "guidance-review-1280.png"), fullPage: true });
  await sendButton(page).click();
  await page.waitForTimeout(500);
  check(api.log.commands.length === 0, "P8-B 4: a send waits for the guidance review");
  check(await page.getByText("Review the combat guidance before sending.").isVisible(), "P8-B 4: the send bar says why");
  check(await activeIs(page, "[data-guidance-review]"), "P8-B 4: focus moves to the review");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  check((await reviewPanel(page).count()) === 0, "P8-B 4: the acknowledgement clears the review");
  // Removal leaves the slot empty, not unknown, and the step still names it.
  await removeFrom(page, 1);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  check(JSON.stringify(await affectedSteps(page)) === JSON.stringify(["0-1"]), "P8-B 3 remove: the step on the emptied slot is marked");
  check((await actorChip(page, "0-1", 1).getAttribute("aria-pressed")) === "true", "P8-B 3 remove: the reference is not removed");
  check(/is empty/.test(await page.locator("[data-step-key='0-1']").innerText()), "P8-B 3 remove: the mark says the slot is empty");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  // Movement: f4 from slot 1 to slot 2 changes both referenced ends.
  await tile(page, f4).click();
  await slot(page, 1).click();
  await tile(page, f4).click();
  await reviewPanel(page).waitFor({ timeout: 5000 });
  check(JSON.stringify((await affectedSteps(page)).sort()) === JSON.stringify(["0-0", "0-1"]), `P8-B 3 move: both referenced slots are marked (${await affectedSteps(page)})`);
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  // Another relevant change invalidates the acknowledgement.
  await replaceIn(page, 0, f1);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  check(true, "P8-B 4: a later referenced change asks again");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  // Unreferenced slots never block.
  await replaceIn(page, 2, f5);
  await replaceIn(page, 4, f3);
  check((await reviewPanel(page).count()) === 0, "P8-B 5: changes to slots no step names ask for nothing");
  await sendButton(page).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  check(
    JSON.stringify(sentContent(api).guidance.phases[0].steps.map((s) => s.actors)) === JSON.stringify([[0], [1]]),
    "P8-B 3: the sent steps keep their original slots",
  );
});

await p8("P8-B 4 reload keeps the review", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Reload Author");
  await replaceIn(page, 1, f4);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
  await reopenBuilder(page);
  await reviewPanel(page).waitFor({ timeout: 10000 });
  check(JSON.stringify(await affectedSteps(page)) === JSON.stringify(["0-1"]), "P8-B 4 reload: the pending review survives a reload");
  await sendButton(page).click();
  await page.waitForTimeout(500);
  check(api.log.commands.length === 0, "P8-B 4 reload: the reload did not open the gate");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  await page.waitForTimeout(600);
  await reopenBuilder(page);
  await expandPhases(page);
  await stepText(page, 1).waitFor({ timeout: 10000 });
  check((await reviewPanel(page).count()) === 0, "P8-B 4 reload: an acknowledged review stays acknowledged");
  // Edit mode: a change to the saved formation, then a reload.
  const A = api.seed("acct-a", "Edit Reload", [f1, f2], { guidance: seededGuidance });
  await openGuided(ctx, A);
  await replaceIn(page, 0, f4);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
  await page.reload();
  await formation(page).waitFor({ timeout: 30000 });
  await reviewPanel(page).waitFor({ timeout: 10000 });
  check(true, "P8-B 4 reload: an edit's pending review survives a reload");
});

await p8("P8-B 6 video validity at an explicit send", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Video Author");
  await openVideos(page);
  // A typed link and a click in the same task: no effect has run in between.
  await page.evaluate((url) => {
    const input = document.querySelector("input[type=url]");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, url);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    [...document.querySelectorAll("button")].find((b) => /Send proposal/.test(b.textContent)).click();
  }, P8_VIDEO);
  await page.waitForTimeout(600);
  check(api.log.commands.length === 0, "P8-B 6 immediate: a link typed just before Send blocks the send");
  check(await page.getByText("Add this link, or clear the field, before sending.").isVisible(), "P8-B 6: the error is beside the link field");
  check(await activeIs(page, "input[type=url]"), "P8-B 6: focus moves to the link field");
  check((await linkField(page).inputValue()) === P8_VIDEO, "P8-B 6: the link is neither dropped nor added for the author");
  check((await page.locator("[data-video]").count()) === 0, "P8-B 6: the link was not added automatically");
  await linkField(page).press("Enter");
  // An invalid start typed, then Send by keyboard without leaving the field first.
  await startField(page, 0).fill("99:99");
  await sendButton(page).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  check(api.log.commands.length === 0, "P8-B 6 keyboard: an invalid start blocks a keyboard send");
  check(await activeIs(page, "[data-video-start='0']"), "P8-B 6: focus moves to the invalid start");
  check((await startField(page, 0).getAttribute("aria-invalid")) === "true", "P8-B 6: the start field is marked invalid");
  // A valid start typed and sent at once: the sent value is the one typed.
  await page.evaluate(() => {
    const input = document.querySelector("[data-video-start='0']");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, "2:05");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    [...document.querySelectorAll("button")].find((b) => /Send proposal/.test(b.textContent)).click();
  });
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  check(JSON.stringify(sentContent(api).videos) === JSON.stringify([{ id: "dQw4w9WgXcQ", start: 125 }]), `P8-B 6: the validated start is the sent start (${JSON.stringify(sentContent(api).videos)})`);
});

await p8("P8-B 7 draft restore, malformed optional content and P7 drafts", async (ctx) => {
  const { page } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Restore Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  await page.waitForTimeout(600);
  const stored = await draftStorage(page);
  const key = requestKey(stored, ctx);
  const entry = JSON.parse(stored[key]);
  check(entry.guidance?.phases?.length === 1 && entry.videos?.length === 1 && Array.isArray(entry.guidanceBase), "P8-B 7: guidance, videos and the review point are stored");
  check(!/token|snapshot|portrait|invalid|pending|valid|http/.test(stored[key]), `P8-B 7: nothing transient or request-owned is stored (${stored[key].slice(0, 200)})`);
  await reopenBuilder(page);
  await expandPhases(page);
  check((await stepText(page, 1).inputValue()) === "Break the barrier", "P8-B 7: guidance is restored");
  check((await page.locator("[data-video]").count()) === 1, "P8-B 7: the video is restored");
  // A malformed video list is dropped on its own.
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify({ ...entry, videos: [{ id: "<bad>" }] })]);
  await reopenBuilder(page);
  check((await page.locator("[data-video]").count()) === 0 && (await stepText(page, 1).inputValue()) === "Break the barrier", "P8-B 7: a malformed video list is dropped alone");
  // A P7 entry: no optional fields.
  const p7entry = { ...entry };
  delete p7entry.guidance;
  delete p7entry.videos;
  delete p7entry.guidanceBase;
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(p7entry)]);
  await reopenBuilder(page);
  check((await page.getByLabel("Display name").inputValue()) === "Restore Author", "P8-B 7: a P7 draft still restores");
  check((await toggle(page, "Add combat guidance").count()) === 1, "P8-B 7: a P7 draft has no guidance");
});

await p8("P8-B 8 submit A, edit guidance and videos to B, recover B", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Pending Author");
  api.control.postDelay = 2500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  check(!(await stepText(page, 1).isDisabled()) && !(await page.locator("[data-add-phase]").isDisabled()), "P8-B 8: the guidance editor stays editable while the send is out");
  await stepText(page, 1).fill("Version B step");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO_2);
  await linkField(page).press("Enter");
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  const id = api.log.commands[0].command.operation.proposalId;
  check(api.log.commands.length === 1, "P8-B 8: one command; the edits did not start another");
  const sent = sentContent(api);
  check(sent.guidance.phases[0].steps[0].text === "Break the barrier" && !sent.videos, "P8-B 8: A is exactly what was sent");
  check(await page.locator("[data-later-kept]").isVisible(), "P8-B 8: the screen says later changes were kept");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, id)] ?? "null");
  check(kept?.guidance?.phases[0]?.steps[0]?.text === "Version B step" && kept?.videos?.[0]?.id === "9bZkp7q19f0" && kept?.baseRevision === 1, "P8-B 8: B's guidance and video are kept at the confirmed revision");
  await requestsPage(ctx, `p=${id}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 });
  check((await stepText(page, 1).inputValue()) === "Version B step" && (await page.locator("[data-video]").count()) === 1, "P8-B 8: editing the proposal recovers B");
  check(api.log.commands.length === 1, "P8-B 8: nothing was published without an explicit save");
});

await p8("P8-B 9 revise with guidance edited while pending", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Revise Guided", [f1, f2], { guidance: seededGuidance });
  await openGuided(ctx, A);
  await stepText(page, 1).fill("Revision A");
  api.control.postDelay = 2500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await stepText(page, 1).fill("Revision B");
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  check(api.proposals.get(A).content.guidance.phases[0].steps[0].text === "Revision A", "P8-B 9 revise: A was saved");
  check(await page.locator("[data-later-kept]").isVisible(), "P8-B 9 revise: later changes kept");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, A)] ?? "null");
  check(kept?.guidance?.phases[0]?.steps[0]?.text === "Revision B" && kept?.baseRevision === 2, "P8-B 9 revise: B kept at revision 2");
});

await p8("P8-B 9-10 retry replays A; temporary video input holds the receipt", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Retry Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  api.control.failNext = "502-before-commit";
  await sendButton(page).click();
  await page.getByRole("button", { name: "Try the same attempt again" }).waitFor({ timeout: 20000 });
  const id = api.log.commands[0].command.operation.proposalId;
  // Later content: new guidance, and a start time that does not parse yet.
  await stepText(page, 2).fill("Retry B");
  await startField(page, 0).fill("9:99:99");
  api.control.postDelay = 1500;
  await page.getByRole("button", { name: "Try the same attempt again" }).click();
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  check(api.log.commands.length === 2 && api.log.commands[0].raw === api.log.commands[1].raw, "P8-B 9 retry: the retry replayed A exactly, despite later invalid input");
  check((await page.locator("[data-later-kept]").count()) === 0, "P8-B 10: the screen waits instead of switching");
  check((await startField(page, 0).inputValue()) === "9:99:99", "P8-B 10: the typed start is not discarded");
  await page.waitForTimeout(500);
  let stored = await draftStorage(page);
  let kept = JSON.parse(stored[proposalKey(stored, id)] ?? "null");
  check(kept?.guidance?.phases[0]?.steps[1]?.text === "Retry B" && kept?.videos?.[0]?.start === undefined && kept?.baseRevision === 1, "P8-B 10: B is already recoverable, without the unparsed start");
  await page.screenshot({ path: path.join(p8shots, "awaiting-1280.png"), fullPage: true });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForTimeout(300);
  check(await activeIs(page, "[data-video-start='0']"), "P8-B 10: Continue points at the field still to resolve");
  check((await page.locator("[data-later-kept]").count()) === 0, "P8-B 10: Continue does not switch while it is unresolved");
  check(await sendButton(page).isDisabled(), "P8-B 10: Send is disabled while the screen waits (F40-3)");
  await sendButton(page).press("Enter").catch(() => undefined);
  await page.waitForTimeout(500);
  check(api.log.commands.length === 2, "P8-B 10: no second command while the screen waits");
  await startField(page, 0).fill("0:45");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("[data-later-kept]").waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
  stored = await draftStorage(page);
  kept = JSON.parse(stored[proposalKey(stored, id)] ?? "null");
  check(kept?.videos?.[0]?.start === 45, "P8-B 10: the resolved start is kept for the later save");
});

await p8("P8-B 10 an unadded link at receipt, then cleared", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Typing Author");
  api.control.postDelay = 2000;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO_2);
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  check((await linkField(page).inputValue()) === P8_VIDEO_2, "P8-B 10 link: the typed link is still there");
  check(/isn’t saved yet/.test(await page.locator("[data-awaiting]").innerText()), "P8-B 10 link: it is not reported as saved");
  await linkField(page).fill("");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Proposal sent" }).waitFor({ timeout: 10000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  check((await page.locator("[data-awaiting]").count()) === 0, "P8-B 10 link: Continue switches once the field is clear");
  check((await page.locator("[data-later-kept]").count()) === 0, "P8-B 10 link: cleared input leaves nothing later to keep");
  check(Object.keys(await draftStorage(page)).length === 0, "P8-B 10 link: the drafts are removed");
});

await p8("P8-B 9 reconciliation with guidance edited while it reads", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Reconcile Author");
  api.control.failNext = "after-commit";
  await sendButton(page).click();
  await page.getByRole("button", { name: "Check what was saved" }).waitFor({ timeout: 20000 });
  const id = api.log.commands[0].command.operation.proposalId;
  api.control.readDelay = 2000;
  await page.getByRole("button", { name: "Check what was saved" }).click();
  await page.waitForTimeout(300);
  await stepText(page, 1).fill("Reconciled B");
  await page.locator("[data-later-kept]").waitFor({ timeout: 20000 });
  api.control.readDelay = 0;
  check(api.log.commands.length === 1, "P8-B 9 reconcile: reconciliation submitted nothing new");
  await page.waitForTimeout(500);
  const stored = await draftStorage(page);
  check(JSON.parse(stored[proposalKey(stored, id)] ?? "null")?.guidance?.phases[0]?.steps[0]?.text === "Reconciled B", "P8-B 9 reconcile: B stays recoverable");
});

await p8("P8-B 11 snapshot rebase and guidance review together", async (ctx) => {
  const { page, api, request } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Rebase Guide");
  const ids = sharedIds.map((f) => f.id).filter((id) => id !== f2);
  request.snapshot = { ...request.snapshot, forms: request.snapshot.forms.filter((e) => ids.includes(e.formId)) };
  request.snapshotVersion = 4;
  await sendButton(page).click();
  await page.locator("[data-rebase]").waitFor({ timeout: 20000 });
  check((await reviewPanel(page).count()) === 0, "P8-B 11: the rebase alone changes no slot, so the guidance is not marked");
  await replaceIn(page, 1, f4);
  await reviewPanel(page).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "I’ve reviewed my team" }).click();
  await sendButton(page).click();
  await page.waitForTimeout(600);
  check(api.log.commands.length === 1, "P8-B 11: the team review does not open the guidance review");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  await sendButton(page).click();
  await page.getByText("Proposal sent").waitFor({ timeout: 20000 });
  const last = api.log.commands.at(-1).command;
  check(last.operation.expectedSnapshotVersion === 4 && last.operation.content.guidance.phases[0].steps[1].actors[0] === 1, "P8-B 11: sent against v4 with the slot reference kept");
});

await p8("P8-B 11 recovery generation with guidance", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Restored Guided", [f1, f2], { guidance: seededGuidance, videos: seededVideos });
  await openGuided(ctx, A);
  await stepText(page, 1).fill("Before the restore");
  api.restore();
  await sendButton(page).click();
  await page.getByText("EdenForge was restored since you opened this proposal").waitFor({ timeout: 20000 });
  await sendButton(page).click();
  await page.waitForTimeout(600);
  check(api.log.commands.length === 1, "P8-B 11 recovery: nothing is posted while the gate is closed");
  await page.getByRole("button", { name: "Load the latest version" }).click();
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 });
  check((await stepText(page, 1).inputValue()) === "Before the restore", "P8-B 11 recovery: the guidance edit survives the reload");
  check((await reviewPanel(page).count()) === 0, "P8-B 11 recovery: an unchanged formation is not marked after the reload");
  await sendButton(page).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
  const saved = api.proposals.get(A).content;
  check(saved.guidance.phases[0].steps[0].text === "Before the restore" && isDeepStrictEqual(saved.videos, seededVideos), "P8-B 11 recovery: saved with videos intact");
});

await p8("P8-B 12 same-account navigation while a guidance save is out", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Left Guided", [f1, f2], { guidance: seededGuidance });
  api.seed("acct-a", "Other Team", f3);
  await openGuided(ctx, A);
  await stepText(page, 1).fill("Saved after leaving");
  api.control.postDelay = 2500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await leaveEditor(page);
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  check(api.proposals.get(A).content.guidance.phases[0].steps[0].text === "Saved after leaving", "P8-B 12: the save made before leaving was applied");
  check(await editAnother(ctx, "Other Team", "Not blocked"), "P8-B 12: the slot is released for another proposal");
});

await p8("P8-B 13 account switch with a late receipt", async (ctx) => {
  const { page, api, state } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Switching Author");
  api.control.postDelay = 2500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await stepText(page, 1).fill("Typed during the switch");
  state.session = person("acct-b");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Signed in as Traveller acct-b").waitFor({ timeout: 15000 });
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("acct-a")).forEach((k) => localStorage.removeItem(k)));
  check((await page.getByText("Typed during the switch").count()) === 0 && (await page.locator("[data-guidance-editor] textarea").evaluateAll((els) => els.filter((e) => e.value.includes("Typed")).length)) === 0, "P8-B 13: B sees none of A's guidance");
  state.session = person("acct-a");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("Signed in as Traveller acct-a").waitFor({ timeout: 15000 });
  await page.waitForTimeout(3500);
  api.control.postDelay = 0;
  const stored = await draftStorage(page);
  check(!Object.values(stored).some((v) => v.includes("Typed during the switch")), "P8-B 13: A's late receipt writes no old guidance back (A → B → A)");
  check((await page.locator("[data-later-kept]").count()) === 0, "P8-B 13: the late receipt shows nothing to the returning session");
});

/* ---------------------------------------------------------------- R1: F40-2 receipt hold persistence, F40-3 action bar and focus */
const exitBuilder = (page) => page.locator("button", { hasText: /^(Request|Back to the request|Cancel)$/ }).first().click();
const failDraftWrites = (page) =>
  page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (String(k).startsWith("edenforge-contribution-draft")) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      return original.call(this, k, v);
    };
  });

await p8("R1 F40-1 discarded local guidance does not borrow its review point", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Review Point", [f1, f2], { guidance: seededGuidance });
  await openGuided(ctx, A);
  await replaceIn(page, 0, f3);
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  await stepText(page, 1).fill("For the new character");
  await page.waitForTimeout(700);
  let stored = await draftStorage(page);
  const key = proposalKey(stored, A);
  const entry = JSON.parse(stored[key]);
  check(Array.isArray(entry.guidanceBase) && entry.guidanceBase[0] === f3, "R1 F40-1: the local review point is for the new character");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify({ ...entry, guidance: { phases: "broken" } })]);
  await page.reload();
  await formation(page).waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  await expandPhases(page);
  check((await stepText(page, 1).inputValue().catch(() => "")) === "Break", "R1 F40-1: the server's guidance is restored, actors unchanged");
  check((await reviewPanel(page).count()) === 1 && (await affectedSteps(page)).includes("0-0"), `R1 F40-1: the step written for the replaced character asks for review (${JSON.stringify(await affectedSteps(page))})`);
  await sendButton(page).click();
  await page.waitForTimeout(600);
  check(api.log.commands.length === 0, "R1 F40-1: sending before acknowledgment posts nothing");
  await page.getByRole("button", { name: "I’ve reviewed the guidance" }).click();
  await sendButton(page).click();
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 }).catch(() => undefined);
  check(api.log.commands.length === 1 && sentContent(api).guidance.phases[0].steps[0].actors?.[0] === 0, "R1 F40-1: after acknowledgment the save goes through, actors as written");
});

await p8("R1 F40-2 new: canonical edit during the hold survives immediate navigation", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Hold Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  api.control.postDelay = 1500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await startField(page, 0).fill("9:99:99");
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  const id = api.log.commands[0].command.operation.proposalId;
  // F40-3: the bottom action agrees with the hold.
  check(await sendButton(page).isDisabled(), "R1 F40-3: Send is visibly disabled while Continue is required");
  check(/Already saved/.test(await page.locator("body").innerText()), "R1 F40-3: the status explains that it is already saved");
  await page.screenshot({ path: path.join(p8shots, "r1-awaiting-1280.png"), fullPage: true });
  // A canonical change, then leave at once (before any 300 ms debounce).
  await stepText(page, 2).fill("Hold B");
  await exitBuilder(page);
  await page.waitForTimeout(800);
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, id)] ?? "null");
  check(kept?.guidance?.phases[0]?.steps[1]?.text === "Hold B" && kept?.baseRevision === 1, "R1 F40-2 new: the change made during the hold is stored at the confirmed revision");
  check(!Object.values(stored).some((v) => v.includes("9:99:99")) && kept?.videos?.[0]?.start === undefined, "R1 F40-2 new: the unparsed start is not stored");
  await requestsPage(ctx, `p=${id}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 }).catch(() => undefined);
  await expandPhases(page);
  check((await stepText(page, 2).inputValue().catch(() => "")) === "Hold B", "R1 F40-2 new: reopening from My contributions recovers the latest content");
  check(api.log.commands.length === 1, "R1 F40-2 new: nothing was resubmitted");
});

await p8("R1 F40-2 revise: canonical edit during the hold survives immediate navigation", async (ctx) => {
  const { page, api } = ctx;
  const A = api.seed("acct-a", "Hold Revise", [f1, f2], { guidance: seededGuidance });
  await openGuided(ctx, A);
  await stepText(page, 1).fill("Revision A");
  api.control.postDelay = 1500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO_2);
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  const before = api.log.commands[0].raw;
  await stepText(page, 1).fill("Revision B during hold");
  await exitBuilder(page);
  await page.waitForTimeout(800);
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, A)] ?? "null");
  check(kept?.guidance?.phases[0]?.steps[0]?.text === "Revision B during hold" && kept?.baseRevision === 2, "R1 F40-2 revise: stored at revision 2");
  check(!Object.values(stored).some((v) => v.includes("9bZkp7q19f0")), "R1 F40-2 revise: the unadded link is not stored");
  await requestsPage(ctx, `p=${A}&edit=1`);
  await formation(page).waitFor({ timeout: 30000 });
  await page.getByText("Your unsaved changes to this proposal were restored").waitFor({ timeout: 20000 }).catch(() => undefined);
  await expandPhases(page);
  check((await stepText(page, 1).inputValue().catch(() => "")) === "Revision B during hold", "R1 F40-2 revise: reopening recovers the latest content");
  check(api.log.commands.length === 1 && api.log.commands[0].raw === before, "R1 F40-2 revise: the sent payload is unchanged and nothing resubmitted");
});

await p8("R1 F40-2 storage refusal is never reported as kept", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await authorTwoSteps(page, "Full Storage");
  api.control.postDelay = 1500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await failDraftWrites(page);
  await stepText(page, 1).fill("Unkept change");
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  api.control.postDelay = 0;
  check((await page.locator("[data-later-kept]").count()) === 0, "R1 F40-2 storage: no false 'changes kept' confirmation");
  check((await page.locator("[data-awaiting='storage']").count()) === 1 && /couldn’t all be kept/.test(await page.locator("[data-awaiting]").innerText().catch(() => "")), "R1 F40-2 storage: the author is told and the content stays on screen");
  check((await stepText(page, 1).inputValue().catch(() => "")) === "Unkept change", "R1 F40-2 storage: the change is still on screen to copy");
  await page.getByRole("button", { name: "Continue" }).click().catch(() => undefined);
  await page.locator("[data-later-not-kept]").waitFor({ timeout: 10000 }).catch(() => undefined);
  check((await page.locator("[data-later-not-kept]").count()) === 1 && (await page.locator("[data-later-kept]").count()) === 0, "R1 F40-2 storage: the receipt says the later changes were not kept");
  check(api.log.commands.length === 1, "R1 F40-2 storage: nothing resubmitted");
});

await p8("R1 F40-3 an invalid field in collapsed Videos receives focus", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Focus Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  await startField(page, 0).fill("9:99:99");
  await toggle(page, "Videos").click();
  check((await toggle(page, "Attach videos").getAttribute("aria-expanded")) === "false" || (await toggle(page, "Videos").getAttribute("aria-expanded")) === "false", "R1 F40-3: Videos is collapsed");
  await sendButton(page).click();
  await page.waitForTimeout(400);
  check(await activeIs(page, "[data-video-start='0']"), "R1 F40-3: Send opens Videos and focuses the invalid start");
  const seen = await page.evaluate(() => {
    const field = document.activeElement.getBoundingClientRect();
    const bar = [...document.querySelectorAll(".sticky")].find((e) => getComputedStyle(e).bottom === "0px")?.getBoundingClientRect();
    return bar ? field.bottom <= bar.top && field.top >= 0 : field.bottom <= window.innerHeight;
  });
  check(seen, "R1 F40-3: the focused field is visible above the action bar");
  check(api.log.commands.length === 0, "R1 F40-3: nothing was sent");
  await page.screenshot({ path: path.join(p8shots, "r1-focus-1280.png") });
});

await p8("R2 F40-4 an authored note that cannot be stored is not reported as kept", async (ctx) => {
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Display name").fill("Note Author");
  await openVideos(page);
  await linkField(page).fill(P8_VIDEO);
  await linkField(page).press("Enter");
  api.control.postDelay = 1500;
  await sendButton(page).click();
  await page.waitForTimeout(300);
  await startField(page, 0).fill("9:99:99");
  await page.locator("[data-awaiting]").waitFor({ timeout: 20000 });
  api.control.postDelay = 0;
  const id = api.log.commands[0].command.operation.proposalId;
  await page.locator("[data-video-note='0']").fill("Pasted\u0001note");
  await page.waitForTimeout(300);
  check((await page.locator("[data-video-note='0']").inputValue()).includes("\u0001"), "R2 F40-4: the editor holds the pasted note");
  check(/couldn’t all be kept/.test(await page.locator("[data-awaiting]").innerText()), "R2 F40-4: the hold says the other changes are not all kept");
  const stored = await draftStorage(page);
  const kept = JSON.parse(stored[proposalKey(stored, id)] ?? "null");
  check(kept?.alias === "Note Author" && kept?.videos === undefined, "R2 F40-4: the rest is stored; the rejected list is not");
  await startField(page, 0).fill("");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("[data-awaiting='storage']").waitFor({ timeout: 10000 }).catch(() => undefined);
  check((await page.locator("[data-awaiting='storage']").count()) === 1, "R2 F40-4: Continue holds once more instead of claiming it was kept");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("[data-later-not-kept]").waitFor({ timeout: 10000 }).catch(() => undefined);
  check((await page.locator("[data-later-not-kept]").count()) === 1 && (await page.locator("[data-later-kept]").count()) === 0, "R2 F40-4: the receipt never says the later changes were kept");
  check(api.log.commands.length === 1, "R2 F40-4: nothing resubmitted");
});

/* ---------------------------------------------------------------- P8-B layouts, themes and edge actors */
for (const [width, height, theme] of [[320, 740, "light"], [390, 844, "dark"], [1280, 900, "dark"]]) {
  await p8(
    `P8-B layout ${width} ${theme}`,
    async (ctx) => {
      const { page, api } = ctx;
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const phases = Array.from({ length: 4 }, (_, p) => ({
        title: `Phase ${p + 1}`,
        steps: Array.from({ length: 5 }, (_, s) => ({
          text: `Step ${p * 5 + s + 1}: a long instruction that wraps on small screens and keeps going.`,
          actors: [s % 3],
          ...(s % 2 ? { turn: s + 1 } : {}),
        })),
      }));
      phases.push({ steps: [{ text: "Empty slot step", actors: [2] }] });
      const A = api.seed("acct-a", "Long Strategy", [f1, "fixture-unknown-form", null, f2], { guidance: { phases }, videos: seededVideos });
      await openGuided(ctx, A);
      await stepText(page, 1).waitFor({ timeout: 10000 });
      const a11y = (await page.evaluate(audit, width)).filter((p) => !/^unnamed (input|textarea|select)$/.test(p));
      check(a11y.length === 0, `P8-B ${width}: ${a11y.join(" | ").slice(0, 300)}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(overflow <= 1, `P8-B ${width}: no horizontal overflow (${overflow})`);
      const bar = await sendButton(page).boundingBox();
      check(bar && bar.y + bar.height <= height + 1, `P8-B ${width}: the send bar stays on screen with a long strategy`);
      const chips = await page.locator("[data-step-key='0-1'] [data-actor-slot]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-actor-slot"), e.textContent.trim()]));
      check(chips.some(([s, t]) => s === "1" && /2/.test(t)), `P8-B ${width}: an unknown form stays a filled slot (${JSON.stringify(chips)})`);
      check((await page.locator("[data-step-key='4-0'] [data-actor-slot='2']").count()) === 1, `P8-B ${width}: a step on an empty slot still shows it so it can be cleared`);
      // Scroll into phase 3: its header must stay pinned below the formation strip and the app header.
      await stepText(page, 14).scrollIntoViewIfNeeded();
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(300);
      const pinned = await page.evaluate(() => {
        const header = document.querySelector("[data-guidance-editor] [data-phase='2'] > :first-child");
        const strip = document.querySelector("[aria-label='Formation']")?.closest(".sticky");
        const h = header.getBoundingClientRect();
        const st = strip ? strip.getBoundingClientRect() : null;
        const stripPinned = strip && getComputedStyle(strip).position === "sticky";
        const app = [...document.querySelectorAll("header")].map((e) => e.getBoundingClientRect()).filter((r) => r.top <= 0 && r.bottom > 0);
        return { headerTop: h.top, stripBottom: stripPinned ? st.bottom : null, appBottom: app.length ? Math.max(...app.map((r) => r.bottom)) : 0 };
      });
      const floor = Math.max(pinned.stripBottom ?? 0, pinned.appBottom);
      check(pinned.headerTop >= floor - 1, `P8-B ${width}: the phase header is pinned below the strip and header (${JSON.stringify(pinned)})`);
      await page.screenshot({ path: path.join(p8shots, `edit-${width}-${theme}-pinned.png`) });
      const editBar = await barOnTop(page, "Save changes");
      check(editBar === "ok", `P8-B ${width}: nothing in the strategy draws over the send bar (${editBar})`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(p8shots, `edit-${width}-${theme}.png`) });
      await page.screenshot({ path: path.join(p8shots, `edit-${width}-${theme}-full.png`), fullPage: true });
      await requestsPage(ctx, `p=${A}`);
      await page.locator("[data-contribution-guidance]").waitFor({ timeout: 30000 });
      check((await page.locator("iframe").count()) === 0 && ctx.log.external.length === 0, `P8-B ${width}: the reader loads nothing from YouTube`);
      const readBar = await barOnTop(page, "Withdraw");
      check(readBar === "ok", `P8-B ${width}: nothing in the reader draws over its bottom bar (${readBar})`);
      await page.screenshot({ path: path.join(p8shots, `reader-${width}-${theme}-full.png`), fullPage: true });
    },
    { width, height },
  );
}

await browser.close();
console.log(`\n${results.passed} passed, ${results.failed.length} failed`);
for (const f of results.failed) console.log("  FAIL " + f);
fs.writeFileSync(path.resolve(only === "p8b" ? ".playwright-cli/p8b/results.json" : ".playwright-cli/p7/results.json"), JSON.stringify(results, null, 2));
process.exit(results.failed.length ? 1 : 0);
