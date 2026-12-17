// Usage: node tests/browser/run-requester-lab.mjs <port> tests/browser/requester-capture.mjs <label>
//
// MOCKED UI EVIDENCE, comparison set. Takes the same screens in the same states into .playwright-cli/<label>/, with
// the measurements the UX refinements are judged by, so a run on the code before the change and a run after it
// produce matching before/after pairs. It asserts nothing; tests/browser/requester-lab.mjs holds the checks.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const [origin, label] = process.argv.slice(2);
assert.ok(origin && label, "Usage: requester-capture.mjs <origin> <label>");
assert.match(label, /^[a-z0-9-]+$/, "label");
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
const out = path.resolve(".playwright-cli", label);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ headless: true });
const metrics = {};

async function open({ width, height = 900, theme, query }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
  });
  const page = await context.newPage();
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem("theme", value);
    } catch {
      /* private mode */
    }
  }, theme);
  await page.goto(`${origin}/ui-lab/requester?${query}`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("heading", { name: "Requests", level: 1 }).waitFor();
  await page.getByText("The Crimson Sentinel, phase two").first().waitFor();
  return { context, page };
}

const settle = (page) =>
  page
    .waitForFunction(
      () => {
        const el = document.querySelector("dialog > div > div");
        if (!el) return true;
        const style = getComputedStyle(el);
        return (
          Number.parseFloat(style.opacity) > 0.99 &&
          ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(style.transform)
        );
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
const shot = async (page, name, fullPage = false) => {
  await settle(page);
  // Let lazy portraits that are in view decode, so pairs compare like for like.
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage });
};
const body = (page) => page.locator("dialog .overflow-y-auto").first();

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

// ------------------------------------------------------- application shell
for (const width of [320, 390, 768, 1280, 1440])
  for (const theme of ["light", "dark"]) {
    const { context, page } = await open({
      width,
      theme,
      query: "scenario=workspace&frame=shell",
    });
    await shot(page, `shell-${width}-${theme}`);
    await context.close();
  }

// ------------------------------------------------------------ request cards
for (const width of [320, 390, 768, 1440])
  for (const theme of ["light", "dark"]) {
    const { context, page } = await open({
      width,
      theme,
      query: "scenario=workspace",
    });
    if (theme === "light")
      metrics[`cards-${width}`] = await page.evaluate(() =>
        [...document.querySelectorAll("main li > button, li > button")]
          .filter((el) => el.closest("section"))
          .map((el) => {
            const card = el.getBoundingClientRect();
            // The card before UX-01 had no marker; its title was the first nested span.
            const title =
              el.querySelector("[data-card-title]") ??
              el.querySelector("span span");
            const titleBox = title?.getBoundingClientRect();
            return {
              title: (title?.textContent ?? "").slice(0, 32),
              height: Math.round(card.height),
              titleShare: titleBox
                ? Math.round((titleBox.width / card.width) * 100)
                : null,
              closedWords: (el.textContent?.match(/Closed/g) ?? []).length,
            };
          }),
      );
    await shot(page, `cards-${width}-${theme}`, true);
    await context.close();
  }

// ------------------------------------------------------------ creation form
for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
]) {
  const { context, page } = await open({
    width,
    theme,
    query: "scenario=workspace",
  });
  await startRequest(page);
  metrics[`form-${width}-${theme}`] = await body(page).evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  await shot(page, `form-${width}-${theme}`);
  await context.close();
  // The whole form in one frame, for a side-by-side of its length.
  if (theme === "light") {
    const tall = await open({
      width,
      height: 2400,
      theme,
      query: "scenario=workspace",
    });
    await startRequest(tall.page);
    await shot(tall.page, `form-whole-${width}-${theme}`);
    await tall.context.close();
  }
}

// ------------------------------------------ inspection of a realistic snapshot
for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
]) {
  const { context, page } = await open({
    width,
    theme,
    query: "scenario=workspace&forms=large",
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: /Preview what helpers will see/ }).click();
  await dialog.getByText(/Visitors see \d+ forms/).waitFor();
  await page.waitForTimeout(400);
  metrics[`inspector-${width}-${theme}`] = await body(page).evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    listed: el.querySelectorAll("li").length,
    heading: el.querySelector("strong")?.textContent ?? "",
  }));
  await shot(page, `inspector-large-${width}-${theme}`);
  await context.close();
}

// ------------------------------------------------------------- link ready
for (const [width, theme] of [
  [320, "light"],
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
]) {
  const { context, page } = await open({
    width,
    theme,
    query: "scenario=workspace",
  });
  const dialog = await startRequest(page);
  await dialog.getByRole("button", { name: "Review before publishing" }).click();
  await dialog.getByRole("button", { name: "Confirm and publish" }).click();
  await dialog.getByRole("heading", { name: "Link ready" }).waitFor();
  await shot(page, `link-ready-${width}-${theme}`);
  await context.close();
}

await browser.close();
fs.writeFileSync(
  path.join(out, "metrics.json"),
  `${JSON.stringify(metrics, null, 2)}\n`,
);
console.log(`\nRequester capture "${label}" (MOCKED UI EVIDENCE)`);
console.log(`screenshots and metrics: ${out}`);
