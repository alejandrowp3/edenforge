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

async function session({ width, theme, scenario, reduced = false }) {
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
  await page.goto(`${origin}/ui-lab/requester?scenario=${scenario}`, {
    waitUntil: "domcontentloaded",
  });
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
