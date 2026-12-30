import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });
test("review, cancel and merge a Steam file twice without losing IDs or playtime", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button", {name:"Skip",exact:true}).click();
  await page.getByRole("tab", {name:"Settings"}).click();
  const file = page.getByLabel("Choose Steam library file");
  const apply = page.getByRole("button", {name:"Merge Steam library"});
  const source = { name: "library.csv", mimeType: "text/csv",
    buffer: Buffer.from("appid,name,playtimeMinutes\n101,Atlas,42\n101,Atlas,26\n102,Atlas,0") };
  const data = () => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.steam-import.v1") ?? "{}").steamImportGames);
  await file.setInputFiles(source);
  await expect(page.getByText("2 new App IDs")).toBeVisible();
  await page.getByRole("button",{name:"Cancel import"}).click();
  expect(await data()).toEqual([]);
  for (let i=0;i<2;i++) {
    await file.setInputFiles(source);
    await expect(page.getByText(i ? "2 existing App IDs updated" : "2 new App IDs")).toBeVisible();
    await apply.click();
    await expect.poll(data).toEqual([expect.objectContaining({appId:101,score:42}),expect.objectContaining({appId:102,score:0})]);
  }
  await page.reload();
  await expect(page.getByText("2 currently imported games")).toBeVisible();
  await file.setInputFiles({name:"private.json", mimeType:"application/json",buffer:Buffer.from('{"response":{}}')});
  await expect(page.getByText(/private profile or hidden game details/)).toBeVisible();
  expect(await data()).toHaveLength(2);
});

test("invalid and canceled reads retire their previews and allow a fresh retry", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("tab", { name: "Settings" }).click();
  const file = page.getByLabel("Choose Steam library file");
  const merge = page.getByRole("button", { name: "Merge Steam library" });
  const replace = page.getByRole("button", { name: "Replace Steam library" });
  const csv = (name: string, row: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from("appid,name,playtimeMinutes\n" + row) });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.steam-import.v1") ?? "{}").steamImportGames);
  await file.setInputFiles(csv("first.csv", "101,First,42"));
  await merge.click();
  await expect.poll(saved).toEqual([expect.objectContaining({ appId: 101, score: 42 })]);
  await file.setInputFiles(csv("pending.csv", "202,Second,12"));
  await expect(replace).toBeVisible();
  await file.setInputFiles({ name: "broken.json", mimeType: "application/json",
    buffer: Buffer.from('{"response":{"game_count":0,"games":null}}') });
  await expect(page.getByText(/file is malformed/)).toBeVisible();
  await expect(replace).toHaveCount(0);
  await expect(merge).toHaveCount(0);
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function (this: File) {
      if (this.name === "delayed.csv") await new Promise<void>(resolve => {
        window.addEventListener("finish-steam-read", () => resolve(), { once: true });
      });
      return read.call(this);
    };
  });
  await file.setInputFiles(csv("delayed.csv", "303,Late,9"));
  await expect(page.getByText("Reading and validating file…")).toBeVisible();
  await page.getByRole("button", { name: "Cancel import" }).click();
  await file.setInputFiles(csv("retry.csv", "101,Renamed,"));
  await expect(page.getByText("1 existing App ID updated")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-steam-read")));
  await merge.click();
  const expected = [expect.objectContaining({ appId: 101, name: "Renamed", score: 42 })];
  // Playwright reload can bypass the unsaved-work prompt. Verify both the
  // completed transaction and the independently reopened workspace.
  await expect.poll(saved).toEqual(expected);
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  await page.reload();
  await expect.poll(saved).toEqual(expected);
});

test("local Steam files are reviewed, selected, saved and rescanned without credentials", async ({page}, testInfo) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.emulateMedia({reducedMotion: "reduce"});
  await page.goto("/");
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("tab", {name:"Settings"}).click();
  const panel = page.locator('section[aria-labelledby="steam-file-import-heading"]');
  const files = panel.getByLabel("Steam manifests", {exact:true});
  const merge = panel.getByRole("button", {name:"Merge Steam library"});
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.steam-import.v1") ?? "{}").steamImportGames);
  const acf = (id: number, title: string) => ({
    name: "appmanifest_" + id + ".acf", mimeType:"text/plain",
    buffer: Buffer.from('"AppState" { "appid" "' + id + '" "name" "' + title + '" "LastOwner" "private-canary" }')
  });
  const items = [acf(101,"First"), acf(201,"VeryLongTitle".repeat(12)), acf(101,"First")];
  const unexpected: string[] = [];
  page.on("request", req => { if (req.method() !== "GET" || req.url().includes("steampowered.com")) unexpected.push(req.method()); });
  await panel.getByRole("button", {name:"Choose manifest files"}).focus();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
  await chooser.setFiles([...items,acf(301,"")]);
  await expect(panel.getByText(/1 skipped/)).toBeVisible();
  await expect(panel.getByText("1 duplicate input row collapsed")).toBeVisible();
  await expect(panel.getByRole("button",{name:"Replace Steam library"})).toBeDisabled();
  await expect(panel.getByRole("checkbox")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await panel.screenshot({path:testInfo.outputPath("local-scan.png")});
  await panel.getByRole("button",{name:"Cancel import"}).click();
  expect(await saved()).toEqual([]);
  await files.setInputFiles(items);
  await panel.getByRole("checkbox").last().uncheck();
  await merge.click();
  await expect.poll(saved).toEqual([expect.objectContaining({appId:101,manifestOnly:true})]);
  await files.setInputFiles(items);
  await expect(panel.getByText("1 existing App ID updated")).toBeVisible();
  await merge.click();
  await expect.poll(saved).toHaveLength(2);
  await page.getByRole("tab",{name:"Backup & sync"}).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  await page.reload();
  await expect.poll(saved).toHaveLength(2);
  expect(JSON.stringify(await saved())).not.toContain("private-canary");
  expect(unexpected).toEqual([]);
});

test("Steam folder access is explicit, shallow and recoverable after permission denial", async ({page,browserName}) => {
  test.skip(browserName !== "chromium", "Directory handle test uses Chromium's OPFS implementation");
  await page.goto("/");
  await page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory();
    const write = async (dir: FileSystemDirectoryHandle, id: number) => {
      const entry = await dir.getFileHandle("appmanifest_" + id + ".acf", { create:true });
      const file = await entry.createWritable();
      await file.write('"AppState" { "appid" "' + id + '" "name" "Folder ' + id + '" }');
      await file.close();
    };
    await write(folder,201);
    await write(await folder.getDirectoryHandle("common",{create:true}),301);
    let calls = 0;
    Object.defineProperty(window, "showDirectoryPicker", {value: async () => {
      if (!calls++) throw new DOMException("Denied","NotAllowedError");
      return folder;
    }});
  });
  await page.getByRole("button",{name:"Skip",exact:true}).click();
  await page.getByRole("tab",{name:"Settings"}).click();
  const open = page.getByRole("button",{name:"Choose steamapps folder"});
  await open.click();
  await expect(page.getByText(/Couldn’t read the folder/)).toBeVisible();
  await open.click();
  await expect(page.getByText("1 new App ID")).toBeVisible();
  await expect(page.getByRole("checkbox",{name:/Folder 201/})).toBeChecked();
  await expect(page.getByText(/Folder 301/)).toHaveCount(0);
});

test("Steam review reads direct and versioned local portraits only for the selected App IDs", async ({page,browserName}) => {
  test.skip(browserName !== "chromium", "Requires directory handles");
  await page.goto("/");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const cache = await root.getDirectoryHandle("librarycache", { create: true });
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 60;
    const image = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), "image/jpeg"));
    for (const [id, sub, name] of [
      ["101", "", "library_600x900.jpg"],
      ["102", "a".repeat(40), "library_capsule.jpg"],
      ["103", "b".repeat(40), "library_600x900.jpg"],
      ["104", "z".repeat(40), "library_capsule.jpg"],
      ["105", "a".repeat(40), "library_hero.jpg"],
    ]) {
      const app = await cache.getDirectoryHandle(id, { create: true });
      const dir = sub ? await app.getDirectoryHandle(sub, { create: true }) : app;
      const file = await dir.getFileHandle(name, { create: true });
      const writer = await file.createWritable();
      await writer.write(image);
      await writer.close();
    }
    let attempt = 0;
    Object.defineProperty(window, "showDirectoryPicker", { value: async () => {
      if (!attempt++) throw new DOMException("No selection", "AbortError");
      return cache;
    }});
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Skip").click();
  await page.getByRole("tab", {name: "Settings"}).click();
  await button("Choose steamapps folder").click();
  await expect(page.getByText(/No folder selected/)).toBeVisible();
  await page.getByLabel("Steam manifests", {exact:true}).setInputFiles([101,102,103,104,105].map(id => ({
    name: "appmanifest_" + id + ".acf", mimeType: "text/plain",
    buffer: Buffer.from('"AppState" { "appid" "' + id + '" "name" "Fixture ' + id + '" }')
  })));
  await page.getByText("Show local cover art").click();
  const images = page.locator(".steam-initial img");
  await expect(images).toHaveCount(0);
  await button("Choose librarycache folder").click();
  await expect.poll(() => images.evaluateAll(nodes => nodes.map(img => (img as HTMLImageElement).naturalWidth))).toEqual([40,40,40]);
  for (const id of [104,105]) {
    await expect(page.locator(".steam-review-list label").filter({hasText:"Fixture " + id}).locator(".steam-initial")).toHaveText("F");
  }
  const url = await images.first().getAttribute("src");
  await button("Merge Steam library").click();
  await expect(images).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.steam-import.v1"))).toContain("Fixture 105");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(url!);
});
