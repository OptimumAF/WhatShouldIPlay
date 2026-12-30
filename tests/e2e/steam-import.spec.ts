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
