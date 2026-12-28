// Synthetic boundary checks complement the real Neon account regression.
async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (!["http://localhost:3320", "http://localhost:3327"].includes(origin))
    throw Error("Local development only");
  const context = await opener
    .context()
    .browser()
    .newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const sentinel = await context.newPage();
  await sentinel.goto(origin + "/teams");
  let account = "fixture-a",
    generation = "10000000-0000-4000-8000-000000000001";
  const nextGeneration = "10000000-0000-4000-8000-000000000002";
  let mode = "stale",
    delayedRelease,
    delayedObserved;
  const commands = [];
  const entry = (owner) => ({
    revision: 1,
    team: {
      version: 1,
      id:
        owner === "fixture-a"
          ? "20000000-0000-4000-8000-000000000001"
          : "20000000-0000-4000-8000-000000000002",
      name: owner === "fixture-a" ? "Account A fixture" : "Account B fixture",
      slots: Array.from({ length: 6 }, () => ({ assignment: null })),
      sidekicks: { main: null, sub: null },
    },
  });
  await context.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        cloud: true,
        account: account
          ? {
              id: account,
              email: "workspace@example.invalid",
              name: "Workspace test",
              expiresAt: new Date(Date.now() + 90_000).toISOString(),
            }
          : null,
      },
    }),
  );
  // Teams reads the Cloud collection on entry.
  await context.route("**/api/collection", (route) =>
    route.fulfill({ json: { revision: 1, collection: { forms: {}, points: {} } } }),
  );
  await context.route("**/api/teams", async (route) => {
    const request = route.request(),
      header = request.headers()["x-edenforge-account"];
    if (request.method() === "GET")
      return route.fulfill({ json: { generation, teams: [entry(header)] } });
    const command = request.postDataJSON();
    commands.push(command);
    if (mode === "stale") {
      generation = nextGeneration;
      return route.fulfill({
        status: 409,
        json: { error: "stale-generation" },
      });
    }
    delayedObserved();
    await new Promise((resolve) => {
      delayedRelease = resolve;
    });
    await route.fulfill({
      json: {
        commandId: command.commandId,
        generation: command.generation,
        teams: [{ teamId: entry("fixture-a").team.id, revision: 2 }],
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  const check = (test, reason) => {
    if (!test) throw Error(reason);
  };
  const rename = async (name) => {
    // The list of teams goes away once the only one is open.
    const listed = page
      .locator("nav[aria-label=Teams]")
      .getByRole("button", { name: "Account A fixture", exact: true });
    await listed.or(button("Rename Account A fixture")).first().waitFor();
    if (await listed.count()) await listed.click();
    await button("Rename Account A fixture").click();
    await page.getByLabel("Team name").fill(name);
    await button("Save name").click();
  };
  let step = "initial";
  try {
    await page.goto(origin + "/teams", { waitUntil: "domcontentloaded" });
    await heading("Account A fixture").waitFor();
    step = "stale generation";
    await rename("Old generation attempt");
    await page
      .getByRole("status")
      .filter({ hasText: "Cloud teams were recovered." })
      .waitFor();
    check(
      commands.length === 1 && commands[0].generation !== generation,
      "A stale generation was retried or silently rebased",
    );
    await button("Close dialog").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    step = "pending account switch";
    mode = "hold";
    const observed = new Promise((resolve) => {
      delayedObserved = resolve;
    });
    await rename("Pending when switching accounts");
    await Promise.race([
      observed,
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("No pending request")), 10000),
      ),
    ]);
    account = "fixture-b";
    await sentinel.evaluate(() =>
      localStorage.setItem("edenforge-auth-change", crypto.randomUUID()),
    );
    await heading("Account B fixture").waitFor();
    delayedRelease();
    check(
      !(await heading("Pending when switching accounts").count()),
      "Late completion from A leaked into B",
    );
    check(
      !(await heading("Account A fixture").count()),
      "Private A data survived the switch",
    );
    step = "expiration";
    account = null;
    await sentinel.evaluate(() =>
      localStorage.setItem("edenforge-auth-change", crypto.randomUUID()),
    );
    await page
      .getByText("Your session expired", { exact: true })
      .first()
      .waitFor();
    check(
      !(await heading("Account B fixture").count()),
      "Private B data survived expiration",
    );
    return {
      staleGenerationRejected: true,
      lateCompletionIsolated: true,
      expiredPrivateStateCleared: true,
    };
  } catch (error) {
    throw Error(
      step +
        ": " +
        error.message +
        " | " +
        (await page.locator("main").innerText()).slice(0, 600),
    );
  } finally {
    delayedRelease?.();
    await context.close();
  }
}
