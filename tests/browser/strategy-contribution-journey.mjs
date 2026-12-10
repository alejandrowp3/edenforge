// Usage: node tests/browser/strategy-contribution-journey.mjs <origin>   (started by run-strategy-contribution.mjs)
// P7 journeys over the real /r and /requests routes of a production build. The resolver, the session and the P4
// contributor API are deterministic fixtures answered inside the browser (mocked UI evidence; no database). The fake
// contributor service keeps P4's observable rules: command identity, exact-payload replay, expected snapshot version,
// expected revision and proposal existence. Synthetic data only, local origins only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { audit, catalogForms, checker, chromium, install, openRequest, tokenFor, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const shots = path.resolve(".playwright-cli/p7/screenshots");
fs.mkdirSync(shots, { recursive: true });
const { results, check } = checker();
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
  const generation = randomUUID();
  const proposals = new Map();
  const receipts = new Map();
  const log = { commands: [], reads: [] };
  const control = { failNext: null };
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
      const contributions = [...proposals.values()].filter((p) => p.account === account).reverse().map(row);
      return route.fulfill({ json: { generation, contributions, nextBefore: null, perRequestLimit: 3 } });
    }
    if (url.pathname.startsWith("/api/strategy-requests/contributions/") && request_.method() === "GET") {
      log.reads.push(url.pathname);
      const p = proposals.get(decodeURIComponent(url.pathname.split("/").pop()));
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
      const fail = control.failNext;
      control.failNext = null;
      // "after-commit": the change landed but the answer was lost — the outcome is unknown to the browser.
      if (fail === "after-commit") return route.fulfill({ status: 502, body: "Bad gateway" });
      return route.fulfill({ status, json });
    }
    return null;
  }
  return { handler, log, control, proposals, generation };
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
  await ctx.page.getByRole("button", { name: "Start contributing" }).click();
  await ctx.page.locator("[aria-label='Formation']").waitFor({ timeout: 20000 });
  await tile(ctx.page, f1).waitFor({ timeout: 20000 });
};
const filled = (page) => page.locator("[data-slot]").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? "").split(": ")[1]));
const draftStorage = (page) =>
  page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith("edenforge-contribution-draft")).map((k) => [k, localStorage.getItem(k)])));
const finish = async (ctx, label, { console: consoleOk = true } = {}) => {
  await ctx.problems.collect();
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors.join("|").slice(0, 300)}`);
  if (consoleOk) {
    // A deliberately lost answer (502) is the browser's own console line, not the page's.
    const unexpected = ctx.problems.console.filter((l) => !/502|Bad Gateway|409|404/.test(l));
    check(unexpected.length === 0, `${label}: console errors ${unexpected.join("|").slice(0, 300)}`);
  }
  check(ctx.log.external.length === 0, `${label}: external requests ${ctx.log.external.join(",")}`);
  check(!ctx.log.requests.some((r) => r.url.includes(ctx.request.token)), `${label}: the capability appears in no request URL`);
  await ctx.context.close();
};

/* ---------------------------------------------------------------- 1. build, keep a draft, send with an uncertain outcome */
{
  const ctx = await start();
  const { page, api } = ctx;
  await page.goto(`${origin}/r#r=${ctx.request.token}`);
  await page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  check((await page.locator("[aria-label='Formation']").count()) === 0, "entry: no builder before an explicit action");
  await page.getByRole("button", { name: "Start contributing" }).click();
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
  await slot(page, 0).click();
  await tile(page, f1).focus();
  await page.keyboard.press("Enter");
  await tile(page, f2).focus();
  await page.keyboard.press("Space");
  names = await filled(page);
  check(names[0] !== "empty" && names[1] !== "empty", "keyboard: Enter and Space place characters");
  // sidekicks follow the Team Builder rules via a native select
  const sidekick = page.locator("select").first();
  if ((await sidekick.count()) > 0) {
    const options = await sidekick.locator("option").evaluateAll((o) => o.map((x) => x.value).filter((v) => v !== "none"));
    if (options.length) await sidekick.selectOption(options[0]);
    check(options.length > 0, "sidekicks: candidates are offered");
  }
  await page.getByLabel("Why this team?").fill("Break the barrier first, then burst before the second enrage.");
  // a send without an alias is refused before anything is sent
  await page.getByRole("button", { name: "Send proposal" }).click();
  check(await page.getByText("Add an alias to send.").isVisible(), "send: an alias is required first");
  check(api.log.commands.length === 0, "send: nothing is sent without an alias");
  await page.getByLabel("Your alias").fill("Synthetic Strategist");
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
  await page.getByRole("button", { name: "Start contributing" }).click();
  await page.getByText("Your draft for this request was restored").waitFor({ timeout: 15000 });
  check((await page.getByLabel("Your alias").inputValue()) === "Synthetic Strategist", "reload: the draft is restored");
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
  await page.screenshot({ path: path.join(shots, "sent-1280.png") });
  check(await page.getByRole("link", { name: "View my contributions" }).isVisible(), "sent: a plain link to My contributions");
  await finish(ctx, "build and send", { console: true });
}

/* ---------------------------------------------------------------- 2. snapshot rebase */
{
  const ctx = await start();
  const { page, api, request } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await tile(page, f2).click();
  await page.getByLabel("Your alias").fill("Rebase Tester");
  // the requester replaces the snapshot: f2 is no longer shared
  const ids = sharedIds.map((f) => f.id).filter((id) => id !== f2);
  request.snapshot = { ...request.snapshot, forms: request.snapshot.forms.filter((e) => ids.includes(e.formId)) };
  request.snapshotVersion = 4;
  await page.getByRole("button", { name: "Send proposal" }).click();
  await page.locator("[data-rebase]").waitFor({ timeout: 20000 });
  const banner = await page.locator("[data-rebase]").innerText();
  check(/v3 → v4/.test(banner) && /1 of your characters/.test(banner), `rebase: explains the change and the affected selection (${banner.slice(0, 120)})`);
  check((await filled(page))[1] !== "empty", "rebase: nothing was swapped or removed for the contributor");
  check((await page.getByLabel("Your alias").inputValue()) === "Rebase Tester", "rebase: the alias is kept");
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
{
  const ctx = await start();
  const { page, api } = ctx;
  await startBuilder(ctx);
  await tile(page, f1).click();
  await page.getByLabel("Team name").fill("Barrier break");
  await page.getByLabel("Your alias").fill("Synthetic Strategist");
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
  await page.getByText("Proposal updated").waitFor({ timeout: 20000 });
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
{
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
  check(await page.getByRole("button", { name: "Start contributing" }).isVisible(), "A→B→A: contributing needs a new explicit start");
  await finish(ctx, "account change");
}

/* ---------------------------------------------------------------- 5. layouts and targets */
for (const [width, height] of [[320, 740], [390, 844], [1280, 900]]) {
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
  await finish(ctx, `${width}px`);
}

await browser.close();
console.log(`\n${results.passed} passed, ${results.failed.length} failed`);
for (const f of results.failed) console.log("  FAIL " + f);
fs.writeFileSync(path.resolve(".playwright-cli/p7/results.json"), JSON.stringify(results, null, 2));
process.exit(results.failed.length ? 1 : 0);
