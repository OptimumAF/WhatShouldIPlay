import { expect, test } from "@playwright/test";
import { captureQualityPage, fixtureGames, pickAction, seedQualityProfile, taskNav } from "./fixtures";

const sizes = [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const;
const themes = ["light", "dark", "high-contrast"] as const;
const languages = ["en", "es"] as const;
const screens = ["tonight", "library", "journal", "settings"] as const;

for (const language of languages) {
  for (const theme of themes) {
    for (const size of sizes) {
      const variant = `${language}-${theme}-${size.width}x${size.height}`;
      test(`visual ${variant} tasks, onboarding, result and focus`, async ({ page }, testInfo) => {
        await page.setViewportSize(size);
        await seedQualityProfile(page, { language, theme, onboarding: false });
        await page.goto("/");
        await expect(page.locator(".onboarding-card")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await captureQualityPage(page, testInfo, `${variant}-onboarding`);
        const initialLayoutShift = await page.evaluate(() =>
          (window as any).qualityMetrics.layoutShifts.reduce((sum: number, shift: number) => sum + shift, 0));
        const sources = await page.evaluate(() => (window as any).qualityMetrics.shiftSources);
        expect(initialLayoutShift, JSON.stringify(sources)).toBeLessThanOrEqual(0.1);
        await page.locator(".onboarding-card").getByRole("button", { name: /Skip|Omitir|Saltar/i }).click();
        const nav = taskNav(page);
        await expect(nav).toHaveCount(4);
        const names = language === "en" ? ["Tonight", "Library", "Journal", "Settings"] : ["Esta noche", "Biblioteca", "Diario", "Ajustes"];
        for (const [index, screen] of screens.entries()) {
          const trigger = nav.nth(index);
          await expect(trigger).toHaveAccessibleName(names[index]);
          await trigger.click();
          if (screen === "settings" && size.width === 390) {
            await expect(page.locator("#settings-sidebar")).toHaveAttribute("role", "dialog");
            await expect(page.locator(".settings-sheet-close")).toBeFocused();
          } else {
            await expect(trigger).toBeFocused();
          }
          await expect(trigger).toHaveAttribute("aria-selected", "true");
          await page.evaluate(() => window.scrollTo(0, 0));
          if (screen === "tonight") {
            const pick = pickAction(page);
            await expect(pick).toBeEnabled();
            const box = await pick.boundingBox();
            expect(box).not.toBeNull();
            if (size.width === 390) {
              expect(box!.y).toBeGreaterThanOrEqual(0);
              expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
            }
          }
          if (screen === "library") {
            const longTitle = page.locator(".catalog-row").filter({ hasText: fixtureGames[1] });
            await expect(longTitle).toBeVisible();
            const row = await longTitle.boundingBox();
            expect(row).not.toBeNull();
            expect(row!.x).toBeGreaterThanOrEqual(0);
            expect(row!.x + row!.width).toBeLessThanOrEqual(size.width + 1);
          }
          if (screen === "settings") await expect(page.locator("#settings-sources")).toBeVisible();
          await captureQualityPage(page, testInfo, `${variant}-${screen}`);
          if (screen === "library") {
            await page.locator("#catalog-search").scrollIntoViewIfNeeded();
            await captureQualityPage(page, testInfo, `${variant}-catalog`);
            await page.locator(".catalog-row").filter({ hasText: fixtureGames[1] }).scrollIntoViewIfNeeded();
            await captureQualityPage(page, testInfo, `${variant}-long-title`);
            // Inspect a discovered provider title with opt-in artwork. The
            // controlled response is a failure, so the placeholder must remain.
            const artworkUrl = "https://img.itch.zone/synthetic-cover.png";
            let artworkRequests = 0;
            page.on("request", request => { if (request.url() === artworkUrl) artworkRequests++; });
            await page.getByRole("combobox", { name: language === "en" ? "Collection / discovery" : "Colección / descubrimiento" }).selectOption("all");
            await page.locator("#catalog-search").fill("Paper Lantern");
            const artworkRow = page.locator(".catalog-row").filter({ hasText: "Paper Lantern" });
            await expect(artworkRow).toBeVisible();
            await expect(artworkRow.locator(".catalog-cover")).toHaveText("P");
            const placeholderSize = await artworkRow.locator(".catalog-cover").boundingBox();
            expect(placeholderSize).not.toBeNull();
            const details = artworkRow.getByRole("button", { name: language === "en" ? "Details for Paper Lantern" : "Detalles de Paper Lantern" });
            await details.click();
            await expect(page.locator(".catalog-detail")).toHaveAttribute("open", "");
            expect(artworkRequests).toBe(0);
            await captureQualityPage(page, testInfo, `${variant}-catalog-detail`);
            const requestFinished = page.waitForResponse(response => response.url() === artworkUrl && response.status() === 404);
            await page.getByRole("button", { name: /Load cover from img.itch.zone|Cargar portada de img.itch.zone/ }).click();
            await page.getByRole("button", { name: language === "en" ? "Close details" : "Cerrar detalles" }).click();
            await expect(details).toBeFocused();
            await artworkRow.scrollIntoViewIfNeeded();
            await requestFinished;
            await expect(artworkRow.locator(".catalog-cover")).toHaveText("P");
            await expect(artworkRow.locator(".catalog-cover img")).toHaveCount(0);
            const failedSize = await artworkRow.locator(".catalog-cover").boundingBox();
            expect(failedSize?.width).toBe(placeholderSize?.width);
            expect(failedSize?.height).toBe(placeholderSize?.height);
            expect(artworkRequests).toBeGreaterThan(0);
            await captureQualityPage(page, testInfo, `${variant}-artwork-fallback`);
          }
        }
        for (const section of ["rules", "filters", "access", "backup", "alerts"]) {
          const subsection = page.locator(`#settings-${section}`);
          await subsection.click();
          await expect(subsection).toHaveAttribute("aria-selected", "true");
          if (section === "access") {
            await expect(subsection).toHaveAccessibleName(language === "en" ? "Appearance & language" : "Apariencia e idioma");
            await expect(page.locator(".lang-picker select")).toHaveValue(language);
            await expect(page.locator(".theme-picker select")).toHaveValue(theme);
          }
          await captureQualityPage(page, testInfo, `${variant}-settings-${section}`);
          if (section === "backup") {
            await expect(subsection).toHaveAccessibleName(language === "en" ? "Backup & sync" : "Copias y sincronización");
            await page.locator("#cloud-sync-heading").scrollIntoViewIfNeeded();
            await captureQualityPage(page, testInfo, `${variant}-cloud-sync`);
          }
        }
        if (size.width === 390) {
          await page.keyboard.press("Escape");
          await expect(page.locator(".settings-sheet-close")).toHaveCount(0);
          await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest(".task-nav")))).toBe(true);
        }
        await nav.nth(0).click();
        await pickAction(page).click();
        await expect(page.locator(".winner-popup")).toBeVisible();
        const close = page.getByRole("button", { name: language === "en" ? "Close result" : "Cerrar resultado" });
        await expect(close).toBeFocused();
        await captureQualityPage(page, testInfo, `${variant}-winner`);
        await close.click();
        await expect(page.locator(".winner-popup")).toHaveCount(0);
        await expect(pickAction(page)).toBeFocused();
      });
    }
  }
}

for (const feedMode of ["success", "loading", "error"] as const) {
  test(`visual empty library with ${feedMode} trend request`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await seedQualityProfile(page, { games: [], manualOnly: true, feedMode });
    try {
      await page.goto("/");
      await expect(taskNav(page)).toHaveCount(4);
      await expect(pickAction(page)).toBeDisabled();
      if (feedMode === "error") {
        await expect(page.getByText(/Unable to load game data \(503\)/).first()).toBeVisible({ timeout: 20_000 });
      }
      await captureQualityPage(page, testInfo, `empty-${feedMode}-tonight`);
      await taskNav(page).nth(1).click();
      await captureQualityPage(page, testInfo, `empty-${feedMode}-library`);
      await taskNav(page).nth(3).click();
      await page.locator(".settings-section-switcher").getByRole("tab", { name: "Rules" }).click();
      if (feedMode === "loading") {
        const status = page.locator("#settings-sidebar").getByText(/Loading source data/i).first();
        await expect(status).toBeVisible();
        await status.scrollIntoViewIfNeeded();
      } else {
        if (feedMode === "error") await expect(page.getByText(/Unable to load game data \(503\)/).first()).toBeVisible();
        await page.locator("#weights-heading").scrollIntoViewIfNeeded();
      }
      await captureQualityPage(page, testInfo, `empty-${feedMode}-settings-rules`);
    } finally {
      fixture.releaseLoading();
    }
  });
}
