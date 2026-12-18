import { expect, test, type Page } from "@playwright/test";

async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  )).toBe(0);
}

for (const locale of ["en", "es"]) {
  test.describe(locale, () => {
    test.use({ locale, contextOptions: { reducedMotion: "reduce" } });
    test("navigation, long titles and sheet reflow without horizontal scroll", async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["L".repeat(140), "Second"]));
      });
      await page.setViewportSize({width: 390, height: 844});
      await page.goto("/");
      await expect(page.locator(".onboarding-card")).toBeVisible();
      await fits(page);
      await page.locator(".onboarding-card .button-row button").first().click();
      const spin = page.locator(".play-stage-actions button").first();
      await expect(spin).toBeEnabled();
      await expect(spin).toBeInViewport({ ratio: 1 });
      const tabs = page.locator(".task-trigger");
      for (const width of [320, 360, 390, 768, 1024, 1440, 320]) {
        await page.setViewportSize({width, height: 844});
        for (const index of [0, 1, 2, 3]) {
          await tabs.nth(index).click();
          await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
          if (index === 3) await expect(page.locator(".settings-section-switcher")).toBeVisible();
          await fits(page);
          if (width <= 980 && index === 3) {
            await expect(page.locator(".settings-sheet-close")).toBeFocused();
            await expect(page.locator(".content-stack")).toHaveAttribute("inert", "");
            await page.keyboard.press("Escape");
            await expect(tabs.last()).toBeFocused();
          }
        }
        if (width > 980) await tabs.first().click();
        if (width === 1440) await page.evaluate(() => document.documentElement.style.fontSize = "200%");
      }
    });
  });
}
