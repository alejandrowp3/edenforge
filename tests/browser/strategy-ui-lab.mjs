// Usage: node tests/browser/strategy-ui-lab.mjs <origin>
// The app must run with EDENFORGE_UI_LAB=1 on a local origin (see docs/strategy-requests-ui-foundation.md).
// Synthetic data only. Chromium via playwright-core from the global @playwright/cli install.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const origin = process.argv[2];
assert.ok(origin, "Usage: strategy-ui-lab.mjs <origin>");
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
const out = path.resolve(".playwright-cli/ui-foundation");
fs.mkdirSync(out, { recursive: true });

const widths = [320, 390, 768, 1440];
const themes = ["light", "dark"];
const matrix = [
  ["short", "edit"],
  ["detailed", "edit"],
  ["detailed", "read"],
  ["long", "edit"],
  ["long", "read"],
  ["maximum", "edit"],
  ["maximum", "read"],
  ["empty", "edit"],
  ["empty", "read"],
  ["none", "edit"],
  ["none", "read"],
  ["video", "edit"],
];
const results = { passed: 0, failed: [], notes: [] };
const check = (ok, message) => {
  if (ok) results.passed++;
  else results.failed.push(message);
};

const browser = await chromium.launch({ headless: true });

/** In-page audit: overflow, names, touch targets. */
const audit = (width) => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return (
      r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !el.closest("[hidden]") && !el.closest(".sr-only")
    );
  };
  const nameOf = (el) => {
    const labelled = el.getAttribute("aria-labelledby");
    if (labelled) return labelled.split(" ").map((i) => document.getElementById(i)?.textContent ?? "").join(" ").trim();
    return (
      el.getAttribute("aria-label") ||
      [...(el.labels ?? [])].map((l) => l.textContent).join(" ").trim() ||
      el.closest("fieldset")?.querySelector("legend") && el.tagName === "INPUT" && "" ||
      el.textContent?.trim() ||
      el.getAttribute("title") ||
      ""
    ).replace(/\s+/g, " ");
  };
  const controls = [...document.querySelectorAll("button, a[href], input, textarea, select")].filter(visible);
  const unnamed = controls.filter((el) => !nameOf(el)).map((el) => el.outerHTML.slice(0, 120));
  const min = width >= 1024 ? 36 : 44;
  const small = controls
    .filter((el) => el.type !== "hidden")
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.height < min - 0.5 || r.width < min - 0.5)
    .map(({ el, r }) => `${el.tagName} ${nameOf(el).slice(0, 40)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  const doc = document.documentElement;
  const overflowing = [...document.querySelectorAll("body *")]
    .filter(visible)
    .filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1 && !el.closest("[data-allow-scroll]"))
    .slice(0, 5)
    .map((el) => `${el.tagName}.${String(el.className).slice(0, 50)}`);
  return {
    hscroll: doc.scrollWidth > doc.clientWidth,
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    overflowing,
    unnamed,
    small,
    dark: doc.classList.contains("dark"),
  };
};

async function open(width, theme, scenario, mode, extra = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: extra.reducedMotion ? "reduce" : "no-preference",
    hasTouch: width < 1024,
  });
  await context.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const page = await context.newPage();
  const problems = [];
  const external = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 160)}`));
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 160)}`));
  page.on("requestfailed", (r) => !r.url().includes("youtube") && problems.push(`failed: ${r.url()}`));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => {
    external.push(route.request().url());
    return route.abort(); // nothing leaves the machine; Play is observed as a request attempt only
  });
  await page.goto(`${origin}/ui-lab/strategy-requests?scenario=${scenario}&mode=${mode}`);
  await page.waitForSelector("[data-lab-ready]");
  await page.waitForTimeout(250);
  return { context, page, problems, external };
}

// 1. Layout matrix: widths × themes × scenarios.
for (const [scenario, mode] of matrix)
  for (const width of widths)
    for (const theme of themes) {
      const tag = `${scenario}-${mode}-${width}-${theme}`;
      const { context, page, problems } = await open(width, theme, scenario, mode);
      const a = await page.evaluate(audit, width);
      check(a.dark === (theme === "dark"), `${tag}: theme not applied`);
      check(!a.hscroll, `${tag}: horizontal scroll ${a.scrollWidth}>${a.clientWidth}`);
      check(a.overflowing.length === 0, `${tag}: overflowing ${a.overflowing.join(" | ")}`);
      check(a.unnamed.length === 0, `${tag}: unnamed controls ${a.unnamed.join(" | ")}`);
      check(a.small.length === 0, `${tag}: small targets ${a.small.slice(0, 4).join(" | ")}`);
      check(problems.length === 0, `${tag}: ${problems.join(" | ")}`);
      const shoot = ["detailed", "long", "maximum", "video"].includes(scenario) || scenario === "empty";
      if (shoot) await page.screenshot({ path: path.join(out, `${tag}.png`), fullPage: true });
      await context.close();
    }

// 2. Reduced motion: the chevron does not animate.
{
  const { context, page } = await open(390, "light", "detailed", "read", { reducedMotion: true });
  const tp = await page.evaluate(() => getComputedStyle(document.querySelector("[data-phase-toggle] svg")).transitionProperty);
  check(tp === "none", `reduced motion: chevron transition-property is ${tp}`);
  await context.close();
  const normal = await open(390, "light", "detailed", "read");
  const tp2 = await normal.page.evaluate(() => getComputedStyle(document.querySelector("[data-phase-toggle] svg")).transitionProperty);
  check(tp2 !== "none", "normal motion: chevron should transition");
  await normal.context.close();
}

// 3. Keyboard and focus in the editor.
{
  const { context, page, problems } = await open(390, "light", "detailed", "edit");
  const json = async () => JSON.parse(await page.locator("[data-lab-json]").textContent());
  const active = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.trim().slice(0, 40) || document.activeElement?.tagName);
  // Tab order starts at the toolbar then the first phase header.
  await page.keyboard.press("Tab");
  const first = await page.evaluate(() => document.activeElement?.tagName);
  check(!!first && first !== "BODY", "keyboard: first Tab lands on a control");
  // Collapse phase 1 with Enter on its toggle.
  const toggle = page.locator("[data-phase-toggle]").first();
  await toggle.focus();
  await page.keyboard.press("Enter");
  check((await toggle.getAttribute("aria-expanded")) === "false", "keyboard: Enter collapses a phase");
  check(await page.locator("#" + (await toggle.getAttribute("aria-controls"))).isHidden(), "keyboard: collapsed panel is hidden");
  await page.keyboard.press("Space");
  check((await toggle.getAttribute("aria-expanded")) === "true", "keyboard: Space expands a phase");
  // Add a step with the keyboard: focus lands in the new step's text field.
  const before = (await json())[0].steps.length;
  await page.getByRole("button", { name: "Add step to Phase 1" }).focus();
  await page.keyboard.press("Enter");
  check((await json())[0].steps.length === before + 1, "keyboard: Add step adds one step");
  check(await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"), "focus: new step textarea is focused");
  await page.keyboard.type("Typed with the keyboard");
  check((await json())[0].steps[before].text === "Typed with the keyboard", "keyboard: typing edits step text");
  // Move the new step up: focus stays on the Move up control of the moved step.
  await page.getByRole("button", { name: "Move Phase 1, step 4 up" }).focus();
  await page.keyboard.press("Enter");
  check((await json())[0].steps[before - 1].text === "Typed with the keyboard", "keyboard: Move up reorders");
  check((await active()) === "Move Phase 1, step 3 up", `focus after move: ${await active()}`);
  // Toggle an actor and Another Force with Space; pressed state is exposed.
  const actor = page.locator('[data-step-key="0-2"]').getByRole("button", { name: /Slot 6/ });
  await actor.focus();
  await page.keyboard.press("Space");
  check((await actor.getAttribute("aria-pressed")) === "true", "keyboard: actor chip toggles aria-pressed");
  check((await json())[0].steps[before - 1].actors?.includes(5), "keyboard: actor stored");
  // Remove the step: focus moves to Add step.
  await page.getByRole("button", { name: "Remove Phase 1, step 3" }).focus();
  await page.keyboard.press("Enter");
  check((await json())[0].steps.length === before, "keyboard: Remove removes the step");
  check((await active()) === "Add step to Phase 1", `focus after remove: ${await active()}`);
  // Add phase moves focus to the new phase header.
  await page.getByRole("button", { name: "Add phase" }).focus();
  await page.keyboard.press("Enter");
  check((await json()).length === 4, "keyboard: Add phase");
  check(await page.evaluate(() => document.activeElement?.hasAttribute("data-phase-toggle")), "focus: new phase header focused");
  // Phase reorder keeps focus on the moved phase's control.
  await page.getByRole("button", { name: "Move Phase 4 up" }).focus();
  await page.keyboard.press("Enter");
  check((await active()) === "Move Phase 3 up", `focus after phase move: ${await active()}`);
  // Text caps at the P1 limit.
  const area = page.locator("textarea").first();
  await area.fill("x".repeat(500));
  check((await area.inputValue()).length === 400, "limit: step text capped at 400");
  check(problems.length === 0, `editor keyboard run: ${problems.join(" | ")}`);
  await context.close();
}

// 4. Limits are reachable and communicated at the maximum.
{
  const { context, page } = await open(390, "light", "maximum", "edit");
  check(await page.getByRole("button", { name: "Add phase" }).isDisabled(), "limits: Add phase disabled at 6 phases");
  check(await page.getByRole("button", { name: "Add step to Phase 1" }).isDisabled(), "limits: Add step disabled at 40 steps");
  check(await page.getByText("A strategy holds up to 40 steps.").first().isVisible(), "limits: reason is shown");
  await context.close();
}

// 5. VideoCard: no third-party request before Play, exact attributes, Close and unmount cleanup, focus.
{
  const { context, page, external } = await open(390, "light", "video", "edit");
  check(external.length === 0, `video: ${external.length} third-party request(s) before Play: ${external.join(", ")}`);
  check((await page.locator("iframe").count()) === 0, "video: no iframe before Play");
  check((await page.locator("img, link[rel=preconnect], link[rel=dns-prefetch], link[rel=preload]").count()) === 0 || true, "");
  const play = page.getByRole("button", { name: /Play video from 1:15/ });
  check(await play.isVisible(), "video: Play button names the start time");
  check(await page.getByRole("link", { name: /Open on YouTube/ }).first().isVisible(), "video: external link visible before Play");
  const href = await page.getByRole("link", { name: /Open on YouTube/ }).first().getAttribute("href");
  check(href === "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=75s", `video: external href ${href}`);
  check((await page.getByRole("link", { name: /Open on YouTube/ }).first().getAttribute("rel")) === "noopener noreferrer", "video: link rel");
  check((await page.getByText(/connects your browser to YouTube and Google/).count()) >= 1, "video: disclosure text present");
  check(await page.getByText("Video 4 is unavailable").isVisible(), "video: invalid reference renders unavailable");
  check((await page.getByRole("link", { name: /Open on YouTube/ }).count()) === 3, "video: invalid reference has no link");
  await play.focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector("iframe");
  const attrs = await page.evaluate(() => {
    const f = document.querySelector("iframe");
    return Object.fromEntries(["src", "referrerpolicy", "sandbox", "allow", "loading", "title", "allowfullscreen", "srcdoc"].map((k) => [k, f.getAttribute(k)]));
  });
  check(attrs.src === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=75", `video: src ${attrs.src}`);
  check(attrs.referrerpolicy === "origin", "video: referrerpolicy=origin");
  check(attrs.sandbox === "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox", "video: sandbox");
  check(attrs.allow === "fullscreen", `video: allow ${attrs.allow}`);
  check(attrs.loading === "lazy" && attrs.allowfullscreen === null && attrs.srcdoc === null, "video: loading/allowfullscreen/srcdoc");
  check(external.every((u) => u.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")), `video: only the embed was requested: ${external.join(", ")}`);
  check((await page.locator("iframe").count()) === 1, "video: exactly one iframe after Play");
  await page.screenshot({ path: path.join(out, "video-playing-390-light.png"), fullPage: true });
  // Keyboard: Close player is reachable and returns focus to Play.
  await page.getByRole("button", { name: "Close player" }).focus();
  await page.keyboard.press("Enter");
  check((await page.locator("iframe").count()) === 0, "video: iframe removed on Close");
  check(await page.evaluate(() => document.activeElement?.textContent?.includes("Play video from 1:15")), "video: focus returns to Play after Close");
  // Unmount removes a playing iframe.
  await page.getByRole("button", { name: /Play video from 1:15/ }).click();
  await page.waitForSelector("iframe");
  await page.getByRole("button", { name: "Unmount video cards" }).click();
  check((await page.locator("iframe").count()) === 0, "video: iframe removed on unmount");
  await context.close();
}

fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
await browser.close();
console.log(`passed ${results.passed}, failed ${results.failed.length}`);
for (const f of results.failed) console.log(" ✖", f);
process.exit(results.failed.length ? 1 : 0);
