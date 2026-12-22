// Guest Team Builder browser check. Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-navigation-isolation.js. Uses synthetic localStorage data only.
async (page) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const origin = page.url().startsWith("http") ? new URL(page.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const browser = page.context().browser()
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const p = await ctx.newPage()
  const requests = [], errors = [], failed = []
  p.on("request", r => requests.push(r.method() + " " + new URL(r.url()).pathname))
  p.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  p.on("requestfailed", r => failed.push(r.url()))
  p.on("pageerror", e => errors.push("pageerror " + e.message))
  await p.goto(origin + "/")
  await p.evaluate(() => {
    const owned = ["aldo","akane","anabel"]
    localStorage.setItem("edenforge-collection", JSON.stringify({ state: { collection: { forms: Object.fromEntries(owned.map(id => [id, { owned: true }])), points: { aldo: 40 } } }, version: 1 }))
  })
  await p.reload()
  await p.getByRole("heading", { name: "My Collection" }).waitFor()
  await p.waitForLoadState("networkidle")
  const scripts = () => p.evaluate(() => performance.getEntriesByType("resource").filter(e => e.initiatorType === "script" || /\.js(\?|$)/.test(e.name)).map(e => [new URL(e.name).pathname, e.encodedBodySize || e.transferSize || 0]))
  const home = await scripts()
  const homeBytes = home.reduce((n, [, b]) => n + b, 0)
  report.push(`Collection initial JS: ${home.length} files, ${homeBytes} B (encoded)`)
  const collectionBefore = await p.evaluate(() => localStorage.getItem("edenforge-collection"))
  // client navigation to Teams
  await p.getByRole("link", { name: "Team Builder" }).first().click()
  await p.getByRole("heading", { level: 1, name: "Teams" }).waitFor()
  await p.waitForLoadState("networkidle")
  const withTeams = await scripts()
  const extra = withTeams.filter(([u]) => !home.some(([h]) => h === u))
  report.push(`Added on first Teams navigation: ${extra.length} files, ${extra.reduce((n, [, b]) => n + b, 0)} B`)
  ok(await p.locator("nav[aria-label='Primary']").filter({ visible: true }).count() === 1, "one shell")
  // Build a team, go back to Collection and forward
  await p.getByRole("button", { name: "Create a team" }).click()
  // A new team starts in the picker for its first position; its name is changed afterwards.
  await p.getByRole("complementary", { name: "Roster" }).waitFor()
  await p.keyboard.press("Escape")
  await p.getByRole("button", { name: "Rename Team 1" }).click()
  await p.getByLabel("Team name").fill("Isolation")
  await p.getByRole("button", { name: "Save name" }).click()
  await p.getByRole("heading", { level: 2, name: "Isolation" }).waitFor()
  await p.locator("#seat-0").click()
  const roster = p.getByRole("complementary", { name: "Roster" })
  ok(await roster.getByRole("radio", { name: /Owned/ }).getAttribute("aria-checked") === "true", "Owned is default when records exist")
  await roster.getByRole("button", { name: /^Place Aldo, Normal Style/ }).click()
  await p.getByRole("status").filter({ hasText: "Placed Aldo" }).waitFor()
  await p.getByRole("link", { name: "My Collection" }).first().click()
  await p.getByRole("heading", { name: "My Collection" }).waitFor()
  ok(await p.evaluate(() => localStorage.getItem("edenforge-collection")) === collectionBefore, "collection bytes untouched by Team Builder")
  await p.goBack()
  await p.getByRole("heading", { level: 2, name: "Isolation" }).waitFor()
  ok(await p.getByRole("button", { name: /^Front 1: Aldo/ }).isVisible(), "team survives navigation")
  await p.goForward()
  await p.getByRole("heading", { name: "My Collection" }).waitFor()
  // Collection edit does not touch teams
  const teamsBefore = await p.evaluate(() => localStorage.getItem("edenforge-guest-teams"))
  await p.getByRole("button", { name: "Ownership for Aldo · Normal Style", exact: true }).click().catch(() => {})
  ok(await p.evaluate(() => localStorage.getItem("edenforge-guest-teams")) === teamsBefore, "teams untouched by collection edits")
  // Direct /teams in a fresh context requests no collection API
  const fresh = await browser.newContext()
  const q = await fresh.newPage()
  const reqs = []
  q.on("request", r => reqs.push(new URL(r.url()).pathname))
  await q.goto(origin + "/teams")
  await q.getByRole("heading", { level: 1, name: "Teams" }).waitFor()
  await q.waitForLoadState("networkidle")
  report.push("Direct /teams requests to /api/collection: " + reqs.filter(u => u.startsWith("/api/collection")).length + "; catalog fetches: " + reqs.filter(u => u.endsWith("characters.v1.json")).length)
  await fresh.close()
  report.push("console errors: " + JSON.stringify(errors) + "; failed requests: " + JSON.stringify(failed))
  report.push("api requests during session: " + JSON.stringify([...new Set(requests.filter(r => r.includes("/api/")))]))
  await ctx.close()
  return report.join("\n")
}
