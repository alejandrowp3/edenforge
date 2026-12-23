// Run via the official Playwright CLI on the isolated, Auth-enabled development server.
// The two contexts use the same disposable development account. No session data is emitted.
async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (!["http://localhost:3320", "http://localhost:3327"].includes(origin))
    throw Error("Use the approved isolated development server.");
  const browser = opener.context().browser();
  const path = ".playwright-cli/workspace-dev-a.json";
  const a = await browser.newContext({
    storageState: path,
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  const same = await browser.newContext({
    storageState: path,
    viewport: { width: 1440, height: 900 },
  });
  const b = await browser.newContext({
    storageState: ".playwright-cli/workspace-dev-b.json",
  });
  const page = await a.newPage(),
    peer = await same.newPage(),
    other = await b.newPage();
  const check = (x, why) => {
    if (!x) throw Error(why);
  };
  const traffic = [],
    latencies = [],
    errors = [],
    userCommands = [];
  const endpoint = origin + "/api/teams";
  const exact = (p, role, name) => p.getByRole(role, { name, exact: true });
  const heading = (name, p = page) =>
    exact(p, "heading", name).first().waitFor();
  const button = (name, p = page) => exact(p, "button", name);
  const status = (name, p = page) =>
    p.getByRole("status").filter({ hasText: name }).first().waitFor();
  const selected = (name, p = page) => button(name, p).click();
  const reported = (phase, p = page) =>
    p.getByRole("status").filter({ hasText: phase }).first().waitFor();
  const callCount = (method) => traffic.filter((t) => t === method).length;
  const local = JSON.stringify({
    version: 1,
    library: {
      id: "synthetic-workspace-library",
      selectedId: "local-team",
      teams: [
        {
          revision: 1,
          team: {
            version: 1,
            id: "local-team",
            name: "Device-only fixture",
            strategyNotes: "Synthetic copy preview",
            slots: [
              {
                assignment: {
                  id: "historic-id",
                  formId: "historical-unlisted-form",
                },
              },
              { assignment: null },
              { assignment: null },
              { assignment: null },
              { assignment: null },
              { assignment: null },
            ],
            sidekicks: { main: null, sub: null },
          },
        },
      ],
    },
  });
  await page.addInitScript((raw) => {
    if (!localStorage.getItem("edenforge-guest-teams"))
      localStorage.setItem("edenforge-guest-teams", raw);
  }, local);
  page.on("pageerror", () => errors.push("page exception"));
  page.on("request", (r) => {
    if (r.url() === endpoint) {
      traffic.push(r.method());
      if (r.method() === "POST") userCommands.push(r.postDataJSON());
    }
  });
  page.on("response", (r) => {
    if (r.url() === endpoint && r.request().method() === "POST" && r.ok())
      latencies.push(Math.round(r.request().timing().responseStart));
  });
  async function create(name) {
    await button(
      (await button("Create a team").isVisible())
        ? "Create a team"
        : "New team",
    ).click();
    // A new team starts in the picker for its first position, under a provisional name.
    await page.getByRole("complementary", { name: "Roster" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Rename Team \d+$/ }).click();
    await page.getByLabel("Team name").fill(name);
    await button("Save name").click();
    await heading(name);
  }
  async function rename(name, p = page) {
    await button("Rename Cloud test alpha", p).click();
    await p.getByLabel("Team name").fill(name);
    await button("Save name", p).click();
  }
  async function note(value, p = page) {
    const field = p.getByLabel("Strategy notes", { exact: true });
    await field.fill(value);
    await field.press("Control+Enter");
  }
  async function placed(label) {
    const roster = page.getByRole("complementary", { name: "Roster" });
    if (await roster.count()) await page.keyboard.press("Escape");
    await page.locator("#seat-0").click();
    await roster
      .getByRole("button", { name: new RegExp("^Place " + label) })
      .first()
      .click();
    await status("Placed " + label);
  }
  async function copy() {
    await button("Copy device teams to Cloud").click();
    await page.getByRole("checkbox", { name: /Device-only fixture/ }).check();
    await page
      .getByRole("dialog")
      .getByText("Synthetic copy preview", { exact: true })
      .waitFor();
    await button("Copy selected teams").click();
  }
  let step = "direct Collection";
  try {
    await page.goto(origin + "/", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await heading("My Collection");
    check(traffic.length === 0, "Collection fetched private teams");
    await page
      .getByRole("link", { name: "Team Builder", exact: true })
      .first()
      .click();
    await button("Cloud teams").waitFor();
    check(
      (await button("Cloud teams").getAttribute("aria-pressed")) === "true",
      "Cloud was not the authenticated default",
    );
    await heading("Start your first team");
    check(
      callCount("GET") >= 1 && callCount("GET") <= 2,
      "Unexpected initial cloud reads: " + callCount("GET"),
    );
    step = "switch to local and back";
    await button("Teams on this device").click();
    await heading("Device-only fixture");
    await button("Cloud teams").click();
    await heading("Start your first team");
    check(callCount("POST") === 0, "Switching views uploaded Guest data");
    step = "create, edit, undo and Sidekick";
    await create("Cloud test alpha");
    const getsAfterCreate = callCount("GET");
    await placed("Aldo");
    await button("Undo").click();
    await status("Undone.");
    await placed("Aldo");
    await page.keyboard.press("Escape");
    await page.locator("#sidekick-main").click();
    const sk = page.getByRole("region", { name: /Sidekick editor/ });
    await sk
      .getByRole("button", { name: /^Kumos\s*Candidate/ })
      .first()
      .click();
    await status("Main Sidekick set to Kumos");
    await page.locator("#sidekick-sub").click();
    await sk
      .getByRole("button", { name: /^Kumos\s*Candidate/ })
      .first()
      .click();
    await button("Move to Sub Sidekick").click();
    await status("Moved Kumos to the Sub Sidekick");
    await page.keyboard.press("Escape");
    await note("Independent browsers can read this.");
    await status("Saved to Cloud.");
    step = "duplicate and delete";
    await create("Cloud test beta");
    await button("Duplicate Cloud test beta").click();
    await heading("Cloud test beta copy");
    await button("Delete Cloud test beta copy").click();
    await button("Delete team").click();
    await status("Deleted “Cloud test beta copy”.");
    const ordinary = userCommands.length;
    step = "copy and duplicate confirmation";
    await copy();
    await heading("Device-only fixture");
    await copy();
    await button("Confirm additional copies").waitFor();
    await button("Confirm additional copies").click();
    await page
      .getByRole("dialog", { name: "Copy device teams to Cloud" })
      .waitFor({ state: "hidden" });
    check(
      (await page.evaluate(() =>
        localStorage.getItem("edenforge-guest-teams"),
      )) === local,
      "Guest bytes changed",
    );
    await selected("Cloud test alpha");
    step = "independent browsers and account B";
    await peer.goto(origin + "/teams", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await selected("Cloud test alpha", peer);
    check(
      (await peer
        .getByLabel("Strategy notes", { exact: true })
        .inputValue()) === "Independent browsers can read this.",
      "Saved team unavailable in second browser",
    );
    await other.goto(origin + "/teams", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await heading("Start your first team", other);
    check(
      !(await other.getByText("Cloud test alpha", { exact: true }).count()),
      "Account B saw account A",
    );
    step = "concurrent rename";
    for (const current of [page, peer]) {
      if (!(await button("Rename Cloud test alpha", current).isVisible())) {
        await current
          .getByRole("button", { name: "Open Cloud test alpha", exact: true })
          .click();
      }
      await button("Rename Cloud test alpha", current).waitFor();
    }
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let announce;
    const arrived = new Promise((resolve) => {
      announce = resolve;
    });
    let held = 0;
    const hold = async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      if (++held === 2) announce();
      await gate;
      await route.continue();
    };
    await Promise.all([page.route(endpoint, hold), peer.route(endpoint, hold)]);
    await Promise.all([rename("Cloud race A"), rename("Cloud race B", peer)]);
    try {
      await Promise.race([
        arrived,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(Error("Concurrent writes never reached the server")),
            12000,
          ),
        ),
      ]);
    } finally {
      release();
    }
    await Promise.race([
      status("changed on another device"),
      status("changed on another device", peer),
    ]);
    await Promise.all([
      page.unroute(endpoint, hold),
      peer.unroute(endpoint, hold),
    ]);
    for (const current of [page, peer]) {
      const close = button("Close dialog", current);
      if (await close.isVisible()) await close.click();
    }
    await button("Refresh Cloud teams").click();
    // The list of teams goes away once the only one is open.
    const raced = page.getByRole("heading", {
      name: /Cloud race [AB]/,
      level: 2,
    });
    const listed = page
      .locator("nav[aria-label=Teams]")
      .getByRole("button", { name: /Cloud race [AB]/ });
    await listed.or(raced).first().waitFor();
    if (await listed.count()) await listed.click();
    const raceName = await raced.innerText();
    step = "uncertain save and exact retry";
    let lostId;
    const lose = async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      check(
        response.ok(),
        "Real mutation failed before dropping acknowledgment",
      );
      lostId = route.request().postDataJSON().commandId;
      await route.abort("failed");
    };
    await page.route(endpoint, lose);
    await note("A committed write whose acknowledgment was lost.");
    await reported("Save outcome unknown");
    await page.unroute(endpoint, lose);
    await page
      .getByRole("group", { name: "Save recovery" })
      .getByRole("button", { name: "Retry exact save", exact: true })
      .click();
    await status("Saved to Cloud.");
    check(
      userCommands.at(-1).commandId === lostId,
      "Exact retry changed the command ID",
    );
    await page.reload();
    await selected(raceName);
    check(
      (await page
        .getByLabel("Strategy notes", { exact: true })
        .inputValue()) === "A committed write whose acknowledgment was lost.",
      "Acknowledged data did not survive reload",
    );
    await page.screenshot({
      path: ".playwright-cli/workspace-cloud-1440-light.png",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({
      path: ".playwright-cli/workspace-cloud-390-dark.png",
    });
    check(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Mobile horizontal overflow",
    );
    step = "offline";
    await a.setOffline(true);
    await reported("Offline. Cloud teams are read-only.");
    check(
      await button("Rename " + raceName).isDisabled(),
      "Offline write remained available",
    );
    await a.setOffline(false);
    check(errors.length === 0, "Browser reported a page exception");
    return {
      ordinary,
      getsAfterCreate,
      gets: callCount("GET"),
      posts: callCount("POST"),
      latencies,
      parallelConflict: true,
      exactReplay: true,
      guestBytesPreserved: true,
      offline: true,
    };
  } catch (error) {
    throw Error(
      step +
        ": " +
        error.message +
        " | " +
        (await page.locator("main").innerText()).slice(0, 500),
    );
  } finally {
    await Promise.all([a.close(), same.close(), b.close()]);
  }
}
