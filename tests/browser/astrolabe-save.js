// Run with playwright-cli on a local development build with the account UI enabled.
// The test uses fresh storage and intercepts all API requests before navigation.
async (parent) => {
  const { origin, hostname } = new URL(parent.url());
  if (!["localhost", "127.0.0.1"].includes(hostname))
    throw Error("Localhost only");
  const assert = (ok, reason) => {
    if (!ok) throw Error(reason);
  };
  const results = [];
  for (const cloud of [true, false]) {
    const context = await parent
      .context()
      .browser()
      .newContext({
        reducedMotion: "reduce",
        viewport: { width: 390, height: 844 },
      });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const collection = {
      forms: { flammelapis: { owned: true, rarity: 4, stellar: true } },
      points: { flammelapis: 42 },
    };
    const account = {
      id: "test-only",
      name: "Test",
      email: "test@example.invalid",
      expiresAt: "2032-12-01T00:00:00Z",
    };
    const posts = [];
    let revision = 7,
      release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    try {
      await page.route("**/*", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/api/auth/session")
          return route.fulfill({
            json: { cloud, account: cloud ? account : null },
          });
        if (url.pathname === "/api/collection") {
          if (request.method() === "POST") {
            posts.push(request.postDataJSON());
            if (posts.length === 1) {
              await gate;
              collection.points.flammelapis = 173;
            } else {
              collection.forms.flammelapis.rarity = 3;
              return route.fulfill({
                status: 409,
                json: { revision: ++revision, collection },
              });
            }
            revision++;
          }
          return route.fulfill({ json: { revision, collection } });
        }
        if (url.pathname === "/api/strategy-requests")
          return route.fulfill({ json: { requests: [] } });
        if (url.pathname.startsWith("/api/")) return route.abort();
        if (url.pathname === "/data/characters.v1.json") {
          const json = await (await route.fetch()).json();
          for (const f of json.forms) delete f.portrait;
          return route.fulfill({ json });
        }
        return route.continue();
      });
      if (!cloud)
        await page.addInitScript(
          (data) =>
            localStorage.setItem(
              "edenforge-collection",
              JSON.stringify({ state: { collection: data }, version: 1 }),
            ),
          collection,
        );
      await page.goto(origin, { timeout: 60000 });
      const button = (target, name) =>
        target
          .getByRole("button", { name, exact: typeof name === "string" })
          .first();
      const detail = page.getByRole("region", { name: "Flammelapis, details" }),
        dialog = page.getByRole("dialog");
      const click = (name) => button(dialog, name).click();
      const open = async (name) => {
        await button(detail, name).click();
        await dialog.waitFor();
      };
      const closed = () => dialog.waitFor({ state: "hidden" });
      const read = () =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("edenforge-collection")).state
              .collection,
        );
      await page.getByRole("searchbox").first().fill("Flammelapis");
      await button(page, "Details for Flammelapis · Normal Style").click();
      await open(/Edit Light points/);
      const score = dialog.locator('input[name="points"]');
      await score.fill("173");
      if (cloud) {
        await context.setOffline(true);
        await click("Save points");
        await dialog
          .getByRole("alert")
          .filter({ hasText: /offline/i })
          .waitFor();
        assert(
          (await score.inputValue()) === "173" && !posts.length,
          "Lost draft or sent offline",
        );
        await context.setOffline(false);
      }
      await Promise.all([
        cloud &&
          page.waitForRequest(
            (request) =>
              request.url() === origin + "/api/collection" &&
              request.method() === "POST",
          ),
        click("Save points"),
      ]);
      await closed();
      if (cloud) {
        await page
          .getByText("Saving changes to cloud…", { exact: true })
          .waitFor();
        assert(
          posts.length === 1 &&
            posts[0].operation.patch.points.flammelapis === 173,
          "Retry must send one edit",
        );
        assert(
          !(await page.getByText("Points updated.", { exact: true }).count()),
          "Early success",
        );
        release();
        await page.getByText("Points updated.", { exact: true }).waitFor();
        await context.setOffline(true);
        await open(/Stellar Awakening/);
        await click("Unrecorded");
        await dialog
          .getByRole("alert")
          .filter({ hasText: "Unrecorded" })
          .waitFor();
        await page.keyboard.press("Escape");
        await closed();
        await open(/Edit rarity/);
        await click("5 stars");
        await dialog
          .getByRole("alert")
          .filter({ hasText: "5 stars" })
          .waitFor();
        assert(posts.length === 1, "Rejected edits were sent");
        await context.setOffline(false);
        await click("5 stars");
        await closed();
        await button(detail, "Edit rarity · 3 stars").waitFor();
        await page.getByText(/Cloud save not confirmed/).waitFor();
        assert(
          posts.length === 2 &&
            posts[1].revision === 8 &&
            posts[1].operation.patch.forms.flammelapis.rarity === 5,
          "Unexpected write after conflict",
        );
        results.push(
          "Cloud: rejected points, Stellar and rarity retained, one point retry, delayed confirmation and 409 rollback",
        );
      } else {
        assert((await read()).points.flammelapis === 173, "Guest points");
        await open(/Stellar Awakening/);
        await click("Not awakened");
        await closed();
        assert(
          (await read()).forms.flammelapis.stellar === false,
          "Lost explicit false",
        );
        await open(/Stellar Awakening/);
        assert(
          !(await button(dialog, "Awakened").count()),
          "New unverified awakening permitted",
        );
        await click("Unrecorded");
        await closed();
        assert(
          !("stellar" in (await read()).forms.flammelapis) && !posts.length,
          "Guest clear failed",
        );
        results.push(
          "Guest: points and legacy Stellar true → false → absent, no cloud writes",
        );
      }
    } finally {
      release();
      await context.close();
    }
  }
  return results;
}
