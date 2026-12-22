// Guest Team Builder: filling a team without leaving the picker, on a desktop, a tablet drawer and a touch phone.
// Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-continuous-picking.js. Synthetic data only.
async (opener) => {
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const shots = ".playwright-cli/continuous-picking/"
  const report = []
  const browser = opener.context().browser()
  async function run(name, options, flow) {
    const context = await browser.newContext(options)
    // Signed out, whether or not this server has accounts configured.
    await context.route("**/api/auth/session", (route) => route.fulfill({ json: { cloud: false, account: null } }))
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)) })
    page.on("pageerror", (e) => errors.push("pageerror " + e.message))
    const ok = (c, m) => { if (!c) throw new Error("FAIL " + name + ": " + m) }
    const tools = {
      page, ok,
      shot: (n) => page.screenshot({ path: shots + name + "-" + n + ".png" }),
      focus: () => page.evaluate(() => { const a = document.activeElement; return a.id || a.getAttribute("aria-label") || a.textContent.trim().slice(0, 60) || a.tagName }),
      seats: () => page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams.at(-1).team.slots.map((s) => s.assignment && s.assignment.formId)),
      heading: (text) => page.getByRole("heading", { level: 2, name: text, exact: true }).waitFor(),
      status: (text) => page.getByRole("status").filter({ hasText: text }).first().waitFor(),
      top: (selector) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().top)),
      settle: () => page.waitForTimeout(550),
      overflow: () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    }
    try {
      await page.goto(origin + "/teams")
      await page.getByRole("heading", { name: "Start your first team" }).waitFor()
      await flow(tools)
      ok(await tools.overflow() <= 0, "horizontal overflow " + await tools.overflow())
      ok(errors.length === 0, "console errors: " + errors.join(" | "))
      report.push(name + " ok")
    } catch (error) {
      await tools.shot("failed").catch(() => {})
      throw new Error(name + ": " + error.message)
    } finally { await context.close() }
  }

  await run("desktop", { viewport: { width: 1440, height: 900 } }, async ({ page, ok, shot, focus, seats, heading, status, top }) => {
    const role = (seat) => page.evaluate((seat) => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams.at(-1).team.slots[seat].intent, seat)
    const pick = async (words) => { await page.keyboard.type(words); await page.keyboard.press("Enter") }
    await shot("01-empty")
    await page.getByRole("button", { name: "Create a team" }).click()
    await heading("Choose for position I")
    await page.getByRole("heading", { level: 2, name: "Team 1" }).waitFor()
    ok(await focus() === "roster-search", "search has focus on arrival, got " + await focus())
    await page.waitForTimeout(700)
    ok(await page.getByRole("complementary", { name: "Roster" }).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 72 && r.bottom <= innerHeight }), "the whole picker is on screen")
    await shot("02-picker")
    // An empty search never picks, even with Enter.
    await page.keyboard.press("Enter")
    ok((await seats()).every((id) => id === null), "Enter without a search placed someone")
    // The whole front line with the keyboard alone, by name, element, weapon and Light or Shadow.
    await page.waitForTimeout(400)
    const before = await top("#formation-title")
    await pick("aldo")
    await heading("Choose for position II")
    await status("Placed Aldo in Front 1.")
    ok(await focus() === "roster-search" && await page.locator("#roster-search").inputValue() === "", "search is empty and ready")
    ok(await top("#formation-title") === before, "the notice moved the formation from " + before + " to " + await top("#formation-title"))
    await page.keyboard.type("fire katana")
    await page.waitForTimeout(150)
    await shot("03-search")
    await page.keyboard.press("Enter")
    await heading("Choose for position III")
    await pick("shadow bow")
    await heading("Choose for position IV")
    // Undo goes back to the position it emptied.
    await page.getByRole("button", { name: "Undo" }).click()
    await heading("Choose for position III")
    ok((await seats())[2] === null, "undo emptied III")
    await pick("staff water")
    await heading("Choose for position IV")
    await pick("anabel")
    await heading("Frontline complete")
    ok((await seats()).slice(0, 4).every(Boolean) && (await seats())[4] === null, "four in front, reserves untouched")
    ok(await top("#formation-title") === before, "the finished step moved the formation")
    await page.waitForTimeout(700)
    await shot("04-complete")
    await page.getByRole("button", { name: "Add reserves" }).click()
    await heading("Choose for position V")
    // Enter never moves someone who already plays; choosing them in the list does, and leaves their position to fill.
    await pick("aldo")
    await page.getByText("Already in the party: choose a form to move it here.").waitFor()
    ok((await seats())[0] === "aldo" && (await seats())[4] === null, "Enter moved Aldo")
    await page.getByRole("button", { name: /^Place Aldo, Normal Style/ }).click()
    await status("Moved Aldo from Front 1 to Reserve 1.")
    await heading("Choose for position VI")
    await page.getByRole("button", { name: "Undo" }).click()
    await heading("Choose for position V")
    ok((await seats())[0] === "aldo", "undo returned Aldo to I")
    // Escape empties the search first, then leaves; the formation keeps focus.
    await page.keyboard.type("healer")
    await page.getByText("Nothing matches “healer”.").waitFor()
    await shot("05-nothing")
    await page.keyboard.press("Escape")
    ok(await page.locator("#roster-search").inputValue() === "", "Escape cleared the search")
    await page.keyboard.press("Escape")
    await page.getByRole("complementary", { name: "Roster" }).waitFor({ state: "detached" })
    await page.waitForTimeout(200)
    ok(await focus() === "seat-4", "focus back on the position, got " + await focus())
    // Replacing asks nothing when nothing is lost, and Undo is exact.
    await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await page.getByText("Replacing Aldo, Normal Style").waitFor()
    await pick("shion")
    await status("Replaced Aldo in Front 1 with Shion.")
    await page.getByRole("complementary", { name: "Roster" }).waitFor({ state: "detached" })
    ok(await page.getByRole("dialog").count() === 0, "no confirmation without a note")
    await shot("06-replaced")
    await page.getByRole("button", { name: "Undo" }).click()
    await status("Undone.")
    ok((await seats())[0] === "aldo", "undo restored Aldo")
    // With a note it still asks.
    if (!(await page.getByLabel(/^Note for/).count())) await page.locator("#seat-0").click()
    await page.getByLabel(/^Note for/).fill("Opens the fight")
    await page.getByLabel(/^Note for/).blur()
    await page.waitForTimeout(300)
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await pick("shion")
    const ask = page.getByRole("dialog", { name: "Replace the character in Front 1?" })
    await ask.getByText(/also removes its character note\./).waitFor()
    await ask.getByRole("button", { name: "Cancel" }).click()
    ok((await seats())[0] === "aldo", "cancel kept Aldo")
    // A second team also starts in the picker, under an unused name.
    await page.getByRole("button", { name: "New team" }).click()
    await page.getByRole("heading", { level: 2, name: "Team 2" }).waitFor()
    await heading("Choose for position I")
    // Nothing asks about roles, purpose or balance before there is anyone in the team.
    for (const text of ["Set a role for this position", "Composition", "Purpose and strategy"]) ok(await page.getByText(text).count() === 0, text + " in an empty team")
    await pick("aldo")
    await heading("Choose for position II")
    await page.getByRole("button", { name: "Set a role for this position" }).click()
    await page.getByLabel(/^Role in position II/).fill("Buffs")
    await page.getByLabel(/^Role in position II/).press("Enter")
    await page.waitForTimeout(300)
    ok(await role(1) === "Buffs", "typed role saved, got " + await role(1))
    await page.keyboard.press("Escape")
    await page.locator("#seat-2").click()
    await heading("Choose for position III")
    await page.locator("#seat-4").click()
    await heading("Choose for position V")
    // Filters cover weapon and Light or Shadow too.
    await page.getByRole("button", { name: "Filters" }).click()
    await page.getByRole("group", { name: "Weapon" }).getByRole("button", { name: "Katana" }).click()
    await page.getByRole("group", { name: "Light or Shadow" }).getByRole("button", { name: "Shadow" }).click()
    await page.getByRole("button", { name: "Filters · 2" }).waitFor()
    await shot("07-filters")
  })

  await run("hero", { viewport: { width: 1280, height: 800 } }, async ({ page, ok, seats, heading }) => {
    // Every position on the empty table is a way in.
    await page.getByRole("button", { name: "Choose a traveller for position III" }).click()
    await heading("Choose for position III")
    await page.keyboard.type("aldo")
    await page.keyboard.press("Enter")
    await heading("Choose for position IV")
    await page.keyboard.type("akane")
    await page.keyboard.press("Enter")
    // The front line wraps to its first gap.
    await heading("Choose for position I")
    ok((await seats())[2] === "aldo", "Aldo in III")
  })

  await run("repeats", { viewport: { width: 1440, height: 900 } }, async ({ page, ok, seats, heading, status, settle }) => {
    const twice = async (locator, gap) => { await locator.scrollIntoViewIfNeeded(); const b = await locator.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.click(x, y); await page.waitForTimeout(gap); await page.mouse.click(x, y) }
    await page.getByRole("button", { name: "Create a team" }).click()
    await heading("Choose for position I")
    await settle()
    // The second click of a double click is not a choice, even when the list has changed under the pointer.
    await page.keyboard.type("shion")
    await page.waitForTimeout(150)
    await twice(page.locator('[data-form-id="shion"]'), 150)
    await heading("Choose for position II")
    await page.waitForTimeout(300)
    ok(JSON.stringify(await seats()) === JSON.stringify(["shion", null, null, null, null, null]), "double click placed " + JSON.stringify(await seats()))
    // Repeating a search fills the next positions with other characters.
    for (const numeral of ["III", "IV"]) {
      await page.keyboard.type("fire katana")
      await page.keyboard.press("Enter")
      await heading("Choose for position " + numeral)
    }
    const party = await seats()
    ok(party[0] === "shion" && party[1] && party[2] && party[1] !== party[2], "repeated search placed " + JSON.stringify(party))
    // A trait comes before a word inside a name: "light" is not Moonlight Flower.
    await page.keyboard.type("light")
    await page.keyboard.press("Enter")
    await heading("Frontline complete")
    ok(await page.evaluate(async (id) => (await (await fetch("/data/characters.v1.json")).json()).forms.find((f) => f.id === id).lightShadow, (await seats())[3]) === "light", "light placed " + (await seats())[3])
    // Replacing with another style of someone who plays elsewhere switches it there, and still closes the picker.
    await page.locator("#seat-1").click()
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await page.keyboard.type("shion")
    await page.locator('[data-form-id="shion-as"]').click()
    await page.getByRole("dialog").getByRole("button", { name: "Replace in Front 1" }).click()
    await page.getByRole("complementary", { name: "Roster" }).waitFor({ state: "detached" })
    await page.waitForTimeout(250)
    ok(await page.evaluate(() => document.activeElement.id) === "seat-0", "focus after switching a style elsewhere")
    // Pressing Later twice in a row is two moves, not a double click.
    if (!(await page.getByRole("button", { name: "Later, to Front 2" }).count())) await page.locator("#seat-0").click()
    await settle()
    await twice(page.getByRole("button", { name: "Later, to Front 2" }), 200)
    await page.waitForTimeout(400)
    ok((await seats())[2] === "shion-as", "Later twice left " + JSON.stringify(await seats()))
    await settle()
    await twice(page.getByRole("button", { name: "New team" }), 150)
    await page.getByRole("heading", { level: 2, name: "Team 2" }).waitFor()
    await page.waitForTimeout(500)
    await heading("Choose for position I")
    // Opening the picker narrows the formation: the second click must not land on the next position.
    await page.keyboard.press("Escape")
    await page.getByRole("complementary", { name: "Roster" }).waitFor({ state: "detached" })
    await settle()
    await twice(page.locator("#seat-1"), 150)
    await page.waitForTimeout(300)
    await heading("Choose for position II")
  })

  await run("equipment", { viewport: { width: 1440, height: 900 } }, async ({ page, ok, shot, focus, heading, status, settle }) => {
    // Everything stored for position I except the assignment ID, whatever the key order.
    const first = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots[0].assignment, (key, value) => key === "id" ? undefined : value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value))
    await page.getByRole("button", { name: "Create a team" }).click()
    await heading("Choose for position I")
    await page.keyboard.type("aldo")
    await page.keyboard.press("Enter")
    await heading("Choose for position II")
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem("edenforge-guest-teams"))
      Object.assign(saved.library.teams[0].team.slots[0].assignment, { notes: "Opens the fight", build: { weapon: { kind: "user-defined", name: "Test Blade" }, armor: [{ kind: "user-defined", name: "Test Ring" }], grastas: [{ kind: "user-defined", name: "Test Grasta", note: "Two of these" }] } })
      localStorage.setItem("edenforge-guest-teams", JSON.stringify(saved))
    })
    await page.reload()
    const original = await first()
    ok(original.includes("Test Blade") && original.includes("Test Grasta"), "seeded " + original)
    // Removing needs no question here, because Undo brings back the note and the equipment too.
    await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Remove", exact: true }).click()
    await status("Removed Aldo from Front 1.")
    ok(await page.getByRole("dialog").count() === 0 && !(await first()).includes("Test"), "removed at once")
    await page.getByRole("button", { name: "Undo" }).click()
    await status("Undone.")
    ok(await first() === original, "Undo after Remove left " + await first())
    // Replacing still asks, and its Undo is as exact.
    if (!(await page.getByRole("button", { name: "Replace", exact: true }).count())) await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Replace", exact: true }).click()
    await page.keyboard.type("shion")
    await page.keyboard.press("Enter")
    const ask = page.getByRole("dialog", { name: "Replace the character in Front 1?" })
    await ask.getByText(/also removes its character note and equipment\. The position’s role stays\./).waitFor()
    // The button appears where Replace was, and a script is fast enough to look like a double click.
    await settle()
    await ask.getByRole("button", { name: "Replace with Shion" }).click()
    await status("Replaced Aldo in Front 1 with Shion.")
    await page.getByRole("button", { name: "Undo" }).click()
    await status("Undone.")
    ok(await first() === original, "Undo after Replace left " + await first())
    // An Undo that could not be saved stays, and works once the browser can save again.
    if (!(await page.getByRole("button", { name: "Remove", exact: true }).count())) await page.locator("#seat-0").click()
    await page.getByRole("button", { name: "Remove", exact: true }).click()
    await status("Removed Aldo from Front 1.")
    await page.evaluate(() => {
      const save = Storage.prototype.setItem
      Storage.prototype.setItem = function () { Storage.prototype.setItem = save; throw new DOMException("full", "QuotaExceededError") }
    })
    await page.getByRole("button", { name: "Undo" }).press("Enter")
    await status("Browser storage could not save the change.")
    await page.waitForTimeout(200)
    ok(await focus() === "team-undo", "focus left Undo for " + await focus())
    ok(!(await first()).includes("Test"), "a failed Undo changed the team")
    await page.getByRole("button", { name: "Undo" }).press("Enter")
    await status("Undone.")
    ok(await first() === original, "the second Undo left " + await first())
    await page.reload()
    ok(await first() === original, "not saved")
    await page.locator("#seat-0").waitFor()
    for (const name of ["Test Blade", "Test Ring", "Test Grasta"]) await page.getByText(name).first().waitFor()
    await shot("01-restored")
  })

  // The panel opens beside what was pressed: nothing on the page moves, whichever position it is.
  await run("panel", { viewport: { width: 1440, height: 900 } }, async ({ page, ok, shot, focus, heading, settle }) => {
    const role = () => page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots[4].intent)
    await page.getByRole("button", { name: "Create a team" }).click()
    await heading("Choose for position I")
    for (const [name, numeral] of [["aldo", "II"], ["shion", "III"], ["anabel", "IV"]]) {
      await page.keyboard.type(name)
      await page.keyboard.press("Enter")
      await heading("Choose for position " + numeral)
    }
    await page.locator("#seat-4").click()
    await heading("Choose for position V")
    await page.keyboard.type("alma")
    await page.keyboard.press("Enter")
    await heading("Choose for position VI")
    await page.keyboard.press("Escape")
    await page.getByRole("heading", { name: "Composition" }).waitFor()
    await settle()
    for (const id of ["seat-0", "seat-4", "sidekick-sub"]) {
      const target = page.locator("#" + id)
      await target.scrollIntoViewIfNeeded()
      const before = await target.boundingBox()
      await target.click()
      const panel = page.getByRole("region", { name: /editor$/ })
      await panel.waitFor()
      await settle()
      const after = await target.boundingBox(), side = await panel.boundingBox()
      ok(Math.abs(after.y - before.y) <= 8 && Math.abs(after.x - before.x) <= 2, id + " moved from " + JSON.stringify(before) + " to " + JSON.stringify(after))
      ok(side.x >= after.x + after.width && side.y < 900 && side.y + side.height > 72, id + ": the panel is not beside it " + JSON.stringify(side))
      ok(/editor$/.test(await focus()), id + ": focus went to " + await focus())
      ok(await page.getByRole("heading", { name: "Composition" }).count() === 0, id + ": the team's own panel is still there")
      if (id === "seat-4") {
        // A suggestion replaces half-typed text, and pressing it again clears it.
        await page.getByLabel(/^Role in position V/).fill("half ty")
        await page.getByRole("button", { name: "Healer", exact: true }).click()
        await page.waitForTimeout(300)
        ok(await role() === "Healer" && await panel.getByRole("alert").count() === 0, "suggested role, got " + await role())
        await page.getByRole("button", { name: "Healer", exact: true }).click()
        await page.waitForTimeout(300)
        ok(await role() === undefined, "cleared role, got " + await role())
        await shot("01-reserve")
      }
    }
    // Text written about the team is still there after looking at someone.
    await page.keyboard.press("Escape")
    await page.getByLabel("Strategy notes").fill("Zone first")
    await page.locator("#seat-1").click()
    await page.getByRole("region", { name: "Front 2 editor" }).waitFor()
    await page.keyboard.press("Escape")
    ok(await page.getByLabel("Strategy notes").inputValue() === "Zone first", "strategy notes lost")
  })

  await run("sidekick", { viewport: { width: 1280, height: 800 } }, async ({ page }) => {
    await page.getByRole("button", { name: "Choose the Main Sidekick" }).click()
    await page.getByRole("region", { name: /Sidekick editor/ }).waitFor()
  })

  await run("tablet", { viewport: { width: 820, height: 1180 } }, async ({ page, ok, shot, focus, seats, heading }) => {
    await page.getByRole("button", { name: "Create a team" }).click()
    const drawer = page.getByRole("dialog", { name: "Roster" })
    await drawer.waitFor()
    await heading("Choose for position I")
    ok(await focus() === "roster-search", "drawer: search has focus, got " + await focus())
    await page.keyboard.type("aldo")
    await page.keyboard.press("Enter")
    await heading("Choose for position II")
    ok((await seats())[0] === "aldo", "typing and Enter placed Aldo")
    await drawer.getByRole("status").filter({ hasText: "Placed Aldo in Front 1." }).waitFor()
    await shot("01-second")
    await drawer.getByRole("button", { name: "Undo" }).click()
    await heading("Choose for position I")
    ok((await seats())[0] === null, "undo from the drawer")
    await page.keyboard.press("Escape")
    await drawer.waitFor({ state: "detached" })
    await page.waitForTimeout(250)
    ok(await focus() === "seat-0", "drawer: focus back on the position, got " + await focus())
  })

  await run("phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, async ({ page, ok, shot, focus, seats, heading, settle }) => {
    await shot("01-empty")
    let taps = 1
    await page.getByRole("button", { name: "Create a team" }).tap()
    const picker = page.getByRole("dialog", { name: "Roster" })
    await heading("Choose for position I")
    ok(await focus() === "roster-title", "phone: the title has focus, not the keyboard, got " + await focus())
    await page.waitForTimeout(400)
    await shot("02-picker")
    for (const numeral of ["II", "III", "IV"]) {
      await picker.getByRole("button", { name: /^Place .*\. (Not recorded as owned|Owned)\.$/ }).nth(taps * 3).tap()
      taps += 1
      await heading("Choose for position " + numeral)
      // Each tile is scrolled to the same spot, where a tap this fast would be the second half of a double tap.
      await settle()
    }
    await shot("03-fourth")
    await picker.getByRole("button", { name: /^Place .*\. (Not recorded as owned|Owned)\.$/ }).nth(taps * 3).tap()
    taps += 1
    await heading("Frontline complete")
    ok((await seats()).slice(0, 4).every(Boolean), "four placed")
    report.push("phone: " + taps + " taps for the front line, creation included")
    await shot("04-complete")
    await picker.getByRole("button", { name: "Done" }).tap()
    await picker.waitFor({ state: "detached" })
    await page.waitForTimeout(400)
    await shot("05-team")
    // The team is what the screen shows first, and the rest waits behind one button.
    await page.evaluate(() => scrollTo(0, 0))
    const places = await page.evaluate(() => ["#seat-0", "#sidekick-main"].map((id) => Math.round(document.querySelector(id).getBoundingClientRect().top)))
    ok(places[0] < 220 && places[1] < 700, "the team starts at " + places)
    await page.getByRole("button", { name: "My teams" }).tap()
    const menu = page.getByRole("dialog", { name: "My teams" })
    await menu.getByText(/^Ownership source: Guest collection/).waitFor()
    await settle()
    await shot("06-menu")
    await menu.getByRole("button", { name: "Duplicate Team 1" }).tap()
    await page.getByRole("heading", { level: 2, name: "Team 1 copy" }).waitFor()
    await page.getByRole("button", { name: "My teams" }).tap()
    await menu.getByRole("button", { name: "Team 1", exact: true }).tap()
    await page.getByRole("heading", { level: 2, name: "Team 1", exact: true }).waitFor()
    await page.waitForTimeout(200)
    ok(await focus() === "team-title", "focus after changing team went to " + await focus())
    await page.getByRole("button", { name: "My teams" }).tap()
    await menu.getByRole("button", { name: "Rename Team 1" }).tap()
    const rename = page.getByRole("dialog", { name: "Rename team" })
    await rename.getByRole("button", { name: "Cancel" }).tap()
    await rename.waitFor({ state: "detached" })
    ok(await focus() === "My teams", "focus after Rename went to " + await focus())
    await settle()
    // Tapping a position goes straight to its picker, and leaving does not open another sheet.
    await page.locator("#seat-4").tap()
    await heading("Choose for position V")
    await page.getByRole("button", { name: "Filters" }).tap()
    await page.waitForTimeout(200)
    await shot("07-filters")
    await picker.getByRole("button", { name: "Done" }).tap()
    await picker.waitFor({ state: "detached" })
    ok(await page.getByRole("dialog").count() === 0, "no sheet behind the picker")
  })

  // A phone on its side: nothing fixed may cover the list or the filters.
  await run("landscape", { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, async ({ page, ok, shot, seats, heading }) => {
    await page.getByRole("button", { name: "Create a team" }).tap()
    await heading("Choose for position I")
    await page.locator("[data-form-id]").first().tap()
    await heading("Choose for position II")
    await shot("01-second")
    await page.getByRole("button", { name: "Filters" }).tap()
    await page.locator("#roster-filters").getByRole("button", { name: "Fire" }).tap()
    await page.locator("#roster-filters").getByRole("button", { name: "Clear filters" }).tap()
    await page.locator("[data-form-id]").nth(6).tap()
    await heading("Choose for position III")
    ok((await seats())[1], "chose with the filters open")
  })
  return report.join("\n")
}
