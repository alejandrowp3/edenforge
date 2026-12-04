async (page) => {
  const origin = new URL(page.url()).origin; if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Open a localhost origin first.")
  const browser = page.context().browser()
  const [a, b] = await Promise.all([
    browser.newContext({ storageState: ".playwright-cli/remediation-account-A.json" }),
    browser.newContext({ storageState: ".playwright-cli/remediation-account-B.json" }),
  ])
  try {
    const bAccount = (await (await b.request.get(origin + "/api/auth/session")).json()).account
    const tab = await page.context().newPage()
    await page.context().addCookies(await a.cookies())
    await tab.goto(origin)
    await page.goto(origin)
    await page.getByText("Saved to cloud", { exact: true }).filter({ visible: true }).waitFor()
    const endpoint = origin + "/api/collection"
    let release, requested
    const gate = new Promise(resolve => { release = resolve })
    const sawWrite = new Promise(resolve => { requested = resolve })
    await page.route(endpoint, async route => {
      if (route.request().method() !== "POST") return route.continue()
      requested()
      await gate
      await route.continue().catch(() => {})
    })
    let logout = 0
    page.on("request", request => { if (request.url() === origin + "/api/auth/sign-out") logout++ })
    await page.getByRole("button", { name: "Ownership for Aldo · Normal Style", exact: true }).click()
    await sawWrite
    await page.getByRole("button", { name: "Account · Signed in", exact: true }).click()
    await page.getByRole("button", { name: "Sign out", exact: true }).click()
    await page.context().addCookies(await b.cookies())
    const restored = page.waitForResponse(response => response.url() === origin + "/api/auth/session" && response.ok())
    await tab.evaluate(() => localStorage.setItem("edenforge-auth-change", crypto.randomUUID()))
    const { account } = await (await restored).json()
    if (account?.id !== bAccount.id) throw new Error("Other tab did not restore account B")
    release()
    await page.getByRole("button", { name: "Sign out", exact: true }).waitFor()
    const protectedResponse = await tab.request.get(origin + "/api/account")
    if (logout || !protectedResponse.ok() || (await protectedResponse.json()).account.id !== bAccount.id)
      throw new Error("An obsolete account-A action affected account B")
    return "Cross-tab account replacement invalidated the pending logout without signing out account B."
  } finally {
    await Promise.all([a.close(), b.close()])
  }
}
