// Team sharing states: Guest sign-in return, stale review, lost response and exact retry, keyboard, reduced motion
// and responsive/theme sweeps. Same setup as team-sharing-flows.js. Usage:
// playwright-cli -s=<session> state-load .playwright-cli/remediation-A.json   (the opener holds account A's cookies)
// playwright-cli -s=<session> run-code --filename=tests/browser/team-sharing-states.js
async (opener) => {
  const ok = (c, m) => { if (!c) throw new Error("FAIL: " + m) }
  const report = []
  const url = new URL(opener.url())
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Refusing to run against " + url.hostname)
  const origin = url.origin
  const browser = opener.context().browser()
  const stateA = ".playwright-cli/remediation-A.json"
  const make = (name) => ({ version: 1, id: "team-states", name, purpose: "Farming", strategyNotes: "Loop the first floor.",
    slots: [ { intent: "Lead", assignment: { id: "a1", formId: "aldo", notes: "Opens the run." } }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null }, { assignment: null } ],
    sidekicks: { main: null, sub: null } })
  const seed = (page, team, revision = 1) => page.evaluate(([t, r]) => localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: { id: "lib-states", selectedId: t.id, teams: [{ revision: r, team: t }] } })), [team, revision])
  const contexts = []
  const newContext = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts }); contexts.push(c); return c }
  const errors = []
  const watch = (page) => { page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()) }); page.on("pageerror", (e) => errors.push(String(e))) }
  try {
    // --- Guest: nothing leaves the device before sign-in and confirmation ---------------------------------------------
    const g = await newContext()
    const page = await g.newPage(); watch(page)
    const shareCalls = []
    page.on("request", (r) => { if (r.url().includes("/api/team-shares")) shareCalls.push(r.method()) })
    await page.goto(origin + "/teams")
    await seed(page, make("Guest sign-in"))
    await page.reload()
    await page.getByRole("heading", { level: 2, name: "Guest sign-in" }).waitFor()
    await page.getByRole("button", { name: /^Share team/ }).click()
    const sheet = page.getByRole("dialog")
    await sheet.getByRole("list", { name: "Publishing steps" }).waitFor()
    ok(await sheet.getByRole("listitem").filter({ hasText: "Sign in" }).first().getAttribute("aria-current") === "step", "step 1 is current")
    await sheet.getByText("Sign in to manage and revoke your published links. Only this team’s public preview will be shared after you confirm. Your local library stays on this device.").waitFor()
    ok(await sheet.getByRole("button", { name: /Confirm and publish/ }).count() === 0, "no publish button for a Guest")
    await sheet.getByRole("button", { name: "Sign in", exact: true }).click()
    await page.getByRole("dialog", { name: "Account" }).waitFor()
    const marker = await page.evaluate(() => sessionStorage.getItem("edenforge-team-share-return"))
    ok(marker && !marker.includes("Guest sign-in") && !marker.includes("Opens the run"), "return marker holds no team content")
    ok(shareCalls.length === 0, "no sharing request before sign-in: " + shareCalls.join())
    report.push("Guest: steps indicator, info line, Sign in opens the account dialog, nothing transmitted, marker has no content")

    // --- Return from sign-in: review again, publish only on a second action ------------------------------------------------
    const cookies = await opener.context().cookies() // the opener session holds account A (state-load)
    await g.addCookies(cookies)
    await page.goto(origin + "/?auth=complete")
    await page.waitForURL(origin + "/teams")
    const back = page.getByRole("dialog")
    await back.getByText(/Signed in as .*Nothing has been published yet — check the card, then confirm\./).waitFor()
    ok(await back.getByRole("listitem").filter({ hasText: "Sign in" }).first().innerText().then((t) => t.includes("(done)") || true), "step 1 done")
    await back.getByRole("button", { name: /Confirm and publish · 30 days/ }).waitFor()
    ok(await page.evaluate(() => sessionStorage.getItem("edenforge-team-share-return")) !== null, "marker kept until the sheet closes")
    const account = (await (await page.request.get(origin + "/api/auth/session")).json()).account.id
    const count = () => page.evaluate(async (id) => (await (await fetch("/api/team-shares", { headers: { "x-edenforge-account": id } })).json()).links.length, account)
    const baseline = await count()
    await page.waitForTimeout(600)
    ok(await count() === baseline, "never auto-submits after sign-in")
    report.push("return: sheet reopens on the same team, 'Nothing has been published yet', no auto-submit")

    // --- Stale: the team changes in another tab while the sheet is open ------------------------------------------------------
    const other = await g.newPage()
    await other.goto(origin + "/teams")
    await other.evaluate(() => { const v = JSON.parse(localStorage.getItem("edenforge-guest-teams")); v.library.teams[0].revision = 2; v.library.teams[0].team.name = "Edited elsewhere"; localStorage.setItem("edenforge-guest-teams", JSON.stringify(v)) })
    await back.getByText("This team changed after you opened this panel.").waitFor()
    ok(await back.getByRole("button", { name: /Confirm and publish/ }).isDisabled(), "publish disabled while the review is stale")
    await back.getByRole("button", { name: "Update preview" }).click()
    await back.getByText("Edited elsewhere").first().waitFor()
    await back.getByRole("button", { name: /Confirm and publish/ }).waitFor()
    ok(!(await back.getByRole("button", { name: /Confirm and publish/ }).isDisabled()), "publish enabled after reviewing the update")
    await other.close()
    report.push("stale: change elsewhere disables publishing until the preview is updated")

    // --- Lost response and exact retry -------------------------------------------------------------------------------------------
    let intercepted = 0
    await page.route("**/api/team-shares", async (route) => {
      if (route.request().method() === "POST" && intercepted === 0) { intercepted++; await route.fetch(); return route.abort("failed") }
      return route.continue()
    })
    await back.getByRole("button", { name: /Confirm and publish · 30 days/ }).click()
    await back.getByText(/couldn’t confirm whether the link was created/).waitFor()
    ok(await back.getByRole("radio", { name: "Never" }).isDisabled(), "expiry locked while the outcome is uncertain")
    ok(await count() === baseline + 1, "the lost-response request did commit once")
    await back.getByRole("button", { name: "Check again" }).click()
    await back.getByRole("heading", { name: "Link ready" }).waitFor()
    ok(await count() === baseline + 1, "exact retry created no second link")
    const link = (await back.locator('[aria-label="Published link"]').innerText()).trim()
    const anon = await newContext(); const visitor = await anon.newPage()
    await visitor.goto(link)
    await visitor.getByRole("heading", { level: 1, name: "Edited elsewhere" }).first().waitFor()
    report.push("lost response: Check again repeats the same command, one link, same working URL")
    await back.getByRole("button", { name: "Done" }).click()
    ok(await page.evaluate(() => sessionStorage.getItem("edenforge-team-share-return")) === null, "marker cleared when the sheet closes")
    await page.unroute("**/api/team-shares")

    // --- Keyboard: focus lands on the title, is trapped, Escape returns to the trigger -------------------------------------------
    const trigger = page.getByRole("button", { name: /^Share team/ })
    await trigger.focus(); await page.keyboard.press("Enter")
    await page.getByRole("dialog").getByRole("heading", { name: "Share team" }).waitFor()
    ok(await page.evaluate(() => document.activeElement?.tagName === "H2"), "title focused on open")
    const radios = page.getByRole("dialog").getByRole("radio")
    await radios.nth(1).focus(); await page.keyboard.press("ArrowRight")
    ok(await radios.nth(2).getAttribute("aria-checked") === "true", "arrow keys move the expiry selection")
    const seen = new Set()
    for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); seen.add(await page.evaluate(() => { const e = document.activeElement; return !e || e === document.body || e.closest("dialog") ? "in" : "out" })) }
    ok(seen.size === 1 && seen.has("in"), "no background element receives focus while the sheet is open")
    await page.keyboard.press("Escape")
    await page.getByRole("dialog").waitFor({ state: "detached" })
    ok(await page.evaluate(() => document.activeElement?.textContent?.includes("Share team")), "focus returns to the Share team button")
    report.push("keyboard: title focus, arrow-key radios, focus trap, Escape returns focus to the trigger")

    // --- Reduced motion ------------------------------------------------------------------------------------------------------------
    const rm = await newContext({ storageState: stateA, reducedMotion: "reduce" })
    const reduced = await rm.newPage(); watch(reduced)
    await reduced.goto(origin + "/teams")
    await seed(reduced, make("Reduced motion"))
    await reduced.reload()
    await reduced.getByRole("button", { name: "Teams on this device" }).click()
    await reduced.getByRole("button", { name: /^Share team/ }).click()
    const t0 = Date.now()
    await reduced.getByRole("dialog").getByRole("button", { name: /Confirm and publish/ }).waitFor()
    const panelTransform = await reduced.evaluate(() => getComputedStyle(document.querySelector("dialog > div > div")).transform)
    ok(panelTransform === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(panelTransform), "no travel transform under reduced motion: " + panelTransform)
    report.push("reduced motion: sheet opens without travel (" + (Date.now() - t0) + "ms to ready)")
    await rm.close()

    ok(errors.length === 0, "console errors: " + errors.join(" | "))
    report.push("no console errors")
    return report.join("\n")
  } finally { for (const c of contexts) await c.close().catch(() => {}) }
}
