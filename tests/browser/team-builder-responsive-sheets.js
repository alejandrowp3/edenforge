// Guest Team Builder browser check. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-responsive-sheets.js. Uses synthetic localStorage data only.
async (opener) => {
  // Destructive suite: local origin only, and always in its own disposable browser context.
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const disposable = await opener.context().browser().newContext()
  const page = await disposable.newPage()
  await page.goto(origin + "/teams")
  try {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const library = { id: "lib-1", selectedId: "t1", teams: [
    { revision: 3, team: { version: 1, id: "t1", name: "Shade Team", purpose: "Superboss",
      slots: [
        { intent: "Opening support", assignment: { id: "a1", formId: "aldo", notes: "Open with the zone skill" } },
        { assignment: { id: "a2", formId: "akane-ac" } },
        { intent: "Sustain", assignment: { id: "a3", formId: "anabel-es" } },
        { intent: "Main damage", assignment: { id: "a4", formId: "dewey-ac-as" } },
        { intent: "Swap-in", assignment: null },
        { assignment: null } ],
      sidekicks: { main: null, sub: null } } } ] }
  await page.evaluate((library) => {
    localStorage.clear()
    const owned = ["aldo","aldo-as","akane","akane-ac","alma","anabel","anabel-es","aisha","dewey-ac","dewey-ac-as"]
    localStorage.setItem("edenforge-collection", JSON.stringify({ state: { collection: { forms: Object.fromEntries(owned.map(id => [id, { owned: true }])), points: {} } }, version: 1 }))
    localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library }))
  }, library)
  const slots = () => page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots)
  // ---- mobile 390
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + "/teams")
  await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
  await page.getByRole("button", { name: /^Reserve 1: empty/ }).click()
  const picker = page.getByRole("dialog", { name: "Roster" })
  await picker.waitFor()
  report.push("fullscreen picker: " + JSON.stringify(await picker.evaluate(el => { const r = el.getBoundingClientRect(); return [r.width, r.height] })))
  await picker.getByLabel("Search by name, element, weapon or style").fill("alma")
  await page.screenshot({ path: ".playwright-cli/s4-mobile-picker.png" })
  await picker.getByRole("button", { name: /^Place Alma/ }).first().click().catch(async () => {
    await picker.getByRole("radio", { name: /All forms/ }).click()
    await picker.getByRole("button", { name: /^Place Alma, Normal Style/ }).click()
  })
  await page.getByRole("status").filter({ hasText: "Placed Alma in Reserve 1" }).waitFor()
  ok((await slots())[4].assignment.formId === "alma", "alma in reserve 1")
  ok((await slots())[4].intent === "Swap-in", "intent kept")
  // The picker moves on to the other reserve; leaving it returns to that position.
  await page.getByRole("heading", { level: 2, name: "Choose for position VI" }).waitFor()
  await picker.getByRole("button", { name: "Done" }).click()
  await picker.waitFor({ state: "detached" })
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id) === "seat-5", "focus returned to the last position, got " + await page.evaluate(() => document.activeElement && document.activeElement.id))
  // Move Reserve 1 earlier via sheet
  await page.getByRole("button", { name: /^Reserve 1: Alma/ }).click()
  const s2 = page.getByRole("dialog", { name: "Alma" })
  await s2.waitFor()
  await s2.getByLabel(/^Note for Alma/).fill("Phase two swap")
  await s2.getByLabel(/^Note for Alma/).blur()
  await page.waitForTimeout(300)
  ok((await slots())[4].assignment.notes === "Phase two swap", "note saved")
  await s2.getByRole("button", { name: "Move to another position" }).click()
  await page.screenshot({ path: ".playwright-cli/s4-mobile-sheet-move.png" })
  await s2.getByRole("button", { name: /^Front 4/ }).click()
  await page.getByRole("status").filter({ hasText: /Swapped Alma with Dewey/ }).waitFor()
  const after = await slots()
  ok(after[3].assignment.formId === "alma" && after[4].assignment.formId === "dewey-ac-as", "swap result")
  ok(after[3].intent === "Main damage" && after[4].intent === "Swap-in", "intents stay with positions")
  ok(after[3].assignment.notes === "Phase two swap", "note moved with the character")
  // Undo
  await page.getByRole("button", { name: "Undo" }).click()
  await page.getByRole("status").filter({ hasText: "Undone." }).waitFor()
  const undone = await slots()
  ok(undone[4].assignment.formId === "alma" && undone[3].assignment.formId === "dewey-ac-as", "undo restored")
  report.push("mobile ok")
  // ---- tablet 820 drawer
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.goto(origin + "/teams")
  await page.getByRole("button", { name: /^Front 2: Akane/ }).click()
  // The character's own drawer, in the same place as the picker's.
  const about = page.getByRole("dialog", { name: /^Akane/ })
  await about.waitFor()
  await page.getByRole("button", { name: "Replace" }).click()
  const drawer = page.getByRole("dialog", { name: "Roster" })
  await drawer.waitFor()
  report.push("drawer width: " + await drawer.evaluate(el => el.getBoundingClientRect().width))
  await page.screenshot({ path: ".playwright-cli/s4-tablet-drawer.png" })
  await page.keyboard.press("Escape")
  await drawer.waitFor({ state: "detached" })
  // One step at a time: back to the character, then to the position.
  await about.waitFor()
  await page.waitForTimeout(400)
  ok(await page.evaluate(() => !!document.activeElement.closest("dialog[open]")), "focus is not in the character's drawer")
  await page.keyboard.press("Escape")
  await about.waitFor({ state: "detached" })
  await page.waitForTimeout(250)
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id) === "seat-1", "focus back on Front 2 seat after Escape: " + await page.evaluate(() => document.activeElement && document.activeElement.id))
  return report.join("\n")
  } finally { await disposable.close() }
}
