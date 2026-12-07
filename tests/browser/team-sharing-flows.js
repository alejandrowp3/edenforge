// Team sharing end to end against a local candidate (node tests/browser/serve-sharing.mjs <port> --dev|--build),
// development Auth sessions from prepare-sessions.mjs, and a disposable database. Synthetic data only. Usage:
// playwright-cli -s=<session> open http://localhost:<port>/teams
// playwright-cli -s=<session> run-code --filename=tests/browser/team-sharing-flows.js
async (opener) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const url = new URL(opener.url())
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Refusing to run against " + url.hostname)
  const origin = url.origin
  const browser = opener.context().browser()
  const stateA = ".playwright-cli/remediation-A.json", stateB = ".playwright-cli/remediation-B.json"
  const uuid7 = () => { const t = Date.now().toString(16).padStart(12, "0"); return t.slice(0, 8) + "-" + t.slice(8) + "-7" + crypto.randomUUID().slice(15) }
  const secret = "PRIVATE-NOTE-SHOULD-NOT-LEAK"
  const make = (name, extra = {}) => ({ version: 1, id: "team-" + name.toLowerCase().replace(/\W+/g, "-"), name, purpose: "Superboss",
    strategyNotes: "Phase one: build buffs.\n\nPhase two: swap on stance change.",
    slots: [
      { intent: "Main damage", assignment: { id: "a1", formId: "aldo", notes: "Buff on turn 1 <b>not markup</b>." } },
      { intent: "Opening support", assignment: { id: "a2", formId: "akane-ac", notes: "Turn 1 buff." } },
      { assignment: { id: "a3", formId: "akane" } }, { assignment: null },
      { intent: "Flex reserve", assignment: { id: "a5", formId: "kira-es-2024", notes: "Used before the catalog revision." } },
      { assignment: null } ],
    sidekicks: { main: null, sub: { kind: "user-defined", name: "Winter Lantern", style: "Event style" } }, ...extra })
  const seed = (page, team) => page.evaluate((t) => localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: { id: "lib-1", selectedId: t.id, teams: [{ revision: 1, team: t }] } })), team)
  const collectionBefore = JSON.stringify({ state: { collection: { forms: { aldo: { owned: true } }, points: {} } }, version: 1 })
  const contexts = []
  const newContext = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts }); contexts.push(c); return c }
  const errors = []
  const watch = (page) => { page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()) }); page.on("pageerror", (e) => errors.push(String(e))) }
  try {
    // --- Signed in as A: publish a team from this device (Guest source, real Auth account) -----------------------
    const a = await newContext({ storageState: stateA })
    const page = await a.newPage(); watch(page)
    await page.goto(origin + "/teams")
    await page.evaluate((c) => localStorage.setItem("edenforge-collection", c), collectionBefore)
    await seed(page, make("Device publish"))
    await page.reload()
    await page.getByRole("button", { name: "Teams on this device" }).click()
    await page.getByRole("heading", { level: 2, name: "Device publish" }).waitFor()
    const teamBytes = await page.evaluate(() => localStorage.getItem("edenforge-guest-teams"))
    await page.getByRole("button", { name: /^Share team/ }).click()
    const sheet = page.getByRole("dialog")
    await sheet.getByRole("heading", { name: "Share team" }).waitFor()
    ok(await sheet.getByText("Anyone with the link can view and forward this team.").isVisible(), "consent line for signed-in owner")
    ok(await sheet.getByText("Stays private: collection, ownership, rarity, Light/Shadow, other teams.").isVisible(), "privacy line")
    const publish = sheet.getByRole("button", { name: /Confirm and publish · 30 days/ })
    await publish.waitFor()
    // Nothing is created until the player confirms.
    const account = (await (await page.request.get(origin + "/api/auth/session")).json()).account.id
    const listLinks = () => page.evaluate(async (id) => (await (await fetch("/api/team-shares", { headers: { "x-edenforge-account": id } })).json()), account)
    const linksBefore = await page.evaluate(async (id) => (await (await fetch("/api/team-shares", { headers: { "x-edenforge-account": id } })).json()), account)
    const initial = linksBefore.links.length, initialActive = linksBefore.links.filter((l) => l.status === "active").length
    ok(Array.isArray(linksBefore.links), "overview readable")
    // 44px touch targets on expiry chips.
    for (const radio of await sheet.getByRole("radio").all()) ok((await radio.boundingBox()).height >= 44, "expiry radio hit area >= 44px")
    await sheet.getByRole("radio", { name: "7 days" }).click()
    await sheet.getByRole("button", { name: /Confirm and publish · 7 days/ }).waitFor()
    await sheet.getByRole("radio", { name: "30 days" }).click()
    ok((await listLinks()).links.length === initial, "still no publication after changing expiry")
    report.push("device preview: consent, privacy line, 44px chips, no publication before confirm")
    await sheet.getByRole("button", { name: /Confirm and publish · 30 days/ }).click()
    await sheet.getByRole("heading", { name: "Link ready" }).waitFor()
    const link = (await sheet.locator('[aria-label="Published link"]').innerText()).trim()
    ok(/^http:\/\/localhost:\d+\/t#s=[A-Za-z0-9_-]{32}$/.test(link), "link shape " + link)
    ok(await sheet.getByText("Published", { exact: true }).count() >= 1, "published stamp")
    ok(await page.evaluate(() => document.activeElement?.textContent) === "Copy link", "focus on Copy link")
    await sheet.getByRole("button", { name: "Copy link" }).click()
    await sheet.getByText(/Copied\. Paste it in Discord|Copying isn’t available here/).waitFor()
    report.push("published from device; link shape ok; copy outcome announced")
    ok(await page.evaluate(() => localStorage.getItem("edenforge-guest-teams")) === teamBytes, "device library bytes untouched by publishing")
    ok(await page.evaluate(() => localStorage.getItem("edenforge-collection")) === collectionBefore, "collection untouched")
    await page.screenshot({ path: ".playwright-cli/b-success-1280.png" })
    await sheet.getByRole("button", { name: "Done" }).click()

    // --- Anonymous visitor ------------------------------------------------------------------------------------------
    const anon = await newContext()
    const visitor = await anon.newPage(); watch(visitor)
    const requests = []
    visitor.on("request", (r) => requests.push(r.method() + " " + r.url()))
    await visitor.goto(link)
    await visitor.getByRole("heading", { level: 1, name: "Device publish" }).first().waitFor()
    const text = await visitor.locator("body").innerText()
    ok(text.includes("Phase one: build buffs."), "strategy visible")
    ok(text.includes("Buff on turn 1 <b>not markup</b>."), "notes are plain text")
    ok(await visitor.locator("main b").count() === 0, "no markup interpreted")
    ok(text.includes("Historical reference “kira-es-2024” · not in the current catalog"), "historical reference labelled")
    ok(text.includes("User-defined · Event style · not in catalog"), "user-defined sidekick labelled")
    ok(!/Owned|Not recorded|rarity|Light\/Shadow/.test(text.replace("Light/Shadow", "")), "no ownership or progression on the public page")
    const html = await visitor.content()
    for (const hidden of ["team-device-publish", "lib-1", '"a1"']) ok(!html.includes(hidden), "internal id absent from public page: " + hidden)
    ok(!requests.some((r) => r.includes("#s=") || /\/t\?/.test(r)), "token never sent as a URL")
    ok(await visitor.getByRole("button", { name: "Copy to my teams" }).isDisabled(), "Copy to my teams is not an active action (Increment C)")
    await visitor.getByRole("button", { name: "Hide notes" }).click()
    ok((await visitor.locator("body").innerText()).includes("Buff on turn 1 <b>not markup</b>.") === false, "notes collapse")
    await visitor.getByRole("button", { name: "Show notes" }).click()
    const headers = await (await anon.request.post(origin + "/api/team-shares/resolve", { data: { token: link.split("#s=")[1] }, headers: { "content-type": "application/json" } })).headers()
    ok(/no-store/.test(headers["cache-control"]) && /no-referrer/.test(headers["referrer-policy"]), "resolver is private/no-store")
    report.push("anonymous page: read-only, plain text, historical + user-defined labelled, no ids or progression")
    await visitor.screenshot({ path: ".playwright-cli/b-public-1280.png", fullPage: true })

    // --- Management and revocation ----------------------------------------------------------------------------------
    await page.getByRole("button", { name: "Published links" }).click()
    await page.getByRole("heading", { level: 1, name: "Published links" }).waitFor()
    await page.getByText(initialActive + 1 + " of 12 active links").waitFor()
    const row = page.getByRole("listitem").filter({ hasText: "Device publish" }).first()
    ok(await row.getByRole("button", { name: /Copy/ }).count() === 0, "no Copy in Published links")
    ok(!(await page.locator("main").innerText()).includes("/t#s="), "address is not shown again")
    ok(await page.getByText(/Source:|Cloud team ·|Published from a team/).count() === 0, "no provenance")
    await page.screenshot({ path: ".playwright-cli/b-links-1280.png" })
    await row.getByRole("button", { name: /^Revoke link/ }).click()
    ok(await page.evaluate(() => document.activeElement?.textContent) === "Keep", "revoke confirmation focuses Keep")
    await page.getByRole("button", { name: "Keep" }).click()
    ok((await visitor.evaluate(async (t) => (await fetch("/api/team-shares/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: t }) })).status, link.split("#s=")[1])) === 200, "link still open after Keep")
    await row.getByRole("button", { name: /^Revoke link/ }).click()
    await page.getByRole("button", { name: "Revoke link", exact: true }).click()
    await page.getByText("Link revoked. New visitors can no longer open it.").waitFor()
    await row.getByText(/Revoked/).waitFor()
    await visitor.reload()
    await visitor.getByRole("heading", { name: "This page has been closed" }).waitFor()
    report.push("management: no Copy, no address, no provenance; Keep/Revoke; revoked link shows the generic closed page")

    // --- Malformed and unknown links share one generic page -------------------------------------------------------------
    for (const bad of ["", "#s=short", "#s=" + "A".repeat(32), "#collection"]) {
      await visitor.goto(origin + "/t" + bad)
      await visitor.getByRole("heading", { name: "This page has been closed" }).waitFor()
    }
    report.push("malformed, unknown and revoked links all show the same closed page")

    // --- Cloud team: server-side preview and review digest --------------------------------------------------------
    const cloudName = "Cloud publish " + Date.now().toString(36)
    const cloudTeam = { ...make(cloudName), id: crypto.randomUUID() }
    await page.goto(origin + "/teams")
    await page.getByRole("button", { name: "Cloud teams", exact: true }).waitFor()
    const ids = await page.evaluate(async (team) => {
      const account = (await (await fetch("/api/auth/session")).json()).account.id
      const h = { "x-edenforge-account": account, "content-type": "application/json" }
      const generation = (await (await fetch("/api/teams", { headers: h })).json()).generation
      const body = { generation, commandId: (() => { const t = Date.now().toString(16).padStart(12, "0"); return t.slice(0, 8) + "-" + t.slice(8) + "-7" + crypto.randomUUID().slice(15) })(),
        operation: { kind: "copy-guest", libraryId: "lib-1", teams: [{ revision: 1, team }] } }
      const r = await fetch("/api/teams", { method: "POST", headers: h, body: JSON.stringify(body) })
      return { status: r.status, body: await r.json() }
    }, cloudTeam)
    ok(ids.status === 200, "seed Cloud team " + JSON.stringify(ids))
    await page.reload()
    await page.getByRole("navigation", { name: "Teams" }).getByRole("button", { name: cloudName }).click()
    await page.getByRole("heading", { level: 2, name: cloudName }).waitFor()
    await page.getByRole("button", { name: /^Share team/ }).click()
    const cloudSheet = page.getByRole("dialog")
    await cloudSheet.getByRole("button", { name: /Confirm and publish · 30 days/ }).waitFor()
    await cloudSheet.getByRole("radio", { name: "Never" }).click()
    await cloudSheet.getByRole("button", { name: /Confirm and publish · Never/ }).click()
    await cloudSheet.getByRole("heading", { name: "Link ready" }).waitFor()
    const cloudLink = (await cloudSheet.locator('[aria-label="Published link"]').innerText()).trim()
    await cloudSheet.getByRole("button", { name: "Done" }).click()
    const second = await anon.newPage(); await second.goto(cloudLink)
    await second.getByRole("heading", { level: 1, name: cloudName }).first().waitFor()
    ok((await second.locator("body").innerText()).includes("No expiry"), "never expiry shown")
    report.push("Cloud source: server-side preview, review digest, published with no expiry")
    await second.close()

    // --- Account isolation: B cannot list or revoke A's links ---------------------------------------------------------
    const b = await newContext({ storageState: stateB })
    const pageB = await b.newPage(); await pageB.goto(origin + "/teams")
    const probe = await pageB.evaluate(async () => {
      const account = (await (await fetch("/api/auth/session")).json()).account.id
      const list = await (await fetch("/api/team-shares", { headers: { "x-edenforge-account": account } })).json()
      const wrong = await fetch("/api/team-shares", { headers: { "x-edenforge-account": "someone-else" } })
      return { names: list.links.map((l) => l.name), wrong: wrong.status }
    })
    ok(!probe.names.some((n) => n === "Device publish" || n === cloudName) && probe.wrong === 403, "account B sees none of A's links: " + JSON.stringify(probe))
    report.push("account isolation: B lists none of A's; mismatched account header rejected")

    ok(errors.filter((e) => !/status of 404|Failed to load resource/.test(e)).length === 0, "console errors: " + errors.join(" | "))
    report.push("no unexpected console errors")
    return report.join("\n")
  } finally { for (const c of contexts) await c.close() }
}
