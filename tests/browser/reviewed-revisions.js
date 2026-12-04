async (page) => {
  const origin = new URL(page.url()).origin; if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Open a localhost origin first.")
  const endpoint = origin + "/api/collection"
  const peer = await page
    .context()
    .browser()
    .newContext({ storageState: ".playwright-cli/remediation-A.json" })
  const assert = (value, message) => {
    if (!value) throw new Error(message)
  }
  const button = (target, name) =>
    target.getByRole("button", { name, exact: true })
  try {
    await page.context().addCookies(await peer.cookies())
    await page.goto(origin)
    const { account } = await (
      await peer.request.get(origin + "/api/auth/session")
    ).json()
    const headers = { Origin: origin, "X-EdenForge-Account": account.id }
    const read = async () =>
      (await peer.request.get(endpoint, { headers })).json()
    const patch = async (rarity, points) => {
      const { revision } = await read()
      const response = await peer.request.post(endpoint, {
        headers,
        data: {
          revision,
          mutationId: crypto.randomUUID(),
          operation: {
            kind: "patch",
            patch: {
              forms: { aldo: { owned: true, rarity, stellar: false } },
              points: { aldo: points },
            },
          },
        },
      })
      assert(response.ok(), "Peer write failed")
      return (await response.json()).revision
    }
    const sync = async (action, revision) => {
      const pending = page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === "GET",
      )
      await action()
      assert(
        (await (await pending).json()).revision === revision,
        "New collection revision not loaded",
      )
    }
    const focus = () =>
      page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
    const revision = await patch(4, 10)
    await sync(() => button(page, "Refresh cloud").click(), revision)
    const backup = {
      version: 1,
      collection: {
        forms: { aldo: { owned: true, rarity: 3, stellar: false } },
        points: { aldo: 0 },
      },
    }
    await page.locator('input[type="file"]').setInputFiles({
      name: "synthetic-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup)),
    })
    const replace = page.getByRole("dialog", {
      name: "Replace your collection with this backup?",
    })
    await replace.waitFor()
    await sync(focus, await patch(5, 42))
    await button(replace, "Review latest collection").waitFor()
    assert(
      (await button(replace, "Replace collection").count()) === 0,
      "Old replacement can still be submitted",
    )
    assert(
      (await read()).collection.points.aldo === 42,
      "Newer Light points were overwritten",
    )
    await page.screenshot({
      path: ".playwright-cli/screenshots/remediation-stale-replacement.png",
    })
    await button(replace, "Cancel").click()

    const guest = JSON.stringify({
      state: { collection: backup.collection },
      version: 1,
    })
    await page.evaluate(
      (value) => localStorage.setItem("edenforge-collection", value),
      guest,
    )
    await page.reload()
    const migration = page.getByRole("dialog", {
      name: "Bring your collection to this account",
    })
    await button(migration, "Review merge").click()
    await migration
      .getByRole("radio", { name: "Keep local values in conflicts" })
      .check()
    await button(migration, "Confirm merge").waitFor()
    await sync(focus, await patch(4, 35))
    await button(migration, "Review latest collection").click()
    await button(migration, "Review merge").click()
    assert(
      await button(migration, "Confirm merge").isDisabled(),
      "Old merge preferences were reused",
    )
    assert(
      (await read()).collection.points.aldo === 35,
      "Newer cloud progression was lost",
    )
    assert(
      (await page.evaluate(() =>
        localStorage.getItem("edenforge-collection"),
      )) === guest,
      "Guest data changed",
    )
    return "JSON replacement and guest migration both invalidated a same-count peer update."
  } finally {
    await peer.close()
  }
}
