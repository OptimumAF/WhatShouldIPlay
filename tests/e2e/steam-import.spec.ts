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
