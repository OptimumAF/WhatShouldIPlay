import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

for (const size of [0, 1, 2, 6, 12, 50, 500, 5000]) {
  test(`a pool of ${size} has bounded reveal and matching accessible odds`, async ({ page }) => {
    await page.addInitScript((count) => {
      localStorage.setItem("pickagame.onboarding.v1", "true");
      localStorage.setItem("pickagame.settings.v1", JSON.stringify({
        activePreset: "custom", weightedMode: false, cooldownSpins: 0,
        enabledSources: { manual: true, steamImport: false, twitchmetrics: false, steamcharts: false, steamdb: false, itchio: false },
      }));
      localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(Array.from({ length: count },
        (_, i) => `Entry ${i} ${i === 1 ? "A".repeat(100) : "end"}`)));
    }, size);
    await page.goto("/");
    const pick = page.locator(".play-stage-actions button");
    await expect(pick).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".wheel-label")).toHaveCount(size > 12 ? 8 : size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    if (!size) {
      await expect(pick).toBeDisabled();
      await expect(page.locator(".import-empty-state")).toBeVisible();
      return;
    }
    await page.getByRole("button", { name: "Instant pick" }).click();
    const winner = await page.locator("#winner-title").textContent();
    await page.keyboard.press("Escape");
    const label = await page.locator(".wheel").evaluate((wheel) => {
      const angle = parseFloat(getComputedStyle(wheel).getPropertyValue("--rotation"));
      const labels = wheel.querySelectorAll(".wheel-label span");
      return labels[Math.floor((((-angle % 360) + 360) % 360) * labels.length / 360)].textContent;
    });
    if (size <= 6) expect(label).toBe(winner);
    await page.getByRole("button", { name: /Review the wheel/ }).click();
    await page.getByRole("searchbox", { name: "Search pool" }).fill(winner!);
    const line = page.locator(".pool-list li");
    await expect(line).toHaveCount(1);
    await expect(line.locator("b")).toHaveText(winner!);
    if (size > 6) await expect(line.locator(".spine")).toHaveText(label!);
    expect(await line.innerText()).toContain("%");
    expect(await line.evaluate(row => {
      const number = row.querySelector(".spine")!;
      return number.scrollWidth <= number.clientWidth + 1 &&
        number.getBoundingClientRect().right < row.querySelector("b")!.getBoundingClientRect().left;
    })).toBe(true);
  });
}

test("skip consumes the selected operation exactly once", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "Pick my game" }).click();
  await page.getByRole("button", { name: "Skip animation" }).click();
  await expect(page.getByRole("dialog")).toBeVisible({timeout: 1200});
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.locator(".history-list li")).toHaveCount(1);
});
