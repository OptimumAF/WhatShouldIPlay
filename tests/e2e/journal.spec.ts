import { test, expect } from "@playwright/test";

test.use({serviceWorkers:"block", contextOptions: { reducedMotion: "reduce" }, viewport:{width:390,height:844}});
test("pick, intent, feedback, correction and progress remain distinct through reload", async ({ page }) => {
  await page.addInitScript(()=> {
    if (localStorage.getItem("pickagame.onboarding.v1")) return;
    localStorage.setItem("pickagame.onboarding.v1","true");
    localStorage.setItem("pickagame.manual-records.v1",JSON.stringify([{id:"manual:journal",name:"Journal test"}]));
    localStorage.setItem("pickagame.settings.v1",JSON.stringify({activePreset:"custom",cooldownSpins:0,
      enabledSources:{manual:true,steamImport:false,steamcharts:false,steamdb:false,twitchmetrics:false,itchio:false}}));
  });
  page.setDefaultTimeout(6500);
  const events = () => page.evaluate(()=> JSON.parse(localStorage.getItem("pickagame.journal.v1") || "[]").map((entry:{kind:string})=>entry.kind));
  const button = (name:string)=>page.getByRole("button",{name,exact:true});
  const popup = page.getByRole("dialog");
  await page.goto("/");
  await button("Instant pick").click();
  await expect.poll(events).toEqual(["chosen"]);
  await popup.getByRole("button",{name:"I’ll play this"}).click();
  await expect.poll(events).toEqual(["started","chosen"]);
  await popup.getByText("Progress & feedback").click();
  await button("Enjoyed it").click();
  await button("Enjoyed it").click();
  await expect.poll(events).toEqual(["feedback","started","chosen"]);
  await popup.getByRole("button",{name:"Undo"}).click();
  await expect.poll(events).toEqual(["started","chosen"]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".continue-shelf")).toContainText("Journal test");
  await page.reload();
  await button("Reopen result").press("Enter");
  await expect(page.locator("#winner-title")).toHaveText("Journal test");
  await popup.getByRole("button",{name:"Mark Completed"}).click();
  await expect.poll(events).toEqual(["completed","started","chosen"]);
  await popup.getByRole("button",{name:"Undo"}).click();
  await popup.getByText("Not tonight").click();
  await button("Snooze 24 hours").click();
  await expect.poll(events).toEqual(["snoozed","started","chosen"]);
  await page.keyboard.press("Escape");
  await expect(button("Reopen result")).toBeFocused();
  await expect(button("Pick my game")).toBeDisabled();
  await button("Undo").click();
  await expect(button("Pick my game")).toBeEnabled();
  await page.getByRole("tab",{name:"Journal"}).click();
  await page.getByRole("searchbox",{name:"Search events"}).fill("started");
  await expect(page.getByText(/Journal test · Started/)).toBeVisible();
  await button("Remove journal event").click();
  await expect.poll(events).toEqual(["chosen"]);
  await button("Undo removed event").click();
  await expect.poll(events).toEqual(["started","chosen"]);
  await page.getByRole("button",{name:"Receipt for Journal test"}).click();
  await expect(page.locator("#winner-title")).toHaveText("Journal test");
});

test("learning reset survives a reload without deleting history or preferences", async ({page}) => {
  await page.addInitScript(()=>{
    if (sessionStorage.getItem("seed")) return;
    sessionStorage.setItem("seed","true");
    localStorage.setItem("pickagame.onboarding.v1","true");
    localStorage.setItem("pickagame.manual-records.v1",JSON.stringify([{id:"manual:entry",name:"Kept"}]));
    localStorage.setItem("pickagame.attributes.v1", JSON.stringify({"manual:entry":{favorite:true}}));
    localStorage.setItem("pickagame.spin-history.v1",JSON.stringify([{id:"manual:entry",name:"Kept",sources:["manual"],odds:1,spunAt:"2026-01-01T00:00:00Z"}]));
  });
  const rules = page.getByRole("tab",{name:"Rules"});
  const reset = page.getByRole("button",{name:"Reset learning"});
  await page.goto("/#settings");
  await rules.click();
  await reset.click();
  await expect(reset).toBeDisabled();
  await page.reload();
  await rules.click();
  await expect(reset).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("tab",{name:"Journal"}).click();
  await expect(page.locator(".history-list")).toContainText("Kept");
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("pickagame.attributes.v1")!)["manual:entry"].favorite)).toBe(true);
});

test("replacing history updates both the reopen target and public share before reload", async ({page}) => {
  await page.setViewportSize({width:1250, height:800});
  await page.goto("/");
  await page.locator("#starter-list").fill("Previous receipt");
  await page.getByRole("button", {name:"Use my list"}).click();
  await page.getByRole("button", {name:"Instant pick"}).click();
  await expect(page.locator("#winner-title")).toHaveText("Previous receipt");
  await page.keyboard.press("Escape");

  const restore = async (include: boolean) => {
    await page.getByRole("tab", {name:"Settings", exact:true}).click();
    await page.getByRole("tab", {name:"Backup & sync"}).click();
    await expect(page.getByText("Saved on this device.")).toBeVisible();
    const record = {id:"manual:new-choice", name:"Restored receipt"};
    const backup = {version:2, manualRecords:[record], spinHistory:include ? [{
      ...record, sources:["manual"], odds:1, spunAt:"2026-01-01T00:00:00Z"
    }] : []};
    await page.getByLabel("Preview JSON or name-column CSV").setInputFiles({
      name:"receipt.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(backup)),
    });
    await page.getByRole("button",{name:"Replace included sections"}).click();
    await expect(page.getByText(/Backup applied/)).toBeVisible();
    await expect(page.getByText("Saved on this device.")).toBeVisible();
    await page.getByRole("tab", {name:"Tonight"}).click();
  };
  await restore(true);
  const receipt = page.getByRole("button",{name:"Reopen result"});
  await receipt.press("Enter");
  await expect(page.locator("#winner-title")).toHaveText("Restored receipt");
  await page.keyboard.press("Escape");
  await expect(receipt).toBeFocused();
  const share = page.getByRole("button",{name:"Preview result to share"});
  await share.click();
  await expect(page.getByRole("textbox", {name:"Share text", exact:true})).toHaveValue(/Restored receipt/);
  await restore(false);
  await expect(receipt).toHaveCount(0);
  await expect(share).toHaveCount(0);
  await page.reload();
  await expect(receipt).toHaveCount(0);
});
