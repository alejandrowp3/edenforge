// Guest Team Builder browser check. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-keyboard-sidekicks-library.js. Uses synthetic localStorage data only.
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
    { revision: 1, team: { version: 1, id: "t1", name: "Shade Team", purpose: "Superboss",
      slots: [ { intent: "Opening", assignment: { id: "a1", formId: "aldo" } }, { assignment: { id: "a2", formId: "akane-ac" } }, { assignment: { id: "a3", formId: "anabel-es" } }, { assignment: null }, { assignment: null }, { assignment: null } ],
      sidekicks: { main: null, sub: null } } },
    { revision: 1, team: { version: 1, id: "t2", name: "First steps", purpose: "Story progression",
      slots: [ { assignment: { id: "b1", formId: "aisha" } }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null } ],
      sidekicks: { main: null, sub: null } } } ] }
  await page.evaluate((library) => {
    localStorage.clear()
    localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library }))
  }, library)
  const data = () => page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + "/teams")
  await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
  // Without a collection: ownership is unrecorded, not invented.
  ok(await page.getByText("Not recorded").first().isVisible(), "not recorded shown without records")
  // keys 1-6
  await page.locator("#seat-0").focus()
  await page.keyboard.press("2")
  await page.getByRole("region", { name: /Front 2 editor/ }).waitFor()
  ok(await page.evaluate(() => document.activeElement.getAttribute("aria-label")) === "Front 2 editor", "console focused")
  // Alt+ArrowRight reorders Front 2 later
  await page.keyboard.press("Alt+ArrowRight")
  await page.getByRole("status").filter({ hasText: /Moved Akane . Blooming Blade later, to Front 3/ }).waitFor()
  let lib = await data()
  ok(lib.teams[0].team.slots[2].assignment.formId === "akane-ac" && lib.teams[0].team.slots[1].assignment.formId === "anabel-es", "reorder")
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => document.activeElement.id) === "seat-2", "focus on destination seat: " + await page.evaluate(() => document.activeElement.id + "|" + document.activeElement.tagName + "|" + (document.activeElement.getAttribute("aria-label")||"")))
  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)
  ok(await page.evaluate(() => document.activeElement.id) === "seat-2", "focus on seat after Esc")
  ok(await page.getByRole("region", { name: /editor/ }).count() === 0, "console closed")
  // Role of a position nobody has yet: advice can be asked for a gap.
  await page.locator("#seat-3").click()
  await page.getByRole("button", { name: "Set a role for this position" }).click()
  await page.getByLabel(/^Role in position IV/).fill("Healer wanted")
  await page.getByLabel(/^Role in position IV/).press("Enter")
  await page.waitForTimeout(250)
  lib = await data()
  ok(lib.teams[0].team.slots[3].intent === "Healer wanted", "intent saved on empty position")
  // Alter keep both: dewey-ac with dewey-ac-as
  const place = async (seat, query, name, all) => {
    const roster = page.getByRole("complementary", { name: "Roster" })
    if ((await page.getByRole("region", { name: /editor/ }).count()) || (await roster.count())) await page.keyboard.press("Escape")
    await page.locator(seat).click()
    if (all) await roster.getByRole("radio", { name: /All forms/ }).click()
    await roster.getByLabel("Search by name, element, weapon or style").fill(query)
    await roster.getByRole("button", { name }).first().click()
  }
  await place("#seat-3", "dewey", /^Place Dewey · Red Clad Flam., Alter Character in Front 4/, true)
  await page.getByRole("status").filter({ hasText: /Placed Dewey/ }).waitFor()
  await place("#seat-4", "dewey", /^Place Dewey · Red Clad Flam., Alter Another Style in Reserve 1/, true)
  const warn = page.getByRole("dialog", { name: "Two styles of Dewey" })
  await warn.waitFor()
  ok(await warn.getByRole("button", { name: /Replace in Front 4/ }).count() === 1 && await warn.getByRole("button", { name: /Keep both/ }).count() === 1, "alter warning choices")
  await warn.getByRole("button", { name: /Keep both/ }).click()
  await page.getByRole("status").filter({ hasText: /Both styles are kept/ }).waitFor()
  lib = await data()
  ok(lib.teams[0].team.slots[4].assignment.formId === "dewey-ac-as", "keep both stored")
  ok(await page.getByText(/Two forms of one Alter share this party/).isVisible(), "warning shown")
  // Sidekicks
  await page.locator("#sidekick-main").click()
  const sk = page.getByRole("region", { name: /Sidekick editor/ })
  await sk.getByRole("button", { name: "Kumos", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Main Sidekick set to Kumos" }).waitFor()
  await page.locator("#sidekick-sub").click()
  await sk.getByRole("button", { name: "Kumos", exact: true }).click()
  const mv = page.getByRole("dialog", { name: /Kumos is already the Main Sidekick/ })
  await mv.waitFor()
  await mv.getByRole("button", { name: "Move to Sub Sidekick" }).click()
  await page.getByRole("status").filter({ hasText: /Moved Kumos to the Sub Sidekick/ }).waitFor()
  lib = await data()
  ok(lib.teams[0].team.sidekicks.main === null && lib.teams[0].team.sidekicks.sub.formId === "kumos", "sidekick moved")
  await page.locator("#sidekick-main").click()
  await sk.getByLabel("Sidekick name").fill("Event Sidekick")
  await sk.getByLabel("Sidekick style (optional)").fill("seasonal")
  await sk.getByRole("button", { name: "Use this reference" }).click()
  await page.getByRole("status").filter({ hasText: /Main Sidekick set to Event Sidekick/ }).waitFor()
  lib = await data()
  ok(lib.teams[0].team.sidekicks.main.kind === "user-defined", "user-defined stored")
  // Occupied destination: choosing Kumos for Main swaps atomically in one revision
  const revisionBefore = lib.teams[0].revision
  await sk.getByRole("button", { name: "Kumos", exact: true }).click()
  const swap = page.getByRole("dialog", { name: /Kumos is already the Sub Sidekick/ })
  await swap.waitFor()
  await swap.getByRole("button", { name: "Swap Sidekicks" }).click()
  await page.getByRole("status").filter({ hasText: /Swapped Kumos and Event Sidekick/ }).waitFor()
  lib = await data()
  ok(lib.teams[0].team.sidekicks.main.formId === "kumos" && lib.teams[0].team.sidekicks.sub.kind === "user-defined", "sidekick swapped")
  ok(lib.teams[0].revision === revisionBefore + 1, "swap is a single revision")
  // Reload keeps everything
  await page.reload()
  await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
  ok(await page.getByText("Custom name · this team only").first().isVisible(), "user-defined label after reload")
  // Library
  await page.getByRole("button", { name: "Library" }).click()
  await page.getByRole("heading", { name: "Expeditions" }).waitFor()
  await page.getByLabel("Search teams").fill("first")
  ok(await page.getByRole("heading", { level: 3, name: "First steps" }).isVisible() && await page.getByRole("heading", { level: 3, name: "Shade Team" }).count() === 0, "search filters")
  await page.getByLabel("Search teams").fill("")
  await page.screenshot({ path: ".playwright-cli/s5-library.png" })
  await page.getByRole("button", { name: "Duplicate First steps" }).click()
  await page.getByRole("status").filter({ hasText: /Duplicated as/ }).waitFor()
  lib = await data()
  ok(lib.teams.length === 3 && lib.teams[2].team.name === "First steps copy" && lib.selectedId === lib.teams[2].team.id, "duplicate selected")
  ok(lib.teams[2].team.slots[0].assignment.id !== "b1", "copy has new assignment id")
  // Rename
  await page.getByRole("button", { name: "Rename First steps copy" }).click()
  await page.getByLabel("Team name").fill("Copy for Zone")
  await page.getByRole("button", { name: "Save name" }).click()
  await page.getByRole("heading", { level: 2, name: "Copy for Zone" }).waitFor()
  // Delete with confirmation
  await page.getByRole("button", { name: "Delete Copy for Zone" }).click()
  const del = page.getByRole("dialog", { name: /Delete .Copy for Zone./ })
  await del.waitFor()
  await del.getByRole("button", { name: "Cancel" }).click()
  ok((await data()).teams.length === 3, "cancel keeps team")
  await page.getByRole("button", { name: "Delete Copy for Zone" }).click()
  await page.getByRole("dialog", { name: /Delete/ }).getByRole("button", { name: "Delete team" }).click()
  await page.getByRole("status").filter({ hasText: /Deleted/ }).waitFor()
  lib = await data()
  ok(lib.teams.length === 2 && lib.selectedId === "t2", "delete selects neighbour: " + lib.selectedId)
  report.push("flow5 ok")
  return report.join("\n")
  } finally { await disposable.close() }
}
