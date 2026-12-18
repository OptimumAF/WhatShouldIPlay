import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const workspaceKey = "pickagame.workspace.v2";
const manualKey = "pickagame.manual-games.v1";

test("fresh tab does not revise accepted workspace; a stale tab cannot overwrite an edit", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/");
  const raw = () => page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  await expect.poll(raw).not.toBeNull();
  const baseline = await raw();
  const second = await context.newPage();
  await second.goto("/");
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(second.getByText("Saved on this device.")).toBeVisible();
  expect(await raw()).toBe(baseline);

  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("#manual-input").fill("First tab accepted");
  await page.getByRole("button", { name: "Add Games" }).click();
  await expect.poll(raw).toContain("First tab accepted");
  await expect(second.getByText("Another tab saved a newer workspace.", { exact: false })).toBeVisible();
  await second.getByRole("tab", { name: "Library" }).click();
  await second.locator("#manual-input").fill("Stale tab edit");
  await second.getByRole("button", { name: "Add Games" }).click();
  expect(await raw()).not.toContain("Stale tab edit");
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Backup & sync" }).click();
  await Promise.all([second.waitForEvent("load"), second.getByRole("button", { name: "Load saved workspace" }).click()]);
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(second.getByText("Saved on this device.")).toBeVisible();
  await second.getByRole("tab", { name: "Library" }).click();
  await second.getByRole("button", { name: "Details for First tab accepted" }).click();
  await expect(second.getByRole("textbox", { name: "Rename First tab accepted" })).toHaveValue("First tab accepted");
});

test("backup input validates before mutation and quota failure rolls back a replacement", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", "true");
    if (!localStorage.getItem("pickagame.workspace.v2")) {
      localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Before import"]));
    }
  });
  await page.goto("/");
  const raw = () => page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  await expect.poll(raw).toContain("Before import");
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  const before = await raw();
  const input = page.getByLabel("Preview JSON or name-column CSV");
  await input.setInputFiles({ name: "future.json", mimeType: "application/json", buffer: Buffer.from('{"version":99,"manualGames":["Bad"]}') });
  await expect(page.getByText(/invalid|supported|version/i).first()).toBeVisible();
  expect(await raw()).toBe(before);
  await input.setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from('{"version":2,"manualRecords":[{"id":"manual:replacement","name":"Replacement"}]}') });
  await expect(page.getByText(/Backup preview/)).toBeVisible();
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Injected quota error", "QuotaExceededError");
      original.call(this, name, value);
    };
  }, workspaceKey);
  await page.getByRole("button", { name: "Replace included sections" }).click();
  await expect(page.getByText("Changes are unsaved.", { exact: false })).toBeVisible();
  expect(await raw()).toBe(before);
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByRole("button", { name: "Details for Replacement" })).toHaveCount(0);
  await page.getByRole("button", { name: "Details for Before import" }).click();
  await expect(page.getByRole("textbox", { name: "Rename Before import" })).toHaveValue("Before import");
  expect(await page.evaluate((key) => localStorage.getItem(key), manualKey)).toContain("Before import");
});
