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


test("hydration race is a conflict and cannot overwrite a revision accepted during startup", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/");
  const raw = () => page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  await expect.poll(raw).not.toBeNull();
  const newer = JSON.parse((await raw())!);
  newer.revision = "synthetic-concurrent-revision";
  newer.values[manualKey] = ["New accepted title"];
  newer.values["pickagame.manual-records.v1"] = [{ id: "manual:concurrent", name: "New accepted title" }];
  const serialized = JSON.stringify(newer);
  const second = await context.newPage();
  await second.addInitScript(({ workspaceKey, serialized }) => {
    const get = Storage.prototype.getItem;
    let first = true;
    Storage.prototype.getItem = function (key) {
      const captured = get.call(this, key);
      if (this === localStorage && key === workspaceKey && first) {
        first = false;
        localStorage.setItem(key, serialized);
      }
      return captured;
    };
  }, { workspaceKey, serialized });
  await second.goto("/");
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(second.getByText(/Another tab saved a newer workspace/)).toBeVisible();
  expect(await raw()).toBe(serialized);
});

test("corrupt canonical and last-good recovery require explicit repair; clear is scoped and another tab cannot revive the data", async ({ page, context }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("workspace-fixture")) return;
    sessionStorage.setItem("workspace-fixture", "initialized");
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem("unrelated-storage", "preserve");
  });
  await page.goto("/");
  const raw = () => page.evaluate((key) => localStorage.getItem(key), workspaceKey);
  await expect.poll(raw).not.toBeNull();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("#manual-input").fill("Recovered title");
  await page.getByRole("button", { name: "Add Games" }).click();
  await expect.poll(raw).toContain("Recovered title");
  const accepted = await raw();
  await page.evaluate(({ workspaceKey, accepted }) => {
    localStorage.setItem("pickagame.workspace.recovery.v2", accepted!);
    localStorage.setItem(workspaceKey, '{"partially-written');
  }, { workspaceKey, accepted });
  await page.reload();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText(/Stored data is damaged/)).toBeVisible();
  expect(await raw()).toBe('{"partially-written');
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();
  await expect.poll(raw).toContain("Recovered title");
  expect(await page.evaluate(() => localStorage.getItem("pickagame.workspace.damaged.v2"))).toBe('{"partially-written');
  const second = await context.newPage();
  await second.goto("/");
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(second.getByText("Saved on this device.")).toBeVisible();
  await page.getByText("Clear local workspace", { exact: true }).click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Clear local data" }).click();
  expect(await raw()).toContain("Recovered title");
  page.once("dialog", (dialog) => dialog.accept());
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Clear local data" }).click()]);
  await expect.poll(raw).not.toBeNull();
  expect(await raw()).not.toContain("Recovered title");
  expect(await page.evaluate(() => localStorage.getItem("unrelated-storage"))).toBe("preserve");
  expect(await page.evaluate(() => localStorage.getItem("pickagame.workspace.damaged.v2"))).toBeNull();
  await expect(second.getByText(/Another tab saved a newer workspace/)).toBeVisible();
});
