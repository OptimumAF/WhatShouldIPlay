import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ serviceWorkers: "block" });

const profileKey = "pickagame.account-profiles.v1";
const settingsKey = "pickagame.settings.v1";
const activeKey = "pickagame.account-profiles.active.v1";
const manualsKey = "pickagame.manual-records.v1";
const collectionsKey = "pickagame.collections.v1";
const journalKey = "pickagame.journal.v1";
const historiesKey = "pickagame.spin-history.v1";

async function local<T>(page: Page, key: string): Promise<T> {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "null"), key);
}

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", "true");
    if (!localStorage.getItem("pickagame.workspace.v2")) {
      localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Initial local game"]));
      localStorage.setItem("pickagame.steam-import.v1", JSON.stringify({ steamId: "synthetic-local-account", steamImportGames: [] }));
      localStorage.setItem("pickagame.exclusions.v1", JSON.stringify({ excludePlayed: false, excludeCompleted: false, playedRecords: [], completedRecords: [] }));
    }
  });
  const feed = readFileSync(new URL("../fixtures/top-games-producer-v1.json", import.meta.url), "utf8");
  await page.route("**/data/top-games.json", route => route.fulfill({ status: 200, contentType: "application/json", body: feed }));
  await page.goto("/");
}

async function openBackup(page: Page) {
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  return page.getByLabel("Preview JSON or name-column CSV");
}

type Profile = { id: string; name: string; settings: { filters: { genres: string[]; playModes: string[] }; cooldownSpins: number } };

test("native backup import, duplicate profile labels, dirty switches, clone, delete, reload and export preserve shared state", async ({ page }) => {
  await start(page);
  const file = await openBackup(page);
  const native = readFileSync(new URL("../fixtures/portable-native-v2.json", import.meta.url));
  const payload = { name: "native.json", mimeType: "application/json", buffer: native };
  await file.setInputFiles(payload);
  await expect(page.getByText(/Backup preview/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel import" }).click();
  await expect.poll(() => local<{ name: string }[]>(page, manualsKey)).toEqual([expect.objectContaining({ name: "Initial local game" })]);
  await file.setInputFiles(payload);
  await page.getByRole("button", { name: "Replace included sections" }).click();
  await expect.poll(() => local<unknown[]>(page, manualsKey)).toHaveLength(3);
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  expect(await local(page, "pickagame.steam-import.v1")).toMatchObject({ steamId: "synthetic-local-account" });
  expect(await local(page, "pickagame.exclusions.v1")).toMatchObject({ excludePlayed: false, excludeCompleted: false });

  const baseline = await Promise.all([manualsKey, collectionsKey, journalKey, historiesKey].map(key => local(page, key)));
  const header = page.getByRole("combobox", { name: "Local profile" });
  await expect(header).toHaveValue("");
  await expect(header.getByRole("option", { name: "Evening · profile-parity-alpha" })).toHaveCount(1);
  await expect(header.getByRole("option", { name: "Evening · profile-parity-beta" })).toHaveCount(1);

  await header.selectOption("profile-parity-alpha");
  await page.getByRole("tab", { name: "Tonight" }).click();
  await expect.poll(async () => (await local<Profile["settings"]>(page, settingsKey)).filters.genres).toEqual(["shooter"]);
  await page.locator("#tonight-genre-rpg").locator("xpath=ancestor::details[1]/summary").click();
  await page.locator("#tonight-genre-rpg").check();
  await expect.poll(async () => (await local<Profile["settings"]>(page, settingsKey)).filters.genres).toEqual(["shooter", "rpg"]);
  await header.selectOption("profile-parity-beta");
  await expect.poll(async () => (await local<Profile[]>(page, profileKey)).find(profile => profile.id === "profile-parity-alpha")?.settings.filters.genres).toEqual(["shooter", "rpg"]);
  await expect.poll(async () => (await local<Profile["settings"]>(page, settingsKey)).filters.playModes).toEqual(["online-coop"]);

  await page.getByRole("tab", { name: "Library" }).click();
  const profileName = page.getByLabel("Profile name");
  await expect(page.getByLabel("Active profile")).toHaveValue("profile-parity-beta");
  await profileName.fill("Evening");
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(page.getByText(/Choose a unique profile name/)).toBeVisible();
  await expect.poll(() => local<Profile[]>(page, profileKey)).toHaveLength(2);
  await profileName.fill("Weekend Copy");
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect.poll(() => local<Profile[]>(page, profileKey)).toHaveLength(3);
  const copyId = await local<string>(page, activeKey);
  expect(copyId).not.toBe("profile-parity-beta");
  await profileName.fill("Weekend Renamed");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect.poll(async () => (await local<Profile[]>(page, profileKey)).find(profile => profile.id === copyId)?.name).toBe("Weekend Renamed");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Delete profile", exact: true }).click();
  await expect.poll(() => local<Profile[]>(page, profileKey)).toHaveLength(2);
  const savedActive = await local<string>(page, activeKey);
  await page.reload();
  await expect(header).toHaveValue(savedActive);
  expect(await Promise.all([manualsKey, collectionsKey, journalKey, historiesKey].map(key => local(page, key)))).toEqual(baseline);

  await openBackup(page);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON backup" }).click();
  const download = await downloaded;
  const stream = await download.createReadStream();
  expect(stream).not.toBeNull();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString("utf8");
  const output = JSON.parse(text);
  expect(output.manualRecords).toEqual(baseline[0]);
  expect(output.collections[0].gameIds).toContain("manual:orphaned");
  expect(output.profiles.items.find((profile: Profile) => profile.id === "profile-parity-alpha").settings.filters.genres).toEqual(["shooter", "rpg"]);
  expect(text).not.toMatch(/synthetic-(?:steam|gist)-canary|protected-(?:local|profile)-path/);
});

test("CSV backup preview is additive, preserves intentionally equal titles and rejects malformed rows", async ({ page }) => {
  await start(page);
  const input = await openBackup(page);
  const original = await local<unknown[]>(page, manualsKey);
  await input.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from('name\n"Unclosed') });
  await expect(page.getByText(/Could not read the backup/)).toBeVisible();
  expect(await local(page, manualsKey)).toEqual(original);
  const file = { name: "twins.csv", mimeType: "text/csv", buffer: Buffer.from("name\nTwin game\nTwin game\n") };
  await input.setInputFiles(file);
  await expect(page.getByText(/CSV adds manual titles/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace included sections" })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel import" }).click();
  expect(await local(page, manualsKey)).toEqual(original);
  await input.setInputFiles(file);
  await page.getByRole("button", { name: "Merge backup" }).click();
  await expect.poll(() => local<unknown[]>(page, manualsKey)).toHaveLength(3);
  const records = await local<{ id: string; name: string }[]>(page, manualsKey);
  expect(records.filter(record => record.name === "Twin game")).toHaveLength(2);
  expect(new Set(records.map(record => record.id)).size).toBe(3);
});
