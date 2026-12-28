// Slow, lost and late Cloud replies while the player keeps going, and what a Cloud Undo leaves out. Synthetic session and Teams replies only.
// Needs accounts configured with placeholder values and EDENFORGE_CLOUD_TEAMS_DEVELOPMENT=1. Usage:
// playwright-cli -s=<session> open http://localhost:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/cloud-workspace-late-replies.js
async (opener) => {
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const browser = opener.context().browser()
  const report = []
  const uuid = (group, n) => group + "0000000-0000-4000-8000-" + String(n).padStart(12, "0")
  const slots = (forms) => Array.from({ length: 6 }, (_, i) => ({ assignment: forms[i] ? { id: uuid(3, i + 1), formId: forms[i] } : null }))
  const entry = (n, name, forms) => ({ revision: 1, team: { version: 1, id: uuid(2, n), name, slots: slots(forms), sidekicks: { main: null, sub: null } } })
  async function run(name, forms, flow, viewport = { width: 1440, height: 900 }) {
    const context = await browser.newContext({ viewport })
    const server = { teams: forms ? [entry(1, "Alpha", forms)] : [], delay: 0, lose: false, refuse: false, edits: [], seen: new Map(), next: 100, owned: [], points: {}, reads: 0, unread: false }
    await context.route("**/api/collection", (route) => {
      server.reads++
      const owned = Object.fromEntries(server.owned.map((id) => [id, { owned: true, stellar: true }]))
      return route.fulfill(server.unread ? { status: 503, json: {} } : { json: { revision: 1, collection: { forms: owned, points: server.points } } })
    })
    await context.route("**/api/auth/session", (route) => route.fulfill({ json: { cloud: true, account: { id: "test", email: "test@example.invalid", name: "Test", expiresAt: new Date(Date.now() + 9e8).toISOString() } } }))
    const apply = (operation) => {
      if (operation.kind === "create") {
        const made = entry(++server.next, operation.name, [])
        server.teams.unshift(made)
        return { teamId: made.team.id, revision: 1 }
      }
      const found = server.teams.find((item) => item.team.id === operation.teamId)
      server.edits.push(operation.edit)
      const edit = operation.edit, all = found.team.slots
      if (edit.kind === "assign") all[edit.position].assignment = { id: uuid(3, ++server.next), formId: edit.formId, notes: edit.notes }
      else if (edit.kind === "remove") all[edit.position].assignment = null
      else if (edit.kind === "notes") all[edit.position].assignment.notes = edit.notes
      else if (edit.kind === "intent") all[edit.position].intent = edit.intent
      else if (edit.kind === "build") all[edit.position].assignment.build = edit.build
      else throw new Error("Unexpected edit " + edit.kind)
      return { teamId: found.team.id, revision: ++found.revision }
    }
    await context.route("**/api/teams", async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { generation: uuid(1, 1), teams: server.teams } })
      const command = route.request().postDataJSON()
      if (server.refuse) {
        server.refuse = false
        await new Promise((done) => setTimeout(done, 300))
        return route.fulfill({ status: 422, json: { error: "invalid" } })
      }
      if (!server.seen.has(command.commandId)) server.seen.set(command.commandId, apply(command.operation))
      const lost = server.lose
      server.lose = false
      await new Promise((done) => setTimeout(done, server.delay))
      if (lost) return route.abort("failed").catch(() => {})
      return route.fulfill({ json: { generation: uuid(1, 1), commandId: command.commandId, teams: [server.seen.get(command.commandId)] } }).catch(() => {})
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const ok = (c, m) => { if (!c) throw new Error("FAIL " + m) }
    const tools = {
      page, server, ok,
      heading: (text) => page.getByRole("heading", { level: 2, name: text, exact: true }).waitFor(),
      pick: async (words) => { await page.keyboard.type(words); await page.keyboard.press("Enter") },
      focus: () => page.evaluate(() => document.activeElement.id || document.activeElement.getAttribute("aria-label") || document.activeElement.tagName),
      saved: () => page.getByText("Saved to Cloud.", { exact: true }).first().waitFor(),
    }
    try {
      await page.goto(origin + "/teams")
      if (forms) {
        await page.getByRole("button", { name: "Alpha", exact: true }).click()
        await page.locator("#team-title").waitFor()
      } else await page.getByRole("heading", { name: "Start your first team" }).waitFor()
      await flow(tools)
      report.push(name + " ok")
    } catch (error) {
      throw new Error(name + ": " + error.message)
    } finally { await context.close() }
  }

  await run("slow replace leaves the next picker alone", ["aldo", "shion"], async ({ page, server, ok, heading, pick, focus }) => {
    server.delay = 900
    await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await page.getByText("Replacing Aldo, Normal Style").waitFor()
    await pick("akane")
    await page.locator("#seat-2").click()
    await heading("Choose for position III")
    await page.keyboard.type("anabel")
    await page.getByText("Replaced Aldo in Front 1 with Akane.").waitFor()
    await page.waitForTimeout(300)
    await heading("Choose for position III")
    ok(await page.locator("#roster-search").inputValue() === "anabel" && await focus() === "roster-search", "the search was lost")
  })

  await run("slow undo", [null, "shion"], async ({ page, server, ok, heading, pick, focus }) => {
    const undo = page.getByRole("button", { name: "Undo" })
    await page.locator("#seat-0").click()
    await heading("Choose for position I")
    await pick("aldo")
    await heading("Choose for position III")
    server.delay = 900
    await undo.click()
    await page.getByText("Saving to Cloud… Waiting for confirmation.").waitFor()
    // It goes back to the position it emptied, ready to choose again.
    await heading("Choose for position I")
    await page.waitForTimeout(150)
    ok(await focus() === "roster-search", "undo left focus on " + await focus())
    server.delay = 0
    await pick("aldo")
    await heading("Choose for position III")
    server.delay = 900
    // Not when the player has opened another position meanwhile.
    await undo.click()
    await page.locator("#seat-4").click()
    await page.getByText("Undone.").waitFor()
    await page.waitForTimeout(300)
    await heading("Choose for position V")
    ok(server.teams[0].team.slots[0].assignment === null, "undo was not saved")
  })

  await run("lost reply on a phone", ["aldo", "shion", "akane"], async ({ page, server, ok, heading, saved }) => {
    const sheet = page.getByRole("dialog", { name: "Roster" })
    await page.locator("#seat-3").click()
    await heading("Choose for position IV")
    await page.locator("#roster-search").fill("anabel")
    await page.keyboard.press("Enter")
    await heading("Frontline complete")
    // Undo from the finished step: its recovery is in the same sheet.
    server.lose = true
    await sheet.getByRole("button", { name: "Undo" }).click()
    await sheet.getByRole("button", { name: "Retry exact save" }).waitFor()
    ok(await page.locator("[data-cloud-status] button").count() === 0 && await page.locator("[data-save-recovery] button").count() > 0, "the phone does not tell it once, by the team")
    await sheet.getByRole("button", { name: "Retry exact save" }).click()
    await saved()
    await page.waitForTimeout(300)
    ok(await sheet.getByText("Save outcome unknown", { exact: false }).count() === 0, "the notice outlived the retry")
    ok(server.teams[0].team.slots[3].assignment === null && server.teams[0].revision === 3, "the retry was applied twice")
  }, { width: 390, height: 844 })

  await run("equipment list with a slow save", ["mariel"], async ({ page, server, ok, focus }) => {
    const board = page.getByRole("dialog", { name: "Equipment for Mariel" })
    const rows = board.getByRole("group", { name: "Grastas results" }).getByRole("listitem").getByRole("button")
    const title = (text) => board.getByRole("heading", { level: 3, name: text, exact: true }).waitFor()
    const grastas = () => server.teams[0].team.slots[0].assignment.build?.grastas ?? []
    await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Edit equipment" }).click()
    await board.getByRole("button", { name: "Add Grasta, slot 1" }).click()
    await rows.first().waitFor()
    await page.waitForTimeout(550)
    // While a choice is being saved the list takes no other one, and moves on once it is confirmed.
    server.delay = 900
    await rows.nth(0).click()
    await rows.nth(4).click({ force: true })
    ok(await rows.nth(4).getAttribute("aria-disabled") === "true", "the list does not say it is saving")
    await title("Choose Grasta for slot 1 of 4")
    await title("Choose Grasta for slot 2 of 4")
    ok(server.edits.length === 1 && grastas().length === 1, "saved " + JSON.stringify(server.edits))
    ok((await focus()).length > 0 && await page.evaluate(() => document.activeElement.type) === "search", "focus " + await focus())
    // A refused choice says so in the list, which keeps the search and the slot.
    server.delay = 0
    server.refuse = true
    await page.keyboard.type("banquet")
    await page.keyboard.press("Enter")
    await board.getByRole("alert").waitFor()
    await title("Choose Grasta for slot 2 of 4")
    ok(await board.getByRole("searchbox").inputValue() === "banquet" && grastas().length === 1, "after a refusal " + grastas().length)
    await page.keyboard.press("Enter")
    await title("Choose Grasta for slot 3 of 4")
    ok(grastas().length === 2 && grastas()[1].id === "banquet-of-invincibility", "retry left " + JSON.stringify(grastas()))
    // Going back while a replacement is being saved leaves one Grasta, not both. The slots wait for the answer.
    await page.keyboard.press("Escape")
    server.delay = 1200
    const [old] = grastas()
    await board.getByRole("button", { name: /^Grastas 1: / }).click()
    await title("Change Grasta")
    // A press in the same place within half a second would count as a double click.
    await page.waitForTimeout(550)
    await rows.nth(7).click()
    await board.getByRole("button", { name: "Equipment", exact: true }).click()
    const weapon = board.getByRole("button", { name: "Add weapon, slot 1" })
    ok(await weapon.isDisabled(), "a slot can be pressed during a save")
    await page.waitForFunction(() => document.activeElement.closest("[data-slots='grastas']"))
    // A refusal that arrives on the slots is in sight, however far down they are.
    server.refuse = true
    await page.waitForTimeout(550)
    await board.getByRole("button", { name: /^Remove .* from Grastas$/ }).last().click()
    await board.getByRole("alert").waitFor()
    await board.locator("[data-slots='special']").scrollIntoViewIfNeeded()
    const told = await board.getByRole("alert").evaluate((el) => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.x + 20, box.y + box.height / 2)) })
    ok(told && grastas().length === 2, "the refusal is out of sight, or removed " + grastas().length)
    await weapon.click()
    await title("Choose weapon")
    await page.waitForTimeout(1500)
    await title("Choose weapon")
    ok(grastas().length === 2 && grastas()[0].id !== old.id && grastas()[1].id === "banquet-of-invincibility", "replacing left " + JSON.stringify(grastas()))
    // A choice refused after closing the equipment is told on the page.
    server.delay = 0
    server.refuse = true
    await board.getByRole("group", { name: "Weapon results" }).getByRole("listitem").nth(9).getByRole("button").click()
    await page.keyboard.press("Escape")
    await board.getByRole("button", { name: "Close dialog" }).click()
    await page.getByText("Your last equipment change was not saved.", { exact: false }).first().waitFor()
    ok(!server.teams[0].team.slots[0].assignment.build.weapon, "a refused weapon was saved")
  })

  for (const [name, viewport] of [["equipment", { width: 1440, height: 900 }], ["equipment on a phone", { width: 390, height: 844 }]])
    await run(name, ["aldo"], async ({ page, server, ok, focus }) => {
      const seat = () => server.teams[0].team.slots[0].assignment
      Object.assign(seat(), { notes: "Opens the fight", build: { weapon: { kind: "user-defined", name: "Test Blade" } } })
      await page.reload()
      await page.getByRole("button", { name: "Alpha", exact: true }).click()
      const remove = page.getByRole("button", { name: "Remove", exact: true })
      const ask = page.getByRole("dialog", { name: "Remove the character in Front 1?" })
      const open = async () => { if (!(await remove.count())) await page.locator("#seat-0").click(); await remove.click(); await ask.waitFor() }
      // The Cloud command that puts a character back has no equipment, so this asks first.
      await open()
      await ask.getByText(/also removes its character note and equipment\. Undo cannot bring back the equipment\./).waitFor()
      await page.waitForTimeout(400)
      await page.screenshot({ path: ".playwright-cli/continuous-picking/cloud-" + name.replaceAll(" ", "-") + ".png" })
      await ask.getByRole("button", { name: "Cancel" }).click()
      await ask.waitFor({ state: "detached" })
      ok(server.edits.length === 0 && seat().build, "Cancel changed the team")
      await open()
      await ask.getByRole("button", { name: "Remove from Front 1" }).click()
      await page.getByText("Removed Aldo from Front 1.").waitFor()
      ok(seat() === null, "nothing was removed")
      await page.getByRole("button", { name: "Undo" }).click()
      await page.getByText("Undone, without the equipment.").waitFor()
      ok(seat().formId === "aldo" && seat().notes === "Opens the fight" && !("build" in server.edits.at(-1)), "Undo sent " + JSON.stringify(server.edits.at(-1)))
      // Without equipment Undo is exact again, so nothing is asked.
      if (!(await remove.count())) await page.locator("#seat-0").click()
      await remove.click()
      await page.getByText("Removed Aldo from Front 1.").waitFor()
      ok(await ask.count() === 0, "asked with nothing to lose")
      // Refused, and so not saved: the same Undo is still there, with the focus, and works.
      server.refuse = true
      // Remove gives focus back a moment after its message; nobody presses Undo within it.
      await page.waitForTimeout(400)
      await page.getByRole("button", { name: "Undo" }).press("Enter")
      await page.waitForTimeout(900)
      ok(seat() === null && await focus() === "team-undo", "after a refused Undo, focus is on " + await focus())
      await page.getByRole("button", { name: "Undo" }).press("Enter")
      await page.getByText("Undone.", { exact: true }).waitFor()
      ok(seat().notes === "Opens the fight", "the note was lost")
    }, viewport)

  // Every control is off while Cloud saves the note; the suggestion pressed meanwhile is saved after it.
  await run("note, then a suggestion", ["aldo"], async ({ page, server, ok }) => {
    const slot = () => server.teams[0].team.slots[0]
    await page.locator("#seat-0").click()
    await page.getByLabel(/^Note for Aldo/).pressSequentially("Opens the fight")
    await page.getByRole("button", { name: "Healer", exact: true }).click()
    await page.waitForTimeout(1500)
    ok(slot().assignment.notes === "Opens the fight" && slot().intent === "Healer", "note and suggestion left " + JSON.stringify(slot()))
    ok(server.edits.length === 2 && await page.locator("dialog[open], section").getByRole("alert").count() === 0, "sent " + JSON.stringify(server.edits))
    const kept = await page.evaluate(() => document.activeElement?.textContent)
    ok(kept === "Healer", "focus is on " + kept)
  }, { width: 390, height: 844 })

  // The player does not have to stay for it: the suggestion is saved wherever they go meanwhile.
  const leaving = {
    "another position": (page) => page.locator("#seat-1").click(),
    "another team": (page) => page.getByRole("button", { name: "Beta", exact: true }).click(),
    "a narrower window": (page) => page.setViewportSize({ width: 1100, height: 900 }),
  }
  for (const [where, leave] of Object.entries(leaving))
    await run("suggestion, then " + where, ["aldo", "shion"], async ({ page, server, ok }) => {
      server.teams.push(entry(2, "Beta", ["akane"]))
      await page.reload()
      await page.getByRole("button", { name: "Alpha", exact: true }).click()
      const alpha = server.teams[0]
      server.delay = 700
      await page.locator("#seat-0").click()
      await page.getByLabel(/^Note for Aldo/).pressSequentially("Opens the fight")
      await page.getByRole("button", { name: "Healer", exact: true }).click()
      await page.waitForTimeout(150)
      await leave(page)
      await page.waitForTimeout(2200)
      const slot = alpha.team.slots[0]
      ok(slot.assignment.notes === "Opens the fight" && slot.intent === "Healer" && server.edits.length === 2, "left " + JSON.stringify(slot) + " after " + JSON.stringify(server.edits))
    })

  // Refused once its field is gone or hidden: the page says it, because nothing else can.
  const unsaved = async (page) => {
    const said = page.getByRole("status").filter({ hasText: /What you last typed was not saved\. The Cloud team change was rejected/ }).first()
    await said.waitFor()
    // Each refusal has to be told anew.
    await page.getByRole("button", { name: "Dismiss message" }).first().click()
    await said.waitFor({ state: "detached" })
  }
  await run("refused after leaving", ["aldo", "shion"], async ({ page, server, ok }) => {
    await page.locator("#seat-0").click()
    await page.getByLabel(/^Note for Aldo/).pressSequentially("typed")
    server.refuse = true
    await page.locator("#seat-1").click()
    await unsaved(page)
    await page.getByLabel(/^Note for Shion/).pressSequentially("typed")
    server.refuse = true
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.getByRole("dialog", { name: "Shion" }).waitFor()
    await unsaved(page)
    await page.waitForTimeout(400)
    await page.keyboard.press("Escape")
    await page.getByRole("dialog").waitFor({ state: "detached" })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(400)
    const notes = page.getByLabel(/^Strategy notes/)
    await notes.pressSequentially("Zone first")
    server.refuse = true
    await page.locator("#seat-0").click()
    await unsaved(page)
    await page.keyboard.press("Escape")
    await notes.waitFor()
    ok(await notes.inputValue() === "Zone first" && server.edits.length === 0, "the strategy note was lost")
  })

  await run("lost note, then a suggestion", ["aldo"], async ({ page, server, ok }) => {
    await page.locator("#seat-0").click()
    await page.getByLabel(/^Note for Aldo/).pressSequentially("Opens the fight")
    server.lose = true
    await page.getByRole("button", { name: "Healer", exact: true }).click()
    await page.getByRole("alert").filter({ hasText: /It was waiting for a save that is not confirmed/ }).waitFor()
    await page.getByRole("dialog").getByRole("button", { name: "Retry exact save" }).click()
    await page.getByRole("button", { name: "Healer", exact: true }).click()
    await page.waitForTimeout(700)
    const slot = server.teams[0].team.slots[0]
    ok(slot.assignment.notes === "Opens the fight" && slot.intent === "Healer" && server.edits.length === 2, "left " + JSON.stringify(slot))
    ok(await page.getByRole("dialog").getByRole("alert").count() === 0, "an old error stayed")
  }, { width: 390, height: 844 })

  await run("points of a direct entry", ["mariel"], async ({ page, server, ok }) => {
    // Entering Teams reads the Cloud collection once. When that fails, the equipment says why its slots stay locked.
    const board = page.getByRole("dialog", { name: "Equipment for Mariel" })
    const equipment = async () => {
      if (!(await page.getByRole("button", { name: "Edit equipment" }).count())) await page.locator("#seat-0").click()
      await page.getByRole("button", { name: "Edit equipment" }).click()
      await board.waitFor()
    }
    server.owned = ["mariel"]
    server.points = { mariel: 210 }
    server.unread = true
    server.reads = 0
    await page.reload()
    await page.getByRole("button", { name: "Retry ownership" }).waitFor()
    await page.getByRole("button", { name: "Alpha", exact: true }).click()
    await equipment()
    await board.getByText("could not be read, so the second badge and the fourth Grasta stay locked").waitFor()
    await board.getByText("Reach 200 Light points").waitFor()
    ok(server.reads === 1, "a failed read was repeated " + server.reads)
    server.unread = false
    await board.getByRole("button", { name: "Try again" }).click()
    await board.getByRole("button", { name: "Add Grasta, slot 4" }).waitFor()
    await board.getByRole("button", { name: "Add badge, slot 2" }).waitFor()
    ok(await board.getByText(/^Reach /).count() === 0, "a slot stayed locked")
    await page.keyboard.press("Escape")
    await board.waitFor({ state: "detached" })
    await page.getByRole("button", { name: /^Front 1: Mariel.*Stellar Awakened\.$/ }).waitFor()
    await equipment()
    await board.getByRole("button", { name: "Add Grasta, slot 4" }).waitFor()
    ok(server.reads === 2, "known points were read again " + server.reads)
  })

  await run("lost creation", null, async ({ page, server, ok }) => {
    server.lose = true
    await page.getByRole("button", { name: "Choose a traveller for position III" }).focus()
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: "Retry exact save" }).first().waitFor()
    await page.waitForTimeout(400)
    ok(await page.evaluate(() => document.activeElement.hasAttribute("data-cloud-status")), "focus was lost")
  })
  return report.join("\n")
}
