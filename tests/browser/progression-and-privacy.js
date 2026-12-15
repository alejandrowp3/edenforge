async (page) => {
  const origin = new URL(page.url()).origin; if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Open a localhost origin first.")
  const browser = page.context().browser();
  const signedIn = await browser.newContext({storageState:".playwright-cli/remediation-A.json", viewport:{width:1440,height:900}});
  const guest = await browser.newContext({viewport:{width:1440,height:900}});
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const button = (target,name) => target.getByRole("button", {name,exact:true});
  const seed = {forms:{aldo:{owned:true,rarity:4,stellar:false},amy:{owned:true,stellar:true}},points:{aldo:10}};
  try {
    const account = (await (await signedIn.request.get(origin+"/api/auth/session")).json()).account;
    const headers = {Origin:origin,"X-EdenForge-Account":account.id};
    const endpoint = origin+"/api/collection";
    const current = await (await signedIn.request.get(endpoint,{headers})).json();
    const initial = await signedIn.request.post(endpoint,{headers,data:{revision:current.revision,mutationId:crypto.randomUUID(),operation:{kind:"replace",collection:seed}}});
    assert(initial.ok(),"Synthetic collection import setup failed");
    await guest.addInitScript(data => {
      localStorage.setItem("edenforge-collection", JSON.stringify({version:1,state:{collection:data}}));
    }, seed);
    for (const context of [signedIn,guest]) {
      const roster = await context.newPage();
      await roster.goto(origin);
      await roster.getByRole("radio", {name:"Grid",exact:true}).click();
      const details = () => button(roster,"Details for Aldo · Normal Style").click();
      // The detail is a region that stays open after a save and keeps the Collection inert, so close it each time.
      const progress = roster.getByRole("region",{name:"Aldo, details",exact:true});
      const saved = async () => {
        if (context===signedIn) await roster.getByText("Saved to cloud",{exact:true}).filter({visible:true}).waitFor();
        await progress.getByRole("button",{name:"My Collection",exact:true}).click();
        await progress.waitFor({state:"hidden"});
      };
      await details();
      await progress.getByRole("button",{name:/^Edit rarity/}).click();
      await button(roster.getByRole("dialog"),"5 stars").click();
      await saved();
      await details();
      await progress.getByRole("button",{name:/^Edit Light points/}).click();
      await roster.getByRole("dialog").locator('[name="points"]').fill("0");
      await button(roster.getByRole("dialog"),"Save points").click();
      await saved();
      await roster.evaluate(() => {
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob => {
          if (blob.type === "application/json") window.remediationExport = blob.text();
          return create(blob);
        };
      });
      const readExport = async () => {
        await roster.evaluate(() => { delete window.remediationExport; });
        await button(roster,"Import or export").click();
        await roster.getByText("Export backup",{exact:true}).click();
        await roster.waitForFunction(() => Boolean(window.remediationExport));
        return JSON.parse(await roster.evaluate(() => window.remediationExport)).collection;
      };
      const exported = await readExport();
      assert(exported.forms.aldo.stellar===false && exported.forms.aldo.rarity===5 && exported.points.aldo===0,"False, rarity or zero was lost in export");
      await details();
      await progress.getByRole("button",{name:/^Stellar Awakening/}).click();
      await button(roster.getByRole("dialog"),"Unrecorded").click();
      await saved();
      assert(!("stellar" in (await readExport()).forms.aldo),"Explicit clear did not remove the field");
      await roster.close();
    }
    const owner = await signedIn.newPage();
    await owner.goto(origin);
    await button(owner,"Share collection").click();
    const dialog = owner.getByRole("dialog",{name:"Share collection",exact:true});
    await dialog.getByLabel("Stellar Awakening",{exact:true}).uncheck();
    await button(dialog,"Preview snapshot").click();
    await dialog.getByText(/Snapshot preview/).waitFor();
    await button(dialog,"Create link").click();
    await dialog.getByText(/Link created/).waitFor();
    const share = await dialog.getByLabel("Hosted share link").inputValue();
    const visitor = await guest.newPage();
    await visitor.goto(share);
    // The redesigned shared view states the withheld field twice; only one copy is shown at a given width.
    await visitor.getByText("Stellar Awakening not shared",{exact:true}).filter({visible:true}).first().waitFor();
    assert(await visitor.getByRole("radio",{name:"Not yet",exact:true}).count()===0,"Withheld awakening filter remains");
    await visitor.getByText("2 companions · 2 forms",{exact:true}).waitFor();
    const search = visitor.getByRole("searchbox",{name:"Search companions"});
    await search.fill("Aldo");
    await visitor.getByText("1 companion · 1 form",{exact:true}).waitFor();
    await search.fill("nonsense-audit-no-forms");
    await visitor.getByText("0 companions · 0 forms",{exact:true}).waitFor();
    await search.clear();
    await visitor.screenshot({path:".playwright-cli/screenshots/remediation-hosted-privacy.png"});
    return "Guest/cloud exports kept false and zero, explicit clearing worked, hosted privacy hid totals and filtering, and form counts agreed with 0/1/2.";
  } finally {
    await Promise.all([signedIn.close(),guest.close()]);
  }
}
