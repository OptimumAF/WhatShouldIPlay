import { expect, test } from "@playwright/test";

test.use({serviceWorkers:"block",contextOptions:{reducedMotion:"reduce"},viewport:{width:390,height:844}});

test("invalid date exclusions reconcile, explicit recovery preserves other constraints and invalid session draft stays unapplied",async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem("pickagame.onboarding.v1","true");
    localStorage.setItem("pickagame.manual-records.v1",JSON.stringify([{id:"manual:a",name:"Windows title"},{id:"manual:b",name:"Mac title"}]));
    localStorage.setItem("pickagame.attributes.v1",JSON.stringify({"manual:a":{platforms:["windows"],sessionMinutes:30},"manual:b":{platforms:["mac"],sessionMinutes:30}}));
    localStorage.setItem("pickagame.settings.v1",JSON.stringify({activePreset:"custom",cooldownSpins:0,enabledSources:{manual:true,steamImport:false,steamcharts:false,steamdb:false,twitchmetrics:false,itchio:false},
      filters:{platform:"windows",releaseFrom:"2026-12-31",releaseTo:"2026-01-01"}}));
  });
  await page.goto("/");
  const draw=page.getByRole("button",{name:"Pick my game",exact:true});
  await expect(draw).toBeDisabled();
  await expect(page.locator(".pool-recovery")).toContainText("Exclusions · 2 / 2");
  await page.getByRole("button",{name:"Remove invalid constraint"}).press("Enter");
  await expect(draw).toBeEnabled();
  await expect(page.locator(".pool-list")).toContainText("Windows title");
  await expect(page.locator(".pool-list")).not.toContainText("Mac title");
  await page.locator(".session-prompt summary").press("Enter");
  await page.getByRole("spinbutton",{name:"Time budget (minutes)"}).fill("1.5");
  await expect(page.locator(".session-controls")).toContainText("Use a whole-number time budget");
  await expect(page.getByRole("button",{name:"Apply session choices"})).toBeDisabled();
  await expect(draw).toBeEnabled();
  await page.getByRole("spinbutton",{name:"Time budget (minutes)"}).fill("45");
  await expect(page.locator(".session-controls")).toContainText("Preview: 1 eligible game");
  await page.getByRole("button",{name:"Apply session choices"}).press("Enter");
  await expect(draw).toBeEnabled();
});
