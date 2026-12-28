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
    // Entering Teams reads the collection by itself. Until it answers, nothing is said about the character.
    readA = snapshot(true, 0);
    readA.collection.forms.aldo.stellar = true;
    readGate = gate();
    await page.goto(origin + "/teams");
    await readGate.entered.promise;
    await page.getByText("Loading ownership from your Cloud collection…").waitFor();
    await seat("Loading ownership");
    check(await page.getByText("Unknown", { exact: true }).count() === 0, "A read in flight was shown as unknown");
    await page.screenshot({ path: ".playwright-cli/cloud-ownership-load-light.png" });
    const height = () => page.locator("#seat-0").evaluate((element) => element.getBoundingClientRect().height);
    const before = await height();
    // The picker is open too: the character under a finger must still be there when ownership arrives.
    await page.locator("#seat-1").click();
    await page.locator("#roster-title").waitFor();
    await page.getByRole("radio", { name: "Owned –" }).waitFor();
    const tiles = () => page.locator("[data-form-id]").evaluateAll((all) => all.slice(0, 40).map((tile) => {
      const box = tile.getBoundingClientRect();
      return [tile.dataset.formId, Math.round(box.top), Math.round(box.height)].join();
    }).join(" "));
    const aimed = await tiles();
    readGate.release.resolve();
    readGate = null;
    await page.getByRole("radio", { name: "Owned 1" }).waitFor();
    check(await tiles() === aimed, "The characters moved in the picker when ownership arrived");
    await page.keyboard.press("Escape");
    await page.locator("#roster-title").waitFor({ state: "detached" });
    await confirmed();
    await seat("Owned[.] Stellar Awakened");
    check(Math.abs(await height() - before) < 1, "The seat changed height when ownership arrived");
    await page.getByText("Known subtotal from 1 character", { exact: true }).first().waitFor();
    check(calls.length === 1 && calls[0].method === "GET", "Entering Teams read the collection more than once");

    // Collection reads again on its own account. Coming back to Teams reuses that snapshot.
    readA = snapshot(true, 0);
    await link("My Collection").click();
    const migration = page.getByRole("dialog", { name: "Bring your collection to this account" });
    await migration.getByRole("button", { name: "Close dialog" }).click();
    await migration.waitFor({ state: "hidden" });
    await button("Ownership for Aldo · Normal Style").waitFor();
    await link("Team Builder").click();
    await seat("Owned");
    check(calls.length === 2, "Returning to Teams did not reuse the snapshot: " + calls.length);
    await page.screenshot({ path: ".playwright-cli/cloud-ownership-confirmed-light.png" });

    // A Collection write can remain pending across routes; Teams must only reflect the acknowledgment.
    for (const [status, ownershipBefore, ownershipAfter] of [
      [200, "Owned", "Not owned"],
      [422, "Not owned", "Not owned"],
      [503, "Not owned", "Not owned"],
    ]) {
      await link("My Collection").click();
      await button("Ownership for Aldo · Normal Style").waitFor();
      // Coming back to the window refreshes the collection. An edit made meanwhile stops that refresh.
      const refresh = status === 200 ? gate() : null;
      if (refresh) {
        readGate = refresh;
        await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
        await refresh.entered.promise;
        readGate = null;
      }
      writeStatus = status;
      if (status === 200) readA = snapshot(false, 42, 2);
      writeGate = gate();
      await button("Ownership for Aldo · Normal Style").click();
      await writeGate.entered.promise;
      if (refresh) {
        await page.waitForTimeout(100);
        check(await page.getByRole("alert").filter({ hasText: "still displayed" }).count() === 0, "An edit over a refresh was shown as a failed read");
        refresh.release.resolve();
      }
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
    // The second tab reads for itself, so only this page's reads are counted.
    const reads = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/collection")) reads.push(request.headers()["x-edenforge-account"]);
    });
    // Another account reads its own collection, and nothing of the first one stays.
    readB = snapshot(true, 72);
    current = "synthetic-b";
    await signal();
    await seat("Owned");
    check(reads.join() === "synthetic-b", "The new account did not read its own collection once: " + reads);
    // A failed read says so and waits for the player: it is not repeated by itself.
    readB = 503;
    reads.length = 0;
    await page.reload();
    await button("Retry ownership").waitFor();
    await seat("Ownership unknown");
    await page.waitForTimeout(500);
    check(reads.length === 1, "A failed read was repeated by itself: " + reads);
    // A retry keeps its notice and the focus until it answers, also when it fails again.
    const retry = button("Retry ownership");
    const focused = () => retry.evaluate((element) => element === document.activeElement);
    const again = gate();
    readGate = again;
    await retry.focus();
    await page.keyboard.press("Enter");
    await again.entered.promise;
    await page.getByText("Loading Cloud ownership…").waitFor();
    check(await focused(), "Retrying lost the focus");
    readGate = null;
    again.release.resolve();
    await page.getByText("Cloud ownership unavailable").waitFor();
    check(await focused(), "A second failure lost the focus");
    readB = snapshot(true, 72);
    const delayed = gate();
    readGate = delayed;
    await button("Retry ownership").click();
    await delayed.entered.promise;
    readGate = null;
    current = "synthetic-a";
    await signal();
    await seat("Not owned");
    delayed.release.resolve();
    await page.waitForTimeout(500);
    await seat("Not owned");
    readA = 403;
    await page.reload();
    await page.getByText("Your session expired", { exact: true }).waitFor();
    await seat("Ownership unknown");

    // Restore B with valid data, then exercise real UI logout with a synthetic auth response.
    current = "synthetic-b";
    await signal();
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
      directGets: 1, concurrentGets: 1, accountTransitions: true, mobileDark: true };
  } finally {
    readGate?.release.resolve();
    writeGate?.release.resolve();
    await context.close();
  }
}
