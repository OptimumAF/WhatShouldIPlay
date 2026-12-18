import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function disclosure(summary) {
  if (await summary.locator("xpath=..").getAttribute("open") === null) {
    await summary.focus();
    await summary.press("Enter");
  }
}

async function category(scope, dimension, choice, checked = true) {
  const selector=scope.locator(".category-picker").filter({hasText:new RegExp("^"+dimension+" ·")});
  const box=selector.getByRole("checkbox",{name:choice,exact:true});
  await disclosure(selector.locator("summary"));
  if (await box.isChecked() !== checked) {
    await box.focus();
    await box.press("Space");
  }
  if (checked) await expect(box).toBeChecked();
  else await expect(box).not.toBeChecked();
}

const categoryIds={
  "solo-shooter":"Synthetic Solo Shooter",
  "multi-shooter":"Synthetic Multiplayer Shooter",
  "hybrid-shooter":"Synthetic Hybrid Shooter",
  "solo-rpg":"Synthetic Solo RPG",
  "hybrid-genres":"Synthetic Hybrid Genres",
  "local":"Synthetic Local Puzzle",
  "online":"Synthetic Online Puzzle",
  "generic-coop":"Synthetic Generic Co-op",
  "unknown-mode":"Synthetic Unknown Mode",
  "unknown-genre":"Synthetic Unknown Genre",
  "unknown":"Synthetic Unknown Both",
  "manual":"Synthetic Manual Classified",
  "override":"Synthetic Overridden RPG",
};

export async function runCategoryJourney({page,state,shot,check,nav,pool,button,root,phase,mark}) {
  const filters=page.locator(".tonight-filters").first();
  if (phase==="categories-restart") {
    const before=JSON.parse(readFileSync(join(root,"categories-expected.json")));
    assert.deepEqual(state(),before);
    await pool(1);
    await disclosure(filters.locator("summary").first());
    await expect(filters.getByRole("button",{name:"Puzzle ×",exact:true})).toBeVisible();
    await expect(filters.getByRole("button",{name:"Local co-op ×",exact:true})).toBeVisible();
    await shot("categories-restart-en");
    await page.locator(".room-preferences select").first().selectOption("es");
    await page.locator(".room-preferences select").nth(1).selectOption("high-contrast");
    await expect(filters.getByRole("button",{name:"Puzles ×",exact:true})).toBeVisible();
    await expect(filters.getByRole("button",{name:"Cooperativo local ×",exact:true})).toBeVisible();
    await shot("categories-restart-es-high-contrast",filters);
    check("restart restores exact category settings, other preferences, user override and history; EN/ES chips visible");
    return;
  }
  const fixture=JSON.parse(readFileSync(new URL("../fixtures/category-selection-v1.json",import.meta.url),"utf8"));
  const expectedCase=name=>fixture.cases.find(item=>item.name===name).eligibleIds;
  const allowed=expectedCase("solo shooters");
  const names=ids=>ids.map(id=>categoryIds[id]).sort();
  const preview=async ids=>{
    const detail=page.locator("details.pool-preview");
    await disclosure(detail.locator("summary"));
    const entries=await detail.locator("li").allTextContents();
    assert.equal(entries.length,ids.length);
    assert.deepEqual(entries.map(text=>text.split(" · ")[0]).sort(),names(ids));
    for (const entry of entries) {
      const percent=Number(entry.match(/([\d.]+)%$/)?.[1]);
      assert(Math.abs(percent-100/ids.length)<=0.051,entry);
    }
  };
  const historyPick=async (count,ids)=>{
    await expect.poll(()=>state().history.length).toBe(count);
    const chosen=state().history[0];
    assert(ids.includes(chosen.id.replace("manual:category-","")));
    assert(Math.abs(chosen.odds-1/ids.length)<1e-9);
  };
  await mark("keyboard genre and play mode");
  await pool(13);
  await disclosure(filters.locator("summary").first());
  await category(filters,"Genre","Shooter"); await pool(6);
  await category(filters,"Play mode","Single-player"); await pool(4);
  await expect(filters.getByRole("button",{name:"Shooter ×",exact:true})).toBeVisible();
  await expect(filters.getByRole("button",{name:"Single-player ×",exact:true})).toBeVisible();
  await shot("categories-shooter-single-keyboard",filters);
  await preview(allowed);
  await shot("categories-eligible-preview",page.locator(".pool-preview"));
  check("keyboard Shooter and Single-player, strict intersection IDs, chips and exact equal odds match shared fixture");
  await button("Instant pick").click(); await historyPick(1,allowed);
  await shot("categories-instant-result",page.getByRole("region",{name:"Chosen game result"}));
  await button("Close result").click();
  await button("Show three").click(); await button("Generate shortlist").click();
  const cards=page.locator(".shortlist-card");
  await expect(cards).toHaveCount(3);
  const shortlist=await cards.getByRole("heading").allTextContents();
  assert.equal(new Set(shortlist).size,3);
  assert(shortlist.every(name=>names(allowed).includes(name)));
  await cards.first().getByRole("button").click(); await historyPick(2,allowed);
  await button("Close result").click(); await button("Pick for me").click();
  await button("Spin Wheel").click(); await historyPick(3,allowed);
  await button("Close result").click();
  check("instant, shortlist and wheel each choose an exact eligible ID and preserve fixture odds");
  await category(filters,"Genre","RPG");
  const either=expectedCase("OR within genre, AND play mode");
  await pool(either.length); await preview(either);
  await filters.getByRole("button",{name:"RPG ×",exact:true}).click();
  await pool(4); await preview(allowed);
  await filters.getByLabel("Include unknown categories").check();
  const unknowns=expectedCase("include unknown categories explicitly");
  await pool(unknowns.length); await preview(unknowns);
  await expect(filters.getByText(/have an unknown active category/)).toBeVisible();
  await shot("categories-unknown-inclusion",filters.getByLabel("Include unknown categories"));
  await filters.getByLabel("Include unknown categories").uncheck(); await pool(4);
  await filters.getByRole("button",{name:"Shooter ×",exact:true}).click();
  const solo=["solo-shooter","hybrid-shooter","solo-rpg","hybrid-genres","unknown-genre","manual"];
  await pool(solo.length); await preview(solo);
  await category(filters,"Genre","Shooter"); await pool(4);
  check("OR within genre and AND with play mode; one chip removal; strict unknown exclusion and explicit recovery");
  await filters.getByRole("button",{name:"Shooter ×",exact:true}).click();
  await filters.getByRole("button",{name:"Single-player ×",exact:true}).click();
  await category(filters,"Genre","Racing");
  await category(filters,"Play mode","Local co-op"); await pool(0);
  await expect(page.locator("[data-couch-pick]")).toBeDisabled();
  await expect(button("Instant pick")).toBeDisabled();
  await expect(page.getByRole("status").filter({hasText:/No eligible games under your current rules/})).toBeVisible();
  await shot("categories-strict-empty",page.locator(".panel-primary"));
  await filters.getByRole("button",{name:"Racing ×",exact:true}).click();
  await pool(1); await preview(["local"]);
  await filters.getByRole("button",{name:"Clear filters",exact:true}).click(); await pool(13);
  await category(filters,"Play mode","Online co-op");
  const online=expectedCase("co-op online only");
  await pool(online.length); await preview(online);
  await filters.getByRole("button",{name:"Clear filters",exact:true}).click(); await pool(13);
  check("strict empty combination preserves selected constraints, individual removal restores only matching Local co-op, Clear restores all");
  await category(filters,"Genre","Shooter");
  await category(filters,"Play mode","Single-player"); await pool(4);
  await expect.poll(()=>state().settings.filters?.genres).toEqual(["shooter"]);
  await expect.poll(()=>state().settings.filters?.play_modes).toEqual(["single-player"]);
  const beforeLibrary=state().settings.filters;
  await nav("Library").click();
  const direct=page.locator(".native-catalog-primary");
  await category(direct,"Genre","Puzzle");
  await category(direct,"Play mode","Local co-op");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await expect(page.locator(".catalog-row")).toContainText(categoryIds.local);
  await shot("categories-library-separate");
  assert.deepEqual(state().settings.filters,beforeLibrary);
  await nav("Tonight").click(); await pool(4);
  await nav("Library").click();
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  const advanced=page.locator(".native-library-filters");
  await disclosure(advanced.locator("summary").first());
  await advanced.getByRole("button",{name:"Use these filters for Tonight",exact:true}).click();
  await expect.poll(()=>state().settings.filters?.genres).toEqual(["puzzle"]);
  await expect.poll(()=>state().settings.filters?.play_modes).toEqual(["local-coop"]);
  await nav("Tonight").click(); await pool(1); await preview(["local"]);
  check("Library filtering stays separate until explicit transfer; Tonight then uses exact Library intersection");
  await nav("Library").click();
  await direct.getByRole("button",{name:"Puzzle ×",exact:true}).click();
  await direct.getByRole("button",{name:"Local co-op ×",exact:true}).click();
  await page.locator("#native-catalog-search").fill(categoryIds.unknown);
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await page.getByRole("button",{name:"Details for "+categoryIds.unknown,exact:true}).click();
  const detail=page.getByRole("dialog",{name:categoryIds.unknown});
  await category(detail,"Genre","Shooter");
  await category(detail,"Play mode","Single-player");
  await expect.poll(()=>state().category_overrides["manual:category-unknown"]?.genres).toEqual(["shooter"]);
  await expect.poll(()=>state().category_overrides["manual:category-unknown"]?.playModes).toEqual(["single-player"]);
  await shot("categories-user-override",detail.getByRole("checkbox",{name:"Single-player",exact:true}));
  await detail.getByRole("button",{name:"Close details",exact:true}).click();
  await nav("Tonight").click(); await pool(1);
  assert.equal(state().settings.ui_lang,"en");
  assert.equal(state().settings.theme,"dark");
  assert.equal(state().settings.include_manual,true);
  assert.equal(state().settings.cooldown_spins,0);
  writeFileSync(join(root,"categories-expected.json"),JSON.stringify(state(),null,2));
  check("actual game detail classification persists without changing transferred Tonight settings");
}

export async function runGroupJourney({page,state,shot,check,nav,pool,button,mark,root}) {
  await mark("group starting personal choice");
  await pool(5); await button("Instant pick").click();
  await expect.poll(()=>state().history.length).toBe(1);
  await button("Close result").click();
  await expect.poll(()=>state().result_dismissed).toBe(true);
  const before=state();
  await button("Pick for a group").click();
  const panel=page.locator(".group-pick");
  const memberFields=panel.locator(".group-members fieldset");
  await memberFields.nth(0).getByRole("textbox",{name:"Participant name"}).fill("Fictional Ada");
  await memberFields.nth(1).getByRole("textbox",{name:"Participant name"}).fill("Fictional Linus");
  await memberFields.nth(1).getByRole("combobox",{name:"Platform"}).selectOption("Mac");
  const title=name=>panel.locator(".group-titles fieldset").filter({hasText:new RegExp("^"+name)});
  const titleNames=["Synthetic Shared Alpha","Synthetic Shared Beta","Synthetic Shared Gamma"];
  const common=count=>expect(panel.getByRole("status").filter({hasText:/common games?/})).toContainText(new RegExp("^"+count+" common games?"));
  const draw=panel.getByRole("button",{name:"Draw for everyone",exact:true});
  for (const name of [...titleNames,"Synthetic Too Small"]) {
    await title(name).getByRole("checkbox",{name:/Fictional Ada .*I own it and can play/}).check();
    await title(name).getByRole("checkbox",{name:/Fictional Linus .*I own it and can play/}).check();
  }
  await title("Synthetic Private Solo").getByRole("checkbox",{name:/Fictional Ada .*I own it and can play/}).check();
  await common(0);
  await expect(panel.getByRole("status").filter({hasText:/common games/})).toContainText("2 insufficient or unknown capacity");
  await expect(panel.getByRole("status").filter({hasText:/common games/})).toContainText("2 crossplay unknown");
  await expect(draw).toBeDisabled();
  await shot("group-no-common-unknown",panel.getByRole("status").filter({hasText:/common games/}));
  check("two mixed-platform simulated members have no eligible games with unknown capacity/crossplay or missing shared ownership");
  await title(titleNames[0]).getByRole("spinbutton",{name:"Maximum players"}).fill("2");
  await common(0);
  for (const name of [...titleNames,"Synthetic Too Small"]) {
    await title(name).getByRole("checkbox",{name:"Crossplay confirmed for these platforms",exact:true}).check();
  }
  await common(3);
  await expect(panel.getByRole("status").filter({hasText:/common games/})).toContainText("1 insufficient or unknown capacity");
  await expect(panel.getByRole("status").filter({hasText:/common games/})).toContainText("1 unconfirmed");
  await panel.getByRole("button",{name:"Add participant",exact:true}).click();
  await common(0); await expect(memberFields).toHaveCount(3);
  await memberFields.nth(2).getByRole("button",{name:"Remove participant",exact:true}).click();
  await expect(memberFields).toHaveCount(2); await common(0);
  for (const name of titleNames) await title(name).getByRole("checkbox",{name:"Crossplay confirmed for these platforms",exact:true}).check();
  await common(3);
  const commonList=panel.locator("details").filter({hasText:/^All common games/});
  await disclosure(commonList.locator("summary"));
  assert.deepEqual((await commonList.locator("li").allTextContents()).sort(),titleNames.slice().sort());
  await shot("group-common-games",commonList);
  check("explicit capacity and crossplay recover the shared intersection; participant add/remove invalidates consent and crossplay confirmation");
  const readyAda=panel.getByRole("checkbox",{name:"Fictional Ada · Ready and agree to draw",exact:true});
  const readyLinus=panel.getByRole("checkbox",{name:"Fictional Linus · Ready and agree to draw",exact:true});
  await readyAda.check(); await expect(draw).toBeDisabled();
  await readyLinus.check(); await expect(draw).toBeEnabled();
  let remaining=titleNames.slice();
  for (let round=0;round<3;round++) {
    await draw.click();
    const result=panel.locator(".winner");
    await expect(result).toBeVisible();
    const selected=await result.locator("strong").textContent();
    assert(remaining.includes(selected));
    await expect(result).toContainText(new RegExp(remaining.length+" confirmed games? at draw"));
    await expect(result).toContainText((100/remaining.length).toFixed(1)+"%");
    await shot("group-result-round-"+(round+1),result);
    const veto=result.getByRole("button",{name:"Public vetoes remaining ("+(2-round)+")",exact:true});
    if (round<2) {
      await veto.click(); remaining=remaining.filter(name=>name!==selected);
      await common(remaining.length);
      await expect(readyAda).not.toBeChecked(); await expect(readyLinus).not.toBeChecked();
      await expect(draw).toBeDisabled();
      await readyAda.check(); await readyLinus.check();
    } else {
      await expect(veto).toBeDisabled();
      await result.getByRole("button",{name:"Accept group choice",exact:true}).click();
      await expect(result).toContainText("Group choice accepted.");
      await expect(draw).toHaveCount(0);
      await shot("group-accepted-result",result);
    }
  }
  check("both members' consent gates each draw, two visible vetoes exclude exact results, third result has equal odds and acceptance locks choice");
  await panel.getByRole("button",{name:"Reset vetoes and request consent",exact:true}).click();
  await common(3); await expect(draw).toBeDisabled();
  await panel.getByRole("button",{name:"End and clear group",exact:true}).click();
  await expect(panel).toHaveCount(0);
  await button("Pick for a group").click(); await common(0);
  await expect(panel.getByText("Fictional Ada",{exact:true})).toHaveCount(0);
  await panel.getByRole("button",{name:"End and clear group",exact:true}).click();
  assert.deepEqual(state(),before);
  await nav("Settings").click(); await button("Prepare JSON export").click();
  const portable=await page.getByRole("textbox",{name:"Portable backup JSON or CSV"}).inputValue();
  assert(!portable.includes("Fictional Ada")&&!portable.includes("Fictional Linus"));
  writeFileSync(join(root,"group-portable-export.json"),portable);
  check("reset recovers the group; ending/reopening clears group data; personal persisted state and portable JSON omit group members");
}
