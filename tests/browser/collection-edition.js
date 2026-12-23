// playwright-cli -s=ce run-code --filename=tests/browser/collection-edition.js
async (parent) => {
  const { origin, hostname } = new URL(parent.url());
  if (!["localhost", "127.0.0.1"].includes(hostname))
    throw Error("Localhost only");
  const context = await parent
    .context()
    .browser()
    .newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    // The Collection opens in the Codex; these steps start from a saved Grid view.
    await page.addInitScript(() => {
      if (!localStorage.getItem("edenforge-view"))
        localStorage.setItem(
          "edenforge-view",
          JSON.stringify({
            state: { view: "grid", density: "compact" },
            version: 1,
          }),
        );
    });
    await page.route("**/*", (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== origin) return r.abort();
      if (url.pathname === "/api/auth/session")
        return r.fulfill({ json: { account: null } });
      if (url.pathname.startsWith("/api/")) return r.abort();
      return r.continue();
    });
    await page.goto(origin);
    await page.getByRole("searchbox").first().waitFor();
    await page.evaluate(() =>
      localStorage.setItem(
        "edenforge-collection",
        JSON.stringify({
          version: 1,
          state: {
            collection: {
              forms: { akane: { owned: true, rarity: 4 } },
              points: { akane: 0 },
            },
          },
        }),
      ),
    );
    await page.reload();
    page.setDefaultTimeout(6000);
    const btn = (name) => page.getByRole("button", { name, exact: true }),
      radio = (name) => page.getByRole("radio", { name, exact: true }),
      search = page.getByRole("searchbox").first(),
      state = () =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("edenforge-collection")).state
              .collection,
        ),
      ok = (v, t) => {
        if (!v) throw Error(t);
      };
    const base = await state();
    const owned = btn("Ownership for Alphen · Normal Style");
    await owned.click();
    ok((await state()).forms.alphen?.owned, "not owned");
    await btn("Undo").click();
    ok(!(await state()).forms.alphen, "undo failed");
    const star = btn("Stellar Awakening for Akane · Normal Style");
    await star.click();
    const a = await state();
    ok(
      a.forms.akane.stellar &&
        a.forms.akane.rarity === 5 &&
        a.forms.akane.owned &&
        JSON.stringify(a.points) === JSON.stringify(base.points) &&
        !a.forms["akane-as"],
      "awaken",
    );
    await page.reload();
    await star.waitFor();
    ok((await state()).forms.akane.stellar, "reload");
    await btn("Filters").click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await search.fill("Blooming Blade");
    await page.waitForFunction(
      () => document.querySelectorAll(".ef-print").length === 1,
    );
    ok((await page.locator(".ef-print").count()) === 1, "alias");
    await radio("Codex").click();
    await page.locator(".ef-entry").first().waitFor();
    ok((await search.inputValue()) === "Blooming Blade", "lost search");
    await radio("Grid").click();
    await search.fill("Iphi");
    const detail = btn("Details for Iphi · Normal Style");
    await detail.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("region", { name: "Iphi, details" }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("data-details-id") === "iphi",
    );
    ok(await detail.evaluate((e) => document.activeElement === e), "focus");
    await search.fill("");
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    await btn("System").click();
    await page.locator("html.dark").waitFor();
    const first = page.locator(".ef-print").first();
    await first.hover();
    // Waits for the style to settle: right after the hover it can still be one frame behind.
    await page.waitForFunction(() => {
      const e = document.querySelector(".ef-print:hover");
      return (
        e &&
        getComputedStyle(e).translate === "none" &&
        getComputedStyle(e, "::after").content === "none"
      );
    });
    return "Guest, Undo, Stellar, reload, filter, alias, Codex, keyboard focus, System and reduced motion passed";
  } finally {
    await context.close();
  }
}
