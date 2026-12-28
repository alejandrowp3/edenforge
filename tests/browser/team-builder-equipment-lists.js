// Guest Team Builder: choosing equipment from lists that are there before any search, on a desktop and a touch phone.
// Usage: playwright-cli -s=<session> open http://127.0.0.1:<port>/teams, then
// playwright-cli -s=<session> run-code --filename=tests/browser/team-builder-equipment-lists.js. Synthetic data only.
async (opener) => {
  const origin = opener.url().startsWith("http") ? new URL(opener.url()).origin : "none"
  if (!["127.0.0.1", "localhost"].includes(origin === "none" ? "" : new URL(origin).hostname))
    throw new Error("Refusing to run against " + origin + ". Open the session on a local test server first.")
  const shots = ".playwright-cli/equipment-lists/"
  const browser = opener.context().browser()
  const desktop = { viewport: { width: 1440, height: 900 } }
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

  async function run(name, options, { points, build, form = "mariel" }, flow, expected = []) {
    const context = await browser.newContext(options)
    // Signed out, whether or not this server has accounts configured.
    await context.route("**/api/auth/session", (route) => route.fulfill({ json: { cloud: false, account: null } }))
    await context.addInitScript(({ points, build, form }) => {
      if (localStorage.getItem("edenforge-guest-teams")) return
      const slots = Array.from({ length: 6 }, (_, i) => ({ assignment: i ? null : { id: "a1", formId: form, ...(build ? { build } : {}) } }))
      const team = { version: 1, id: "t1", name: "Gear Team", slots, sidekicks: { main: null, sub: null } }
      localStorage.setItem("edenforge-guest-teams", JSON.stringify({ version: 1, library: { id: "lib", selectedId: "t1", teams: [{ revision: 1, team }] } }))
      if (points !== undefined) localStorage.setItem("edenforge-collection", JSON.stringify({ state: { collection: { forms: { [form]: { owned: true } }, points: { [form]: points } } }, version: 1 }))
    }, { points, build, form })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on("console", (m) => { if (m.type() === "error" && !expected.some((e) => e.test(m.text()))) errors.push(m.text().slice(0, 200)) })
    page.on("pageerror", (e) => errors.push("pageerror " + e.message))
    const ok = (c, m) => { if (!c) throw new Error("FAIL " + m) }
    const board = page.getByRole("dialog", { name: /^Equipment for / })
    const tools = {
      page, ok, board,
      shot: (n) => page.screenshot({ path: shots + name.replaceAll(" ", "-") + "-" + n + ".png" }),
      saved: () => page.evaluate(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots[0].assignment.build ?? {}),
      title: (text) => board.getByRole("heading", { level: 3, name: text, exact: true }).waitFor(),
      slot: (label) => board.getByRole("button", { name: label, exact: true }),
      rows: (list) => board.getByRole("group", { name: list + " results" }).getByRole("listitem").getByRole("button"),
      focus: () => page.evaluate(() => document.activeElement.tagName + " " + (document.activeElement.type ?? "")),
      settle: () => page.waitForTimeout(550),
      // A second press in the same place within half a second is taken as a double click, and no person is that fast.
      press: async (locator) => { await page.waitForTimeout(550); await locator.click() },
    }
    try {
      await page.goto(origin + "/teams")
      await page.locator("#seat-0").click()
      await page.getByRole("button", { name: "Edit equipment" }).click()
      await tools.slot("Add weapon, slot 1").or(board.getByRole("button", { name: /^Weapon 1:/ })).waitFor()
      await flow(tools)
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      ok(wide <= 0, "horizontal overflow " + wide)
      ok(errors.length === 0, "console errors: " + errors.join(" | "))
      return name + " ok"
    } catch (error) {
      await tools.shot("failed").catch(() => {})
      throw new Error(name + ": " + error.message)
    } finally { await context.close() }
  }

  const flows = []
  flows.push(() => run("fill grastas", desktop, { points: 200 }, async ({ page, ok, press, board, shot, saved, title, slot, rows, focus, settle }) => {
    // 200 points open both late slots.
    await slot("Add badge, slot 2").waitFor()
    await slot("Add Grasta, slot 4").waitFor()
    ok(await board.getByText(/^Reach /).count() === 0, "a slot is locked with 200 points")
    await press(slot("Add Grasta, slot 1"))
    await title("Choose Grasta for slot 1 of 4")
    await rows("Grastas").first().waitFor()
    ok((await board.getByRole("heading", { level: 4 }).allTextContents()).map((t) => t.replace(/\d+/, "")).join() === "Attack,Life,Support", "categories " + await board.getByRole("heading", { level: 4 }).allTextContents())
    ok(await rows("Grastas").count() === 18, "previews " + await rows("Grastas").count())
    await page.waitForFunction(() => document.activeElement.type === "search")
    await shot("list")
    // A press fills the slot and the list stays for the next one.
    const first = await rows("Grastas").first().locator("span span").first().textContent()
    await press(rows("Grastas").first())
    await title("Choose Grasta for slot 2 of 4")
    await board.getByRole("status").filter({ hasText: first + " is in slot 1. Now choose for slot 2." }).waitFor()
    ok(await focus() === "INPUT search", "focus after a pick " + await focus())
    // Enter takes the first match, by name before stats, even with words out of order.
    await page.keyboard.type("invincibility banquet")
    await board.getByText("Press Enter").waitFor()
    await page.keyboard.press("Enter")
    await title("Choose Grasta for slot 3 of 4")
    ok(await board.getByRole("searchbox").inputValue() === "", "the search stayed")
    // A Grasta the build already has is offered again.
    await page.keyboard.type("banquet of invincibility")
    await rows("Grastas").first().getByText("Banquet of Invincibility", { exact: true }).waitFor()
    await page.keyboard.press("Escape")
    // A category without the item gives way to the one that has it.
    await press(board.getByRole("button", { name: "Attack", exact: true }))
    await board.getByRole("searchbox").fill("ax's prayer")
    await board.getByText("Not in Attack, so every category is shown.").waitFor()
    await board.getByText("Press Enter").waitFor()
    await page.keyboard.press("Escape")
    await press(board.getByRole("button", { name: "All", exact: true }))
    await board.getByRole("searchbox").focus()
    // The exact name wins over the longer names that contain it.
    await page.keyboard.type("power of fire")
    await rows("Grastas").first().getByText("Power of Fire", { exact: true }).waitFor()
    await page.keyboard.press("Escape")
    // A whole category, and it stays chosen for the next slot.
    await press(board.getByRole("button", { name: /^See all \d+ in Support$/ }))
    ok(await board.getByRole("button", { name: "Support", exact: true }).getAttribute("aria-pressed") === "true", "Support is not chosen")
    ok(await rows("Grastas").count() > 40, "Support has " + await rows("Grastas").count())
    // What the keyboard goes back to is never under the bar that stays at the top.
    await rows("Grastas").nth(30).focus()
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press("Shift+Tab")
      const under = await page.evaluate(() => document.querySelector(".ef-sheet .sticky").getBoundingClientRect().bottom - document.activeElement.getBoundingClientRect().top)
      ok(under <= 0, "a focused row is " + under + "px under the bar")
    }
    await press(rows("Grastas").nth(8))
    await title("Choose Grasta for slot 4 of 4")
    await page.keyboard.type("zzz")
    await board.getByText("Nothing in the catalog matches.").waitFor()
    // Escape goes back one step at a time and never closes the dialog from the list.
    await page.keyboard.press("Escape")
    ok(await board.getByRole("searchbox").inputValue() === "", "Escape left the search")
    await page.keyboard.press("Escape")
    await slot("Add Grasta, slot 4").waitFor()
    await press(slot("Add Grasta, slot 4"))
    await page.waitForFunction(() => document.activeElement.type === "search")
    await page.keyboard.type("My own Grasta")
    await page.keyboard.press("Enter")
    // The last slot goes back to the board.
    await board.getByRole("button", { name: "Grastas 4: My own Grasta. Change" }).waitFor()
    const { grastas } = await saved()
    ok(grastas.length === 4 && grastas[1].id === "banquet-of-invincibility" && grastas[3].name === "My own Grasta", "saved " + JSON.stringify(grastas))
    await shot("full")
    await page.keyboard.press("Escape")
    await board.waitFor({ state: "detached" })
  }))

  flows.push(() => run("weapon and armor", desktop, {}, async ({ page, ok, press, board, saved, title, slot, rows, shot, focus, settle }) => {
    await press(slot("Add weapon, slot 1"))
    await title("Choose weapon")
    await board.getByText("Showing staff only, the type Mariel equips, highest MATK first.").waitFor()
    await rows("Weapon").first().waitFor()
    const power = (await rows("Weapon").allTextContents()).map((t) => Number(/MATK (\d+)/.exec(t)?.[1] ?? -1))
    ok(power.length > 100 && power[0] > 200 && power.every((n, i) => i === 0 || n <= power[i - 1]), "order " + power.slice(0, 12))
    await press(board.getByRole("button", { name: "Show all types" }))
    await board.getByText(/^Showing the first 200 of 1,\d+\. Search to narrow it down\.$/).waitFor()
    await press(board.getByRole("button", { name: "Show staff only" }))
    // A weapon of another type is not in the list, and Enter does not turn it into a typed name.
    await board.getByRole("searchbox").fill("elpis ax")
    await board.getByText("Elpis Ax is another type, ax. Show all types to choose it.").waitFor()
    await page.keyboard.press("Enter")
    // Showing it leaves the search with the focus, so that Enter would take it now.
    await press(board.getByRole("button", { name: "Show all types" }))
    await board.getByText("Press Enter").waitFor()
    ok(await focus() === "INPUT search", "focus after showing all types " + await focus())
    await press(board.getByRole("button", { name: "Show staff only" }))
    // Enter twice chooses once: the second one does not open the slot again.
    await board.getByRole("searchbox").fill("luna baculus")
    await page.keyboard.press("Enter")
    await page.waitForTimeout(130)
    await page.keyboard.press("Enter")
    await settle()
    await board.getByRole("button", { name: "Weapon 1: Luna Baculus. Change", exact: true }).waitFor()
    ok(await focus() === "BUTTON button", "focus after the weapon " + await focus())
    const before = (await saved()).weapon.id
    // Changing it says what is there now, and replaces it.
    await press(board.getByRole("button", { name: /^Weapon 1: / }))
    await title("Change weapon")
    await board.getByText(/^Now: ./).waitFor()
    await shot("change")
    await press(rows("Weapon").nth(3))
    await board.getByRole("button", { name: /^Weapon 1: / }).waitFor()
    ok((await saved()).weapon.id !== before, "the weapon stayed")
    await press(slot("Add armor, slot 1"))
    await board.getByText("Showing ring only, the type Mariel equips, highest DEF first.").waitFor()
    await press(rows("Armor").first())
    await board.getByRole("button", { name: /^Armor 1: / }).waitFor()
    ok((await saved()).armor.length === 1, "armor " + JSON.stringify((await saved()).armor))
  }))

  const three = ["One", "Two", "Three"].map((name) => ({ kind: "user-defined", name }))
  flows.push(() => run("recorded points", desktop, { points: 150, build: { grastas: three.slice(0, 2) } }, async ({ ok, press, board, saved, title, slot, rows, shot, settle }) => {
    // 150 points open the second badge and leave the fourth Grasta locked.
    await board.getByText("Reach 200 Light points").waitFor()
    await board.getByText("150 recorded · 50 more needed").waitFor()
    ok(await slot("Add badge, slot 2").count() === 1 && await slot("Add Grasta, slot 4").count() === 0, "slots")
    await shot("board")
    // The list does not move on to a locked slot.
    await press(slot("Add Grasta, slot 3"))
    await press(rows("Grastas").first())
    await board.getByText("Reach 200 Light points").waitFor()
    ok((await saved()).grastas.length === 3, "saved " + JSON.stringify((await saved()).grastas))
    // Badges are listed by what they do, and both slots fill in a row.
    await press(slot("Add badge, slot 1"))
    await title("Choose badge for slot 1 of 2")
    // The badge that gives just what was searched goes first.
    await board.getByRole("searchbox").fill("pwr + 30")
    await rows("Badges").first().getByText("PWR +30", { exact: true }).waitFor()
    await press(rows("Badges").first())
    await title("Choose badge for slot 2 of 2")
    // A badge the build already has is not taken twice, nor kept as a typed name.
    await board.getByRole("searchbox").fill("pwr")
    await rows("Badges").first().getByText("PWR +25", { exact: true }).waitFor()
    // Nor when it is found by what it does, with or without the plus sign: Enter takes no other in its place.
    for (const text of ["pwr + 30", "pwr 30"]) {
      await board.getByRole("searchbox").fill(text)
      await board.getByText(/^PWR \(PWR \+30\) is already in slot 1\./).waitFor()
      await page.keyboard.press("Enter")
      await settle()
      ok((await saved()).badges.length === 1, text + " took " + JSON.stringify((await saved()).badges))
    }
    ok(await rows("Badges").getByText("PWR +30", { exact: true }).count() === 0, "the badge is offered twice")
    await board.getByRole("searchbox").fill("")
    await settle()
    await press(rows("Badges").first())
    await board.getByRole("button", { name: /^Badges 2: / }).waitFor()
    ok(new Set((await saved()).badges.map((b) => b.id)).size === 2, "badges " + JSON.stringify((await saved()).badges))
  }))

  flows.push(() => run("same grasta and unknown points", desktop, { build: { badges: [{ kind: "user-defined", name: "First" }, { kind: "user-defined", name: "Old second" }] } }, async ({ page, ok, press, board, saved, title, slot, rows, shot, settle }) => {
    // Points that are not recorded open neither late slot. What was saved there can only be removed.
    await board.getByText("Reach 200 Light points").waitFor()
    await board.getByText("Points not known yet").waitFor()
    ok(await slot("Add Grasta, slot 4").count() === 0, "the fourth Grasta is open")
    ok(await board.getByRole("button", { name: "Badges 2: Old second. Locked, needs 120 Light points" }).isDisabled(), "the second badge can be changed")
    await shot("board")
    await press(board.getByRole("button", { name: "Remove Old second from Badges" }))
    await board.getByText("Reach 120 Light points").waitFor()
    ok((await saved()).badges.length === 1, "badges left " + JSON.stringify((await saved()).badges))
    // The window keeps its size whatever the search leaves.
    await press(slot("Add Grasta, slot 1"))
    await rows("Grastas").first().waitFor()
    const size = async (text) => {
      await board.getByRole("searchbox").fill(text)
      await settle()
      return page.evaluate(() => {
        const sheet = document.querySelector(".ef-sheet").getBoundingClientRect()
        const search = document.querySelector(".ef-sheet input[type=search]").getBoundingClientRect()
        return [sheet.top, sheet.height, search.top, search.width].map(Math.round).join()
      })
    }
    const sizes = [await size(""), await size("power of pain"), await size("zzz")]
    ok(new Set(sizes).size === 1, "the window moved " + sizes.join(" / "))
    // The same Grasta three times, and the list ends at the locked slot.
    await board.getByRole("searchbox").fill("power of pain")
    await press(rows("Grastas").first())
    await title("Choose Grasta for slot 2 of 4")
    await shot("again")
    await press(board.getByRole("button", { name: "Add the same one to slot 2" }))
    await title("Choose Grasta for slot 3 of 4")
    await press(board.getByRole("button", { name: "Add the same one to slot 3" }))
    await board.getByText("Reach 200 Light points").waitFor()
    const ids = (await saved()).grastas.map((g) => g.id)
    ok(ids.length === 3 && new Set(ids).size === 1, "saved " + ids)
    // An ore and a removal go to the one that was pressed.
    await press(board.getByRole("button", { name: "Ore for Power of Pain, slot 2: No ore. Change" }))
    await press(rows("Ores").first())
    await board.getByRole("button", { name: "Ore for Power of Pain, slot 2: Dormant Ore. Change" }).waitFor()
    ok((await saved()).grastas.map((g) => !!g.ore).join() === "false,true,false", "ores " + JSON.stringify((await saved()).grastas))
    await shot("three")
    await press(board.getByRole("button", { name: "Remove Power of Pain from Grastas, slot 2" }))
    await settle()
    ok((await saved()).grastas.map((g) => !!g.ore).join() === "false,false", "after removing " + JSON.stringify((await saved()).grastas))
    // Enter or Space twice on a cross removes one, not the equal one that moves up under the focus.
    for (const key of ["Enter", "Space"]) {
      await board.getByRole("button", { name: /^Remove Power of Pain from Grastas/ }).first().focus()
      const before = (await saved()).grastas.length
      await page.keyboard.press(key)
      await page.waitForTimeout(150)
      await page.keyboard.press(key)
      await settle()
      ok(((await saved()).grastas ?? []).length === before - 1, key + " twice left " + JSON.stringify((await saved()).grastas))
      if (key === "Enter") {
        await press(slot("Add Grasta, slot 2"))
        await board.getByRole("searchbox").fill("power of pain")
        await press(rows("Grastas").first())
        await title("Choose Grasta for slot 3 of 4")
        await press(board.getByRole("button", { name: "Equipment", exact: true }))
      }
    }
    // Pressing "Add the same one" several times in a row adds one each time, and nothing after the last slot.
    await press(board.getByRole("button", { name: /^Remove Power of Pain from Grastas/ }))
    await press(slot("Add Grasta, slot 1"))
    await board.getByRole("searchbox").fill("power of pain")
    await press(rows("Grastas").first())
    await title("Choose Grasta for slot 2 of 4")
    await settle()
    const again = await board.getByRole("button", { name: "Add the same one to slot 2" }).boundingBox()
    for (let i = 0; i < 3; i++) {
      await page.mouse.click(again.x + 40, again.y + again.height / 2)
      await page.waitForTimeout(250)
    }
    await board.getByText("Reach 200 Light points").waitFor()
    await settle()
    ok((await saved()).grastas.length === 3, "three quick presses left " + JSON.stringify((await saved()).grastas))
  }))

  flows.push(() => run("replace and ore", desktop, { build: { grastas: three } }, async ({ page, ok, press, board, saved, title, slot, rows, focus, settle }) => {
    // Replacing one of several fills no other slot.
    await press(board.getByRole("button", { name: "Grastas 2: Two. Change" }))
    await title("Change Grasta")
    await board.getByText("Now: Two").waitFor()
    await press(rows("Grastas").first())
    await board.getByRole("button", { name: /^Grastas 3: / }).waitFor()
    const left = (await saved()).grastas
    ok(left.length === 3 && left[0].name === "One" && left[1].kind === "catalog" && left[2].name === "Three", "left " + JSON.stringify(left))
    await press(board.getByRole("button", { name: "Ore for One: No ore. Change" }))
    await title("Choose ore for One")
    await page.waitForFunction(() => document.activeElement.type === "search")
    ok((await rows("Ores").first().textContent()).startsWith("Dormant Ore"), "first ore " + await rows("Ores").first().textContent())
    await press(rows("Ores").nth(1))
    await board.getByRole("button", { name: /^Ore for One: (?!No ore)/ }).waitFor()
    ok(await focus() === "BUTTON button", "focus after the ore " + await focus())
    await press(board.getByRole("button", { name: /^Ore for One: (?!No ore)/ }))
    await title("Change ore for One")
    await press(board.getByRole("button", { name: "No ore", exact: true }))
    await board.getByRole("button", { name: "Ore for One: No ore. Change" }).waitFor()
    ok(!(await saved()).grastas.some((g) => g.ore), "ore left " + JSON.stringify((await saved()).grastas))
    // A save that another tab holds back answers after the player has moved on: the next list stays open.
    await press(board.getByRole("button", { name: "Grastas 1: One. Change" }))
    await page.evaluate(() => { navigator.locks.request("edenforge-guest-teams", () => new Promise((free) => { window.free = free })) })
    await press(rows("Grastas").nth(5))
    await press(board.getByRole("button", { name: "Equipment", exact: true }))
    await press(slot("Add weapon, slot 1"))
    await title("Choose weapon")
    ok((await saved()).grastas[0].name === "One", "saved without the lock")
    await page.evaluate(() => window.free())
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("edenforge-guest-teams")).library.teams[0].team.slots[0].assignment.build.grastas[0].kind === "catalog")
    await settle()
    await title("Choose weapon")
    // Escape goes back one step from anywhere in the dialog, also when nothing in it has the focus.
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press("Escape")
    await slot("Add weapon, slot 1").waitFor()
    // A double click on a cross takes one item off, not the one that moves into its place.
    await settle()
    await board.getByRole("button", { name: /^Remove .* from Grastas$/ }).first().dblclick()
    await settle()
    ok((await saved()).grastas.length === 2, "a double click left " + (await saved()).grastas.length)
  }))

  flows.push(() => run("phone", phone, {}, async ({ page, ok, press, board, shot, saved, title, slot, rows, focus, settle }) => {
    // The second tap of a double tap lands on what has just appeared: it is not a choice.
    const twice = async (locator) => {
      await locator.scrollIntoViewIfNeeded()
      const box = await locator.boundingBox()
      const at = [box.x + box.width / 2, box.y + box.height / 2]
      await page.mouse.click(...at)
      await page.waitForTimeout(120)
      await page.mouse.click(...at)
      await settle()
    }
    await twice(slot("Add Grasta, slot 1"))
    await title("Choose Grasta for slot 1 of 4")
    ok(!(await saved()).grastas, "a double tap on the slot chose " + JSON.stringify(await saved()))
    // The title has the focus, so no on-screen keyboard covers the list.
    ok(await focus() === "H3 ", "focus on a phone " + await focus())
    await shot("list")
    const close = board.getByRole("button", { name: "Close dialog" })
    ok((await close.boundingBox()).y > 80, "the list opened scrolled, with the close button at " + (await close.boundingBox()).y)
    await twice(rows("Grastas").nth(1))
    await title("Choose Grasta for slot 2 of 4")
    ok((await saved()).grastas.length === 1, "a double tap chose " + (await saved()).grastas.length)
    ok(await focus() === "H3 ", "focus after a pick " + await focus())
    await twice(board.getByRole("button", { name: /^See all \d+ in Attack$/ }))
    ok((await saved()).grastas.length === 1, "a double tap on See all chose one")
    // Deep in a long list the search and the way back stay in sight, and a choice brings the top back.
    await rows("Grastas").last().scrollIntoViewIfNeeded()
    const inSight = (locator) => locator.evaluate((el) => { const box = el.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el })
    const bar = await board.getByRole("searchbox").evaluate((el) => { const top = el.closest(".sticky").getBoundingClientRect().top - el.closest(".ef-sheet").getBoundingClientRect().top; return Math.round(top) })
    ok(bar >= 0 && bar <= 2, "rows show above the search bar, which is " + bar + "px down")
    ok(await inSight(board.getByRole("searchbox")) && await inSight(board.getByRole("button", { name: "Equipment", exact: true })), "the search scrolled away")
    await shot("deep")
    await press(rows("Grastas").last())
    await title("Choose Grasta for slot 3 of 4")
    await settle()
    ok(await inSight(board.getByRole("status").first()) && await inSight(rows("Grastas").first().locator("span span").first()), "a choice left the list deep")
    ok((await saved()).grastas.length === 2, "the last row saved " + (await saved()).grastas.length)
    await press(board.getByRole("button", { name: "Equipment", exact: true }))
    await press(slot("Add weapon, slot 1"))
    await settle()
    await twice(rows("Weapon").first())
    await board.getByRole("button", { name: /^Weapon 1: / }).waitFor()
    ok((await saved()).weapon, "a double tap took the weapon off again")
    await shot("board")
    // On its side the phone has room for the list, and nothing stays over it.
    await page.setViewportSize({ width: 844, height: 390 })
    await press(slot("Add badge, slot 1"))
    await settle()
    const row = await rows("Badges").first().boundingBox()
    ok(row.y + row.height <= 390, "no row in sight on a short screen, the first is at " + row.y)
    await shot("side")
  }))

  flows.push(() => run("no catalog", desktop, {}, async ({ page, ok, press, board, saved, slot, rows }) => {
    // Without the catalog a name can still be typed, and the catalog can be asked for again.
    let down = true
    await page.route("**/data/equipment*", (route) => (down ? route.abort() : route.continue()))
    await press(slot("Add Grasta, slot 1"))
    await board.getByRole("button", { name: "Try again" }).waitFor({ timeout: 20000 })
    await board.getByRole("searchbox").fill("By hand")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => localStorage.getItem("edenforge-guest-teams").includes("By hand"))
    down = false
    await press(board.getByRole("button", { name: "Try again" }))
    await rows("Grastas").first().waitFor()
    ok((await saved()).grastas[0].name === "By hand", "saved " + JSON.stringify(await saved()))
  }, [/ERR_FAILED/]))

  // Two at a time: each flow has its own context, so they share nothing but the server.
  const report = []
  while (flows.length) report.push(...await Promise.all(flows.splice(0, 2).map((flow) => flow())))
  return report
}
