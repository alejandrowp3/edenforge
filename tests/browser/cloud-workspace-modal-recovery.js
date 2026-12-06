async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (!["http://localhost:3320", "http://localhost:3327", "http://localhost:3339"].includes(origin))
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
    await p.goto(origin + "/teams");
    await p.getByRole("button", { name: "Modal fixture", exact: true }).click();
    await p.locator("#seat-0").click();
    await p.getByRole("button", { name: "Choose a traveller" }).click();
    const modal = p.getByRole("dialog", { name: "Roster" });
    await modal
      .getByRole("button", { name: /^Place Aldo/ })
      .first()
      .click();
    await modal.getByRole("button", { name: "Retry exact save" }).waitFor();
    await modal.getByRole("button", { name: "Retry exact save" }).click();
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
