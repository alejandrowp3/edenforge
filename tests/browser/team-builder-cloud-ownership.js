// Run with playwright-cli run-code on an Auth-enabled local server. All API fixtures are synthetic.
async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname))
    throw new Error("Use a local server.");
  const context = await opener.context().browser().newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  };
  const snapshot = (owned, points, revision = 1) => ({
    revision,
    collection: { forms: { aldo: { owned } }, points: { aldo: points } },
  });
  const guest = JSON.stringify({ state: { collection: snapshot(true, 97).collection }, version: 1 });
  const library = JSON.stringify({
    version: 1,
    library: {
      id: "test-library",
      selectedId: "test-team",
      teams: [{
        revision: 1,
        team: {
          id: "test-team",
          version: 1,
          name: "Synthetic ownership",
          slots: Array.from({ length: 6 }, (_, index) => ({
            assignment: index === 0 ? { id: "test-seat", formId: "aldo" } : null,
          })),
          sidekicks: { main: null, sub: null },
        },
      }],
    },
  });
  const calls = [];
  const errors = [];
  let current = "synthetic-a";
  let readA = snapshot(true, 0);
  let readB = snapshot(false, 72);
  let readGate;
  let writeGate;
  let writeStatus = 200;
  await context.route("**/api/auth/session", (route) =>
    route.fulfill({ json: {
      cloud: true,
      account: current ? { id: current, name: "Synthetic", email: "test@example.invalid", expiresAt: "2099-01-01T00:00:00Z" } : null,
    } }),
  );
  await context.route("**/api/auth/sign-out", (route) => {
    current = null;
    return route.fulfill({ json: {} });
  });
  await context.route("**/api/collection", async (route) => {
    const method = route.request().method();
    const account = route.request().headers()["x-edenforge-account"];
    calls.push({ method, account });
    if (method === "GET") {
      const response = account === "synthetic-a" ? readA : readB;
      const gate = readGate;
      if (gate) {
        gate.entered.resolve();
        await gate.release.promise;
      }
      await route.fulfill(typeof response === "number"
        ? { status: response, json: {} }
        : { json: response });
      return;
    }
    const gate = writeGate;
    gate.entered.resolve();
    await gate.release.promise;
    await route.fulfill({ status: writeStatus, json: writeStatus === 200 ? readA : {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(([guestBytes, teamBytes]) => {
    if (!localStorage.getItem("edenforge-collection"))
      localStorage.setItem("edenforge-collection", guestBytes);
    if (!localStorage.getItem("edenforge-guest-teams"))
      localStorage.setItem("edenforge-guest-teams", teamBytes);
  }, [guest, library]);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true }).filter({ visible: true }).first();
  const seat = (ownership) => page.getByRole("button", { name: new RegExp("^Front 1: Aldo.*[.] " + ownership + "[.]$", "i") }).waitFor();
  const confirmed = () => page.getByText("Ownership source: Last confirmed Cloud collection.").waitFor();
  // A phone keeps where ownership comes from in the menu, away from the formation.
  const inMenu = async (text) => {
    await button("My teams").click();
    const menu = page.getByRole("dialog", { name: "My teams" });
    await menu.getByText(text).waitFor();
    await menu.getByRole("button", { name: "Close dialog" }).click();
    await menu.waitFor({ state: "detached" });
  };
  const teams = () => page.getByRole("heading", { level: 2, name: "Synthetic ownership" }).waitFor();
  const gate = () => ({ entered: deferred(), release: deferred() });
  try {
    await page.goto(origin + "/teams");
    await button("Load ownership").waitFor();
    await seat("Ownership unknown");
    check(calls.length === 0, "Direct Teams entry sent a private request");
    await page.screenshot({ path: ".playwright-cli/cloud-ownership-load-light.png" });

    // If Collection already started a read, Teams can observe it without another GET.
    readGate = gate();
    await link("My Collection").click();
    await readGate.entered.promise;
    await link("Team Builder").click();
    await page.getByText("Loading Cloud ownership…", { exact: true }).waitFor();
    check(calls.length === 1 && calls[0].method === "GET", "Read was not deduplicated");
    readGate.release.resolve();
    readGate = null;
    await confirmed();
    await seat("Owned");
    await page.getByText("Known subtotal from 1 character", { exact: true }).first().waitFor();
    check(calls.length === 1, "Returning to Teams did not reuse the snapshot");
    await page.screenshot({ path: ".playwright-cli/cloud-ownership-confirmed-light.png" });

    // A Collection write can remain pending across routes; Teams must only reflect the acknowledgment.
    for (const [status, ownershipBefore, ownershipAfter] of [
      [200, "Owned", "Not owned"],
      [422, "Not owned", "Not owned"],
      [503, "Not owned", "Not owned"],
    ]) {
      await link("My Collection").click();
      await button("Ownership for Aldo · Normal Style").waitFor();
      if (status === 200) {
        const migration = page.getByRole("dialog", { name: "Bring your collection to this account" });
        await migration.getByRole("button", { name: "Close dialog" }).click();
        await migration.waitFor({ state: "hidden" });
      }
      writeStatus = status;
      if (status === 200) readA = snapshot(false, 42, 2);
      writeGate = gate();
      await button("Ownership for Aldo · Normal Style").click();
      await writeGate.entered.promise;
      await link("Team Builder").click();
      await page.getByText("Saving collection changes…").waitFor();
      await seat(ownershipBefore);
      writeGate.release.resolve();
      if (status !== 200)
        await page.getByText(status === 503 ? /save outcome unknown/ : /changes could not be saved/).waitFor();
      else
        await page.getByText("Saving collection changes…").waitFor({ state: "hidden" });
      await seat(ownershipAfter);
      await page.getByText("42", { exact: true }).waitFor();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await inMenu("Ownership source: Last confirmed Cloud collection.");
    check(await page.evaluate(() => document.documentElement.classList.contains("dark")), "Dark theme unavailable");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile overflow");
    await page.screenshot({ path: ".playwright-cli/cloud-ownership-confirmed-mobile-dark.png" });

    const other = await context.newPage();
    await other.goto(origin + "/teams");
    const signal = () => other.evaluate(() => localStorage.setItem("edenforge-auth-change", crypto.randomUUID()));
    current = "synthetic-b";
    await signal();
    await seat("Ownership unknown");
    // Reload to establish a direct Teams entry without a mounted Collection reader.
    await page.reload();
    await button("Load ownership").waitFor();
    readB = 503;
    await button("Load ownership").click();
    await button("Retry ownership").waitFor();
    await seat("Ownership unknown");
    readB = snapshot(true, 72);
    const delayed = gate();
    readGate = delayed;
    await button("Retry ownership").click();
    await delayed.entered.promise;
    current = "synthetic-a";
    await signal();
    await button("Load ownership").waitFor();
    delayed.release.resolve();
    readGate = null;
    await seat("Ownership unknown");
    readA = 403;
    await button("Load ownership").click();
    await page.getByText("Your session expired", { exact: true }).waitFor();
    await seat("Ownership unknown");

    // Restore B with valid data, then exercise real UI logout with a synthetic auth response.
    current = "synthetic-b";
    await signal();
    await button("Load ownership").click();
    await seat("Owned");
    await inMenu("Ownership source: Last confirmed Cloud collection.");
    await page.getByRole("button", { name: "Account · Signed in" }).filter({ visible: true }).click();
    await button("Sign out").click();
    await seat("Owned");
    await inMenu("Ownership source: Guest collection on this device.");

    const stored = await page.evaluate(() => [
      localStorage.getItem("edenforge-collection"),
      localStorage.getItem("edenforge-guest-teams"),
    ]);
    check(stored[0] === guest && stored[1] === library, "Private ownership or account actions altered local bytes");
    check(calls.filter(({ method }) => method === "POST").length === 3, "Only the three explicit Collection edits may POST");
    check(errors.length === 0, "Unhandled browser errors: " + errors.join(", "));
    return { gets: calls.filter(({ method }) => method === "GET").length, collectionEditorPosts: 3,
      directGets: 0, concurrentGets: 1, accountTransitions: true, mobileDark: true };
  } finally {
    readGate?.release.resolve();
    writeGate?.release.resolve();
    await context.close();
  }
}
