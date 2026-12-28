// Guest Team Builder with SYNTHETIC signed-in sessions (no real account, no network auth). Usage:
// playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-signed-in-synthetic.js
// /api/auth/session is answered by this script with fabricated accounts; /api/collection is blocked, counted and never written.
// The build must have Managed Auth configured (synthetic values are enough: NEON_AUTH_BASE_URL=https://<any>.neon.tech,
// NEON_AUTH_COOKIE_SECRET, NEON_AUTH_APP_ORIGIN=<origin>), or no account provider is mounted and every session is a
// Guest; this suite then fails waiting for "Ownership unknown" (P10-A R1).
async (opener) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const context = await opener.context().browser().newContext()
  const accounts = {
    a: { id: "synthetic-a", name: "Synthetic A", email: "a@example.invalid", expiresAt: "2099-01-01T00:00:00.000Z" },
    b: { id: "synthetic-b", name: "Synthetic B", email: "b@example.invalid", expiresAt: "2099-01-01T00:00:00.000Z" },
  }
  let current = "a"
  await context.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { account: current ? accounts[current] : null, cloud: true } }))
  await context.route("**/api/collection**", (route) => route.abort())
  try {
    const library = { id: "lib-1", selectedId: "t1", teams: [ { revision: 1, team: { version: 1, id: "t1", name: "Shade Team",
      slots: [ { assignment: { id: "a1", formId: "aldo" } }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null } ],
      sidekicks: { main: null, sub: null } } } ] }
    const collection = JSON.stringify({ state: { collection: { forms: { aldo: { owned: true } }, points: {} } }, version: 1 })
    const page = await context.newPage()
    await page.goto(origin + "/teams")
    await page.evaluate(([l, c]) => { localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: l })); localStorage.setItem("edenforge-collection", c) }, [library, collection])
    const stored = () => page.evaluate(() => [localStorage.getItem("edenforge-guest-teams"), localStorage.getItem("edenforge-collection")])
    const seeded = await stored()
    // Only this page: the other tab reads for itself.
    const collectionCalls = []
    page.on("request", (request) => { if (request.url().endsWith("/api/collection")) collectionCalls.push(request.method() + " " + request.headers()["x-edenforge-account"]) })
    await page.reload()
    await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
    // Signed in as A: ownership is unknown, never taken from the device's guest collection.
    // Said in the team's summary, on the seat and in the panel that takes the summary's place.
    const unknown = async () => {
      await page.getByRole("button", { name: /^Front 1: Aldo.*Ownership unknown/i }).waitFor()
      await page.getByRole("region", { name: "Front 1 editor" }).getByText("Unknown", { exact: true }).first().waitFor()
    }
    await page.getByText(/^Ownership unknown/).first().waitFor()
    await page.locator("#seat-0").click()
    await unknown()
    ok(await page.getByText("Owned", { exact: true }).count() === 0, "no Owned claim while signed in")
    report.push("signed in as A: ownership unknown")
    // Switch to account B from another tab, as a real sign-in would signal it.
    current = "b"
    const other = await context.newPage()
    await other.goto(origin + "/teams")
    await other.evaluate(() => localStorage.setItem("edenforge-auth-change", crypto.randomUUID()))
    await page.waitForTimeout(800)
    if (!(await page.getByRole("region", { name: "Front 1 editor" }).count())) await page.locator("#seat-0").click()
    await unknown()
    ok(await page.getByText("Owned", { exact: true }).count() === 0, "no Owned claim after switching accounts")
    report.push("switched to B: still unknown, no leak from A or the guest collection")
    // The session disappears (expired): ownership stays unknown, not reinterpreted as the guest collection.
    current = null
    await other.evaluate(() => localStorage.setItem("edenforge-auth-change", crypto.randomUUID()))
    await page.waitForTimeout(800)
    ok(await page.getByText("Owned", { exact: true }).count() === 0, "no Owned claim while the session is expired")
    report.push("session expired: ownership still unknown")
    // A fresh guest load shows the device's own guest collection again.
    await page.reload()
    await page.getByRole("heading", { level: 2, name: "Shade Team" }).waitFor()
    await page.locator("#seat-0").click()
    await page.getByText("Owned", { exact: true }).first().waitFor()
    report.push("fresh guest load: guest ownership shown")
    ok(JSON.stringify(await stored()) === JSON.stringify(seeded), "team and collection bytes unchanged by sessions")
    // One read for each account, and a failed one is not repeated.
    ok(collectionCalls.join() === "GET synthetic-a,GET synthetic-b", "unexpected /api/collection requests: " + collectionCalls.join())
    report.push("one Collection read per entry; stored bytes unchanged")
    return report.join("\n")
  } finally { await context.close() }
}
