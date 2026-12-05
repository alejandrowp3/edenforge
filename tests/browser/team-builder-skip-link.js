// Guest Team Builder skip link. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-skip-link.js
async (page) => {
  const fail = (message) => { throw new Error("FAIL: " + message) }
  await page.goto(new URL("/teams", page.url()).href)
  await page.getByRole("heading", { level: 1, name: "Teams" }).waitFor()
  const link = page.getByRole("link", { name: "Skip to Team Builder" })
  if ((await page.getByRole("link", { name: "Skip to collection" }).count()) !== 0) fail("collection label shown on /teams")
  await page.keyboard.press("Tab")
  if (!(await link.evaluate((el) => el === document.activeElement))) fail("skip link is not the first tab stop")
  await page.keyboard.press("Enter")
  const focus = await page.evaluate(() => ({ tag: document.activeElement.tagName, id: document.activeElement.id }))
  if (focus.tag !== "MAIN" || focus.id !== "roster") fail("focus went to " + JSON.stringify(focus))
  if ((await page.locator("main#roster").getByRole("heading", { level: 1, name: "Teams" }).count()) !== 1) fail("main does not contain the Team Builder")
  await page.goto(new URL("/", page.url()).href)
  await page.getByRole("link", { name: "Skip to collection" }).waitFor({ state: "attached" })
  return "skip link ok"
}
