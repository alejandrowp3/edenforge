// Real authenticated development measurement. Uses only the second disposable account.
async (opener) => {
  const origin = new URL(opener.url()).origin;
  if (origin !== "http://localhost:3327")
    throw Error("Use the development Auth production-mode candidate");
  const context = await opener
    .context()
    .browser()
    .newContext({
      storageState: ".playwright-cli/workspace-dev-b.json",
      viewport: { width: 1440, height: 900 },
    });
  const page = await context.newPage();
  const check = (value, message) => {
    if (!value) throw Error(message);
  };
  const headers = { Origin: origin, "Content-Type": "application/json" };
  const endpoint = origin + "/api/teams";
  const requests = [],
    acknowledgment = [];
  page.on("request", (request) => {
    if (request.url() === endpoint) requests.push(request.method());
  });
  page.on("response", (response) => {
    if (
      response.url() === endpoint &&
      response.request().method() === "POST" &&
      response.ok()
    )
      acknowledgment.push(
        Math.round(response.request().timing().responseStart),
      );
  });
  const generationId = () => {
    const t = Date.now().toString(16).padStart(12, "0");
    return (
      t.slice(0, 8) + "-" + t.slice(8) + "-7" + crypto.randomUUID().slice(15)
    );
  };
  const js = () =>
    page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((r) => new URL(r.name).pathname.endsWith(".js"))
        .map((r) => [new URL(r.name).pathname, r.encodedBodySize]),
    );
  const bytes = (a) => a.reduce((total, [, n]) => total + n, 0);
  const exact = (role, name) => page.getByRole(role, { name, exact: true });
  try {
    const session = await context.request.get(origin + "/api/auth/session");
    const profile = (await session.json()).account;
    check(
      profile?.name === "Workspace synthetic b",
      "Wrong development test account",
    );
    headers["X-EdenForge-Account"] = profile.id;
    const initial = await context.request.get(endpoint, { headers });
    const empty = await initial.json();
    check(
      initial.status() === 200 && empty.teams.length === 0,
      "Expected an empty disposable Cloud library",
    );
    const team = (i) => ({
      version: 1,
      id: "large-team-" + i,
      name: "Measured Team " + i,
      strategyNotes: ("Synthetic strategy " + i + " ")
        .repeat(165)
        .slice(0, 3800),
      slots: Array.from({ length: 6 }, (_, p) => ({
        assignment: {
          id: "historical-" + p,
          formId: "historical-" + p,
          notes: "Synthetic planned turn action. ".repeat(20),
        },
        intent: "Reserved for a plan",
      })),
      sidekicks: { main: null, sub: null },
    });
    const payload = {
      generation: empty.generation,
      commandId: generationId(),
      operation: {
        kind: "copy-guest",
        libraryId: "workspace-large-sample",
        teams: Array.from({ length: 50 }, (_, i) => ({
          revision: 1,
          team: team(i),
        })),
      },
    };
    const uploadStart = Date.now();
    const batch = await context.request.post(endpoint, {
      headers,
      data: payload,
      timeout: 20000,
    });
    const batchMs = Date.now() - uploadStart;
    check(batch.status() === 200, "Large 50-team batch HTTP " + batch.status());
    const measured = await context.request.get(endpoint, { headers });
    const libraryBytes = (await measured.body()).length;
    await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
    await exact("heading", "My Collection").first().waitFor();
    await page.waitForLoadState("networkidle");
    const initialJS = await js();
    check(requests.length === 0, "Initial Collection fetched Cloud teams");
    const goTeams = () => exact("link", "Team Builder").first().click();
    let started = Date.now();
    await goTeams();
    const first = page
      .locator("nav[aria-label=Teams]")
      .getByRole("button", { name: "Measured Team 0", exact: true });
    await first.waitFor();
    const firstTeamsMs = Date.now() - started;
    await page.waitForLoadState("networkidle");
    const firstJS = await js();
    const afterFirst = requests.length;
    const one = await page.locator("nav[aria-label=Teams] button").count();
    check(one === 50, "Unexpected rendered library size: " + one);
    await exact("link", "My Collection").first().click();
    await exact("heading", "My Collection").first().waitFor();
    started = Date.now();
    await goTeams();
    await first.waitFor();
    const repeatedMs = Date.now() - started;
    await page.waitForLoadState("networkidle");
    const repeatJS = await js();
    const repeatedGets = requests.length - afterFirst;
    await first.click();
    const notes = page.getByLabel("Strategy notes", { exact: true });
    const intensive = 32;
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 100,
      downloadThroughput: 800000,
      uploadThroughput: 250000,
    });
    const edits = Date.now();
    for (let i = 0; i < intensive; i++) {
      await notes.fill("Intensive draft revision " + i);
      const response = page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === "POST",
      );
      await notes.press("Control+Enter");
      check((await response).ok(), "Intensive save failed");
      await page
        .getByRole("status")
        .filter({ hasText: "Saved to Cloud." })
        .first()
        .waitFor();
    }
    const elapsed = Date.now() - edits;
    const p50 = acknowledgment.slice().sort((a, b) => a - b)[
      Math.floor(acknowledgment.length / 2)
    ];
    const p95 = acknowledgment.slice().sort((a, b) => a - b)[
      Math.ceil(acknowledgment.length * 0.95) - 1
    ];
    return {
      firstTeamsMs,
      repeatedMs,
      libraryBytes,
      batchMs,
      batchBytes: Buffer.byteLength(JSON.stringify(payload)),
      initialJS: bytes(initialJS),
      firstTeamsJS: bytes(
        firstJS.filter(([name]) => !initialJS.some(([old]) => old === name)),
      ),
      repeatedTeamsJS: bytes(
        repeatJS.filter(([name]) => !firstJS.some(([old]) => old === name)),
      ),
      firstTeamsGets: afterFirst,
      repeatedGets,
      intensive,
      elapsed,
      p50,
      p95,
      posts: requests.filter((m) => m === "POST").length,
      gets: requests.filter((m) => m === "GET").length,
    };
  } finally {
    await context.close();
  }
};
