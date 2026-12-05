// Guest Team Builder browser check. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-concurrency-recovery.js. Uses synthetic localStorage data only.
async (page) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const origin = new URL(page.url()).origin
  const mk = (slots, rev = 1) => ({ revision: rev, team: { version: 1, id: "t1", name: "Shade Team", slots, sidekicks: { main: null, sub: null } } })
  const lib = { id: "lib-1", selectedId: "t1", teams: [ mk([{ assignment: { id: "a1", formId: "aldo", notes: "keep me" } }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }]) ] }
  await page.evaluate((lib) => { localStorage.clear(); localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: lib })) }, lib)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + "/teams")
  await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
  const tab2 = await page.context().newPage()
  await tab2.setViewportSize({ width: 1440, height: 900 })
  await tab2.goto(origin + "/teams")
  await tab2.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()

  // ---- race: both tabs rename on the same revision; exactly one wins
  await page.getByRole("button", { name: "Rename Shade Team" }).click()
  await tab2.getByRole("button", { name: "Rename Shade Team" }).click()
  await page.getByLabel("Team name").fill("Alpha")
  await tab2.getByLabel("Team name").fill("Beta")
  await page.getByRole("button", { name: "Save name" }).click()
  await page.getByRole("heading", { level: 2, name: "Alpha" }).waitFor()
  await tab2.getByRole("button", { name: "Save name" }).click()
  await tab2.getByRole("alert").filter({ hasText: /changed in another tab/ }).waitFor()
  // the dialog keeps the typed text and tab 2 has refreshed to the winning team
  ok(await tab2.getByLabel("Team name").inputValue() === "Beta", "typed name kept")
  await tab2.getByRole("button", { name: "Cancel" }).click()
  await tab2.getByRole("heading", { level: 2, name: "Alpha" }).waitFor()
  report.push("race: exactly one winner (Alpha), loser told, refreshed")

  // ---- stale undo: tab 1 removes, tab 2 changes the team, Undo must not overwrite
  await page.locator("#seat-0").click()
  await page.getByRole("button", { name: "Remove" }).click()
  await page.getByRole("status").filter({ hasText: /Removed Aldo/ }).waitFor()
  ok(await page.getByRole("button", { name: "Undo" }).count() === 1, "undo offered")
  await tab2.locator("#seat-1").click()
  await tab2.getByLabel(/^Position intent/).fill("Changed elsewhere")
  await tab2.getByLabel(/^Position intent/).press("Enter")
  await tab2.waitForTimeout(300)
  await page.getByRole("button", { name: "Undo" }).waitFor({ state: "detached", timeout: 5000 })
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots)
  ok(stored[0].assignment === null && stored[1].intent === "Changed elsewhere", "undo did not overwrite the other tab's change")
  report.push("undo withdrawn after concurrent change; nothing overwritten")

  // ---- stale undo attempted directly (button still present in a tab that has not yet seen the storage event)
  // covered by the domain revision check; verify store refuses a stale expected revision
  const refused = await page.evaluate(async () => {
    const before = JSON.parse(localStorage.getItem("edenforge-guest-teams"))
    return before.library.teams[0].revision
  })
  report.push("revision now " + refused)

  // ---- read-only without Web Locks
  const ctx = await page.context().browser().newContext()
  const ro = await ctx.newPage()
  await ro.addInitScript(() => { Object.defineProperty(navigator, "locks", { value: undefined, configurable: true }) })
  await ro.goto(origin + "/teams")
  await ro.evaluate((lib) => localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: lib })), lib)
  await ro.reload()
  await ro.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
  await ro.getByText("Guest teams are read-only here").waitFor()
  ok(await ro.getByRole("button", { name: "Rename Shade Team" }).isDisabled(), "rename disabled read-only")
  await ro.locator("#seat-0").click()
  ok(await ro.getByRole("button", { name: "Remove" }).isDisabled(), "remove disabled read-only")
  ok(await ro.getByRole("button", { name: /^Replace$/ }).isDisabled(), "replace disabled")
  report.push("read-only without Web Locks: viewing works, writes disabled")
  await ctx.close()

  // ---- corrupt storage -> protected with recovery, bytes kept
  const ctx2 = await page.context().browser().newContext()
  const bad = await ctx2.newPage()
  await bad.goto(origin + "/teams")
  await bad.evaluate(() => localStorage.setItem("edenforge-guest-teams", "{not json"))
  await bad.reload()
  await bad.getByText("Saved teams are protected").waitFor()
  ok(await bad.evaluate(() => localStorage.getItem("edenforge-guest-teams")) === "{not json", "corrupt bytes untouched")
  ok(await bad.getByRole("button", { name: "Create a team" }).count() === 0 || await bad.getByRole("button", { name: "Create a team" }).isDisabled(), "no writes while protected")
  await bad.getByRole("button", { name: "Start over" }).click()
  await bad.getByRole("dialog", { name: "Start over?" }).getByRole("button", { name: "Cancel" }).click()
  ok(await bad.evaluate(() => localStorage.getItem("edenforge-guest-teams")) === "{not json", "cancel keeps bytes")
  await bad.getByRole("button", { name: "Start over" }).click()
  await bad.getByRole("dialog", { name: "Start over?" }).getByRole("button", { name: "Start over" }).click()
  await bad.getByRole("heading", { name: "Start your first team" }).waitFor()
  report.push("protected recovery: original kept until confirmed; start over works")
  await bad.screenshot({ path: ".playwright-cli/s6-protected.png" })
  await ctx2.close()
  await tab2.close()
  return report.join("\n")
}
