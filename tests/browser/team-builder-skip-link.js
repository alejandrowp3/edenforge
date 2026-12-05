// Guest Team Builder skip link. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-skip-link.js
async (opener) => {
  // Destructive suite: local origin only, and always in its own disposable browser context.
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const disposable = await opener.context().browser().newContext()
  const page = await disposable.newPage()
  await page.goto(origin + "/teams")
  try {
  const fail = (message) => { throw new Error("FAIL: " + message) }
  await page.goto(origin + "/teams")
  await page.getByRole("heading", { level: 1, name: "Teams" }).waitFor()
  const link = page.getByRole("link", { name: "Skip to Team Builder" })
  if ((await page.getByRole("link", { name: "Skip to collection" }).count()) !== 0) fail("collection label shown on /teams")
  await page.keyboard.press("Tab")
  if (!(await link.evaluate((el) => el === document.activeElement))) fail("skip link is not the first tab stop")
  await page.keyboard.press("Enter")
  const focus = await page.evaluate(() => ({ tag: document.activeElement.tagName, id: document.activeElement.id }))
  if (focus.tag !== "MAIN" || focus.id !== "roster") fail("focus went to " + JSON.stringify(focus))
  if ((await page.locator("main#roster").getByRole("heading", { level: 1, name: "Teams" }).count()) !== 1) fail("main does not contain the Team Builder")
  await page.goto(origin + "/")
  await page.getByRole("link", { name: "Skip to collection" }).waitFor({ state: "attached" })
  return "skip link ok"
  } finally { await disposable.close() }
}
