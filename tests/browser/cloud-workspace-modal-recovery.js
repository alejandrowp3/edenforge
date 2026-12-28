async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (
    ![
      "http://localhost:3320",
      "http://localhost:3327",
      "http://localhost:3339",
    ].includes(origin)
  )
    throw Error("Use an isolated localhost workspace.");
  const context = await opener
      .context()
      .browser()
      .newContext({ viewport: { width: 390, height: 844 } }),
    p = await context.newPage();
  const gen = "10000000-0000-4000-8000-000000000001",
    id = "20000000-0000-4000-8000-000000000001";
  const team = {
    version: 1,
    id,
    name: "Modal fixture",
    slots: Array.from({ length: 6 }, () => ({ assignment: null })),
    sidekicks: { main: null, sub: null },
  };
  async function scenario(mode) {
    const browser = opener.context().browser();
    const isolated = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const page = await isolated.newPage();
    let account = "test",
      count = 0,
      first,
      release;
    const otherId = "40000000-0000-4000-8000-000000000001";
    const otherTeam = { ...team, id: otherId, name: "Second fixture" };
    let arrived, finished;
    const observed = new Promise((resolve) => {
      arrived = resolve;
    });
    const settled = new Promise((resolve) => {
      finished = resolve;
    });
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let revision = 1,
      current = team;
    if (mode === "expired") await page.clock.install();
    await isolated.route("**/api/auth/session", (route) =>
      route.fulfill({
        json: {
          cloud: true,
          account: account
            ? {
                id: account,
                email: "test@example.invalid",
                name: "Test",
                expiresAt: new Date(Date.now() + 900000000).toISOString(),
              }
            : null,
        },
      }),
    );
    // Teams reads the Cloud collection on entry.
    await isolated.route("**/api/collection", (route) =>
      route.fulfill({ json: { revision: 1, collection: { forms: {}, points: {} } } }),
    );
    await isolated.route("**/api/teams", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            generation: gen,
            teams:
              account === "other"
                ? [{ team: otherTeam, revision: 1 }]
                : [
                    { team: current, revision },
                    { team: otherTeam, revision: 1 },
                  ],
          },
        });
      count++;
      const raw = route.request().postData();
      const command = route.request().postDataJSON();
      if (count === 1) {
        first = raw;
        arrived();
      } else if (raw !== first) throw Error("Retry changed the command");
      if (mode === "switch" || mode === "account" || mode === "team") {
        await held;
        try {
          await route.abort("failed");
        } catch {
          /* Account changes can cancel the request. */
        } finally {
          finished();
        }
        return;
      }
      if (count === 1 && mode === "success") await held;
      if (count === 1 || mode === "expired") return route.abort("failed");
      if (mode === "rejected")
        return route.fulfill({
          status: 409,
          json: { error: "stale-revision" },
        });
      revision = 2;
      current = {
        ...team,
        slots: [
          {
            assignment: {
              id: "30000000-0000-4000-8000-000000000001",
              formId: "aldo",
            },
          },
          ...team.slots.slice(1),
        ],
      };
      return route.fulfill({
        json: {
          generation: gen,
          commandId: command.commandId,
          teams: [{ teamId: id, revision }],
        },
      });
    });
    try {
      await page.goto(origin + "/teams");
      await page
        .getByRole("button", { name: "Modal fixture", exact: true })
        .click();
      await page.locator("#seat-0").click();
      const modal = page.getByRole("dialog", { name: "Roster" });
      if (mode === "success") {
        await modal.locator("#roster-search").fill("aldo");
        await page.keyboard.press("Enter");
      } else
        await modal
          .getByRole("button", { name: /^Place Aldo/ })
          .first()
          .click();
      await observed;
      if (mode === "success") {
        // Words typed while the save is on its way are the search for the next position.
        await page.keyboard.type("akane");
        await modal
          .getByText("Saving to Cloud… Waiting for confirmation.")
          .waitFor();
        if (await page.getByText("Saved to Cloud.", { exact: true }).count())
          throw Error("Save was reported before acknowledgment");
        release();
      }
      if (["switch", "account", "team"].includes(mode)) {
        await page.getByRole("button", { name: "Finish later" }).click();
        // On a phone the other teams and the other library are behind one button.
        if (mode !== "account")
          await page.getByRole("button", { name: "My teams" }).click();
        if (mode === "switch")
          await page
            .getByRole("button", { name: "Teams on this device" })
            .click();
        else if (mode === "team")
          await page
            .getByRole("button", { name: "Second fixture", exact: true })
            .click();
        else {
          const sentinel = await isolated.newPage();
          await sentinel.goto(origin + "/teams");
          account = "other";
          await sentinel.evaluate(() =>
            localStorage.setItem("edenforge-auth-change", crypto.randomUUID()),
          );
          await page
            .getByRole("button", { name: "Second fixture", exact: true })
            .waitFor();
          await sentinel.close();
        }
        release();
        await settled;
        if (mode === "switch")
          await page
            .getByText("Teams are saved in this browser only.", {
              exact: false,
            })
            .first()
            // The explanation sits in "Storage and sync", which starts closed.
            .waitFor({ state: "attached" });
        else
          await page
            .getByRole("heading", { name: "Second fixture", exact: true })
            .waitFor();
        if (
          await page
            .getByRole("heading", { name: "Modal fixture", exact: true })
            .count()
        )
          throw Error("Prior team remained after switching");
        if (
          await page.evaluate(
            () =>
              document.activeElement
                ?.closest('section[aria-labelledby="team-title"]')
                ?.querySelector("#team-title")?.textContent === "Modal fixture",
          )
        )
          throw Error("Focus returned to previous editor");
        return;
      }
      await modal.getByRole("button", { name: "Retry exact save" }).waitFor();
      if (mode === "expired") {
        await page.clock.fastForward(7 * 24 * 60 * 60 * 1000 + 1000);
        await modal
          .getByRole("button", { name: "Retry exact save" })
          .waitFor({ state: "hidden" });
        await modal
          .getByRole("button", { name: "Refresh Cloud teams" })
          .click();
        await modal
          .getByRole("button", { name: "Use refreshed teams" })
          .click();
        if (count !== 1) throw Error("Expired reconciliation sent a mutation");
      } else {
        await modal.getByRole("button", { name: "Retry exact save" }).click();
        if (mode === "success")
          await page
            .getByText("Saved to Cloud.", { exact: true })
            .first()
            .waitFor();
        else
          await page
            .getByText(/changed on another device/)
            .first()
            .waitFor();
        if (count !== 2) throw Error("Unexpected mutation count");
        if (
          mode === "success" &&
          (await modal.locator("#roster-search").inputValue()) !== "akane"
        )
          throw Error("Typing during a save did not start the next search");
      }
      const active = await page.evaluate(() => ({
        tag: document.activeElement?.tagName,
        inside: !!document.activeElement?.closest("dialog[open]"),
        team: !!document.activeElement?.closest(
          'section[aria-labelledby="team-title"]',
        ),
      }));
      if (active.tag === "BODY" || (!active.inside && !active.team))
        throw Error("Focus was not retained in the active roster or editor");
    } finally {
      release();
      await isolated.close();
    }
  }
  let writes = 0;
  const commands = [];
  await context.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        cloud: true,
        account: {
          id: "test",
          email: "test@example.invalid",
          name: "Test",
          expiresAt: new Date(Date.now() + 300000).toISOString(),
        },
      },
    }),
  );
  // Teams reads the Cloud collection on entry.
  await context.route("**/api/collection", (r) =>
    r.fulfill({ json: { revision: 1, collection: { forms: {}, points: {} } } }),
  );
  await context.route("**/api/teams", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: { generation: gen, teams: [{ team, revision: 1 }] },
      });
    writes++;
    commands.push(r.request().postData());
    return r.abort("failed");
  });
  try {
    for (const mode of [
      "success",
      "rejected",
      "expired",
      "switch",
      "team",
      "account",
    ])
      await scenario(mode);
    await p.goto(origin + "/teams");
    await p.getByRole("button", { name: "Modal fixture", exact: true }).click();
    await p.locator("#seat-0").click();
    const modal = p.getByRole("dialog", { name: "Roster" });
    await modal
      .getByRole("button", { name: /^Place Aldo/ })
      .first()
      .click();
    await modal.getByRole("button", { name: "Retry exact save" }).waitFor();
    const failedRetry = p.waitForEvent("requestfailed", {
      predicate: (request) =>
        request.url().endsWith("/api/teams") && request.method() === "POST",
    });
    await modal.getByRole("button", { name: "Retry exact save" }).click();
    await failedRetry;
    await modal.getByRole("button", { name: "Retry exact save" }).waitFor();
    if (commands[0] !== commands[1])
      throw Error("Retry changed its command ID or payload");
    const result = await p.evaluate(() => ({
      active: document.activeElement?.id,
      inside: !!document.activeElement?.closest("dialog[open]"),
      refresh:
        !!document.querySelector("dialog[open] button") &&
        [...document.querySelectorAll("dialog[open] button")].some((x) =>
          x.textContent.includes("Refresh Cloud teams"),
        ),
    }));
    if (
      !result.inside ||
      result.active !== "roster-search" ||
      !result.refresh ||
      writes !== 2
    )
      throw Error("Modal retry recovery failed");
    await modal.getByRole("button", { name: "Refresh Cloud teams" }).click();
    await modal.getByRole("button", { name: "Use refreshed teams" }).click();
    if (writes !== 2) throw Error("Reconciliation submitted a mutation");
    if (
      !(await p.evaluate(
        () => !!document.activeElement?.closest("dialog[open]"),
      ))
    )
      throw Error("Reconciliation moved focus outside the roster");
    return { result, writes, reconciled: true };
  } finally {
    await context.close();
  }
}
