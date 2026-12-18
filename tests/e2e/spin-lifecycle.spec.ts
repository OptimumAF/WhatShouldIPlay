import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
    localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Alpha", "Beta", "Gamma", "Delta"]));
    localStorage.setItem("pickagame.settings.v1", JSON.stringify({
      activePreset: "custom",
      enabledSources: {
        steamcharts: false,
        steamdb: false,
        twitchmetrics: false,
        itchio: false,
        manual: true,
        steamImport: false,
      },
      weightedMode: false,
      adaptiveRecommendations: false,
      cooldownSpins: 1,
      spinSpeedProfile: "rapid",
      reducedSpinAnimation: false,
    }));
  });
  await page.goto("/");
  await expect(page.locator(".wheel-label span")).toHaveCount(4);
});

const selectedAtPointer = async (page: import("@playwright/test").Page) => {
  const labels = await page.locator(".wheel-label span").allTextContents();
  const rotation = await page.locator(".wheel").evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).getPropertyValue("--rotation")),
  );
  const angle = ((-rotation % 360) + 360) % 360;
  return labels[Math.floor(angle / (360 / labels.length))];
};

test("pool changes during a spin do not relabel that spin or its result", async ({ page }) => {
  // Finish font layout before freezing frames. A click while Firefox swaps
  // fonts can otherwise miss the button before the operation even starts.
  await page.evaluate(() => document.fonts.ready);
  // Hold both completion paths while mutating the pool, even on slow runners.
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T12:00:01Z"));
  await page.addStyleTag({ content: ".wheel { transition: none !important; }" });
  const initialLabels = await page.locator(".wheel-label span").allTextContents();
  const spinButton = page.getByRole("button", { name: "Pick my game" });
  await spinButton.press("Enter");
  await expect(page.locator(".play-stage-actions button").first()).toBeDisabled();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("#manual-input").fill("Epsilon");
  await page.getByRole("button", { name: "Add Games" }).click();
  await page.getByRole("tab", { name: "Tonight" }).click();

  await expect(page.locator(".wheel-label span")).toHaveText(initialLabels);
  await expect(page.locator(".play-stage-actions button")).toBeDisabled();
  await expect(page.getByText(/5 games in this spin pool/)).toBeVisible();
  await page.clock.fastForward(10_000);
  await page.clock.resume();
  await expect(page.locator(".winner.winner-rich")).toBeVisible({ timeout: 10_000 });
  const winner = (await page.locator(".winner.winner-rich strong").textContent())?.trim();
  expect(await selectedAtPointer(page)).toBe(winner);
  await expect(page.locator(".wheel-label span")).toHaveText(initialLabels);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.locator(".history-list li")).toHaveCount(1);
  await expect(page.locator(".history-list li").first()).toContainText(winner ?? "");
});

test("child transitions cannot finish a spin, and duplicate completion records one result", async ({ page }) => {
  const spinButton = page.getByRole("button", { name: "Pick my game" });
  await spinButton.click();
  await page.locator(".wheel-label").first().evaluate((element) => {
    element.dispatchEvent(new TransitionEvent("transitionend", { bubbles: true, propertyName: "transform" }));
  });
  await expect(page.locator(".play-stage-actions button").first()).toBeDisabled();
  await page.locator(".wheel").evaluate((element) => {
    element.dispatchEvent(new TransitionEvent("transitionend", { bubbles: true, propertyName: "transform" }));
    element.dispatchEvent(new TransitionEvent("transitionend", { bubbles: true, propertyName: "transform" }));
  });
  await expect(page.locator(".winner.winner-rich")).toBeVisible();
  await page.waitForTimeout(1800);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.locator(".history-list li")).toHaveCount(1);
});

test("synchronous repeat activation selects only once", async ({ page }) => {
  const randomCalls = await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>(".play-stage-actions button");
    if (!button) throw new Error("Spin button missing");
    const originalRandom = Math.random;
    let calls = 0;
    Math.random = () => {
      calls += 1;
      return 0.2;
    };
    try {
      button.click();
      button.click();
      return calls;
    } finally {
      Math.random = originalRandom;
    }
  });
  expect(randomCalls).toBe(2);
  await expect(page.locator(".winner.winner-rich")).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.locator(".history-list li")).toHaveCount(1);
});

test("OS reduced motion resolves instantly and the dialog waits for dismissal", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Pick my game" }).click();
  await expect(page.getByRole("dialog")).toBeVisible({timeout: 1100});
  await expect(page.locator(".wheel")).toHaveCSS("transition-duration", "0s");
  await page.getByRole("tab").first().evaluate((tab) => (tab as HTMLElement).focus());
  await expect(page.getByRole("dialog").locator(":focus")).toHaveCount(1);
  const choice = await page.locator("#winner-title").textContent();
  const announcement = page.locator('[aria-live="polite"]').filter({ hasText: "Selected " });
  await expect(announcement).toContainText(`Selected ${choice}. Odds 25.0%.`);
  expect(await announcement.evaluate(node => node.closest("[inert]") === null)).toBe(true);
  await expect(page.getByRole("button", { name: "Close result" })).toBeFocused();
  await page.waitForTimeout(4600);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".winner-rich strong")).toHaveText(choice!);
});
