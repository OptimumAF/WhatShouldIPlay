import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" } });
test("three actions from blank storage to a manual result without providers", async ({page}) => {
  await page.route("**/data/top-games.json", route => route.abort());
  await page.goto("/");
  await page.getByLabel("Paste titles").fill("Red, Blue, Green");
  await page.getByRole("button", { name: "Use my list" }).click();
  await page.getByRole("button", { name: "Pick my game" }).click();
  await expect(page.locator("#winner-title")).toHaveText(/^(Red|Blue|Green)$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Pick my game" })).toBeFocused();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("#manual-input").fill("Unsaved draft");
  await page.getByRole("tab", { name: "Journal" }).click();
  await page.goBack();
  await expect(page.locator("#manual-input")).toHaveValue("Unsaved draft");
  await page.reload();
  await expect(page.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
});
test("sample result is isolated, dismissible and absent from a real workspace", async ({page}) => {
  await page.goto("/");
  await page.getByText("Try a sample shelf").click();
  await page.getByRole("button", { name: "Try a sample pick" }).click();
  await expect(page.getByText(/Sample result/)).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact:true }).click();
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.locator(".history-list li")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/Pinecone Rally|Amber Arches|Lighthouse Letters/);
  await page.reload();
  await expect(page.getByRole("tab", {name: "Journal"})).toHaveAttribute("aria-selected","true");
});
