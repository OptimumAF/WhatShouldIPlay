import { chromium } from "playwright";
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { cpus, totalmem, platform, release } from "node:os";
import { runCategoryJourney, runGroupJourney } from "./decision-journeys.mjs";
import { runCouchJourney } from "./couch-journey.mjs";

const root = process.env.WSIP_NATIVE_QUALITY_ROOT;
const phase = process.env.WSIP_NATIVE_QUALITY_CASE;
const endpoint = process.env.WSIP_NATIVE_QUALITY_CDP;
const stateDir = process.env.WSIP_DATA_DIR;
if (!root?.startsWith("D:\\") || !stateDir?.startsWith(root + "\\") ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint ?? "") ||
    !["journey", "restart", "rollback", "previous-start", "previous-rollback", "upgraded-restart", "legacy-upgrade", "draw-odds", "wide", "empty", "large-100", "large-1000", "large-5000", "bulk-import", "catalog-mutations", "catalog-restart", "categories", "categories-restart", "group", "reflow", "couch", "steam-import", "steam-restart"].includes(phase)) {
  throw Error("Run the synthetic Windows native quality PowerShell harness.");
}
const report = { phase, hardware: { cpu: cpus()[0]?.model, logicalProcessors: cpus().length, memoryBytes: totalmem(), platform: platform(), release: release() },
  checks: [], observations: [], screenshots: [], measurements: {}, externalRequests: [], browserErrors: [] };
const reportPath = join(root, phase + ".json");
const save = () => writeFileSync(reportPath, JSON.stringify(report, null, 2));
const state = () => JSON.parse(readFileSync(join(stateDir, "desktop-state.v4.json"))).state;
const check = name => { report.checks.push(name); save(); };
const observe = (name, observed, expected) => { report.observations.push({name, observed, expected}); save(); };
const browser = await chromium.connectOverCDP(endpoint, {timeout: 15000});
const findNativePages = () => browser.contexts().flatMap(context => context.pages()).filter(item=>{
  const url=new URL(item.url());
  return ["http:","https:"].includes(url.protocol)&&["dioxus.index.html","dioxus.localhost"].includes(url.hostname);
});
// The WebView endpoint can be ready before the initial Dioxus navigation.
await expect.poll(() => findNativePages().length, { timeout: 10000 }).toBeGreaterThan(0);
const nativePages = findNativePages();
assert.equal(nativePages.length,1,"Expected exactly one native Dioxus WebView at the isolated endpoint.");
const page = nativePages[0];
const onRequest = request => {
  if (/^https?:\/\//.test(request.url()) && !/^https?:\/\/(?:127\.0\.0\.1|localhost|dioxus\.localhost|dioxus\.index\.html)(?::\d+)?\//.test(request.url())) {
    if (!report.externalRequests.includes(request.url())) report.externalRequests.push(request.url());
  }
};
page.on("request", onRequest);
page.on("pageerror", error => report.browserErrors.push(String(error)));
const nav = label => page.locator(".room-header nav").getByRole("button", {name: label, exact: true});
const mark = step => page.evaluate(name=>{window.__wsipNativeQualityStep=name;},step);
const button = label => page.getByRole("button", {name: label, exact: true});
const pool = count => expect.poll(async()=>{
  const value=await page.locator(".panel-primary").getByText(/^Current pool:/).textContent();
  const amount=value?.match(/Current pool:\s*([\d,]+)\s+unique games?/);
  return amount ? Number(amount[1].replaceAll(",","")) : -1;
}).toBe(count);
const filterSection = () => page.locator(".tonight-filters");
const preview = count => expect(filterSection()).toContainText(count + (count === 1 ? " eligible game in preview" : " eligible games in preview"));
const themeCases = [["light","en"],["light","es"],["dark","en"],["dark","es"],["high-contrast","es"],["high-contrast","en"]];
const pageState = async (name) => {
  const dimensions = await page.evaluate(() => ({
    width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth, pixelRatio: devicePixelRatio,
  }));
  if (dimensions.scrollWidth > dimensions.width + 2 || dimensions.bodyWidth > dimensions.width + 2) {
    observe(name + " horizontal overflow", dimensions, "document fits viewport");
  }
  return dimensions;
};
const shot = async (name, anchor) => {
  await mark("capture "+name);
  if (anchor) await anchor.scrollIntoViewIfNeeded();
  else await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const path = join(root, name + ".png");
  await page.screenshot({path, animations: "disabled"});
  report.screenshots.push({path, dimensions: await pageState(name)}); save();
};
const overview = async (theme, lang) => {
  const current = page.locator(".room-preferences select").first();
  await current.selectOption(lang);
  await page.locator(".room-preferences select").nth(1).selectOption(theme);
  const translated = lang === "es";
  const labels = translated ? ["Esta noche", "Biblioteca", "Diario", "Ajustes"] : ["Tonight", "Library", "Journal", "Settings"];
  for (const [index, label] of labels.entries()) {
    await nav(label).click();
    await expect(nav(label)).toHaveAttribute("aria-current", "page");
    await shot(phase + "-" + theme + "-" + lang + "-" + ["tonight", "library", "journal", "settings"][index]);
    if (index === 0) {
      const draw = page.locator("[data-couch-pick]");
      const box = await draw.boundingBox();
      const viewport = await page.evaluate(() => ({width:innerWidth,height:innerHeight}));
      if (!box || box.x < 0 || box.y < 0 || box.x + box.width > viewport.width || box.y + box.height > viewport.height) observe("Primary draw outside viewport", {box,viewport,theme,lang}, "draw visible at screen entry");
    }
    if (index === 1) {
      const rows = page.locator(".catalog-row");
      await expect(rows.first()).toBeVisible();
      await shot(phase + "-" + theme + "-" + lang + "-catalog-row", rows.first());
      const longTitle = "Synthetic Long Expedition Across the Impossible Mountains and Beyond the Very Long Fictional Horizon";
      const title = rows.getByText(longTitle,{exact:true}).first();
      await title.scrollIntoViewIfNeeded();
      const bounds = await title.evaluate(element => {
        const text = document.createRange();
        text.selectNodeContents(element);
        return [...text.getClientRects()].map(rect=>({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}));
      });
      const width = await page.evaluate(()=>document.documentElement.clientWidth);
      if (bounds.some(rect=>rect.left<0||rect.right>width+2)) observe("Long catalog title extends beyond viewport",{theme,lang,bounds,width},"all title lines within viewport");
      if (phase==="journey" && theme==="light" && lang==="en") await shot("journey-long-title",title);
      if (theme === "dark" && translated) {
        await rows.first().locator("button[data-native-details]").click();
        const details = page.locator("#native-game-detail");
        await expect(details).toBeVisible();
        const controls = details.locator(".personal-evidence select");
        await expect(controls).toHaveCount(2);
        const clipped = await controls.evaluateAll(selects => {
          const context = document.createElement("canvas").getContext("2d");
          return selects.flatMap(select => {
            const css = getComputedStyle(select);
            context.font = css.fontSize + " " + css.fontFamily;
            const space = select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 20;
            return [...select.options].filter(option => context.measureText(option.text).width > space)
              .map(option => option.text);
          });
        });
        assert.deepEqual(clipped, []);
        await shot(phase+"-personal-evidence-es", controls.first());
        await page.keyboard.press("Escape");
        await expect(details).toHaveCount(0);
        check("Spanish ownership and installation choices have space for full labels");
      }
    }
  }
};
const measure = async action => {
  const start = performance.now();
  await action();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return Math.round((performance.now() - start) * 10) / 10;
};
try {
  const previous = phase === "previous-start" || phase === "previous-rollback";
  if (previous) await expect(page.getByRole("heading", {name:"Spin For Your Next Game"})).toBeVisible({timeout:15000});
  else await expect(page.locator(".room-header")).toContainText("WhatShouldIPlay", {timeout: 15000});
  await page.evaluate(() => {
    window.__wsipNativeQualityStep="startup";
    window.__wsipNativeQuality = { longTasks: [], layoutShifts: [] };
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) new PerformanceObserver(list => {
      for (const item of list.getEntries()) window.__wsipNativeQuality.longTasks.push({duration:item.duration,at:item.startTime,step:window.__wsipNativeQualityStep});
    }).observe({type:"longtask",buffered:true});
    if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) new PerformanceObserver(list => {
      for (const item of list.getEntries()) if (!item.hadRecentInput) window.__wsipNativeQuality.layoutShifts.push({
        value:item.value,at:item.startTime,step:window.__wsipNativeQualityStep,
        sources:item.sources.map(source=>({
          node:source.node?.nodeName, className:source.node?.className,
          previous:source.previousRect.toJSON(),current:source.currentRect.toJSON()
        }))
      });
    }).observe({type:"layout-shift",buffered:true});
  });
  report.webView = { version: browser.version(), url: page.url(), title: await page.title(), viewport: await pageState("initial") };
  if (previous) {
    await expect(page.getByText("Current pool: 0 unique games", {exact:true})).toBeVisible();
    await page.locator("textarea").fill("Synthetic earlier session");
    await button("Add Manual Games").click();
    await expect(page.getByText("Current pool: 1 unique games", {exact:true})).toBeVisible();
    await shot(phase, page.locator(".wheel"));
    check("v0.2.4 source build starts with an empty pool and accepts a manual game in memory");
  } else if (phase === "legacy-upgrade" || phase === "upgraded-restart") {
    const receipt = page.getByRole("region", {name: "Chosen game result"});
    await expect(receipt).toHaveAccessibleDescription(/North Fixture.*33\.3%/);
    if (phase === "legacy-upgrade") await page.getByLabel("Theme").selectOption("high-contrast");
    else await expect(page.getByLabel("Theme")).toHaveValue("high-contrast");
    await expect.poll(() => existsSync(join(stateDir, "desktop-state.v4.json"))).toBe(true);
    await expect.poll(() => state().settings.theme).toBe("high-contrast");
    const original = JSON.parse(readFileSync(join(stateDir, "desktop-state.v3.json"), "utf8")).state;
    const saved = state();
    for (const field of ["manual_records", "played_ids", "completed_ids"]) {
      assert.deepEqual(saved[field], original[field], field);
    }
    assert.equal(saved.history.length, original.history.length);
    for (const [field, value] of Object.entries(original.history[0])) {
      assert.deepEqual(saved.history[0][field], value, field);
    }
    await expect(receipt.locator(".source-chip")).toHaveAttribute("data-source", "manual");
    await expect(receipt.locator(".source-chip")).toHaveText("Manual");
    await expect(receipt).toContainText("Ownership unknown");
    await shot(phase + "-receipt", receipt);
    await nav("Journal").click();
    const row = page.locator(".history-list li").filter({hasText:"North Fixture"});
    await expect(row.getByText("Manual", {exact:true})).toBeVisible();
    await expect(row).toContainText("33.3%");
    await nav("Library").click();
    for (const {name} of original.manual_records) await expect(page.getByText(name, {exact:true}).first()).toBeVisible();
    check("Historical v3 writer to v4 settings save preserves records, receipt and statuses");
  } else if (phase === "draw-odds") {
    await pool(3);
    const pick = button("Instant pick");
    await pick.press("Enter");
    const result = page.locator("[data-wsip-result]");
    await expect(result).toBeFocused();
    await expect(result).toHaveAccessibleDescription(/Odds this spin: 33\.3%/);
    await pool(2);
    await expect(page.getByText(/The wheel shows the last reveal/)).toBeVisible();
    const preview = page.locator(".pool-preview");
    await preview.locator("summary").press("Enter");
    await expect(preview.locator("li")).toHaveCount(2);
    for (const row of await preview.locator("li").all()) await expect(row).toContainText("50.0%");
    await shot("current-odds-en",preview);
    await page.locator(".room-preferences select").first().selectOption("es");
    await expect(result).toHaveAccessibleDescription(/Probabilidad en este giro: 33,3\s*%/);
    await expect(page.getByText(/La ruleta muestra el último resultado/)).toBeVisible();
    for (const row of await preview.locator("li").all()) await expect(row).toContainText(/50,0\s*%/);
    await shot("committed-odds-es",result);
    const history=state().history;
    assert.equal(history.length,1);
    assert(Math.abs(history[0].odds-1/3)<1e-9);
    check("the last receipt preserves one in three while two eligible games remain after cooldown");
  } else if (phase === "reflow") {
    await pool(4);
    await mark("deliberate text resize");
    // The WebView embeds fonts, so explicitly substitute the system fallback.
    await page.addStyleTag({content: `
      html { font-size:200% !important; }
      .layout { --display:Georgia,serif; --body:Arial,sans-serif; }
    `});
    await page.locator(".room-preferences select").first().selectOption("es");
    for (const label of ["Esta noche", "Biblioteca", "Diario", "Ajustes"]) {
      await nav(label).click();
      await expect(nav(label)).toHaveAttribute("aria-current","page");
      await shot("reflow-"+label);
      const clipped = await page.evaluate(() => [...document.querySelector(".layout").querySelectorAll("button,summary,label,h1,h2,h3,.room-brand strong,input,select,textarea")].flatMap(element => {
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height || !element.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true})) return [];
        const width = document.documentElement.clientWidth;
        if (rect.left >= -1 && rect.right <= width + 1 &&
            (element.matches("textarea,input,select") || (element.scrollWidth <= element.clientWidth+2 && element.scrollHeight <= element.clientHeight+2))) return [];
        return [[element.tagName, element.className, element.textContent.trim().slice(0,40), Math.round(rect.right), element.scrollWidth, element.clientWidth]];
      }));
      if (clipped.length) observe(label+" control overflow",clipped,"fully visible at double text size");
    }
    check("Spanish task navigation with double text and fallback fonts");
  } else if (phase==="categories"||phase==="categories-restart") {
    await runCategoryJourney({page,state,shot,check,nav,pool,button,root,phase,mark});
  } else if (phase === "steam-import" || phase === "steam-restart") {
    await nav("Settings").click();
    const local = button("Scan for Steam games");
    await expect(local).toBeVisible();
    const api = page.getByLabel("Steam Web API key", {exact:true});
    await expect(api).toBeHidden();
    await page.getByText("Optional Steam Web API import", {exact:true}).click();
    await expect(api).toBeVisible();
    await page.getByText("Optional Steam Web API import", {exact:true}).click();
    const scans = () => state().steam_scan_records ?? [];
    const accepted = [{app_id:99999999,name:"Synthetic Couch Launch Candidate"}];
    if (phase === "steam-restart") {
      assert.deepEqual(scans(), accepted);
      check("Steam scan records reopened with only App ID and title");
    }
    await button("Scan approved folders").click();
    const applyScan = button("Apply selected candidates");
    await expect(applyScan).toBeVisible({timeout:15000});
    await expect(page.getByRole("checkbox", {name:/Synthetic Couch Launch Candidate/})).toBeChecked();
    await expect(page.getByRole("checkbox", {name:/Missing directory/})).not.toBeChecked();
    if (phase === "steam-import") {
      await shot("local-scan-review",applyScan);
      await button("Cancel preview").click();
      assert.deepEqual(scans(), []);
      await button("Scan approved folders").click();
    } else {
      await expect(page.getByText(/1 already scanned/)).toBeVisible();
    }
    await applyScan.click();
    await expect.poll(scans).toEqual(accepted);
    check("Steam scan keeps only reviewed installs and leaves the optional API closed");
    const field = page.getByLabel("Steam JSON or CSV", { exact: true });
    const review = async value => {
      await field.fill(value);
      await button("Preview Steam file").click();
    };
    const rows = () => (state().steam_import_records ?? []).map(g => [g.app_id, g.name, g.score]);
    const initial = [[401001, "Synthetic First", 42], [401002, "Synthetic Second", 15]];
    const edited = [[401001, "Synthetic Renamed", 42], [401002, "Synthetic Second", 0]];
    if (phase === "steam-import") {
      await review("appid,name,playtimeMinutes\n401001,Synthetic First,42\n401002,Synthetic Second,15");
      await button("Cancel preview").click();
      await expect(button("Merge Steam games")).toHaveCount(0);
      assert.deepEqual(rows(), []);
      await button("Preview Steam file").click();
      await button("Merge Steam games").click();
      await expect.poll(rows).toEqual(initial);
      await review('{"response":{"game_count":0,"games":null}}');
      await expect(page.getByText("Steam games list is malformed.", { exact: true })).toBeVisible();
      await expect(button("Replace imported games")).toHaveCount(0);
      assert.deepEqual(rows(), initial);
      check("cancel and malformed Steam list cannot apply a replacement");
      await review("appid,name,playtimeMinutes\n401001,Synthetic Renamed,\n401002,Synthetic Second,0");
      await shot("steam-review", button("Replace imported games"));
      await button("Replace imported games").click();
      await expect.poll(rows).toEqual(edited);
      await button("Preview Steam file").click();
      await button("Merge Steam games").click();
      await expect(page.getByText("Steam import merged.", { exact: true })).toBeVisible();
      assert.deepEqual(rows(), edited);
      check("replacement and repeat merge preserve omitted minutes and accept explicit zero");
    } else {
      await review("appid,name\n401001,Synthetic Renamed\n401002,Synthetic Second");
      await expect(page.getByText(/2 matched/)).toBeVisible();
      await button("Cancel preview").click();
      assert.deepEqual(rows(), edited);
      check("reopened workspace matches both imported IDs and retains observed playtime");
    }
  } else if (phase==="group") {
    await runGroupJourney({page,state,shot,check,nav,pool,button,root,mark});
  } else if (phase==="couch") {
    await runCouchJourney({page,state,shot,check,observe,nav,pool,button,mark});
  } else if (phase === "journey") {
    await mark("session time context");
    await pool(4);
    const controls = filterSection();
    const summary = controls.locator("summary").first();
    await summary.click();
    const budget = controls.getByLabel("Time budget (minutes)");
    await budget.fill("10");
    await preview(0); await pool(4);
    await button("Cancel session changes").click();
    await expect(budget).toHaveValue("");
    await pool(4);
    check("time context preview and cancel leave actual pool unchanged");
    await budget.fill("20"); await preview(1); await pool(4);
    await button("Apply session choices").click(); await pool(1);
    // A legacy profile has no v4 file until the first durable edit completes.
    await expect.poll(() => existsSync(join(stateDir, "desktop-state.v4.json"))).toBe(true);
    await expect.poll(() => state().settings?.filters?.session_minutes).toBe(20);
    check("time context apply persists 20 minutes and excludes long and unknown");
    await controls.getByLabel("Include unknown session/player data").check();
    await preview(2); await pool(1);
    await button("Apply session choices").click(); await pool(2);
    check("unknown duration is explicitly included through staged choices");
    await budget.fill("5");
    await controls.getByLabel("Include unknown session/player data").uncheck();
    await preview(0); await pool(2);
    await button("Apply session choices").click(); await pool(0);
    await expect(button("Instant pick")).toBeDisabled();
    await expect(page.locator("[data-couch-pick]")).toBeDisabled();
    await expect(page.getByRole("status").filter({hasText: "No eligible games under your current rules"})).toBeVisible();
    await shot("journey-empty-under-time-limit", page.locator(".panel-primary"));
    check("zero eligible state explains constraints and disables draw");
    await button("Reset session context").click(); await pool(4);
    await expect(budget).toHaveValue("");
    await summary.click();
    check("reset restores four candidates");
    await nav("Library").focus();
    await page.keyboard.press("Enter");
    await expect(nav("Library")).toHaveAttribute("aria-current", "page");
    if (await page.locator("#native-catalog-search").count()) {
      await mark("catalog grid and search");
      const search = page.locator("#native-catalog-search");
      const rows = page.locator(".catalog-row");
      await expect(rows).toHaveCount(4);
      await button("Grid").click();
      await expect(page.locator(".native-catalog-grid")).toBeVisible();
      await button("List").click();
      await expect(page.locator(".native-catalog-list")).toBeVisible();
      await search.fill("Synthetic Quick Adventure");
      await expect(rows).toHaveCount(1);
      const details = rows.first().getByRole("button",{name:"Details for Synthetic Quick Adventure",exact:true});
      await mark("open catalog detail");
      await details.focus(); await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog",{name:"Synthetic Quick Adventure"});
      await expect(dialog).toBeVisible();
      await shot("journey-catalog-details",dialog);
      await mark("close catalog detail");
      await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0);
      await expect(details).toBeFocused();
      // Simulate immediate navigation on native focus return. A deferred
      // dialog cleanup must not steal focus back on the following frame.
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await expect(button("Close details")).toBeFocused();
      await details.evaluate(trigger => trigger.addEventListener("focus", () => {
        document.getElementById("native-catalog-search").focus();
      }, {once:true}));
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(search).toBeFocused();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(search).toBeFocused();
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await expect(search).toHaveValue("");
      await expect(rows).toHaveCount(4);
      const scope = page.getByLabel("Collection scope");
      if (!await scope.isVisible()) await scope.locator("xpath=ancestor::details[1]/summary").click();
      await scope.selectOption("discover"); await expect(rows).toHaveCount(0);
      await scope.selectOption("any"); await expect(rows).toHaveCount(4);
      check("native catalog list/grid, exact search, detail keyboard close and collection scope");
    }
    await nav("Tonight").focus(); await page.keyboard.press("Enter");
    await pool(4);
    check("keyboard activation navigates between Library and Tonight");
    await button("Show three").click();
    await mark("shortlist");
    await button("Generate shortlist").click();
    const cards = page.locator(".shortlist-card");
    await expect(cards).toHaveCount(3);
    assert.equal(new Set(await cards.getByRole("heading").allTextContents()).size, 3);
    await shot("journey-shortlist", cards.first());
    const chosen = await cards.first().getByRole("heading").textContent();
    await cards.first().getByRole("button").click();
    const result = page.getByRole("region", {name: "Chosen game result"});
    await expect(result).toContainText(chosen);
    await expect(result).toContainText("Wheel odds (your shortlist choice)");
    await expect(result).toHaveAccessibleDescription(chosen + " Wheel odds (your shortlist choice): 25.0%");
    await expect.poll(() => state().history[0]?.choice_method).toBe("shortlist");
    assert.equal(state().history.length, 1);
    await shot("journey-shortlist-receipt", result);
    check("shortlist contains distinct games and explicit choice persists one receipt");
    await button("Close result").click();
    await expect(result).toHaveCount(0);
    const shortlistFocus = await page.evaluate(() => ({tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.slice(0,80)}));
    if (shortlistFocus.tag !== "BUTTON" || !/Show three|Generate shortlist|Refresh shortlist/.test(shortlistFocus.text)) observe("shortlist receipt close focus", shortlistFocus, "Show three, Generate shortlist or Refresh shortlist");
    await button("Pick for me").click();
    await mark("instant wheel");
    await button("Instant pick").focus();
    await page.keyboard.press("Enter");
    await expect(result).toBeVisible();
    await expect.poll(() => state().history.length).toBe(2);
    try { await expect(result).toBeFocused({timeout: 1500}); }
    catch { observe("instant result focus", await page.evaluate(() => document.activeElement?.outerHTML.slice(0,300)), "receipt receives focus"); }
    await result.focus(); await page.keyboard.press("Escape");
    await expect(result).toHaveCount(0);
    try { await expect(page.locator("[data-couch-pick]")).toBeFocused({timeout: 1500}); }
    catch { observe("Escape focus return", await page.evaluate(() => document.activeElement?.outerHTML.slice(0,300)), "focus returns to wheel draw"); }
    await button("Show last result").click();
    await expect(result).toBeVisible(); await shot("journey-instant-receipt", result);
    check("keyboard instant pick, Escape dismissal and reopen retain single new receipt");
    await expect.poll(()=>state().settings.reduced_spin_animation).toBe(true);
    const spinStart=performance.now();
    await mark("reduced wheel animation");
    await button("Spin Wheel").click();
    await expect.poll(()=>state().history.length).toBe(3);
    await expect(result).toBeVisible();
    report.measurements.reducedSpinReceiptMs=Math.round(performance.now()-spinStart);
    const winnerId=state().history[0].id;
    await result.getByRole("button",{name:"I'll play this",exact:true}).click();
    await expect.poll(()=>state().category_overrides[winnerId]?.status).toBe("started");
    await expect.poll(()=>state().journal.some(event=>event.gameId===winnerId&&event.kind==="started")).toBe(true);
    await shot("journey-reduced-spin-and-action",result);
    check("reduced wheel reveal completes once and result action persists exact game ID");
    await nav("Settings").click();
    await mark("profile duplicate");
    const profiles = page.locator("section.panel").filter({has: page.getByRole("heading", {name:"Local profiles",exact:true})});
    await expect(profiles.getByLabel("Saved profile")).toHaveValue("quality-profile");
    await expect(profiles.getByLabel("Profile name")).toHaveValue("Synthetic Evening");
    await profiles.getByLabel("Profile name").fill("Synthetic Weekend");
    await profiles.getByRole("button",{name:"Duplicate profile",exact:true}).click();
    await expect.poll(() => state().profiles.length).toBe(2);
    await shot("journey-profile-duplicate", profiles);
    check("profile duplicate uses actual native controls");
    for (const [theme,lang] of themeCases) await overview(theme,lang);
    await expect.poll(() => state().settings.theme).toBe("high-contrast");
    await expect.poll(() => state().settings.ui_lang).toBe("en");
    await mark("bundled sources after blocked network request");
    await page.getByRole("button", {name:"Sources",exact:true}).click();
    await page.getByRole("button", {name:"Load Online Sources",exact:true}).click();
    const observations = page.locator(".source-health-card");
    await expect(observations.filter({hasText:"Bundled snapshot"})).toHaveCount(4);
    await expect(observations.filter({hasText:"Observed"})).toHaveCount(4);
    await expect(page.locator(".room-status")).toContainText("Used the bundled snapshot");
    const sourcePanel = page.locator("section.panel").filter({has:observations});
    await expect(sourcePanel.locator(":scope > p.muted")).toHaveCount(0);
    await shot("journey-bundled-sources", page.locator(".source-health-grid"));
    await page.locator(".room-preferences select").first().selectOption("es");
    await expect(observations.filter({hasText:"Instantánea incluida"})).toHaveCount(4);
    await expect(page.locator(".room-status")).toContainText("Se usó la instantánea incluida");
    await shot("journey-bundled-sources-es", page.locator(".source-health-grid"));
    await page.locator(".room-preferences select").first().selectOption("en");
    await expect.poll(() => state().settings.ui_lang).toBe("en");
    check("Unavailable shared feed shows four bundled observations in both languages");
    writeFileSync(join(root,"restart-expected.json"),JSON.stringify(state(),null,2));
  } else if (phase === "restart" || phase === "rollback") {
    const previous = JSON.parse(readFileSync(join(root,"restart-expected.json")));
    assert.deepEqual(state(),previous);
    await expect(page.getByLabel("Theme")).toHaveValue("high-contrast");
    await expect(page.getByRole("region", {name:"Chosen game result"})).toBeVisible();
    await shot(`${phase}-receipt`, page.getByRole("region", {name:"Chosen game result"}));
    await nav("Settings").click();
    await expect(page.getByLabel("Profile name")).toHaveValue("Synthetic Weekend");
    await shot(`${phase}-profile`, page.locator("section.panel").filter({has:page.getByRole("heading",{name:"Local profiles",exact:true})}));
    check("actual restart restores settings, profile, library IDs and receipt");
  } else if (phase === "wide") {
    for (const [theme,lang] of themeCases) await overview(theme,lang);
    check("normal-size screens captured with three themes and both languages");
  } else if (phase === "empty") {
    await pool(0);
    await expect(button("Instant pick")).toBeDisabled();
    await expect(page.getByRole("heading",{name:"Start by building a pool"})).toBeVisible();
    await shot("empty-en",page.locator(".import-empty-state"));
    await page.getByRole("combobox",{name:"Language"}).selectOption("es");
    await expect(page.getByRole("heading",{name:"Empieza creando una lista de juegos"})).toBeVisible();
    await shot("empty-es",page.locator(".import-empty-state"));
    check("empty profile directs to local import, draw disabled, EN/ES copy visible");
    const start=performance.now();
    await page.locator(".import-empty-state").getByRole("button",{name:/Agregar juegos manuales/}).click();
    const catalogInput = page.locator(".native-manual-input");
    if (await catalogInput.count()) {
      await catalogInput.getByRole("textbox",{name:"Juegos manuales"}).fill("Mi juego sintético inicial");
      await catalogInput.getByRole("button",{name:"Agregar juegos manuales",exact:true}).click();
    } else {
      const manual = page.locator("section.panel").filter({has:page.getByRole("heading",{name:"Manual + Escaneo",exact:true})});
      await manual.locator('textarea[rows="4"]').fill("Mi juego sintético inicial");
      await manual.getByRole("button",{name:"Agregar juegos manuales",exact:true}).click();
    }
    await expect.poll(()=>state().manual_records.length).toBe(1);
    await nav("Esta noche").click();
    await button("Elegir al instante").click();
    const receipt=page.getByRole("region",{name:"Resultado de juego elegido"});
    await expect(receipt).toContainText("Mi juego sintético inicial");
    await expect(receipt).toHaveAccessibleDescription("Mi juego sintético inicial Probabilidad en este giro: 100,0%");
    report.measurements.automatedFirstUsefulPickMs=Math.round(performance.now()-start);
    await shot("empty-first-pick-es",receipt);
    await nav("Ajustes").click();
    await button("Preparar exportación JSON").click();
    const prepared=page.getByRole("textbox",{name:"Copia JSON o CSV"});
    await expect(prepared).toHaveValue(/"manualRecords"/);
    const portable=JSON.parse(await prepared.inputValue());
    assert.equal(portable.manualRecords[0].name,"Mi juego sintético inicial");
    writeFileSync(join(root,"empty-portable-export.json"),JSON.stringify(portable,null,2));
    check("first manual add, first useful instant pick and portable JSON export work in Spanish");
  } else if (phase==="catalog-mutations") {
    await pool(4); await button("Instant pick").click();
    await expect.poll(()=>state().history.length).toBe(1);
    const history=state().history;
    await nav("Library").click();
    const input=page.locator(".native-manual-input");
    await expect(input).toHaveCount(1);
    await page.locator(".native-catalog-import summary").click();
    await input.getByRole("textbox",{name:"Manual games",exact:true}).fill("Synthetic Twin\nSynthetic Twin");
    await input.getByRole("button",{name:"Add Manual Games",exact:true}).click();
    await expect(input.getByRole("heading",{name:"Review manual import"})).toBeVisible();
    assert.equal(state().manual_records.length,4);
    await shot("catalog-duplicate-preview",input);
    await input.getByRole("button",{name:"Add distinct manual IDs",exact:true}).click();
    await expect.poll(()=>state().manual_records.length).toBe(6);
    const ids=state().manual_records.filter(record=>record.name==="Synthetic Twin").map(record=>record.id);
    assert.equal(new Set(ids).size,2);
    await page.locator("#native-catalog-search").fill("Synthetic Twin");
    const rows=page.locator(".catalog-row"); await expect(rows).toHaveCount(2);
    check("duplicate import preview preserves original state; explicit distinct IDs persist");
    const management=page.locator(".native-catalog-bulk");
    const showManagement=async()=>{if(!await management.getByRole("button",{name:"Select all matches"}).isVisible()) await management.locator("summary").click();};
    await showManagement(); await management.getByRole("button",{name:"Select all matches"}).click();
    const beforeStatus=state();
    await management.getByRole("button",{name:"Mark played",exact:true}).click();
    await expect.poll(()=>ids.every(id=>state().played_ids.includes(id))).toBe(true);
    await button("Undo last library change").click();
    await expect.poll(()=>state().played_ids).toEqual(beforeStatus.played_ids);
    await expect.poll(()=>state().journal).toEqual(beforeStatus.journal);
    check("bulk mark played affects exact duplicate IDs; undo restores statuses and journal");
    await showManagement(); await management.getByRole("button",{name:"Select all matches"}).click();
    await management.getByLabel("Collection action").selectOption("quality-shelf");
    await management.getByRole("button",{name:"Add selected to collection",exact:true}).click();
    await expect.poll(()=>ids.every(id=>state().collections[0].gameIds.includes(id))).toBe(true);
    const beforeRemoval=state();
    await management.getByRole("button",{name:"Remove selected manual games",exact:true}).click();
    await expect(button("Confirm manual removal")).toBeVisible();
    await shot("catalog-removal-confirmation",button("Confirm manual removal"));
    await button("Cancel removal").click();
    assert.deepEqual(state(),beforeRemoval);
    await showManagement(); await management.getByRole("button",{name:"Remove selected manual games",exact:true}).click();
    await button("Confirm manual removal").click();
    await expect.poll(()=>state().manual_records.length).toBe(4);
    await expect.poll(()=>ids.every(id=>!state().collections[0].gameIds.includes(id))).toBe(true);
    assert.deepEqual(state().history,history);
    await button("Undo last library change").click();
    await expect.poll(()=>state()).toEqual(beforeRemoval);
    await expect(rows).toHaveCount(2);
    await shot("catalog-restored-duplicates",rows.first());
    check("bulk remove cancel is inert; confirmed removal and undo preserve history and restore IDs and memberships");
    writeFileSync(join(root,"catalog-restart-expected.json"),JSON.stringify(state(),null,2));
  } else if (phase==="catalog-restart") {
    const before=JSON.parse(readFileSync(join(root,"catalog-restart-expected.json")));
    assert.deepEqual(state(),before);
    await nav("Library").click();
    await page.locator("#native-catalog-search").fill("Synthetic Twin");
    await expect(page.locator(".catalog-row")).toHaveCount(2);
    await shot("catalog-duplicates-after-restart",page.locator(".catalog-row").first());
    check("restart preserves distinct restored IDs, collections and receipt history");
  } else if (phase==="bulk-import") {
    await mark("bulk input and add");
    await pool(0);
    await nav("Library").click();
    const field = await page.locator(".native-manual-input textarea").count()
      ? page.locator(".native-manual-input textarea")
      : page.locator("textarea[rows='4']").first();
    const titles = Array.from({length:5000},(_,index)=>"Synthetic Bulk " + String(index+1).padStart(5,"0"));
    const text=titles.join("\n");
    await field.focus();
    const method=process.env.WSIP_NATIVE_QUALITY_BULK_INPUT;
    report.measurements.bulkInputMethod=method;
    let pasteText=text;
    if(method==="clipboard-event"){
      // A large paste replaces the selected substring and preserves both
      // surrounding titles, ending with exactly the same fixture as CDP input.
      const prefix=titles[0]+"\n";
      await field.fill(prefix+"Replace me\n"+titles.at(-1));
      await field.evaluate((element,start)=>element.setSelectionRange(start,start+"Replace me".length),prefix.length);
      pasteText=titles.slice(1,-1).join("\n");
    }
    report.measurements.bulkInputMs=await measure(async()=>{
      if(method==="clipboard-event"){
        const handled=await field.evaluate((element,value)=>{
          const clipboardData=new DataTransfer();
          clipboardData.setData("text/plain",value);
          const event=new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true});
          element.dispatchEvent(event);
          return event.defaultPrevented;
        },pasteText);
        assert(handled,"Application must handle this synthetic bulk paste event.");
      } else if(method==="synthetic-input"){
        await field.evaluate((element,value)=>{
          // Test one large input event without measuring Chromium's text insertion.
          element.value=value;
          element.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste"}));
        },text);
      } else {
        assert.equal(method,"cdp");
        const cdp=await page.context().newCDPSession(page);
        await Promise.race([
          cdp.send("Input.insertText",{text}),
          new Promise((_,reject)=>setTimeout(()=>reject(Error("CDP bulk insertion exceeded 180 seconds")),180000).unref())
        ]);
        await cdp.detach();
      }
      await expect(field).toHaveValue(text,{timeout:60000});
    });
    if(report.measurements.bulkInputMs>5000) observe("Bulk input readiness above five second diagnostic threshold",report.measurements.bulkInputMs,"<=5000ms");
    const start=performance.now();
    await button("Add Manual Games").click({timeout:30000});
    await expect.poll(()=>state().manual_records.length,{timeout:60000}).toBe(5000);
    report.measurements.addToPersistMs=Math.round(performance.now()-start);
    await expect(page.locator(".catalog-row").first()).toBeVisible();
    const rows=await page.locator(".catalog-row").count();
    assert(rows>0&&rows<=100);
    assert.deepEqual(state().manual_records.map(record=>record.name),titles);
    await nav("Tonight").click(); await pool(5000);
    await button("Instant pick").click();
    await expect(page.getByRole("region",{name:"Chosen game result"})).toBeVisible();
    await shot("bulk-import-receipt",page.getByRole("region",{name:"Chosen game result"}));
    check("actual 5000-line input/add and durable state, bounded catalog and draw");
  } else {
    const size = Number(phase.slice("large-".length));
    await pool(size);
    await mark("library navigation");
    report.measurements.libraryNavMs = await measure(async () => {
      await nav("Library").click();
      await expect(page.locator(".catalog-row").first()).toBeVisible();
    });
    const rows = page.locator(".catalog-row");
    const initial = await rows.count();
    const currentLimit=await page.locator("#native-catalog-search").count() ? 40 : 100;
    assert(initial > 0 && initial <= currentLimit);
    report.measurements.initialRows = initial;
    const search = page.getByRole("searchbox").first();
    const samples = [];
    for (const suffix of ["00001","00002","00003","00004","00005"]) {
      await mark("exact title search "+suffix);
      samples.push(await measure(async () => {
        await search.fill("Synthetic Title " + suffix);
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText(suffix);
      }));
    }
    report.measurements.filterSamplesMs = samples;
    report.measurements.filterMedianMs = samples.slice().sort((a,b)=>a-b)[2];
    if (report.measurements.filterMedianMs>100) observe("Catalog filter median above 100ms reference budget", report.measurements.filterMedianMs, "<=100ms");
    await search.fill(""); await expect(rows).toHaveCount(initial);
    await mark("tonight navigation");
    report.measurements.tonightNavMs = await measure(async () => { await nav("Tonight").click(); await pool(size); });
    report.measurements.wheelLabels = await page.locator(".wheel-label").count();
    assert(report.measurements.wheelLabels<=8);
    report.measurements.decorativeWheel = await page.locator(".wheel").textContent();
    await mark("instant draw");
    report.measurements.drawMs = await measure(async () => {
      await button("Instant pick").click();
      await expect(page.getByRole("region",{name:"Chosen game result"})).toBeVisible();
    });
    await expect.poll(() => state().history.length).toBe(1);
    assert(Math.abs(state().history[0].odds-1/size)<1e-9);
    assert.equal(state().manual_records.length,size);
    await shot(phase+"-receipt",page.getByRole("region",{name:"Chosen game result"}));
    check("large seeded catalog paginates, exact search succeeds, draw persists full-pool receipt");
  }
  report.measurements.webViewPerformance = await page.evaluate(()=>window.__wsipNativeQuality);
  const initialShift=report.measurements.webViewPerformance.layoutShifts
    .filter(item=>item.step==="startup").reduce((sum,item)=>sum+item.value,0);
  if(initialShift>0.1) observe("Initial non-input layout shift above 0.1",initialShift,"<=0.1");
  if (report.externalRequests.length) observe("Unexpected external WebView requests after test attachment",report.externalRequests,"local fixture-only network");
  if (report.browserErrors.length) observe("WebView page errors",report.browserErrors,"none");
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = String(error.stack ?? error);
  try { await shot(phase+"-failure"); } catch {}
  console.error(error);
} finally {
  save();
  // This is an existing native WebView target. Leaving CDP without closing the
  // browser ensures the PowerShell owner closes only its native test process.
  process.exit(report.passed ? (report.observations.length ? 2 : 0) : 1);
}
