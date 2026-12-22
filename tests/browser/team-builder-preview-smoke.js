// Guest Team Builder smoke test for a deployed Vercel branch Preview (or a local server). Usage:
// playwright-cli -s=<session> open <preview-url>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-preview-smoke.js
// Runs in its own disposable browser context with synthetic data. Refuses anything that is not localhost or a
// branch/deployment Preview host ("-git-" or a deployment hash on vercel.app), so it cannot touch Production.
async (opener) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const url = opener.url().startsWith("http") ? new URL(opener.url()) : null
  const local = url && ["127.0.0.1", "localhost"].includes(url.hostname)
  const preview = url && /^[a-z0-9-]+-(git-[a-z0-9-]+|[a-z0-9]{9})-[a-z0-9-]+\.vercel\.app$/.test(url.hostname)
  if (!local && !preview) throw new Error("Refusing to run against " + (url ? url.hostname : "an unopened page") + ".")
  const origin = url.origin
  const context = await opener.context().browser().newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const errors = []
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()) })
  try {
    const response = await page.goto(origin + "/teams")
    ok(response && response.ok(), "teams responded " + (response && response.status()))
    await page.getByRole("heading", { level: 1, name: "Teams" }).waitFor()
    await page.getByRole("link", { name: "Skip to Team Builder" }).waitFor({ state: "attached" })
    report.push("route loads with the Team Builder skip link")
    await page.getByRole("button", { name: "Create a team" }).first().click()
    // A new team starts in the picker for its first position; its name is changed afterwards.
    await page.getByRole("complementary", { name: "Roster" }).waitFor()
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Rename Team 1" }).click()
    await page.getByLabel("Team name").fill("Smoke team")
    await page.getByRole("button", { name: "Save name" }).click()
    await page.getByRole("heading", { level: 2, name: "Smoke team" }).waitFor()
    await page.locator("#seat-0").click()
    await page.locator("#roster-search").waitFor()
    await page.locator("#roster-search").fill("Aldo")
    await page.getByRole("button", { name: /^Place Aldo, Normal Style/ }).click()
    await page.getByRole("status").filter({ hasText: /Placed Aldo/ }).waitFor()
    report.push("created a team and placed a character")
    await page.reload()
    await page.getByRole("heading", { level: 2, name: "Smoke team" }).waitFor()
    ok(await page.locator("#seat-0").innerText().then((t) => /Aldo/.test(t)), "placement survives reload")
    report.push("Guest persistence survives reload")
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].revision)
    ok(stored >= 2, "revision advanced: " + stored)
    ok(errors.length === 0, "console errors: " + errors.join(" | "))
    report.push("no console errors")
    await page.screenshot({ path: ".playwright-cli/final/preview-1280.png" })
    return report.join("\n")
  } finally { await context.close() }
}
