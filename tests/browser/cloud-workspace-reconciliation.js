// Deterministic browser reconciliation tests with synthetic session and Teams replies.
async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (!["http://localhost:3320", "http://localhost:3328"].includes(origin))
    throw Error("Use an isolated localhost workspace.");
  const context = await opener.context().browser().newContext();
  const page = await context.newPage();
  const initialGeneration = "10000000-0000-4000-8000-000000000001";
  const nextGeneration = "10000000-0000-4000-8000-000000000002";
  const baseId = "20000000-0000-4000-8000-000000000001";
  const resultId = "20000000-0000-4000-8000-000000000002";
  const entry = (id, name, revision = 1) => ({
    revision,
    team: {
      version: 1,
      id,
      name,
      slots: Array.from({ length: 6 }, () => ({ assignment: null })),
      sidekicks: { main: null, sub: null },
    },
  });
  const base = entry(baseId, "Existing team");
  let generation = initialGeneration,
    teams = [base],
    readStatus = 200;
  let handlePost;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const status = (message) =>
    page.getByRole("status").filter({ hasText: message }).first().waitFor();
  const row = (name) =>
    page
      .locator("nav[aria-label=Teams]")
      .getByRole("button", { name, exact: true });
  const absent = async (name) => {
    if (await row(name).count()) throw Error("Unexpected team: " + name);
  };
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  const acknowledge = (route, command) =>
    route.fulfill({
      json: {
        commandId: command.commandId,
        generation: command.generation,
        teams: [
          {
            teamId: resultId,
            revision: 1,
            ...(command.operation.kind === "copy-guest"
              ? { sourceId: command.operation.teams[0].team.id }
              : {}),
          },
        ],
      },
    });
  await page.addInitScript((team) => {
    localStorage.setItem(
      "edenforge-guest-teams",
      JSON.stringify({
        version: 1,
        library: {
          id: "local-library",
          selectedId: team.id,
          teams: [{ revision: 1, team }],
        },
      }),
    );
  }, entry("local-team", "Device team").team);
  await context.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        cloud: true,
        account: {
          id: "workspace-test",
          email: "fixture@example.invalid",
          name: "Test",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
      },
    }),
  );
  await context.route("**/api/teams", (route) => {
    if (route.request().method() === "POST")
      return handlePost(route, route.request().postDataJSON());
    if (readStatus === 0) return route.abort("internetdisconnected");
    return route.fulfill({
      status: readStatus,
      json:
        readStatus === 200 ? { generation, teams } : { error: "unavailable" },
    });
  });
  const open = async () => {
    await page.goto(origin + "/teams", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await row("Existing team").waitFor();
  };
  const create = async (name) => {
    await button("New team").first().click();
    await page.getByLabel("Team name").fill(name);
    await button("Create team").click();
  };
  const refresh = async () => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/api/teams") && r.request().method() === "GET",
    );
    await button("Refresh Cloud teams").click();
    await response;
  };
  let step = "initial";
  try {
    await open();
    step = "delayed initial acknowledgment after deletion";
    let held = deferred(),
      arrived = deferred();
    handlePost = async (route, cmd) => {
      arrived.resolve();
      await held.promise;
      await acknowledge(route, cmd);
    };
    await create("Deleted before acknowledgment");
    await arrived.promise;
    held.resolve();
    await status("Saved to Cloud.");
    await absent("Deleted before acknowledgment");

    step = "uncertain creation and original receipt";
    let original;
    handlePost = (route, cmd) => {
      original = cmd;
      teams = [entry(resultId, "Deleted after uncertain save"), base];
      return route.abort("failed");
    };
    await create("Deleted after uncertain save");
    await status("Save outcome unknown");
    await button("Close dialog").click();
    teams = [base];
    await refresh();
    await absent("Deleted after uncertain save");
    handlePost = (route, cmd) => {
      if (JSON.stringify(cmd) !== JSON.stringify(original))
        throw Error("Retry changed the command");
      return acknowledge(route, cmd);
    };
    await page
      .getByRole("status")
      .filter({ hasText: "Save outcome unknown" })
      .getByRole("button", { name: "Retry exact save", exact: true })
      .click();
    await status("Saved to Cloud.");
    await absent("Deleted after uncertain save");

    step = "later revision survives";
    handlePost = (route, cmd) => {
      teams = [entry(resultId, "Newer revision", 2), base];
      return acknowledge(route, cmd);
    };
    await create("Earlier revision");
    await row("Newer revision").waitFor();
    await absent("Earlier revision");

    step = "deleted duplicate cannot be selected";
    await row("Existing team").click();
    handlePost = (route, cmd) => {
      teams = [base];
      return acknowledge(route, cmd);
    };
    await button("Duplicate Existing team").click();
    await status("Saved to Cloud.");
    await page
      .getByRole("heading", { name: "Existing team", exact: true })
      .waitFor();
    await absent("Existing team copy");

    step = "deleted copy cannot be selected";
    await button("Copy device teams to Cloud").click();
    await page.getByRole("checkbox", { name: /Device team/ }).check();
    await button("Copy selected teams").click();
    await status("Saved to Cloud.");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await absent("Device team");

    step = "acknowledgment after recovery rotation";
    handlePost = (route, cmd) => {
      generation = nextGeneration;
      teams = [entry(baseId, "Recovered team")];
      return acknowledge(route, cmd);
    };
    await create("Before recovery");
    await status("Cloud teams were recovered.");
    await button("Close dialog").click();
    await row("Recovered team").waitFor();
    await absent("Before recovery");

    step = "failed reconciliation and offline rejection";
    handlePost = (route, cmd) => {
      readStatus = 503;
      return acknowledge(route, cmd);
    };
    await create("Unverified team");
    await status("current library could not be verified");
    await button("Close dialog").click();
    await absent("Unverified team");
    await absent("Recovered team");
    await context.setOffline(true);
    await button("Refresh Cloud teams").waitFor({ state: "hidden" });
    await absent("Recovered team");
    await context.setOffline(false);
    readStatus = 0;
    const transportFailure = page.waitForEvent("requestfailed", {
      predicate: (r) => r.url().endsWith("/api/teams"),
    });
    await button("Refresh Cloud teams").click();
    await transportFailure;
    await context.setOffline(true);
    await button("Refresh Cloud teams").waitFor({ state: "hidden" });
    await absent("Recovered team");

    step = "reconnection and eligible offline snapshot";
    generation = initialGeneration;
    teams = [entry(baseId, "After reconnect")];
    readStatus = 200;
    await context.setOffline(false);
    await refresh();
    await row("After reconnect").waitFor();
    await context.setOffline(true);
    await status("Offline. Cloud teams are read-only.");
    await row("After reconnect").waitFor();

    step = "session rejected then offline";
    await context.setOffline(false);
    readStatus = 401;
    await refresh();
    await page
      .getByText("Your session expired", { exact: true })
      .first()
      .waitFor();
    await context.setOffline(true);
    await absent("After reconnect");
    return {
      delayedCreation: true,
      exactRetry: true,
      newerRevision: true,
      duplicateAndCopy: true,
      generationChange: true,
      unverifiedRead: true,
      offlineRejection: true,
      offlineConfirmed: true,
      expiredSession: true,
    };
  } catch (error) {
    throw Error(step + ": " + error.message);
  } finally {
    await context.close();
  }
}
