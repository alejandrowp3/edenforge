// Usage: node tests/browser/requester-lab.mjs <origin>
// The app must run with EDENFORGE_UI_LAB=1 on a local origin.
//
// MOCKED UI EVIDENCE. Every API response comes from the generated lab's in-page stand-in. These checks exercise the
// real requester components, their layout, keyboard behaviour and accessible names. They prove NOTHING about
// authentication, authorization, persistence or any server-side rule.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const origin = process.argv[2];
assert.ok(origin, "Usage: requester-lab.mjs <origin>");
assert.ok(
  ["localhost", "127.0.0.1"].includes(new URL(origin).hostname),
  "Only local origins are allowed.",
);
const require = createRequire(
  process.env.PLAYWRIGHT_CORE_DIR ??
    path.join(
      process.env.APPDATA ?? "",
      "npm/node_modules/@playwright/cli/node_modules/playwright-core/",
    ),
);
const { chromium } = require("playwright-core");
const out = path.resolve(".playwright-cli/requester");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const results = { passed: 0, failed: [] };
const check = (ok, message) => {
  if (ok) results.passed++;
  else results.failed.push(message);
};

/** In-page audit: horizontal overflow, unnamed controls, touch targets. */
const audit = (width) => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return (
      r.width > 0 &&
      r.height > 0 &&
      cs.visibility !== "hidden" &&
      !el.closest("[hidden]") &&
      !el.closest(".sr-only")
    );
  };
  const nameOf = (el) => {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const parts = by
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim();
      if (parts) return parts;
    }
    const label = el.getAttribute("aria-label");
    if (label?.trim()) return label.trim();
    if (el.id) {
      const tied = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (tied?.textContent?.trim()) return tied.textContent.trim();
    }
    return (el.textContent ?? "").trim() || (el.title ?? "").trim();
  };
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input, textarea, select, [role="switch"], [role="radio"]',
    ),
  ].filter(visible);
  const minimum = width < 1024 ? 44 : 36;
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    offscreen: [...document.querySelectorAll("body *")].filter(
      (el) => visible(el) && el.getBoundingClientRect().right > window.innerWidth + 1,
    ).length,
    unnamed: controls.filter((el) => !nameOf(el)).map((el) => el.outerHTML.slice(0, 80)),
    small: controls
      .filter((el) => {
        const r = el.getBoundingClientRect();
        // Inline text links are not touch targets.
        if (el.tagName === "A" && getComputedStyle(el).display === "inline") return false;
        return r.height < minimum;
      })
      .map((el) => `${nameOf(el).slice(0, 30)} ${Math.round(el.getBoundingClientRect().height)}px`),
  };
};

const browser = await chromium.launch({ headless: true });

async function session({
  width,
  theme,
  scenario,
  reduced = false,
  blockCatalog = false,
}) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const errors = [];
  const failed = [];
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("requestfailed", (request) => failed.push(request.url()));
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem("theme", value);
    } catch {
      /* private mode */
    }
  }, theme);
  await page.goto(
    `${origin}/ui-lab/requester?scenario=${scenario}${blockCatalog ? "&catalog=broken" : ""}`,
    {
      waitUntil: "domcontentloaded",
    },
  );
  await page.getByRole("heading", { name: "Requests", level: 1 }).waitFor();
  return { context, page, errors, failed };
}

/** Waits for the dialog entrance motion to finish, so a shot is never mid-flight. */
const settle = async (page) => {
  await page
    .waitForFunction(
      () => {
        const el = document.querySelector("dialog > div > div");
        if (!el) return true;
        const style = getComputedStyle(el);
        const transform = style.transform;
        return (
          Number.parseFloat(style.opacity) > 0.99 &&
          (transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)")
        );
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
};

const shot = async (page, name) => {
  await settle(page);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false });
};

// ---------------------------------------------------------------- layout scan
for (const width of [320, 390, 768, 1280, 1440])
  for (const theme of ["light", "dark"]) {
    const { context, page, errors, failed } = await session({
      width,
      theme,
      scenario: "workspace",
    });
    await page.getByText("The Crimson Sentinel, phase two").waitFor();
    const report = await page.evaluate(audit, width);
    const label = `workspace ${width}px ${theme}`;
    check(report.overflow <= 0, `${label}: horizontal overflow ${report.overflow}`);
    check(report.offscreen === 0, `${label}: ${report.offscreen} element(s) off the frame`);
    check(report.unnamed.length === 0, `${label}: unnamed control ${report.unnamed[0] ?? ""}`);
    check(report.small.length === 0, `${label}: small target ${report.small[0] ?? ""}`);
    check(errors.length === 0, `${label}: console error ${errors[0] ?? ""}`);
    check(failed.length === 0, `${label}: failed request ${failed[0] ?? ""}`);
    // Long and Japanese titles must wrap, not overflow.
    if (width === 320 && theme === "light") {
      check(
        await page.getByText("紅蓮の守護者・第二段階の攻略を手伝ってください").isVisible(),
        "Japanese title is rendered",
      );
      await shot(page, "workspace-320-light");
    }
    if (width === 390 && theme === "dark") await shot(page, "workspace-390-dark");
    if (width === 1440 && theme === "light") await shot(page, "workspace-1440-light");
    if (width === 1440 && theme === "dark") await shot(page, "workspace-1440-dark");
    await context.close();
  }

// ----------------------------------------------------------------- empty state
for (const [width, theme] of [
  [390, "light"],
  [1440, "dark"],
]) {
  const { context, page } = await session({ width, theme, scenario: "empty" });
  await page.getByRole("heading", { name: "No requests yet" }).waitFor();
  check(
    await page.getByRole("button", { name: /Create your first request/ }).isVisible(),
    `empty ${width}: the first-request action is offered`,
  );
  await shot(page, `workspace-empty-${width}-${theme}`);
  await context.close();
}

// -------------------------------------------------------------- signed-out
{
  const { context, page } = await session({
    width: 390,
    theme: "light",
    scenario: "signed-out",
  });
  await page.getByText("Sign in to continue").waitFor();
  check(
    !(await page.getByRole("button", { name: "New request" }).isVisible().catch(() => false)),
    "signed out: no request can be started",
  );
  await shot(page, "workspace-signed-out-390-light");
  await context.close();
}

// ------------------------------------------------------- new request workflow
for (const [width, theme] of [
  [390, "light"],
  [1440, "dark"],
]) {
  const { context, page, errors } = await session({ width, theme, scenario: "workspace" });
  const trigger = page.getByRole("button", { name: "New request" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "New request" }).waitFor();
  await dialog.getByLabel("Challenge").fill("The Crimson Sentinel, phase two");
  await dialog
    .getByLabel("What is going wrong?")
    .fill("I lose at about sixty percent when the adds come back.");
  await shot(page, `new-request-${width}-${theme}`);

  // The disclosure controls and their wording.
  const awakening = dialog.getByRole("switch", { name: /Stellar Awakening/ });
  check(await awakening.isVisible(), `new request ${width}: awakening control present`);
  check(
    (await dialog.getByText(/Off shows .Awakening unknown./).count()) > 0,
    `new request ${width}: off is described as unknown, not as "not awakened"`,
  );
  check(
    (await awakening.getAttribute("aria-checked")) === "true",
    `new request ${width}: awakening defaults on`,
  );
  const points = dialog.getByRole("switch", { name: /Light and Shadow points/ });
  check(
    (await points.getAttribute("aria-checked")) === "false",
    `new request ${width}: points default off`,
  );
  check(
    (await dialog.getByRole("radio", { name: /^30 days/ }).getAttribute("aria-checked")) === "true",
    `new request ${width}: 30 days is the default duration`,
  );
  await shot(page, `new-request-disclosure-${width}-${theme}`);

  // Full snapshot inspection, built by the server and shown verbatim.
  await dialog.getByRole("button", { name: /Inspect the full snapshot/ }).click();
  await dialog.getByText(/Visitors see \d+ forms/).waitFor();
  check(
    (await dialog.getByText(/not shared as owned/).count()) > 0,
    `inspection ${width}: absence is explained as not shared, never as not owned`,
  );
  await shot(page, `snapshot-inspection-${width}-${theme}`);
  await dialog.getByRole("button", { name: "Back to the request" }).click();

  // Explicit review, then confirmation.
  await dialog.getByRole("button", { name: "Review the snapshot" }).click();
  await dialog.getByRole("heading", { name: "Review and publish" }).waitFor();
  await shot(page, `new-request-review-${width}-${theme}`);
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  check(
    (await dialog.getByText(/edenforge\.example\/r#r=/).count()) > 0,
    `link ready ${width}: the current link is shown`,
  );
  check(
    await dialog.getByRole("button", { name: /Copy link/ }).isVisible(),
    `link ready ${width}: copy is always available`,
  );
  await shot(page, `link-ready-${width}-${theme}`);
  check(errors.length === 0, `new request ${width}: console error ${errors[0] ?? ""}`);
  await context.close();
}

// ------------------------------------------------------ detail and lifecycle
for (const [width, theme] of [
  [390, "light"],
  [1440, "dark"],
]) {
  const { context, page, errors } = await session({ width, theme, scenario: "workspace" });
  await page.getByRole("button", { name: /The Crimson Sentinel, phase two/ }).click();
  await page.getByRole("heading", { name: "The Crimson Sentinel, phase two", level: 1 }).waitFor();
  check(page.url().includes("?r="), `detail ${width}: the deep link carries the request id`);
  await page.getByLabel("Snapshot versions").waitFor();
  check(
    (await page.getByLabel("Snapshot versions").getByRole("listitem").count()) >= 2,
    `detail ${width}: the version history lists earlier snapshots`,
  );
  await shot(page, `detail-${width}-${theme}`);

  const report = await page.evaluate(audit, width);
  check(report.overflow <= 0, `detail ${width}px ${theme}: overflow ${report.overflow}`);
  check(report.unnamed.length === 0, `detail ${width}: unnamed control ${report.unnamed[0] ?? ""}`);
  check(report.small.length === 0, `detail ${width}: small target ${report.small[0] ?? ""}`);

  for (const [name, heading, file] of [
    ["Refresh", "Refresh the shared collection", "refresh"],
    ["Replace link", "Replace the link?", "replace"],
    ["Delete request", "Delete this request?", "delete"],
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("dialog").getByRole("heading", { name: heading }).waitFor();
    await shot(page, `${file}-${width}-${theme}`);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
  }

  // Escape returns focus to the control that opened the dialog.
  const trigger = page.getByRole("button", { name: "Replace link", exact: true });
  await trigger.click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  check(
    await trigger.evaluate((el) => el === document.activeElement),
    `detail ${width}: Escape restores focus to the trigger`,
  );
  check(errors.length === 0, `detail ${width}: console error ${errors[0] ?? ""}`);
  await context.close();
}

// --------------------------------------------------------------- reduced motion
{
  const { context, page } = await session({
    width: 390,
    theme: "light",
    scenario: "workspace",
    reduced: true,
  });
  await page.getByRole("button", { name: "New request" }).click();
  await page.getByRole("dialog").waitFor();
  check(
    await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
    "reduced motion is honoured by the environment",
  );
  check(
    await page.getByRole("dialog").isVisible(),
    "reduced motion: the dialog still opens",
  );
  await context.close();
}

// ------------------------------------------------------------------ read-back
{
  const { context, page } = await session({ width: 1280, theme: "light", scenario: "error" });
  await page.getByText("Requests could not be loaded").waitFor();
  check(
    await page.getByRole("button", { name: "Try again" }).isVisible(),
    "an unavailable overview offers a retry",
  );
  await shot(page, "workspace-error-1280-light");
  await context.close();
}


// =============================================================== correctness
// These sections drive the REAL client hooks against the lab's stand-in and
// read back what the client actually sent. The stand-in commits a mutation and
// then drops its response, exactly as an interrupted network does, and keeps a
// receipt per command id so a repeat replays instead of running twice.
// They are still MOCKED evidence: no authentication and no database.

const labCommands = (page) => page.evaluate(() => window.__lab.commands);
const labCommits = (page) => page.evaluate(() => window.__lab.commits);
const commandBodies = (page) =>
  page.evaluate(() =>
    window.__lab.seen
      .filter((entry) => entry.body && entry.body.action === "command")
      .map((entry) => JSON.stringify(entry.body.command)),
  );
const arm = (page, kind) =>
  page.evaluate((value) => window.__lab.dropAfterCommit(value), kind);
const labCall = (page, name, ...args) =>
  page.evaluate(
    ([method, rest]) => window.__lab[method](...rest),
    [name, args],
  );

const openDetail = async (page, title) => {
  await page.getByRole("button", { name: new RegExp(title) }).click();
  await page.getByRole("heading", { name: title, level: 1 }).waitFor();
};
const sentinel = "The Crimson Sentinel, phase two";

/** Drives one workflow up to, but not including, its confirmation. */
const workflows = {
  create: async (page) => {
    await page.getByRole("button", { name: "New request" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "New request" }).waitFor();
    await dialog.getByLabel("Challenge").fill("A request that must publish once");
    await dialog
      .getByLabel("What is going wrong?")
      .fill("The answer to my confirmation never arrives.");
    await dialog.getByRole("button", { name: "Review the snapshot" }).click();
    await dialog.getByRole("heading", { name: "Review and publish" }).waitFor();
    return { dialog, confirm: "Confirm and publish" };
  },
  edit: async (page) => {
    await openDetail(page, sentinel);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Edit the request" }).waitFor();
    await dialog.getByLabel("Challenge").fill("Edited exactly once");
    return { dialog, confirm: "Save changes" };
  },
  replace: async (page) => {
    await openDetail(page, sentinel);
    await page.getByRole("button", { name: "Replace link", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Replace the link?" }).waitFor();
    return { dialog, confirm: "Replace link" };
  },
  delete: async (page) => {
    await openDetail(page, sentinel);
    await page.getByRole("button", { name: "Delete request", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Delete this request?" }).waitFor();
    return { dialog, confirm: "Delete request" };
  },
  refresh: async (page) => {
    await openDetail(page, sentinel);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("heading", { name: "Refresh the shared collection" })
      .waitFor();
    await dialog.getByRole("button", { name: "Build the new snapshot" }).click();
    await dialog.getByRole("button", { name: /^Confirm and publish v/ }).waitFor();
    return { dialog, confirm: /^Confirm and publish v/ };
  },
};

for (const kind of ["create", "edit", "replace", "delete", "refresh"]) {
  const { context, page, errors } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const { dialog, confirm } = await workflows[kind](page);
  await labCall(page, "reset");
  await arm(page, kind);

  await dialog.getByRole("button", { name: confirm }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ timeout: 10_000 });
  check(
    (await labCommits(page)) === 1,
    `${kind} drop: the stand-in committed the mutation once`,
  );
  const first = await commandBodies(page);
  check(first.length === 1, `${kind} drop: exactly one command was sent`);

  // The retry is the same command, byte for byte.
  await dialog.getByRole("button", { name: "Retry the same attempt" }).click();
  if (kind === "create")
    await dialog.getByRole("heading", { name: "Link ready" }).waitFor({ timeout: 10_000 });
  else await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });

  const both = await commandBodies(page);
  const sent = await labCommands(page);
  check(both.length === 2, `${kind} retry: the attempt was repeated once`);
  check(
    both[0] === both[1],
    `${kind} retry: identical payload and identity were resent`,
  );
  check(
    sent.length === 2 && sent[0].commandId === sent[1].commandId,
    `${kind} retry: the original command identity was reused`,
  );
  check(sent[1]?.replayed === true, `${kind} retry: the server replayed its receipt`);
  check(
    (await labCommits(page)) === 1,
    `${kind} retry: exactly one mutation was committed in total`,
  );
  check(errors.length === 0, `${kind} retry: console error ${errors[0] ?? ""}`);
  await context.close();
}

// ------------------------------------------------- one command at a time
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const { dialog, confirm } = await workflows.create(page);
  await labCall(page, "reset");
  await labCall(page, "hold", 600);
  // Two clicks in the same task, before React can disable anything.
  await dialog
    .getByRole("button", { name: confirm })
    .evaluate((element) => {
      element.click();
      element.click();
    });
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor({ timeout: 15_000 });
  check(
    (await commandBodies(page)).length === 1,
    "concurrent clicks: only one command left the client",
  );
  check(
    (await labCommits(page)) === 1,
    "concurrent clicks: only one mutation was committed",
  );
  await context.close();
}

// ------------------- an unresolved outcome blocks anything else from starting
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const { dialog, confirm } = await workflows.create(page);
  await labCall(page, "reset");
  await arm(page, "create");
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog.getByText(/outcome of your last attempt is unknown/i).waitFor();
  const afterDrop = (await commandBodies(page)).length;

  // Changed input must not inherit an identity whose outcome is unknown.
  await dialog.getByRole("button", { name: "Back to the request" }).click();
  await dialog.getByLabel("Challenge").fill("A different challenge entirely");
  await dialog.getByRole("button", { name: "Review the snapshot" }).click();
  await dialog.getByRole("button", { name: /Retry the same attempt|Confirm and publish/ }).click();
  await dialog.getByText(/has not been accounted for yet/i).waitFor({ timeout: 10_000 });
  check(
    (await commandBodies(page)).length === afterDrop,
    "changed input: nothing was sent while the earlier outcome was unknown",
  );

  // A different operation is refused the same way.
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: "Close request", exact: true }).click();
  const confirmClose = page.getByRole("dialog");
  await confirmClose.getByRole("heading", { name: "Close this request?" }).waitFor();
  await confirmClose.getByRole("button", { name: "Close request" }).click();
  await confirmClose.getByText(/has not been accounted for yet/i).waitFor({ timeout: 10_000 });
  check(
    (await commandBodies(page)).length === afterDrop,
    "another operation: nothing was sent while the earlier outcome was unknown",
  );
  check(
    (await labCommits(page)) === 1,
    "blocked attempts: still exactly one committed mutation",
  );
  await context.close();
}

// ------------------------- releasing the identity is explicit, and starts anew
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const { dialog, confirm } = await workflows.create(page);
  await labCall(page, "reset");
  // A confirmation that never left the device: the outcome is still unknown,
  // because losing the connection proves nothing either way.
  await labCall(page, "offline", true);
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog.getByText(/outcome of your last attempt is unknown/i).waitFor();
  check(
    (await labCommits(page)) === 0,
    "a confirmation lost in transport commits nothing",
  );

  await labCall(page, "offline", false);
  await dialog.getByRole("button", { name: "Reload the current state" }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ state: "detached", timeout: 20_000 });
  check(
    (await dialog
      .getByRole("button", { name: "Retry the same attempt" })
      .count()) === 0,
    "a reload that found nothing published releases the attempt instead of offering it again",
  );
  await dialog.getByRole("button", { name: "Back to the request" }).click();
  await dialog.getByLabel("Challenge").fill("Changed after an explicit reload");
  await dialog.getByRole("button", { name: "Review the snapshot" }).click();
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog
    .getByRole("heading", { name: "Link ready" })
    .waitFor({ timeout: 20_000 });
  const sent = await labCommands(page);
  check(
    sent.length === 1,
    "after an explicit reload, changed input goes out as one new command",
  );
  check(
    (await labCommits(page)) === 1,
    "and the request it names was published exactly once",
  );
  await context.close();
}

// ======================================================= account lifecycle
{
  const { context, page, errors } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  // A reviewed snapshot and an open dialog, so there is private state to lose.
  await workflows.create(page);
  await labCall(page, "signInAs", "b");
  await page.getByText("The second traveller's own private request").waitFor({ timeout: 10_000 });
  check(
    (await page.getByText(sentinel).count()) === 0,
    "A → B: the previous account's requests are gone from the screen",
  );
  check(
    (await page.getByRole("dialog").count()) === 0,
    "A → B: the open dialog and its reviewed snapshot did not survive",
  );
  check(
    (await page.getByText(/session expired/i).count()) === 0,
    "A → B: a late answer for A did not expire B's session",
  );

  await labCall(page, "signInAs", "a");
  await page.getByText(sentinel).waitFor({ timeout: 10_000 });
  check(
    (await page.getByText("The second traveller's own private request").count()) === 0,
    "A → B → A: B's requests are not shown to A",
  );
  // A half-filled form must not come back either.
  await page.getByRole("button", { name: "New request" }).click();
  const fresh = page.getByRole("dialog");
  await fresh.getByRole("heading", { name: "New request" }).waitFor();
  check(
    (await fresh.getByLabel("Challenge").inputValue()) === "",
    "A → B → A: the new request form starts empty",
  );
  await page.keyboard.press("Escape");

  await labCall(page, "signInAs", null);
  await page.getByText(/Sign in to continue|Your session expired/).waitFor({ timeout: 10_000 });
  check(
    (await page.getByText(sentinel).count()) === 0,
    "A → signed out: nothing private is left on screen",
  );
  check(errors.length === 0, `account lifecycle: console error ${errors[0] ?? ""}`);
  await context.close();
}

// -------------------------------- the account changes while work is in flight
for (const moment of ["preview", "confirmation", "link"]) {
  const { context, page, errors } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const dialog = page.getByRole("dialog");
  if (moment === "preview") {
    await page.getByRole("button", { name: "New request" }).click();
    await dialog.getByRole("heading", { name: "New request" }).waitFor();
    await dialog.getByLabel("Challenge").fill("Switched mid-preview");
    await dialog.getByLabel("What is going wrong?").fill("The account changes.");
    await labCall(page, "hold", 800);
    await dialog.getByRole("button", { name: "Review the snapshot" }).click();
  } else if (moment === "confirmation") {
    const started = await workflows.create(page);
    await labCall(page, "hold", 800);
    await started.dialog.getByRole("button", { name: started.confirm }).click();
  } else {
    await openDetail(page, sentinel);
    await labCall(page, "hold", 800);
  }
  await labCall(page, "signInAs", "b");
  // A deep link to the previous account s request stays on screen as an
  // address, and the new account is told it is not available — which is the
  // point: nothing of the previous owner is rendered either way.
  await page
    .getByText(
      /The second traveller.s own private request|This request is not available/,
    )
    .waitFor({ timeout: 20_000 });
  check(
    (await page.getByText(sentinel).count()) === 0,
    `account change during ${moment}: no private data of the previous account is shown`,
  );
  check(
    (await page.getByText(/session expired/i).count()) === 0,
    `account change during ${moment}: the new session was not expired by a late answer`,
  );
  check(
    errors.length === 0,
    `account change during ${moment}: console error ${errors[0] ?? ""}`,
  );
  await context.close();
}

// ==================================== stale reads and stale edits (F31-3)
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await labCall(page, "elsewhere", "delete");
  await labCall(page, "refetch");
  await page.getByText("This request is not available").waitFor({ timeout: 10_000 });
  check(
    (await page.getByRole("button", { name: "Delete request", exact: true }).count()) === 0,
    "deleted elsewhere: the mutation controls are gone, not left live over stale detail",
  );
  check(
    (await page.getByLabel("Snapshot versions").count()) === 0,
    "deleted elsewhere: the private snapshot history is gone",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await page.getByText(/edenforge\.example\/r#r=/).waitFor();
  const before = await page.evaluate(
    () => window.__lab.seen.filter((entry) => entry.body?.action === "link").length,
  );
  await labCall(page, "elsewhere", "replace");
  await labCall(page, "refetch");
  let reread = true;
  try {
    await page.waitForFunction(
      (count) =>
        window.__lab.seen.filter((entry) => entry.body?.action === "link")
          .length > count,
      before,
      { timeout: 10_000 },
    );
  } catch {
    reread = false;
  }
  check(
    reread,
    "link replaced elsewhere: the owner s link is read again for the new generation",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await labCall(page, "disable");
  await labCall(page, "refetch");
  await page.getByText("This request is not available").waitFor({ timeout: 10_000 });
  check(
    (await page.getByRole("button", { name: "Replace link", exact: true }).count()) === 0,
    "installation disabled after a read: nothing private and no control is left on screen",
  );
  await context.close();
}

for (const [what, open, heading] of [
  ["edit", "Edit", "Edit the request"],
  ["refresh", "Refresh", "Refresh the shared collection"],
  ["generation", "Edit", "Edit the request"],
]) {
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: open, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: heading }).waitFor();
  const sentBefore = (await commandBodies(page)).length;
  await labCall(page, "elsewhere", what === "generation" ? "generation" : what);
  await labCall(page, "refetch");
  await dialog.getByText("This request has changed").waitFor({ timeout: 10_000 });
  const action =
    what === "refresh" ? /^Confirm and publish v|^Build the new snapshot/ : "Save changes";
  const button = dialog.getByRole("button", { name: action }).first();
  if (await button.count())
    check(
      what === "refresh" || (await button.isDisabled()),
      `${what} elsewhere: the draft cannot be submitted against the newer revision`,
    );
  check(
    (await commandBodies(page)).length === sentBefore,
    `${what} elsewhere: no command was sent against the state the owner did not review`,
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await labCall(page, "offline", true);
  await labCall(page, "refetch");
  await page.getByText("This may not be the latest version").waitFor({ timeout: 10_000 });
  check(
    await page.getByRole("heading", { name: sentinel, level: 1 }).isVisible(),
    "a transport failure keeps the last good read, marked stale, rather than discarding it",
  );
  await context.close();
}

// ============================= closed and expired lifecycle (F31-4)
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  // A closed request whose end date is still ahead keeps it.
  await openDetail(page, "Tower floor 80");
  await page.getByRole("button", { name: "Reopen request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Reopen this request?" }).waitFor();
  check(
    (await dialog.getByRole("radio", { name: /^Keep / }).count()) === 1,
    "reopen before expiry: keeping the current end date is offered",
  );
  await labCall(page, "reset");
  await dialog.getByRole("button", { name: "Reopen request" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });
  const kept = await page.evaluate(() =>
    window.__lab.seen
      .filter((entry) => entry.body?.action === "command")
      .map((entry) => entry.body.command.operation),
  );
  check(
    kept.length === 1 && kept[0].kind === "reopen" && !("expiresInDays" in kept[0]),
    "reopen before expiry: no duration is sent, so the stored end date stands",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  // A closed request whose end date has passed must collect a new one.
  await openDetail(page, "Closed last season");
  await page.getByRole("button", { name: "Reopen request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Reopen this request?" }).waitFor();
  check(
    (await dialog.getByRole("radio", { name: /^Keep / }).count()) === 0,
    "reopen after expiry: keeping the elapsed end date is not offered",
  );
  check(
    await dialog.getByRole("button", { name: "Reopen request" }).isDisabled(),
    "reopen after expiry: nothing can be sent until a new end date is chosen",
  );
  await shot(page, "reopen-expired-1280-light");
  await labCall(page, "reset");
  await dialog.getByRole("radio", { name: /^30 days/ }).click();
  await dialog.getByRole("button", { name: "Reopen request" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });
  const reopened = await page.evaluate(() =>
    window.__lab.seen
      .filter((entry) => entry.body?.action === "command")
      .map((entry) => entry.body.command.operation),
  );
  check(
    reopened.length === 1 && reopened[0].expiresInDays === 30,
    "reopen after expiry: the chosen duration travels with the reopen command",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  // An end date 60 days out: only a longer one may be offered.
  await openDetail(page, "紅蓮の守護者");
  await page.getByRole("button", { name: /Change end date/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Change the end date" }).waitFor();
  const offered = await dialog.getByRole("radio").allInnerTexts();
  check(
    offered.length === 1 && offered[0].includes("90 days"),
    `extend: only a later end date is offered (got ${JSON.stringify(offered)})`,
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  // Extending a closed request changes the date and nothing else.
  await openDetail(page, "Tower floor 80");
  await page.getByRole("button", { name: /Change end date/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Change the end date" }).waitFor();
  check(
    (await dialog.getByText(/does not reopen the request/i).count()) > 0,
    "extend on a closed request: it is not described as reopening it",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: "Replace link", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Replace the link?" }).waitFor();
  check(
    (await dialog.getByText(/no longer available/i).count()) > 0,
    "replace: a replaced address is described as unavailable",
  );
  check(
    (await dialog.getByText(/see a closed page/i).count()) === 0,
    "replace: it is not described as closing the request",
  );
  await context.close();
}

// ================================ inspection without a usable catalog
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/Visitors see \d+ forms/).waitFor();
  check(
    (await dialog.getByText(/not in this catalog version/i).count()) > 0,
    "a shared form the catalog does not have is kept and explained, never dropped",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
    blockCatalog: true,
  });
  // Opened straight at the request, so the address keeps the switch that makes
  // the catalog reference unreachable.
  await page.goto(
    `${origin}/ui-lab/requester?scenario=workspace&catalog=broken&r=0192f2a0-0000-7000-8000-00000000a001`,
    { waitUntil: "domcontentloaded" },
  );
  await page.getByRole("heading", { name: sentinel, level: 1 }).waitFor();
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/Visitors see \d+ forms/).waitFor();
  // The catalog query retries with a backoff before it settles as failed.
  let reported = true;
  try {
    await dialog
      .getByText(/Names cannot be shown right now/i)
      .waitFor({ timeout: 30_000 });
  } catch {
    reported = false;
  }
  check(
    reported,
    "a catalog that will not load is reported, not left as a permanent loading line",
  );
  check(
    (await dialog.getByText(/not shared as owned/).count()) > 0,
    "without a catalog the inspection still states what absence means",
  );
  await shot(page, "snapshot-inspection-no-catalog-1280-light");
  await context.close();
}

// =========================== 768px, keyboard and reduced motion coverage
for (const theme of ["light", "dark"]) {
  const { context, page, errors } = await session({
    width: 768,
    theme,
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  await shot(page, `workspace-768-${theme}`);
  await page.getByRole("button", { name: "New request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "New request" }).waitFor();
  const report = await page.evaluate(audit, 768);
  check(report.overflow <= 0, `768 ${theme} dialog: overflow ${report.overflow}`);
  check(report.unnamed.length === 0, `768 ${theme} dialog: unnamed ${report.unnamed[0] ?? ""}`);
  check(report.small.length === 0, `768 ${theme} dialog: small target ${report.small[0] ?? ""}`);
  await shot(page, `new-request-768-${theme}`);
  check(errors.length === 0, `768 ${theme}: console error ${errors[0] ?? ""}`);
  await context.close();
}

{
  const { context, page } = await session({
    width: 768,
    theme: "light",
    scenario: "workspace",
  });
  await openDetail(page, sentinel);
  // Focus is contained while a dialog is open, and restored when it closes.
  const trigger = page.getByRole("button", { name: "Delete request", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Delete this request?" }).waitFor();
  for (let step = 0; step < 12; step++) await page.keyboard.press("Tab");
  check(
    await page.evaluate(() => !!document.activeElement?.closest("dialog")),
    "keyboard: tabbing stays inside the open dialog",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  check(
    await trigger.evaluate((element) => element === document.activeElement),
    "keyboard: closing returns focus to the control that opened the dialog",
  );
  await context.close();
}

{
  const { context, page } = await session({
    width: 768,
    theme: "light",
    scenario: "workspace",
    reduced: true,
  });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: "Replace link", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Replace the link?" }).waitFor();
  check(
    await page.evaluate(() => {
      const element = document.querySelector("dialog > div > div");
      if (!element) return false;
      const style = getComputedStyle(element);
      // Opacity may still cross-fade; what must not happen is a slide or a
      // scale, so the transform is identity from the first frame.
      return (
        style.transform === "none" ||
        style.transform === "matrix(1, 0, 0, 1, 0, 0)"
      );
    }),
    "reduced motion: a dialog opens in place, with no movement or scaling",
  );
  await context.close();
}


// ================================================= F31-1b reconciliation
// A reload that cannot read the server settles nothing, so the held command
// must still be there afterwards.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByRole("button", { name: "New request" }).waitFor();
  await labCall(page, "dropAfterCommit", "edit");
  const { dialog, confirm } = await workflows.edit(page);
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ timeout: 20_000 });
  const committedBefore = await labCall(page, "commitsOf", "edit");

  await labCall(page, "offline", true);
  await dialog.getByRole("button", { name: "Reload the current state" }).click();
  let told = true;
  try {
    await dialog
      .getByText(/still unaccounted for/i)
      .waitFor({ timeout: 20_000 });
  } catch {
    told = false;
  }
  check(told, "a reload that cannot read the server says so");
  check(
    (await dialog.getByText(/outcome of your last attempt is unknown/i).count()) >
      0,
    "a failed reload leaves the unresolved command exactly where it was",
  );
  check(
    (await labCall(page, "commitsOf", "edit")) === committedBefore,
    "and a failed reload commits nothing of its own",
  );

  // Back on the network, the same reload now settles it.
  await labCall(page, "offline", false);
  await dialog.getByRole("button", { name: "Reload the current state" }).click();
  let released = true;
  try {
    await dialog
      .getByText(/outcome of your last attempt is unknown/i)
      .waitFor({ state: "detached", timeout: 20_000 });
  } catch {
    released = false;
  }
  check(released, "a reload that does read the server releases the command");
  check(
    (await labCall(page, "commitsOf", "edit")) === 1,
    "and the change it was holding is still committed exactly once",
  );
  await context.close();
}

// Reload and Retry cannot race: whichever lands first owns the command, and
// the other finds it busy rather than starting a second mutation.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByRole("button", { name: "New request" }).waitFor();
  await labCall(page, "dropAfterCommit", "delete");
  const { dialog, confirm } = await workflows.delete(page);
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });

  await labCall(page, "hold", 600);
  const banner = page.getByText(/outcome of the last change is unknown/i);
  await banner.waitFor({ timeout: 20_000 });
  // Both buttons are pressed inside one task, before either can answer.
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    const find = (text) =>
      buttons.find((button) => button.textContent?.trim().startsWith(text));
    find("Reload the current state")?.click();
    find("Retry the same attempt")?.click();
  });
  await settle(page);
  await labCall(page, "hold", 0);
  check(
    (await labCall(page, "commitsOf", "delete")) === 1,
    "concurrent Reload and Retry still leave exactly one committed mutation",
  );
  const deleteCommands = (await page.evaluate(() => window.__lab.commands)).filter(
    (entry) => entry.kind === "delete",
  );
  check(
    new Set(deleteCommands.map((entry) => entry.commandId)).size === 1,
    "and they never send a second command identity",
  );
  await context.close();
}

// A reload held up by a slow server owns the command while it runs: nothing
// else may start, and an account change cannot let it write afterwards.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByRole("button", { name: "New request" }).waitFor();
  await labCall(page, "dropAfterCommit", "edit");
  const { dialog, confirm } = await workflows.edit(page);
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });

  await labCall(page, "hold", 1500);
  await page
    .getByRole("button", { name: "Reload the current state" })
    .click();
  check(
    await page
      .getByRole("button", { name: "Reload the current state" })
      .isDisabled(),
    "a reload in progress disables itself, so a second one cannot start",
  );
  // The account changes while that reload is still waiting for its answer.
  await labCall(page, "signInAs", "b");
  // The address still names the previous account's request, so the new account
  // is told it is not available; either way nothing of the previous one shows.
  await page
    .getByText(
      /The second traveller.s own private request|This request is not available/,
    )
    .waitFor({ timeout: 25_000 });
  await settle(page);
  await labCall(page, "hold", 0);
  check(
    (await page
      .getByText(/outcome of the last change is unknown/i)
      .count()) === 0,
    "a delayed reload from the previous account leaves the new one untouched",
  );
  check(
    (await page.getByText("Edited exactly once").count()) === 0,
    "and none of the previous account's requests appear in the new one",
  );
  await context.close();
}

// A create whose answer was lost did reach the server. Reading the current
// state recovers it to the link, instead of offering to publish it again.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "empty",
  });
  await page.getByRole("button", { name: "New request" }).waitFor();
  await labCall(page, "dropAfterCommit", "create");
  const { dialog, confirm } = await workflows.create(page);
  await dialog.getByRole("button", { name: confirm }).click();
  await dialog
    .getByText(/outcome of your last attempt is unknown/i)
    .waitFor({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Reload the current state" }).click();
  let recovered = true;
  try {
    await dialog
      .getByRole("heading", { name: "Link ready" })
      .waitFor({ timeout: 20_000 });
  } catch {
    recovered = false;
  }
  check(
    recovered,
    "a create that already committed is recovered to its link, not published again",
  );
  check(
    (await labCall(page, "commitsOf", "create")) === 1,
    "and recovering it commits nothing further",
  );
  check(
    (await dialog.getByRole("button", { name: /Confirm and publish/ }).count()) ===
      0,
    "the owner is never offered a second publication of the same request",
  );
  await shot(page, "create-recovered-1280-light");
  await context.close();
}

// ================================================= F31-3b overview and badge
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  const badge = page.getByTestId("nav-badge");
  const before = await badge.textContent();
  check(
    /Navigation badge: [1-9]/.test(before ?? ""),
    "the navigation badge shows an unread count while the overview is readable",
  );

  // The installation stops serving the feature: authoritative, not transport.
  await labCall(page, "disable");
  await labCall(page, "refetch");
  await page
    .getByText(/Requests could not be loaded/i)
    .waitFor({ timeout: 20_000 });
  check(
    (await page.getByText(sentinel).count()) === 0,
    "an authoritative refusal leaves no stale private request summaries",
  );
  check(
    (await badge.textContent())?.includes("Navigation badge: 0"),
    "and no stale unread count in the navigation badge",
  );
  check(
    await page.getByRole("button", { name: "New request" }).isDisabled(),
    "and the mutation entry point is disabled",
  );
  const asked = (await page.evaluate(() => window.__lab.seen.length));
  await settle(page);
  check(
    (await page.evaluate(() => window.__lab.seen.length)) - asked <= 1,
    "a settled refusal is not asked again in a loop",
  );
  await shot(page, "overview-unavailable-1280-light");
  await context.close();
}

{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  // The session is refused: the account is signed out, and nothing private of
  // it stays on screen or in the badge.
  await labCall(page, "refuse", 401);
  await labCall(page, "refetch");
  await page
    .getByText(/Sign in to continue|Your session expired/i)
    .waitFor({ timeout: 20_000 });
  check(
    (await page.getByText(sentinel).count()) === 0,
    "a refused session leaves no private request summaries on screen",
  );
  check(
    (await page.getByTestId("nav-badge").textContent())?.includes(
      "Navigation badge: 0",
    ),
    "and the navigation badge drops to nothing",
  );
  await context.close();
}

// A transport failure is the other case: what was read is kept, and labelled.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
  });
  await page.getByText(sentinel).waitFor();
  await labCall(page, "offline", true);
  await labCall(page, "refetch");
  let labelled = true;
  try {
    await page
      .getByText(/This may not be the latest version/i)
      .waitFor({ timeout: 20_000 });
  } catch {
    labelled = false;
  }
  check(labelled, "a transport failure labels the list as possibly not current");
  check(
    (await page.getByText(sentinel).count()) > 0,
    "and keeps what was read, because a lost connection proves nothing",
  );
  await shot(page, "overview-stale-1280-light");
  await context.close();
}

await browser.close();

console.log(`\nRequester lab (MOCKED UI EVIDENCE)`);
console.log(`passed: ${results.passed}`);
console.log(`screenshots: ${out}`);
if (results.failed.length) {
  console.log(`failed: ${results.failed.length}`);
  for (const failure of results.failed) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("failed: 0");
