import { expect, test } from "@playwright/test";

const SETTINGS_KEY = "pickagame.settings.v1";
const ONBOARDING_KEY = "pickagame.onboarding.v1";

test("sanitizes legacy localStorage settings into stable defaults", async ({ page }) => {
  await page.addInitScript(
    ({ settingsKey, onboardingKey }) => {
      localStorage.setItem(
        settingsKey,
        JSON.stringify({
          enabledSources: {
            manual: true,
          },
          sourceWeights: {
            manual: 2.4,
          },
          weightedMode: false,
          cooldownSpins: 999,
          spinSpeedProfile: "ultra-fast",
          reducedSpinAnimation: "yes",
          activePreset: "legacy-v0",
          filters: {
            platform: "ps5",
            tag: "",
            length: "marathon",
            releaseFrom: 42,
            releaseTo: null,
            freeOnly: "sometimes",
            maxPriceUsd: 9_999,
          },
        }),
      );
      localStorage.setItem(onboardingKey, JSON.stringify(true));
    },
    {
      settingsKey: SETTINGS_KEY,
      onboardingKey: ONBOARDING_KEY,
    },
  );

  await page.goto("/");
  // Verify migration independently of routing and the visible control values.
  await expect.poll(() => page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem("pickagame.workspace.v2") ?? "null");
    return saved?.values?.[key];
  }, SETTINGS_KEY)).toMatchObject({
    spinSpeedProfile: "balanced", cooldownSpins: 20, reducedSpinAnimation: false,
  });
  const settings = page.getByRole("tab", { name: "Settings", exact: true });
  await settings.click();
  await expect(settings).toHaveAttribute("aria-selected", "true");
  const rules = page.locator(".settings-section-switcher").getByRole("tab", { name: "Rules" });
  await expect(rules).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await rules.click();
  await expect(rules).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Rules" })).toBeVisible();

  await expect(page.getByLabel("Spin Speed Profile")).toHaveValue("balanced");
  await expect(page.getByLabel("Cooldown spins")).toHaveValue("20");
  await expect(page.getByLabel("Reduced spin animation")).not.toBeChecked();

  await page.locator(".settings-section-switcher").getByRole("tab", { name: "Sources" }).click();
  await expect(page.getByRole("checkbox", { name: /^Manual\b/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^itch\.io\b/ })).not.toBeChecked();
});
