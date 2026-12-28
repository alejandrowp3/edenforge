// Keyboard focus when the player's own action replaces the view: changing between Cloud teams and the ones on this
// device, and refreshing Cloud teams. Synthetic session and Teams replies only.
// Needs accounts configured with placeholder values and EDENFORGE_CLOUD_TEAMS_DEVELOPMENT=1. Usage:
// playwright-cli -s=<session> open http://localhost:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/cloud-workspace-focus.js
async (opener) => {
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const browser = opener.context().browser()
  const report = [], failures = []
  const uuid = (group, n) => group + "0000000-0000-4000-8000-" + String(n).padStart(12, "0")
  const entry = (n, name) => ({ revision: 1, team: { version: 1, id: uuid(2, n), name, slots: Array.from({ length: 6 }, () => ({ assignment: null })), sidekicks: { main: null, sub: null } } })
  const device = JSON.stringify({ version: 1, library: { id: "device-library", selectedId: "device-team", teams: [{ revision: 1, team: { ...entry(9, "Device fixture").team, id: "device-team" } }] } })
  const desktop = { width: 1440, height: 900 }, phone = { width: 390, height: 844 }

  async function run(name, { viewport = desktop, teams = [entry(1, "Alpha")], stored = null, session = "signed-in" }, flow) {
    const context = await browser.newContext({ viewport })
    const server = { teams, status: 200, delay: 0, reads: 0, session }
    if (stored) await context.addInitScript((raw) => localStorage.setItem("edenforge-guest-teams", raw), stored)
    await context.route("**/api/auth/session", (route) => server.session === "unavailable"
      ? route.fulfill({ status: 503, json: { error: "unavailable" } })
      : route.fulfill({ json: { cloud: true, account: { id: "test", email: "test@example.invalid", name: "Test", expiresAt: new Date(Date.now() + 9e8).toISOString() } } }))
    // Teams reads the Cloud collection on entry.
    await context.route("**/api/collection", (route) => route.fulfill({ json: { revision: 1, collection: { forms: {}, points: {} } } }))
    await context.route("**/api/teams", async (route) => {
      if (route.request().method() !== "GET") throw new Error("Unexpected write")
      server.reads++
      const { status } = server
      await new Promise((done) => setTimeout(done, server.delay))
      return (status === 200
        ? route.fulfill({ json: { generation: uuid(1, 1), teams: server.teams } })
        : route.fulfill({ status, json: { error: "unavailable" } })).catch(() => {})
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const button = (text) => page.getByRole("button", { name: text, exact: true })
    const tools = {
      page, server, button,
      ok: (c, m) => { if (!c) throw new Error("FAIL " + m) },
      /** Where focus is, once the view has had time to settle, and that the player can see it there. */
      focus: async (expected, when) => {
        await page.waitForTimeout(250)
        const found = await page.evaluate(() => {
          const el = document.activeElement, box = el.getBoundingClientRect()
          return {
            name: el === document.body ? "body" : el.id || el.textContent.trim(),
            seen: box.top >= 0 && box.bottom <= innerHeight,
            pressed: el.getAttribute("aria-pressed"),
          }
        })
        if (found.name !== expected) throw new Error("FAIL " + when + ": focus is on " + JSON.stringify(found.name) + ", not " + JSON.stringify(expected))
        if (!found.seen) throw new Error("FAIL " + when + ": the focused control is out of view")
        return found
      },
      press: async (text) => { await button(text).focus(); await page.keyboard.press("Enter") },
    }
    try {
      await page.goto(origin + "/teams")
      await flow(tools)
      report.push(name + " ok")
    } catch (error) {
      failures.push(name + ": " + error.message.split("\n")[0])
    } finally { await context.close() }
  }
  const failed = (page) => page.getByText("Cloud teams are unavailable.", { exact: true }).first().waitFor()

  for (const [size, viewport] of Object.entries({ desktop, phone }))
    await run("to this device and back, " + size, { viewport }, async ({ page, server, ok, button, focus, press }) => {
      await page.getByRole("heading", { name: "Expeditions" }).waitFor()
      ok(await page.evaluate(() => document.activeElement === document.body), "an ordinary load moved focus")
      await press("Teams on this device")
      await page.getByRole("heading", { name: "Start your first team" }).waitFor()
      ok((await focus("Teams on this device", "on this device")).pressed === "true", "the storage in use is not the pressed one")
      // The Cloud read is old by the time the player goes back, and slow.
      server.delay = 900
      await press("Cloud teams")
      await focus("Cloud teams", "while Cloud loads")
      await page.getByRole("heading", { name: "Expeditions" }).waitFor()
      ok((await focus("Cloud teams", "back in Cloud")).pressed === "true", "the storage in use is not the pressed one")
      // The next Tab goes on from there.
      await page.keyboard.press("Tab")
      await focus("Teams on this device", "after Tab")
      ok(await button("Cloud teams").count() === 1, "the switch is there twice")
    })

  // While Cloud teams load, "Library" and "New team" can be there already, disabled: focus must not end on them.
  for (const [size, viewport] of Object.entries({ desktop, phone }))
    await run("with the buttons of a list still on its way, " + size, { viewport }, async ({ page, server, ok, button, focus, press }) => {
      const list = page.getByRole("heading", { name: "Expeditions" })
      const waiting = async (when) => {
        ok(await button("Library").isDisabled() && await button("New team").isDisabled(), "the buttons are not waiting " + when)
        ok(await list.count() === 0, "the list was already there " + when)
      }
      await list.waitFor()
      server.status = 500
      await page.reload()
      await failed(page)
      server.status = 200
      server.delay = 1200
      await press("Refresh Cloud teams")
      await focus("Refresh Cloud teams", "while it refreshes")
      await waiting("while it refreshes")
      await list.waitFor()
      await focus("Refresh Cloud teams", "once refreshed")
      server.status = 500
      server.delay = 0
      await page.reload()
      await failed(page)
      await press("Teams on this device")
      await focus("Teams on this device", "on this device")
      server.status = 200
      server.delay = 1200
      await press("Cloud teams")
      await focus("Cloud teams", "while Cloud loads for the first time")
      await waiting("while Cloud loads for the first time")
      await list.waitFor()
      await focus("Cloud teams", "with the list there")
    })

  // A phone keeps the switch in the menu of the open team, so there focus goes on from the team's name.
  await run("teams open on both sides of a phone", { viewport: phone, stored: device }, async ({ page, focus, press }) => {
    await page.getByRole("heading", { name: "Expeditions" }).waitFor()
    await press("Teams on this device")
    await page.getByRole("heading", { level: 2, name: "Device fixture" }).waitFor()
    await focus("team-title", "in the device team")
    await press("My teams")
    await press("Cloud teams")
    await page.getByRole("heading", { name: "Expeditions" }).waitFor()
    await focus("Cloud teams", "in the Cloud list")
    await press("Alpha")
    await page.locator("#team-title").waitFor()
    await press("My teams")
    await press("Teams on this device")
    await page.getByRole("heading", { level: 2, name: "Device fixture" }).waitFor()
    await focus("team-title", "in the device team again")
    // Cloud still has its team open.
    await press("My teams")
    await press("Cloud teams")
    await page.getByRole("heading", { level: 2, name: "Alpha" }).waitFor()
    await focus("team-title", "in the Cloud team")
  })

  await run("this device while the account is unavailable", { session: "unavailable" }, async ({ page, button, focus, press }) => {
    await button("Teams on this device").waitFor()
    await press("Teams on this device")
    await page.getByRole("heading", { name: "Start your first team" }).waitFor()
    await focus("teams-title", "on this device")
  })

  await run("the player's own focus wins", {}, async ({ page, server, button, focus, press }) => {
    await page.getByRole("heading", { name: "Expeditions" }).waitFor()
    await press("Teams on this device")
    await page.getByRole("heading", { name: "Start your first team" }).waitFor()
    await button("Create a team").focus()
    await focus("Create a team", "after moving on")
    server.status = 500
    await page.reload()
    await failed(page)
    server.status = 200
    server.delay = 900
    await press("Refresh Cloud teams")
    await button("Teams on this device").focus()
    await page.getByRole("heading", { name: "Expeditions" }).waitFor()
    await focus("Teams on this device", "after the refresh")
  })

  for (const [size, viewport] of Object.entries({ desktop, phone }))
    await run("refresh after a failed load, " + size, { viewport }, async ({ page, server, ok, focus, press }) => {
      server.status = 500
      await page.reload()
      await failed(page)
      ok(await page.evaluate(() => document.activeElement === document.body), "a failed load moved focus")
      // Failing again leaves the player where they can press it once more.
      server.delay = 900
      await press("Refresh Cloud teams")
      await focus("Refresh Cloud teams", "while it loads")
      await page.waitForTimeout(900)
      await failed(page)
      await focus("Refresh Cloud teams", "after failing again")
      server.status = 200
      await page.keyboard.press("Enter")
      await focus("Refresh Cloud teams", "while it loads again")
      await page.getByRole("heading", { name: "Expeditions" }).waitFor()
      await focus("Refresh Cloud teams", "once loaded")
      // With the teams there it works as before, and a refresh that fails is the same case backwards.
      const { reads } = server
      await page.keyboard.press("Enter")
      await page.waitForTimeout(1000)
      ok(server.reads === reads + 1, "the button did not refresh")
      await focus("Refresh Cloud teams", "after an ordinary refresh")
      server.status = 500
      await page.keyboard.press("Enter")
      await failed(page)
      await focus("Refresh Cloud teams", "after a refresh that failed")
    })

  await run("refresh from the menu of a phone", { viewport: phone }, async ({ page, server, focus, press }) => {
    await press("Alpha")
    await page.locator("#team-title").waitFor()
    await press("My teams")
    server.status = 500
    await press("Refresh Cloud teams")
    await failed(page)
    await focus("Refresh Cloud teams", "after a refresh that failed")
    server.status = 200
    await page.keyboard.press("Enter")
    await page.getByRole("heading", { level: 2, name: "Alpha" }).waitFor()
    await focus("team-title", "with the team open again")
  })

  if (failures.length) throw new Error("\n" + failures.join("\n") + "\n(passed: " + (report.join(", ") || "none") + ")")
  return report.join("\n")
}
