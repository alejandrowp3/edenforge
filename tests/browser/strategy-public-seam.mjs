// Usage: node tests/browser/strategy-public-seam.mjs <origin>   (started by run-strategy-public-seam.mjs)
// The real PublicRequestPage and the real AccountProvider, with an isolated test renderer plugged into the RenderBuilder
// seam. The resolver and the session are fixtures in the browser. Proves that a started builder is retired, never merely
// hidden, when the account, the session or the request changes. Local origins only, synthetic data only.
import assert from "node:assert/strict";
import { chromium, checker, fixtures, install, tokenFor, watch } from "./strategy-public-harness.mjs";

const origin = process.argv[2];
assert.ok(origin && ["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Only local origins are allowed.");
const { results, check } = checker();
const browser = await chromium.launch({ headless: true });
const route = `${origin}/ui-lab/public-seam`;
const future = new Date(Date.now() + 3_600_000).toISOString();
const person = (id) => ({ account: { id, name: `Traveller ${id}`, email: `${id}@example.test`, expiresAt: future }, cloud: false });

const A = { token: tokenFor("seam-a"), title: "Request A: the Guardian" };
const B = { token: tokenFor("seam-b"), title: "Request B: the Warden" };

async function start({ session }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const resolve = {
    [A.token]: () => ({ body: { ...fixtures.open(), title: A.title, videos: [] } }),
    [B.token]: () => ({ body: { ...fixtures.open(), title: B.title, videos: [] } }),
  };
  const installed = await install(context, origin, { resolve, session });
  const page = await context.newPage();
  const problems = await watch(page);
  return { context, page, problems, ...installed };
}
const builder = (page) => page.evaluate(() => ({ ...(window.__builder ?? { active: 0, mounts: 0, unmounts: 0, log: [] }), shown: document.querySelectorAll("[data-test-builder]").length }));
const hasBuilder = async (page) => (await page.locator("[data-test-builder]").count()) === 1;
const refresh = async (ctx, session, waitFor) => {
  ctx.state.session = session;
  await ctx.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await ctx.page.waitForFunction((text) => document.body.innerText.includes(text), waitFor, { timeout: 15000 });
};
const startBtn = (page) => page.getByRole("button", { name: "Start contributing" });
const goto = async (ctx, request) => {
  await ctx.page.goto(`${route}#r=${request.token}`);
  await ctx.page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
};
const finish = async (ctx, label) => {
  await ctx.problems.collect();
  check(ctx.problems.pageErrors.length === 0, `${label}: page errors ${ctx.problems.pageErrors}`);
  check(ctx.log.external.length === 0, `${label}: external requests`);
  check(ctx.log.apiWrites.length === 0, `${label}: nothing was written ${JSON.stringify(ctx.log.apiWrites)}`);
  await ctx.context.close();
};

/* ---- the seam receives exactly the documented handoff */
{
  const ctx = await start({ session: person("acct-a") });
  await goto(ctx, A);
  check(!(await hasBuilder(ctx.page)), "seam: no builder before an explicit action");
  await ctx.page.getByText("Signed in as Traveller acct-a").waitFor();
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  check((await ctx.page.locator("[data-field=account]").innerText()) === "acct-a", "seam: the account is handed over");
  check((await ctx.page.locator("[data-field=request]").innerText()) === A.title, "seam: the open request is handed over");
  check((await ctx.page.locator("[data-field=token-shape]").innerText()) === "true", "seam: the capability is handed over in memory (never printed)");
  check(!(await ctx.page.locator("body").innerText()).includes(A.token), "seam: the capability is not rendered");
  // exit returns to the page, and does not restart
  await ctx.page.getByRole("button", { name: "Exit builder" }).click();
  await ctx.page.waitForSelector("[data-public-state=open]");
  check(!(await hasBuilder(ctx.page)), "seam: Exit returns to the request page");
  const b = await builder(ctx.page);
  check(b.active === 0 && b.mounts >= 1 && b.unmounts >= 1, `seam: mount and unmount are balanced (${JSON.stringify(b)})`);
  await finish(ctx, "handoff");
}

/* ---- A → B → A: the first account never regains it */
{
  const ctx = await start({ session: person("acct-a") });
  await goto(ctx, A);
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  // the same account refreshing its session keeps the builder
  await refresh(ctx, person("acct-a"), "Isolated test builder");
  check(await hasBuilder(ctx.page), "A→B→A: the same account's refresh keeps its builder");
  await refresh(ctx, person("acct-b"), "Signed in as Traveller acct-b");
  check(!(await hasBuilder(ctx.page)), "A→B→A: another account does not see it");
  check((await startBtn(ctx.page).count()) === 1, "A→B→A: B must press Start contributing itself");
  await refresh(ctx, person("acct-a"), "Signed in as Traveller acct-a");
  check(!(await hasBuilder(ctx.page)), "A→B→A: A does not get it back");
  check((await startBtn(ctx.page).count()) === 1, "A→B→A: A is asked again");
  check((await builder(ctx.page)).active === 0, "A→B→A: nothing is mounted");
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  check((await ctx.page.locator("[data-field=account]").innerText()) === "acct-a", "A→B→A: only an explicit action starts it again");
  await finish(ctx, "A-B-A");
}

/* ---- A → signed out → A */
{
  const ctx = await start({ session: person("acct-a") });
  await goto(ctx, A);
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  await refresh(ctx, { account: null, cloud: false }, "Sign in");
  check(!(await hasBuilder(ctx.page)), "A→out→A: sign-out removes the builder");
  check((await startBtn(ctx.page).count()) === 0, "A→out→A: a signed-out visitor cannot start");
  await refresh(ctx, person("acct-a"), "Signed in as Traveller acct-a");
  check(!(await hasBuilder(ctx.page)), "A→out→A: signing back in does not restore it");
  check((await builder(ctx.page)).active === 0, "A→out→A: nothing is mounted");
  check((await startBtn(ctx.page).count()) === 1, "A→out→A: an explicit Start is required");
  await finish(ctx, "A-out-A");
}

/* ---- request A → request B → request A */
{
  const ctx = await start({ session: person("acct-a") });
  await goto(ctx, A);
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  await ctx.page.evaluate((t) => (location.hash = "#r=" + t), B.token);
  await ctx.page.waitForFunction((title) => document.querySelector("h1")?.textContent === title, B.title);
  check(!(await hasBuilder(ctx.page)), "A→B→A (requests): another request does not inherit the builder");
  check((await startBtn(ctx.page).count()) === 1, "A→B→A (requests): B is asked on its own");
  await ctx.page.evaluate((t) => (location.hash = "#r=" + t), A.token);
  await ctx.page.waitForFunction((title) => document.querySelector("h1")?.textContent === title, A.title);
  check(!(await hasBuilder(ctx.page)), "A→B→A (requests): coming back to A does not restore it");
  check((await builder(ctx.page)).active === 0, "A→B→A (requests): nothing is mounted");
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  check((await ctx.page.locator("[data-field=request]").innerText()) === A.title, "A→B→A (requests): an explicit Start works for A");
  // a started B is also retired when the visitor moves on
  await ctx.page.getByRole("button", { name: "Exit builder" }).click();
  await ctx.page.waitForSelector("[data-public-state=open]");
  await ctx.page.evaluate((t) => (location.hash = "#r=" + t), B.token);
  await ctx.page.waitForFunction((title) => document.querySelector("h1")?.textContent === title, B.title);
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  await ctx.page.evaluate(() => (location.hash = "#r=" + "x".repeat(10)));
  await ctx.page.waitForSelector("[data-public-state=unavailable]");
  check(!(await hasBuilder(ctx.page)), "request change: an unavailable link removes the builder");
  await ctx.page.evaluate((t) => (location.hash = "#r=" + t), B.token);
  await ctx.page.waitForFunction((title) => document.querySelector("h1")?.textContent === title, B.title);
  check(!(await hasBuilder(ctx.page)), "request change: and it does not come back with the link");
  await finish(ctx, "request lifecycle");
}

/* ---- unmount: leaving the page removes the builder */
{
  const ctx = await start({ session: person("acct-a") });
  await goto(ctx, A);
  await startBtn(ctx.page).click();
  await ctx.page.locator("[data-test-builder]").waitFor();
  await ctx.page.evaluate(() => {
    window.__mountedBefore = window.__builder?.mounts ?? 0;
  });
  await ctx.page.goto(`${origin}/s`);
  await ctx.page.goBack();
  await ctx.page.waitForSelector("[data-public-state=open]", { timeout: 30000 });
  check(!(await hasBuilder(ctx.page)), "unmount: a page that is left and returned to starts without a builder");
  await finish(ctx, "unmount");
}

await browser.close();
console.log(JSON.stringify({ seam: "RenderBuilder", passed: results.passed, failed: results.failed.length }));
if (results.failed.length) {
  console.log("FAILED:\n" + results.failed.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
