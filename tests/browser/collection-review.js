// playwright-cli -s=cer1 run-code --filename=tests/browser/collection-review.js
async (parent) => {
  const { origin, hostname } = new URL(parent.url());
  if (!["127.0.0.1", "localhost"].includes(hostname))
    throw Error("Localhost only");
  const assert = (ok, reason) => {
    if (!ok) throw Error(reason);
  };
  const results = [];
  const collection = {
    forms: {
      akane: { owned: true, stellar: true },
      aldo: { owned: true, stellar: false },
      amy: { owned: true },
    },
    points: { akane: 0, aldo: 87 },
  };
  const run = async (mode) => {
    const context = await parent
      .context()
      .browser()
      .newContext({
        reducedMotion: "reduce",
        viewport: { width: 1440, height: 900 },
      });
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
      page.setDefaultTimeout(10000);
      await page.route("**/*", async (r) => {
        const url = new URL(r.request().url());
        if (url.origin !== origin) return r.abort();
        if (url.pathname === "/api/auth/session")
          return r.fulfill({ json: { account: null } });
        if (url.pathname === "/api/shares/resolve" && mode === "hidden")
          return r.fulfill({
            json: {
              version: 1,
              collection,
              privacy: { stellar: false, points: false, rarity: false },
            },
          });
        if (url.pathname.startsWith("/api/")) return r.abort();
        if (url.pathname === "/data/characters.v1.json") {
          const json = await (await r.fetch()).json();
          for (const f of json.forms) delete f.portrait;
          return r.fulfill({ json });
        }
        return r.continue();
      });
      let path = "/";
      if (mode === "legacy") {
        // Real v1 fragment with explicit false, an omitted field and zero points.
        path += await page.evaluate(async (collection) => {
          const body = new Blob([JSON.stringify({ version: 1, collection })])
            .stream()
            .pipeThrough(new CompressionStream("gzip"));
          const bytes = new Uint8Array(await new Response(body).arrayBuffer());
          return (
            "#collection=1." +
            btoa(String.fromCharCode(...bytes))
              .replaceAll("+", "-")
              .replaceAll("/", "_")
              .replace(/=+$/, "")
          );
        }, collection);
      } else if (mode === "hidden") path = "/s#s=" + "a".repeat(32);
      else
        await page.addInitScript(() =>
          localStorage.setItem(
            "edenforge-collection",
            JSON.stringify({
              version: 1,
              state: {
                collection: {
                  forms: {
                    akane: { owned: true, rarity: 4 },
                    aisha: { owned: true, stellar: true },
                  },
                  points: { akane: 0 },
                },
              },
            }),
          ),
        );
      await page.goto(origin + path);
      const button = (name) => page.getByRole("button", { name, exact: true });
      const codex = () =>
        page.getByRole("radio", { name: "Codex", exact: true }).click();
      const row = (id) =>
        page
          .locator(".ef-entry")
          .filter({ has: page.locator('[data-details-id="' + id + '"]') });
      const tile = (id) => page.locator('[data-tile="' + id + '"]');
      await tile("akane").waitFor();
      if (mode !== "guest") {
        const present = mode === "legacy";
        const verify = async (find) => {
          for (const [id, name] of [
            ["akane", "Stellar Awakened"],
            ["aldo", "Not awakened"],
            ["amy", null],
          ]) {
            const marker = find(id).getByRole("img", {
              name: /^(Stellar Awakened|Not awakened)$/,
            });
            assert(
              (await marker.count()) === (present && name ? 1 : 0),
              mode + " Stellar " + id,
            );
            if (present && name)
              assert(
                (await marker.getAttribute("aria-label")) === name,
                "wrong state " + id,
              );
          }
          assert(
            !(await page
              .locator("button[aria-label^='Stellar Awakening for']")
              .count()),
            "editable shared snapshot",
          );
        };
        await verify(tile);
        assert(
          (await tile("akane").getAttribute("data-foil")) ===
            (present ? "true" : null),
          "foil visibility",
        );
        await codex();
        await row("akane").waitFor();
        await verify(row);
        for (const [id, value] of [
          ["akane", "0"],
          ["aldo", "87"],
          ["amy", "—"],
        ]) {
          const text = await row(id).locator('[title="light"]').innerText();
          assert(
            text.trim() === (present ? value : "—"),
            mode + " points " + id,
          );
        }
        results.push(mode + " Grid and Codex passed");
        return;
      }
      // The name goes on with the recorded points.
      const detail = page.getByRole("button", {
        name: /^Details for Akane · Normal Style/,
      });
      async function roundtrip(trigger, step = false) {
        await trigger.focus();
        await page.keyboard.press("Enter");
        const region = page.getByRole("region", { name: "Akane, details" });
        await region.waitFor();
        if (step) {
          await page.keyboard.press("ArrowRight");
          await region
            .locator(".styles [aria-current=true]")
            .and(region.getByRole("button", { name: /Another Style/ }))
            .waitFor();
        }
        await page.keyboard.press("Escape");
        await region.waitFor({ state: "hidden" });
        await page.waitForFunction(
          () =>
            document.activeElement?.tagName === "BUTTON" &&
            !document.activeElement.closest("[inert]"),
        );
        assert(
          await trigger.evaluate((el) => el === document.activeElement),
          "focus: " + (await trigger.getAttribute("aria-label")),
        );
      }
      await roundtrip(detail);
      await codex();
      await row("akane").waitFor();
      await roundtrip(detail);
      await button("Select Akane · Normal Style").click();
      await roundtrip(button("Details ›"), true);
      const star = button("Stellar Awakening for Akane · Normal Style");
      const read = () =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("edenforge-collection")).state
              .collection,
        );
      await star.press("Enter");
      const after = await read();
      assert(
        after.forms.akane.stellar &&
          after.forms.akane.rarity === 5 &&
          after.points.akane === 0,
        "Codex awakening",
      );
      await button("Undo").click();
      const restored = await read();
      assert(
        restored.forms.akane.rarity === 4 &&
          restored.forms.akane.stellar === undefined,
        "Codex Undo",
      );
      const historical = row("aisha").getByRole("button", {
        name: /Stellar Awakening/,
      });
      assert(
        (await historical.getAttribute("aria-pressed")) === "true",
        "historical indication",
      );
      await historical.click();
      assert(
        !(await historical.count()) &&
          !(await row("akane-as")
            .getByRole("button", { name: /Stellar Awakening/ })
            .count()),
        "eligibility",
      );
      await page.setViewportSize({ width: 390, height: 844 });
      await roundtrip(button("Inspect Akane · Normal Style"));
      results.push(
        "Grid, chevron, plate and mobile focus passed. Codex awakening, Undo and historical clear passed",
      );
    } finally {
      await context.close();
    }
  };
  for (const mode of ["legacy", "hidden", "guest"]) await run(mode);
  return results;
}
