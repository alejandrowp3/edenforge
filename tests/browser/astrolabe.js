// playwright-cli -s=atlas run-code --filename=tests/browser/astrolabe.js
// Start the session on a local EdenForge origin. Each case gets empty storage.
async (parent) => {
 const {origin,hostname}=new URL(parent.url());
 if(!["localhost","127.0.0.1"].includes(hostname)) throw Error("Use a local EdenForge server.");
 const assert=(ok,message)=>{if(!ok)throw Error(message)};
 const browser=parent.context().browser();
 const render=async (shared,points,stellar)=>{
   const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce"});
   try{
    const page=await context.newPage();
    const collection={forms:{flammelapis:{owned:true,rarity:stellar?5:2},"flammelapis-es":{owned:true,stellar}},points:{flammelapis:points}};
    const writes=[];
    await page.route("**/*",async route=>{
      const request=route.request();
      const url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==="/api/auth/session")return route.fulfill({json:{account:null}});
      if(url.pathname==="/api/shares/resolve"&&shared)return route.fulfill({json:{version:1,collection,privacy:{rarity:false,stellar:false,points:false}}});
      if(url.pathname==="/api/collection")writes.push(request.method());
      if(url.pathname.startsWith("/api/"))return route.abort();
      if(url.pathname==="/data/characters.v1.json"){
        const json=await(await route.fetch()).json();
        for(const form of json.forms) delete form.portrait;
        return route.fulfill({json});
      }
      return route.continue();
    });
    if(!shared)await page.addInitScript(collection=>{
      localStorage.theme="dark";
      localStorage.setItem("edenforge-collection",JSON.stringify({version:1,state:{collection}}));
    },collection);
    await page.goto(origin+(shared?"/s#s="+"a".repeat(32):"/"));
    await page.getByRole("searchbox").first().fill("Flammelapis");
    await page.getByRole("button",{name:"Details for Flammelapis · Normal Style",exact:true}).first().click();
    const detail=page.getByRole("region",{name:"Flammelapis, details"});
    await detail.waitFor();
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await page.mouse.move(1,1);
    const satellite=name=>detail.getByRole("button",{name});
    if(shared){
      const dom=[];
      for(const style of [/Normal Style/,/Extra Style/]){
       await satellite(style).click();
       await detail.locator('.styles [aria-current=true]').and(satellite(style)).waitFor();
       assert(await detail.locator(".arc,.lit,.halo,.awakened,.rating,[stroke-dashoffset],button.node,button.meter").count()===0,"Hidden state exposed");
       dom.push((await detail.innerHTML()).replace(/_r_[a-z0-9]+_/g,"ID"));
      }
      return dom.join("");
    }
    for(const [width,height] of [[1440,900],[390,844]]){
     await page.setViewportSize({width,height});
     await page.screenshot({path:".playwright-cli/atlas-"+width+".png",animations:"disabled"});
    }
    await satellite(/Another Style/).click();
    await satellite(/Edit Light points/).click();
    const dialog=page.getByRole("dialog");
    const save=dialog.getByRole("button",{name:"Save points"});
    assert(await save.isDisabled(),"Saving unchanged points");
    await dialog.locator('input[name=points]').fill("0");
    assert(await dialog.locator("form").evaluate(el=>el.scrollWidth===el.clientWidth),"Points overflow");
    await save.click();
    await satellite(/Extra Style/).click();
    await satellite(/Edit Light points · 0$/).waitFor();
    assert(writes.length===0,"Guest accessed cloud collection");
   }finally{await context.close()}
 };
 await render(false,168,true);
 const first=await render(true,213,true);
 assert(first===await render(true,0,false),"Hidden values changed detail DOM");
 return "Guest and redacted snapshots passed";
}