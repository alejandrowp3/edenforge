async (page) => {
  const origin = new URL(page.url()).origin; if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Open a localhost origin first.")
  const endpoint = origin + "/api/collection"
  const peer = await page
    .context()
    .browser()
    .newContext({ storageState: ".playwright-cli/remediation-B.json" })
  const assert = (value, message) => {
    if (!value) throw new Error(message)
  }
  const button = (name) => page.getByRole("button", { name, exact: true })
  const saved = () =>
    page
      .getByText("Saved to cloud", { exact: true })
      .filter({ visible: true })
      .waitFor()
  try {
    await page.context().addCookies(await peer.cookies())
    await page.goto(origin)
    const { account } = await (
      await peer.request.get(origin + "/api/auth/session")
    ).json()
    const headers = { Origin: origin, "X-EdenForge-Account": account.id }
    const read = async () =>
      (await peer.request.get(endpoint, { headers })).json()
    const hash = await page.evaluate(async () => {
      const snapshot = {
        version: 1,
        collection: { forms: { aldo: { owned: true } }, points: {} },
      }
      const stream = new Blob([JSON.stringify(snapshot)])
        .stream()
        .pipeThrough(new CompressionStream("gzip"))
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
      return (
        "#collection=1." +
        btoa(String.fromCharCode(...bytes))
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replace(/=+$/, "")
      )
    })
    await page.goto(origin + "/" + hash)
    await page
      .getByRole("link", { name: "Open my collection", exact: true })
      .click()
    await saved()
    const before = await read()
    let release, received
    const gate = new Promise((resolve) => {
      release = resolve
    })
    const heard = new Promise((resolve) => {
      received = resolve
    })
    const handler = async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      received()
      await gate
      await route.continue()
    }
    await page.route(endpoint, handler)
    await button("Ownership for Aldo · Normal Style").click()
    await heard
    await button("Ownership for Amy · Normal Style").click()
    await page.goBack()
    await page
      .getByRole("heading", { name: "Shared Collection", exact: true })
      .waitFor()
    release()
    await saved()
    await page.unroute(endpoint, handler)
    assert(
      (await read()).revision === before.revision + 2,
      "Back lost an active or queued edit",
    )

    await page
      .getByRole("link", { name: "Open my collection", exact: true })
      .click()
    let committed
    const dropped = async (route) => {
      if (route.request().method() !== "POST") return route.continue()
      const response = await route.fetch()
      assert(response.ok(), "Underlying write failed")
      committed = await response.json()
      await route.fulfill({
        status: 503,
        json: { error: "Synthetic lost response" },
      })
    }
    await page.route(endpoint, dropped)
    await button("Ownership for Aldo · Normal Style").click()
    await page.getByText(/The last save may have reached the server/).waitFor()
    await page.screenshot({
      path: ".playwright-cli/screenshots/remediation-unknown-commit.png",
    })
    await page.unroute(endpoint, dropped)
    await button("Refresh cloud").click()
    await saved()
    assert(
      (await read()).revision === committed.revision,
      "Reconciliation replayed the write as a new mutation",
    )
    return "Legacy navigation preserved both edits; a lost committed response reconciled with the original mutation ID."
  } finally {
    await peer.close()
  }
}
