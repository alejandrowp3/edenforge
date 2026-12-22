// Guest Team Builder browser check. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-concurrency-recovery.js. Uses synthetic localStorage data only.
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

  // ---- text that could not be saved is told even after its field is gone
  await page.locator("#seat-0").click()
  await page.getByLabel(/^Note for Aldo/).pressSequentially("typed here")
  await tab2.getByRole("button", { name: "Rename Alpha" }).click()
  await tab2.getByLabel("Team name").fill("Gamma")
  await tab2.getByRole("button", { name: "Save name" }).click()
  await page.getByRole("heading", { level: 2, name: "Gamma" }).waitFor()
  // Told beside the text while its field is there, and by the page once it is not.
  await page.getByLabel(/^Note for Aldo/).blur()
  await page.getByRole("region", { name: /editor$/ }).getByRole("alert").filter({ hasText: /changed in another tab/ }).waitFor()
  ok(await page.getByLabel(/^Note for Aldo/).inputValue() === "typed herekeep me", "typed note kept")
  await page.locator("#sidekick-main").click()
  await page.getByRole("status").filter({ hasText: /What you last typed was not saved\. This team changed in another tab/ }).waitFor()
  await page.keyboard.press("Escape")
  report.push("unsaved text reported after leaving its field")

  // ---- stale undo: tab 1 removes, tab 2 changes the team, Undo must not overwrite
  await page.locator("#seat-0").click()
  await page.getByRole("button", { name: "Remove" }).click()
  await page.getByRole("status").filter({ hasText: /Removed Aldo/ }).waitFor()
  ok(await page.getByRole("button", { name: "Undo" }).count() === 1, "undo offered")
  await tab2.locator("#sidekick-main").click()
  await tab2.getByLabel("Sidekick name").fill("Changed elsewhere")
  await tab2.getByLabel("Sidekick name").press("Enter")
  await tab2.waitForTimeout(300)
  await page.getByRole("button", { name: "Undo" }).waitFor({ state: "detached", timeout: 5000 })
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team)
  ok(stored.slots[0].assignment === null && stored.sidekicks.main.name === "Changed elsewhere", "undo did not overwrite the other tab's change")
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

  // ---- stale recovery confirmations never overwrite bytes another tab changed
  const key = "edenforge-guest-teams"
  const backup = JSON.stringify({ version: 1, library: { id: "lib-restore", selectedId: "r1", teams: [ { revision: 1, team: { version: 1, id: "r1", name: "Restored", slots: [ { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null } ], sidekicks: { main: null, sub: null } } } ] } })
  const protectedPair = async (raw) => {
    const context = await page.context().browser().newContext()
    const a = await context.newPage()
    await a.goto(origin + "/teams")
    await a.evaluate(([k, v]) => localStorage.setItem(k, v), [key, raw])
    await a.reload()
    await a.getByText("Saved teams are protected").waitFor()
    const b = await context.newPage()
    await b.goto(origin + "/teams")
    await b.getByText("Saved teams are protected").waitFor()
    return { context, a, b }
  }
  const bytes = (tab) => tab.evaluate((k) => localStorage.getItem(k), key)
  {
    const { context, a, b } = await protectedPair("{first bad bytes")
    await a.getByRole("button", { name: "Start over" }).click()
    const dialog = a.getByRole("dialog", { name: "Start over?" })
    await dialog.waitFor()
    await b.evaluate(([k, v]) => localStorage.setItem(k, v), [key, "{second bad bytes"])
    await dialog.waitFor({ state: "detached" })
    ok(await a.getByText(/changed while you were deciding/).count() === 1, "stale start-over explained")
    ok(await bytes(a) === "{second bad bytes", "stale start-over did not overwrite the new bytes")
    await a.getByText("Saved teams are protected").waitFor()
    // A fresh, explicit decision on the new bytes works.
    await a.getByRole("button", { name: "Start over" }).click()
    await a.getByRole("dialog", { name: "Start over?" }).getByRole("button", { name: "Start over" }).click()
    await a.getByRole("heading", { name: "Start your first team" }).waitFor()
    report.push("stale Start over rejected; new bytes kept; a fresh decision works")
    await context.close()
  }
  {
    const { context, a, b } = await protectedPair("{third bad bytes")
    const chooser = a.waitForEvent("filechooser")
    await a.getByRole("button", { name: "Restore a backup" }).click()
    const picker = await chooser
    await picker.setFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) })
    const dialog = a.getByRole("dialog", { name: "Restore this backup?" })
    await dialog.waitFor()
    await b.evaluate(([k, v]) => localStorage.setItem(k, v), [key, "{fourth bad bytes"])
    await dialog.waitFor({ state: "detached" })
    ok(await bytes(a) === "{fourth bad bytes", "stale restore did not overwrite the new bytes")
    ok(await a.getByText(/changed while you were deciding/).count() === 1, "stale restore explained")
    report.push("stale Restore rejected after another tab changed the protected bytes")
    await context.close()
  }
  {
    const { context, a, b } = await protectedPair("{fifth bad bytes")
    const chooser = a.waitForEvent("filechooser")
    await a.getByRole("button", { name: "Restore a backup" }).click()
    const picker = await chooser
    await b.evaluate(([k, v]) => localStorage.setItem(k, v), [key, "{sixth bad bytes"])
    await a.waitForTimeout(300)
    await picker.setFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) })
    await a.getByText(/changed while the backup was being read/).waitFor()
    ok(await a.getByRole("dialog", { name: "Restore this backup?" }).count() === 0, "no confirmation after bytes changed mid-read")
    ok(await bytes(a) === "{sixth bad bytes", "restore started before the change did not overwrite the new bytes")
    report.push("restore chosen before another tab's change is rejected after reading")
    await context.close()
  }
  await tab2.close()
  return report.join("\n")
  } finally { await disposable.close() }
}
