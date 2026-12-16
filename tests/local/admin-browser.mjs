// Browser checks of the administration view against the running application. Playwright and axe come from a directory
// outside the project (A1R_BROWSER_MODULES); the workflow installs them. Screenshots hold synthetic data only.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const sizes = [
  [390, 844],
  [768, 1024],
  [1280, 900],
  [1600, 1000],
];
const out = ".playwright-cli/a1r";

export async function checkDashboard({ origin, cookie, states }) {
  const require = createRequire(`${process.env.A1R_BROWSER_MODULES}/package.json`);
  const { chromium } = require("playwright");
  const { default: AxeBuilder } = require("@axe-core/playwright");
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const problems = [];

  async function open({ width = 1280, height = 900, theme = "light", motion, signedIn = true } = {}) {
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme: theme,
      reducedMotion: motion ?? "no-preference",
      extraHTTPHeaders: signedIn ? { cookie } : {},
    });
    const page = await context.newPage();
    const outside = [];
    page.on("request", (request) => {
      if (!request.url().startsWith(origin)) outside.push(request.url());
    });
    page.on("console", (message) => {
      // A 404 document is itself reported as a failed resource.
      if (message.type() === "error" && signedIn) problems.push(message.text());
    });
    const response = await page.goto(`${origin}/admin`, { waitUntil: "networkidle" });
    assert.equal(response.status(), signedIn ? 200 : 404);
    assert.deepEqual(outside, [], "the page calls no other origin");
    return { page, context };
  }
  const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  const fits = async (page, label) =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      `${label} scrolls sideways`,
    );
  const accessible = async (page, label) => {
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    assert.deepEqual(
      violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target).join(", ")}`),
      [],
      label,
    );
  };

  try {
    for (const theme of ["light", "dark"])
      for (const [width, height] of sizes) {
        const label = `loaded-${width}-${theme}`;
        const { page, context } = await open({ width, height, theme });
        await fits(page, label);
        const sidebarList = page.locator("header").getByText("Not yet available", { exact: true });
        assert.equal(await sidebarList.isVisible(), width >= 1024, label);
        await shot(page, label);
        // Everything opened, so that hidden text is measured too.
        await page.evaluate(() => document.querySelectorAll("details").forEach((item) => (item.open = true)));
        await fits(page, `${label} expanded`);
        await accessible(page, label);
        await context.close();
      }

    // Keyboard: reading order starts at the skip link, every stop shows focus, the controls work without a mouse.
    {
      const { page, context } = await open();
      const stops = [];
      // Until focus leaves the last control; the bound only stops a trap.
      for (let step = 0; step < 40; step++) {
        await page.keyboard.press("Tab");
        const stop = await page.evaluate(() => {
          const element = document.activeElement;
          if (element === document.body) return null;
          const style = getComputedStyle(element);
          return {
            name: (element.textContent || element.getAttribute("aria-label") || "").trim(),
            visible: style.outlineStyle !== "none" || style.boxShadow !== "none",
          };
        });
        if (!stop) break;
        assert.ok(stop.visible, `no visible focus on ${stop.name}`);
        stops.push(stop.name);
      }
      assert.equal(stops[0], "Skip to the overview");
      for (const name of ["Back to EdenForge", "Overview", "Refresh", "View as table", "What these mean"])
        assert.ok(stops.includes(name), `${name} is not reachable: ${stops.join(" | ")}`);

      await page.getByRole("radio", { name: "30 days" }).focus();
      await page.keyboard.press("ArrowLeft");
      assert.ok(await page.getByRole("radio", { name: "7 days" }).isChecked());
      await page.getByText("View as table").focus();
      await page.keyboard.press("Enter");
      const table = page.getByRole("table", { name: "New registrations per UTC day" });
      await table.waitFor({ state: "visible" });
      const rows = table.locator("tbody tr");
      await rows.nth(6).waitFor({ state: "visible" });
      assert.equal(await rows.count(), 7);
      await shot(page, "loaded-1280-light-7-days-table");
      await context.close();
    }

    // Loading: only a refresh shows it, because nothing of the view exists before authority is established.
    for (const [width, motion] of [
      [390, "no-preference"],
      [1280, "reduce"],
    ]) {
      const { page, context } = await open({ width, motion });
      let release;
      const held = new Promise((done) => (release = done));
      await page.route("**/admin?*", async (route) => {
        await held;
        await route.continue();
      });
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.locator("[data-skeleton]").waitFor();
      assert.equal(await page.getByRole("status").textContent(), "Loading the overview");
      assert.equal(
        // The shared loading material: the sheen sweeps the plates and does not exist under reduced motion.
        await page
          .locator('[data-skeleton] [data-bone="plate"] > .ef-sheen')
          .first()
          .evaluate((sheen) => getComputedStyle(sheen).animationName),
        motion === "reduce" ? "none" : "ef-sheen",
      );
      await shot(page, `loading-${width}-light`);
      release();
      await page.locator("[data-skeleton]").waitFor({ state: "detached" });
      assert.equal(await page.getByRole("status").textContent(), "Overview refreshed");
      await context.close();
    }

    for (const theme of ["light", "dark"]) {
      const { page, context } = await open({ width: 390, height: 844, theme, signedIn: false });
      await shot(page, `not-found-390-${theme}`);
      await context.close();
    }

    for (const name of ["unavailable", "error", "young", "empty"])
      await states[name](async () => {
        for (const [width, theme] of [
          [390, "light"],
          [1280, "dark"],
        ]) {
          const { page, context } = await open({ width, theme });
          await fits(page, `${name}-${width}`);
          await accessible(page, `${name}-${width}-${theme}`);
          await shot(page, `${name}-${width}-${theme}`);
          await context.close();
        }
      });

    assert.deepEqual(problems, [], "browser console errors");
  } finally {
    await browser.close();
  }
}
