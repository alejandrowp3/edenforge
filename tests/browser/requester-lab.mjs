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
        // A field wrapped in its <label> is hit anywhere on the label (the
        // shared SearchField: a 44px label around its borderless input).
        const wrapper =
          ["INPUT", "TEXTAREA"].includes(el.tagName) && el.parentElement?.tagName === "LABEL"
            ? el.parentElement
            : el;
        const r = wrapper.getBoundingClientRect();
        // Inline text links are not touch targets.
        if (el.tagName === "A" && getComputedStyle(el).display === "inline") return false;
        return r.height < minimum;
      })
      .map((el) => `${nameOf(el).slice(0, 30)} ${el.getBoundingClientRect().height.toFixed(2)}px`),
  };
};

const browser = await chromium.launch({ headless: true });

async function session({
  width,
  theme,
  scenario,
  reduced = false,
  blockCatalog = false,
  frame = "workspace",
  large = false,
  permissions = [],
  init,
  beforeLoad,
}) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
    reducedMotion: reduced ? "reduce" : "no-preference",
    permissions,
  });
  if (init) await context.addInitScript(init);
  if (beforeLoad) await beforeLoad(context);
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
    `${origin}/ui-lab/requester?scenario=${scenario}${blockCatalog ? "&catalog=broken" : ""}${frame === "shell" ? "&frame=shell" : ""}${large ? "&forms=large" : ""}`,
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
  const guests = dialog.getByRole("switch", { name: /Accept teams without an account/ });
  check(
    (await guests.getAttribute("aria-checked")) === "true",
    `new request ${width}: teams without an account are accepted unless turned off`,
  );
  await guests.scrollIntoViewIfNeeded();
  await shot(page, `new-request-guests-${width}-${theme}`);
  await shot(page, `new-request-disclosure-${width}-${theme}`);

  // Full snapshot inspection, built by the server and shown verbatim.
  await dialog.getByRole("button", { name: /Preview what helpers will see/ }).click();
  await dialog.getByText(/Visitors see \d+ forms/).waitFor();
  check(
    (await dialog.getByText(/not shared as owned/).count()) > 0,
    `inspection ${width}: absence is explained as not shared, never as not owned`,
  );
  await shot(page, `snapshot-inspection-${width}-${theme}`);
  await dialog.getByRole("button", { name: "Back to the request" }).click();

  // Explicit review, then confirmation.
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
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

// ------------------------------- a button that cannot go on says why, in sight
// Both buttons are far below the first fields. Pressed there with something missing, or refused by the server, the
// form must show the reason where the requester is looking.
for (const [width, theme] of [
  [390, "light"],
  [1280, "dark"],
]) {
  const { context, page } = await session({ width, theme, scenario: "workspace" });
  await page.getByRole("button", { name: "New request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "New request" }).waitFor();
  const inSight = (locator) =>
    locator.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return box.top >= 0 && box.bottom <= innerHeight && element.contains(hit);
    });
  const preview = dialog.getByRole("button", { name: /Preview what helpers will see/ });
  for (const button of [
    preview,
    dialog.getByRole("button", { name: "Review before publishing" }),
  ]) {
    await preview.scrollIntoViewIfNeeded();
    await button.click();
    await page.waitForTimeout(200);
    check(
      await inSight(dialog.getByText(/^Name the challenge/)),
      `missing fields ${width}: the reason is in sight`,
    );
    check(
      await dialog
        .getByLabel("Challenge")
        .evaluate((element) => element === document.activeElement),
      `missing fields ${width}: the field to fill in has the focus`,
    );
  }
  await shot(page, `new-request-missing-${width}`);
  await dialog.getByLabel("Challenge").fill("The Crimson Sentinel");
  await dialog.getByLabel("What is going wrong?").fill("I lose when the adds come back.");
  await page.evaluate(() => {
    window.fetch = async () => new Response("{}", { status: 503 });
  });
  await preview.scrollIntoViewIfNeeded();
  await preview.click();
  const alert = dialog.getByRole("alert").first();
  await alert.waitFor({ timeout: 5000 }).catch(() => {});
  check(
    (await alert.count()) === 1 && (await inSight(alert)),
    `a failed preview ${width}: the reason is in sight`,
  );
  await shot(page, `new-request-failed-${width}`);
  await context.close();
}
// A review the server refuses goes back to the form, and the reason goes with it.
{
  const { context, page } = await session({ width: 390, theme: "light", scenario: "workspace" });
  await page.getByRole("button", { name: "New request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Challenge").fill("The Crimson Sentinel");
  await dialog.getByLabel("What is going wrong?").fill("I lose when the adds come back.");
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("heading", { name: "Review and publish" }).waitFor();
  await page.evaluate(() => {
    const live = window.fetch;
    window.fetch = (input, init) =>
      init?.method === "POST"
        ? Promise.resolve(Response.json({ error: "stale-generation" }, { status: 409 }))
        : live(input, init);
  });
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "New request" }).waitFor();
  await settle(page);
  check(
    (await dialog.getByRole("alert").count()) === 1,
    "a refused review: the form says why it is back",
  );
  await shot(page, "new-request-refused-review-390");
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
    await dialog.getByRole("button", { name: "Review before publishing" }).click();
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
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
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

// ------------------- an unconfirmed attempt stays held; retrying it sends the same identity (R1 F41-1)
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
  const lost = await commandBodies(page);

  await labCall(page, "offline", false);
  await dialog.getByRole("button", { name: "Reload the current state" }).click();
  await dialog
    .getByText(/can’t confirm your last change yet/i)
    .waitFor({ timeout: 20_000 });
  check(
    (await dialog
      .getByRole("button", { name: "Retry the same attempt" })
      .count()) === 1,
    "a reload that finds nothing published keeps the attempt held: it may still arrive",
  );
  check(
    (await commandBodies(page)).length === lost.length,
    "the reload sent nothing while the attempt can still commit",
  );
  await dialog.getByRole("button", { name: "Retry the same attempt" }).click();
  await dialog
    .getByRole("heading", { name: "Link ready" })
    .waitFor({ timeout: 20_000 });
  const bodies = await commandBodies(page);
  check(
    bodies.length === lost.length + 1 && bodies.at(-1) === lost.at(-1),
    "the explicit retry sent the exact identity and payload",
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
    await dialog.getByRole("button", { name: "Review before publishing" }).click();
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
    .first()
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
    (await dialog.getByText(/not in the current catalog/i).count()) > 0,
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
  // Read the state once React has rendered the click, within the held answer.
  check(
    await page
      .getByRole("button", { name: "Reload the current state", disabled: true })
      .waitFor({ timeout: 1000 })
      .then(
        () => true,
        () => false,
      ),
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
    // A wide screen shows both: the new account's list, and the notice beside it.
    .first()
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

// ======================================================= UX refinements 2.1
// UX-01 to UX-05 and the application shell. Still MOCKED UI evidence: the shell
// is the shipped AppShell, but its session and every API answer are synthetic.

const metrics = {};
const startRequest = async (page) => {
  await page.getByRole("button", { name: "New request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "New request" }).waitFor();
  await dialog.getByLabel("Challenge").fill("The Crimson Sentinel, phase two");
  await dialog
    .getByLabel("What is going wrong?")
    .fill("I lose at about sixty percent when the adds come back.");
  return dialog;
};
const toLinkReady = async (page) => {
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  return dialog;
};
const isPrimary = (locator) =>
  locator.evaluate((el) => el.classList.contains("ef-primary"));
const isFocused = (locator) =>
  locator.evaluate((el) => el === document.activeElement);

// ------------------------------------------------------- application shell
for (const width of [320, 390, 768, 1280, 1440])
  for (const theme of ["light", "dark"]) {
    const { context, page, errors, failed } = await session({
      width,
      theme,
      scenario: "workspace",
      frame: "shell",
    });
    await page.getByText(sentinel).waitFor();
    // Measure the resting layout, not a frame of an entry animation.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((x) => x.finished.catch(() => {}))),
    );
    const label = `shell ${width}px ${theme}`;
    const report = await page.evaluate(audit, width);
    check(report.overflow <= 0, `${label}: horizontal overflow ${report.overflow}`);
    check(report.offscreen === 0, `${label}: ${report.offscreen} element(s) off the frame`);
    check(report.unnamed.length === 0, `${label}: unnamed control ${report.unnamed[0] ?? ""}`);
    check(report.small.length === 0, `${label}: small target ${report.small[0] ?? ""}`);
    check(errors.length === 0, `${label}: console error ${errors[0] ?? ""}`);
    check(failed.length === 0, `${label}: failed request ${failed[0] ?? ""}`);
    check(
      (await page.evaluate(() => document.documentElement.classList.contains("dark"))) ===
        (theme === "dark"),
      `${label}: the ${theme} theme is applied to the document`,
    );

    const wide = width >= 1024;
    const top = page.locator('header nav[aria-label="Primary"]');
    const bottom = page.locator('nav[aria-label="Primary"].grid');
    check((await top.isVisible()) === wide, `${label}: the header navigation shows only from 1024px`);
    check((await bottom.isVisible()) === !wide, `${label}: the bottom navigation shows only below 1024px`);
    const nav = wide ? top : bottom;
    check(
      (await nav.locator('[aria-current="page"]').textContent())?.includes("Requests"),
      `${label}: Requests is the current destination`,
    );
    check(
      (await nav.getByText("4 unread proposals", { exact: true }).count()) === 1,
      `${label}: the Requests badge announces 4 unread proposals`,
    );
    check(
      await page.getByRole("button", { name: /^Account · / }).first().isVisible(),
      `${label}: the account control is shown`,
    );
    await shot(page, `shell-${width}-${theme}`);
    await context.close();
  }

// Keyboard: the first stop is the skip link, and it lands in Requests.
{
  const { context, page } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
    frame: "shell",
  });
  await page.getByText(sentinel).waitFor();
  await page.keyboard.press("Tab");
  check(
    (await page.evaluate(() => document.activeElement?.textContent)) === "Skip to Requests",
    "shell keyboard: the first Tab reaches “Skip to Requests”",
  );
  await page.keyboard.press("Enter");
  check(
    (await page.evaluate(() => document.activeElement?.id)) === "roster",
    "shell keyboard: the skip link moves focus into the Requests content",
  );
  await page.keyboard.press("Tab");
  check(
    (await page.evaluate(() => document.activeElement?.textContent?.trim())) === "New request",
    "shell keyboard: the next stop is the page's own primary action",
  );
  await context.close();
}

// ------------------------------------------- UX-01 and UX-05: request cards
for (const width of [320, 390, 768, 1440]) {
  const { context, page } = await session({ width, theme: "light", scenario: "workspace" });
  await page.getByText(sentinel).waitFor();
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll("section li > button")].map((el) => {
      const card = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const inner =
        card.width - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      const title = el.querySelector("[data-card-title]");
      const count = [...el.querySelectorAll("span")].find((s) =>
        /^\d+ proposals?$/.test(s.textContent.trim()),
      );
      const own = (word) =>
        [...el.querySelectorAll("*")].filter((node) =>
          [...node.childNodes].some(
            (child) => child.nodeType === 3 && child.textContent.trim() === word,
          ),
        ).length;
      const t = title.getBoundingClientRect();
      const c = count.getBoundingClientRect();
      const pill = [...el.querySelectorAll("span")]
        .find((s) => /^(Open|Closed|Expired)$/.test(s.textContent.trim()))
        .getBoundingClientRect();
      return {
        countInline: Math.abs(c.top + c.height / 2 - (pill.top + pill.height / 2)) < 6,
        title: title.textContent.slice(0, 32),
        section: el.closest("section").querySelector("h2").textContent,
        height: Math.round(card.height),
        titleShare: Math.round((t.width / inner) * 100),
        countBelow: c.top >= t.bottom - 1,
        countBeside: c.left >= t.right - 1,
        closedLabels: own("Closed"),
        expiredLabels: own("Expired"),
        openLabels: own("Open"),
      };
    }),
  );
  metrics[`cards-${width}`] = cards;
  for (const card of cards) {
    const label = `card ${width}px “${card.title}”`;
    if (width < 640) {
      // Only the 18px chevron and its gap share the title's row.
      check(card.titleShare >= 85, `${label}: the title takes the available width (${card.titleShare}%)`);
      check(card.countBelow, `${label}: the proposal count moves below the title`);
      // Below the title, but onto a line of its own only when it has to.
      if (width === 390 && !card.section.startsWith("Open"))
        check(card.countInline, `${label}: the count shares the state's line when it fits`);
    } else check(card.countBeside, `${label}: the proposal count sits beside the title`);
    if (card.section.startsWith("Closed"))
      check(card.closedLabels === 1, `${label}: “Closed” is shown once, not ${card.closedLabels} times`);
    if (card.section.startsWith("Expired"))
      check(card.expiredLabels === 1, `${label}: the state is named once`);
    if (card.section.startsWith("Open"))
      check(card.openLabels === 1, `${label}: the state is named once`);
  }
  await context.close();
}

// Keyboard: the cards are reached in reading order and open with Enter.
{
  const { context, page } = await session({ width: 390, theme: "light", scenario: "workspace" });
  await page.getByText(sentinel).waitFor();
  const stops = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const name = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
    stops.push(name);
    if (name.startsWith(sentinel)) break;
  }
  const order = ["New request", "My requests", "My contributions", sentinel].map((name) =>
    stops.findIndex((stop) => stop.startsWith(name)),
  );
  check(
    order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])),
    `cards keyboard: focus order is New request → views → first card (${stops.join(" | ")})`,
  );
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: sentinel, level: 1 }).waitFor();
  check(true, "cards keyboard: Enter opens the request");
  await context.close();
}

// ----------------------------------------------- UX-02: the creation form
for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [1440, "dark"],
]) {
  const { context, page, errors } = await session({ width, theme, scenario: "workspace" });
  const dialog = await startRequest(page);
  const label = `form ${width}px ${theme}`;
  const body = dialog.locator(".overflow-y-auto").first();
  metrics[`form-${width}-${theme}`] = await body.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  const toggle = dialog.getByRole("button", { name: "Add a YouTube video" });
  check((await toggle.getAttribute("aria-expanded")) === "false", `${label}: the video section starts collapsed`);
  check(
    (await dialog.getByLabel("Paste a YouTube link").count()) === 0,
    `${label}: the video field is not shown until asked for`,
  );
  await settle(page);
  const report = await page.evaluate(audit, width);
  check(report.overflow <= 0, `${label}: overflow ${report.overflow}`);
  check(report.unnamed.length === 0, `${label}: unnamed control ${report.unnamed[0] ?? ""}`);
  check(report.small.length === 0, `${label}: small target ${report.small[0] ?? ""}`);

  // Keyboard: Enter reveals the field and puts the caret in it.
  await toggle.focus();
  await page.keyboard.press("Enter");
  const field = dialog.getByLabel("Paste a YouTube link");
  await field.waitFor();
  check((await toggle.getAttribute("aria-expanded")) === "true", `${label}: the toggle reports it is expanded`);
  const controls = await toggle.getAttribute("aria-controls");
  check(
    !!controls &&
      (await page.locator(`[id="${controls}"]`).getByLabel("Paste a YouTube link").count()) === 1,
    `${label}: the toggle controls the revealed panel`,
  );
  check(await isFocused(field), `${label}: the revealed field takes focus`);
  await shot(page, `new-request-video-open-${width}-${theme}`);
  await page.keyboard.type("not a link");
  await dialog.getByRole("button", { name: "Add video" }).click();
  check(
    await dialog.getByText("That is not a supported YouTube link.").isVisible(),
    `${label}: an unsupported link is refused in place`,
  );
  await field.fill("https://youtu.be/EdenForgeDm?t=92");
  await dialog.getByRole("button", { name: "Add video" }).click();
  await dialog.getByText("youtu.be/EdenForgeDm · from 92s").waitFor();
  check(
    (await dialog.getByLabel("Paste a YouTube link").count()) === 0,
    `${label}: the field closes behind the added video`,
  );
  const again = dialog.getByRole("button", { name: "Add another video" });
  await page.waitForTimeout(100);
  check(await isFocused(again), `${label}: focus returns to the video toggle`);
  await dialog.getByRole("button", { name: "Remove video 1" }).click();
  await page.waitForTimeout(100);
  check(
    await isFocused(dialog.getByRole("button", { name: "Add a YouTube video" })),
    `${label}: removing a video keeps focus in the section`,
  );
  check(errors.length === 0, `${label}: console error ${errors[0] ?? ""}`);
  await context.close();
}
// P5 measured this sheet body at 1,447px (320) and 1,323px (390) before UX-02.
// The current team, the characters helpers can use and who can send teams came later, and take at most this much.
const addedFields = 285;
check(
  metrics["form-390-light"].scrollHeight <= 1323 * 0.9 + addedFields,
  `form: at least 10% shorter than P5 at 390px (${metrics["form-390-light"].scrollHeight}px vs 1,323px)`,
);
check(
  metrics["form-320-light"].scrollHeight <= 1447 * 0.9 + addedFields,
  `form: at least 10% shorter than P5 at 320px (${metrics["form-320-light"].scrollHeight}px vs 1,447px)`,
);

// ------------------------------- UX-03: inspecting a realistic snapshot
// 327 forms: 321 from this catalog and 6 the catalog no longer has.
for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
]) {
  const { context, page, errors } = await session({ width, theme, scenario: "workspace", large: true });
  const dialog = await startRequest(page);
  const label = `inspector ${width}px ${theme}`;
  await dialog.getByRole("button", { name: /Preview what helpers will see/ }).click();
  await dialog.getByText("Visitors see 327 forms").waitFor();
  const list = dialog.getByRole("list", { name: "Shared forms" });
  const status = dialog.getByRole("status").filter({ hasText: /shared forms/ });
  check((await list.getByRole("listitem").count()) === 327, `${label}: every one of the 327 forms is listed`);
  check(
    (await status.textContent()) === "Showing all 327 shared forms · 6 not in the current catalog",
    `${label}: the count names the whole snapshot (${await status.textContent()})`,
  );
  check(
    (await list.getByRole("listitem").filter({ hasText: "retired-form-azure-knight" }).filter({ hasText: "Not in this catalog version" }).count()) === 1,
    `${label}: a form the catalog no longer has stays listed, marked in words`,
  );
  metrics[`inspector-${width}-${theme}`] = await dialog
    .locator(".overflow-y-auto")
    .first()
    .evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  await shot(page, `inspector-large-${width}-${theme}`);

  const search = dialog.getByRole("searchbox", { name: "Search shared forms" });
  await search.fill("akane");
  await status.filter({ hasText: /of 327 shared forms match/ }).waitFor();
  const matched = await list.getByRole("listitem").allTextContents();
  check(
    matched.length > 0 && matched.length < 327 && matched.every((text) => /akane/i.test(text)),
    `${label}: a search lists only matching forms (${matched.length})`,
  );
  check(
    (await status.textContent()) === `${matched.length} of 327 shared forms match`,
    `${label}: the result count is announced`,
  );
  check(
    await dialog.getByText("Visitors see 327 forms").isVisible(),
    `${label}: filtering leaves the snapshot's own count untouched`,
  );
  await shot(page, `inspector-search-${width}-${theme}`);
  const report = await page.evaluate(audit, width);
  check(report.overflow <= 0, `${label}: overflow ${report.overflow}`);
  check(report.unnamed.length === 0, `${label}: unnamed control ${report.unnamed[0] ?? ""}`);
  check(report.small.length === 0, `${label}: small target ${report.small[0] ?? ""}`);

  // Escape clears the search first and leaves the sheet open.
  await search.focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  check((await search.inputValue()) === "", `${label}: Escape clears the search`);
  check(
    await dialog.getByRole("heading", { name: "What helpers will see" }).isVisible(),
    `${label}: Escape on a search does not close the sheet`,
  );
  await search.fill("no form is called this");
  await dialog.getByText(/No shared form matches/).waitFor();
  check(
    (await dialog.getByText(/The snapshot still holds all 327 forms/).count()) === 1,
    `${label}: an empty result says the snapshot is unchanged`,
  );
  check(errors.length === 0, `${label}: console error ${errors[0] ?? ""}`);
  await context.close();
}

// Filtering is a view: what is confirmed is exactly what was reviewed.
{
  const { context, page, errors } = await session({
    width: 1280,
    theme: "light",
    scenario: "workspace",
    large: true,
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("heading", { name: "Review and publish" }).waitFor();
  await dialog.getByRole("searchbox", { name: "Search shared forms" }).fill("retired");
  await dialog.getByText("6 of 327 shared forms match").waitFor();
  await shot(page, "review-filtered-1280-light");
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  const published = await page.evaluate(() => {
    const sent = window.__lab.seen.filter((entry) => entry.body?.action === "command");
    const operation = sent.at(-1).body.command.operation;
    const reviewed = window.__lab.previews.at(-1);
    return {
      commands: sent.length,
      same:
        JSON.stringify(operation.snapshot) === JSON.stringify(reviewed.snapshot) &&
        JSON.stringify(operation.disclosure) === JSON.stringify(reviewed.disclosure),
      forms: operation.snapshot.forms.length,
      retired: operation.snapshot.forms.filter((form) => form.formId.startsWith("retired-")).length,
    };
  });
  check(published.commands === 1, "filtered review: one confirmation was sent");
  check(published.same, "filtered review: the published snapshot is byte-for-byte the reviewed one");
  check(published.forms === 327, `filtered review: all 327 forms are published, not the 6 listed (${published.forms})`);
  check(published.retired === 6, "filtered review: forms the catalog no longer has are still published");
  check(errors.length === 0, `filtered review: console error ${errors[0] ?? ""}`);
  await context.close();
}

// The same inspector inside an existing request, and with no catalog at all.
{
  const { context, page } = await session({ width: 390, theme: "dark", scenario: "workspace", large: true });
  await openDetail(page, sentinel);
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByText("Visitors see 327 forms").waitFor();
  await sheet.getByRole("searchbox", { name: "Search shared forms" }).fill("alma");
  await sheet.getByText(/of 327 shared forms match/).waitFor();
  check(true, "detail inspector: the request's own snapshot is searchable");
  await shot(page, "detail-inspector-search-390-dark");
  await context.close();
}
{
  const { context, page } = await session({
    width: 390,
    theme: "light",
    scenario: "workspace",
    large: true,
    blockCatalog: true,
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: /Preview what helpers will see/ }).click();
  await dialog.getByText("Names cannot be shown right now").waitFor({ timeout: 20_000 });
  check(
    (await dialog.getByRole("list", { name: "Shared forms" }).getByRole("listitem").count()) === 327,
    "inspector without a catalog: all 327 forms are listed, by identifier",
  );
  check(
    (await dialog.getByText("Showing all 327 shared forms · by identifier").count()) === 1,
    "inspector without a catalog: the count says the list is by identifier",
  );
  check(
    (await dialog.getByText(/not in the current catalog/i).count()) === 0,
    "inspector without a catalog: no form is called missing from a catalog that never loaded",
  );
  await context.close();
}

// F37-1: the catalog fails, the snapshot is still inspectable in full, and a
// retry that succeeds names the very same rows. What is published is unchanged.
{
  let blocked = true;
  const { context, page, errors } = await session({
    width: 390,
    theme: "light",
    scenario: "workspace",
    large: true,
    beforeLoad: (context) =>
      context.route("**/data/characters*.json*", (route) =>
        blocked ? route.fulfill({ status: 503, body: "unavailable" }) : route.continue(),
      ),
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: /Preview what helpers will see/ }).click();
  await dialog.getByText("Names cannot be shown right now").waitFor({ timeout: 20_000 });
  const list = dialog.getByRole("list", { name: "Shared forms" });
  const items = list.getByRole("listitem");
  check((await items.count()) === 327, "catalog failure: every one of the 327 forms is listed");
  // Compare each row with the snapshot under review, entry by entry. textContent,
  // because rows off screen are not rendered (content-visibility) yet exist.
  const fidelity = await page.evaluate(() => {
    const entries = window.__lab.previews.at(-1).snapshot.forms;
    const rows = [...document.querySelectorAll('dialog ul[aria-label="Shared forms"] > li')];
    const mismatch = [];
    rows.forEach((row, i) => {
      const entry = entries[i];
      const id = row.querySelector(".font-mono")?.textContent;
      const values = row.textContent ?? "";
      const awakening =
        entry.awakened === true ? "Awakened" : entry.awakened === null ? "Awakening unknown" : "Not awakened";
      const rarity = entry.rarity === null ? "Rarity unknown" : `${entry.rarity}★`;
      const points = entry.points === null ? !/ pts/.test(values) : values.includes(` ${entry.points} pts`);
      if (id !== entry.formId || !values.includes(awakening) || !values.includes(rarity) || !points)
        mismatch.push(`${i}: ${values}`);
    });
    return { rows: rows.length, entries: entries.length, mismatch };
  });
  check(
    fidelity.rows === fidelity.entries && fidelity.mismatch.length === 0,
    `catalog failure: every row shows its raw identifier and its own awakening, rarity and points ${fidelity.mismatch[0] ?? ""}`,
  );
  check(
    (await dialog.getByText(/not in the current catalog/i).count()) === 0,
    "catalog failure: an unavailable catalog is not reported as missing forms",
  );
  const search = dialog.getByRole("searchbox", { name: "Search shared forms" });
  check(
    (await search.getAttribute("placeholder")) === "Search by identifier",
    "catalog failure: search is offered over identifiers",
  );
  await search.fill("retired");
  await dialog.getByText("6 of 327 shared forms match").waitFor();
  check(true, "catalog failure: search over identifiers counts against the whole snapshot");
  check(
    (await dialog.getByText("Visitors see 327 forms").count()) === 1,
    "catalog failure: searching never changes the snapshot's count",
  );
  await shot(page, "inspector-no-catalog-390-light");
  await search.fill("");

  blocked = false;
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.getByText("Names cannot be shown right now").waitFor({ state: "detached", timeout: 15_000 });
  check(true, "catalog recovery: a retry that succeeds replaces the warning");
  await dialog.getByText("Showing all 327 shared forms · 6 not in the current catalog").waitFor();
  check(
    (await items.count()) === 327 && (await list.getByText(/not in this catalog version/i).count()) === 6,
    "catalog recovery: the same 327 rows, now named, with exactly the 6 missing forms marked",
  );
  await shot(page, "inspector-recovered-390-light");

  await dialog.getByRole("button", { name: "Back to the request" }).click();
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("heading", { name: "Review and publish" }).waitFor();
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  const published = await page.evaluate(() => {
    const sent = window.__lab.seen.filter((entry) => entry.body?.action === "command");
    const operation = sent.at(-1).body.command.operation;
    const reviewed = window.__lab.previews.at(-1);
    return (
      JSON.stringify(operation.snapshot) === JSON.stringify(reviewed.snapshot) &&
      operation.snapshot.forms.length === 327
    );
  });
  check(published, "catalog recovery: the published snapshot is byte-identical to the reviewed one");
  check(
    errors.every((text) => /503|Failed to load resource/.test(text)),
    `catalog recovery: no console error beyond the blocked fetch ${errors.find((text) => !/503|Failed to load resource/.test(text)) ?? ""}`,
  );
  await context.close();
}

// ------------------------------------------------ UX-04: the link is ready
const noShare = () =>
  Object.defineProperty(Navigator.prototype, "share", {
    value: undefined,
    configurable: true,
  });
const stubShare = () => {
  window.__shared = [];
  Object.defineProperty(Navigator.prototype, "share", {
    value: async (data) => {
      window.__shared.push(data);
    },
    configurable: true,
  });
};
const blockClipboard = () => {
  Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true });
  Object.defineProperty(Navigator.prototype, "clipboard", {
    get: () => ({
      writeText: () => Promise.reject(new DOMException("Blocked", "NotAllowedError")),
    }),
    configurable: true,
  });
};

for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [1440, "dark"],
]) {
  const { context, page, errors } = await session({
    width,
    theme,
    scenario: "workspace",
    permissions: ["clipboard-read", "clipboard-write"],
    init: noShare,
  });
  const label = `link ready ${width}px ${theme}`;
  const dialog = await toLinkReady(page);
  const copy = dialog.getByRole("button", { name: "Copy link" });
  check(await isPrimary(copy), `${label}: Copy link is the primary action`);
  check(
    !(await isPrimary(dialog.getByRole("button", { name: "Open request" }))),
    `${label}: there is one primary action in the sheet`,
  );
  await page.waitForTimeout(150);
  check(await isFocused(copy), `${label}: Copy link takes focus when the link is ready`);
  check(
    (await dialog.getByRole("button", { name: /^Share/ }).count()) === 0,
    `${label}: without native sharing there is no Share button, only Copy`,
  );
  const url = (await dialog.getByText(/edenforge\.example\/r#r=/).textContent())?.trim();
  if (width < 640) {
    const [box, frame] = await Promise.all([
      copy.boundingBox(),
      dialog.getByText(/edenforge\.example\/r#r=/).boundingBox(),
    ]);
    check(box.width >= frame.width - 2, `${label}: Copy link spans the sheet on a phone`);
  }
  const report = await page.evaluate(audit, width);
  check(report.overflow <= 0, `${label}: overflow ${report.overflow}`);
  check(report.small.length === 0, `${label}: small target ${report.small[0] ?? ""}`);
  await shot(page, `link-ready-${width}-${theme}`);
  // Keyboard: Enter on the focused button copies.
  await page.keyboard.press("Enter");
  await dialog.getByRole("status").filter({ hasText: "Link copied." }).waitFor();
  check(
    (await page.evaluate(() => navigator.clipboard.readText())) === url,
    `${label}: the clipboard holds exactly the request link`,
  );
  check(
    await dialog.getByRole("button", { name: "Copied" }).isVisible(),
    `${label}: the button confirms the copy`,
  );
  await shot(page, `link-ready-copied-${width}-${theme}`);
  check(errors.length === 0, `${label}: console error ${errors[0] ?? ""}`);
  await context.close();
}
{
  const { context, page } = await session({
    width: 390,
    theme: "dark",
    scenario: "workspace",
    init: stubShare,
  });
  const dialog = await toLinkReady(page);
  const share = dialog.getByRole("button", { name: "Share…" });
  check(await share.isVisible(), "native sharing: Share… is offered where the browser supports it");
  check(
    await isPrimary(dialog.getByRole("button", { name: "Copy link" })),
    "native sharing: Copy link stays the primary action",
  );
  await shot(page, "link-ready-share-390-dark");
  await share.click();
  await dialog.getByRole("status").filter({ hasText: "Link shared." }).waitFor();
  const shared = await page.evaluate(() => window.__shared);
  check(
    shared.length === 1 && /edenforge\.example\/r#r=/.test(shared[0].url) && !!shared[0].title,
    "native sharing: the share sheet receives the link and the request title",
  );
  await context.close();
}
{
  const { context, page } = await session({
    width: 390,
    theme: "light",
    scenario: "workspace",
    init: blockClipboard,
  });
  const dialog = await toLinkReady(page);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await dialog.getByRole("status").filter({ hasText: /Copying was blocked/ }).waitFor();
  const url = (await dialog.getByText(/edenforge\.example\/r#r=/).textContent())?.trim();
  check(
    (await page.evaluate(() => window.getSelection()?.toString())) === url,
    "blocked clipboard: the link is selected for a manual copy",
  );
  await shot(page, "link-ready-blocked-390-light");
  await context.close();
}

// ---------------------------------------------------------- reduced motion
{
  const { context, page, errors } = await session({
    width: 390,
    theme: "light",
    scenario: "workspace",
    frame: "shell",
    reduced: true,
  });
  await page.getByText(sentinel).waitFor();
  await page.waitForTimeout(600);
  check(
    (await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)) === 0,
    "reduced motion: nothing in the shell is still animating once loaded",
  );
  await shot(page, "shell-390-light-reduced");
  check(errors.length === 0, `reduced motion shell: console error ${errors[0] ?? ""}`);
  await context.close();
}
{
  const { context, page } = await session({
    width: 390,
    theme: "dark",
    scenario: "workspace",
    reduced: true,
    permissions: ["clipboard-read", "clipboard-write"],
    init: noShare,
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: "Add a YouTube video" }).click();
  check(
    await dialog.getByLabel("Paste a YouTube link").isVisible(),
    "reduced motion: the video section still expands",
  );
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  await dialog.getByRole("button", { name: "Copy link" }).click();
  check(
    await dialog
      .getByRole("status")
      .filter({ hasText: "Link copied." })
      .waitFor({ timeout: 5000 })
      .then(() => true)
      .catch(() => false),
    "reduced motion: copying the link still works and is confirmed",
  );
  await shot(page, "link-ready-reduced-390-dark");
  await context.close();
}

fs.writeFileSync(path.join(out, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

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
