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

test("bulk paste replaces only the selection, normalizes line endings and preserves the draft", async ({page}) => {
  await page.goto("/");
  const list = Array.from({length: 650}, (_, index) => "Title " + index).join("\r\n");
  const field = page.locator("#starter-list");
  await field.fill("First,Replace,Last");
  const result = await field.evaluate((element, text) => {
    const input = element as HTMLTextAreaElement;
    input.focus();
    input.setSelectionRange(6, 13);
    const paste = (value: string) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      return input.dispatchEvent(event);
    };
    const ordinary = paste("short\nlist");
    const bulk = paste(text);
    return { ordinary, bulk, caret: input.selectionStart };
  }, list);
  expect(result).toEqual({ ordinary: true, bulk: false, caret: 6 + list.replaceAll("\r", "").length });
  await expect(field).toHaveValue("First," + list.replaceAll("\r", "") + ",Last");
  await page.getByRole("button", { name: "Use my list" }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.manual-records.v1") ?? "[]").length)).toEqual(652);
});
