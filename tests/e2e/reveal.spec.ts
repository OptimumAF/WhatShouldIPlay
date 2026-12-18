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

for (const language of ["en", "es"]) {
  test(`the last draw stays one in three when cooldown, rules and eligibility change in ${language}`, async ({page}) => {
    const es = language === "es";
    await page.addInitScript(lang => {
      localStorage.setItem("pickagame.lang", lang);
      localStorage.setItem("pickagame.onboarding.v1", "true");
      localStorage.setItem("pickagame.settings.v1", JSON.stringify({
        activePreset: "custom", weightedMode: false, adaptiveRecommendations: false, cooldownSpins: 1,
        enabledSources: { manual: true, steamImport: false, twitchmetrics: false, steamcharts: false, steamdb: false, itchio: false },
      }));
      localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Aster", "Moss", "Night sky"]));
    }, language);
    await page.goto("/");
    const original = es ? /33,3\s*%/ : /33\.3%/;
    const next = es ? /Próxima elección · Probabilidades iguales · 50,0\s*%/ : /Next pick · Equal odds · 50\.0%/;
    const caption = page.locator(".draw-meta span").first();
    const rows = page.locator(".pool-list li");
    await page.locator(".draw-meta button").press("Enter");
    await expect(page.getByRole("dialog")).toHaveAccessibleDescription(original);
    await page.keyboard.press("Escape");
    await expect(caption).toHaveText(next);
    await expect(rows).toHaveCount(2);
    const review = page.getByRole("button", { name: es ? "Ver el último sorteo" : "Review the wheel’s draw" });
    await review.press("Enter");
    await expect(rows).toHaveCount(3);
    for (const row of await rows.all()) await expect(row).toContainText(original);
    await expect(caption).toHaveText(next);
    await page.locator(".task-nav .task-trigger").nth(3).click();
    await page.locator("#settings-rules").click();
    await page.locator(".odds-controls .inline-check input").first().check();
    await page.keyboard.press("Escape");
    await page.locator(".task-nav .task-trigger").first().click();
    if (await review.isVisible()) await review.press("Enter");
    await expect(page.locator(".pool-heading")).toContainText(es ? "Último sorteo · Probabilidades iguales" : "Last draw · Equal odds");
    await expect(caption).toHaveText(es ? "Próxima elección · Ruleta ponderada" : "Next pick · Weighted wheel");
    await expect(rows).toHaveCount(3);
    await page.locator(".session-prompt summary").press("Enter");
    await page.getByLabel(es ? "Tiempo disponible (minutos)" : "Time budget (minutes)").fill("15");
    await page.getByRole("button", { name: es ? "Aplicar opciones de sesión" : "Apply session choices" }).press("Enter");
    await expect(page.locator(".play-stage-actions button")).toBeDisabled();
    await expect(caption).toHaveText(es ? "Próxima elección · Sin juegos elegibles" : "Next pick · No eligible games");
    await expect(page.locator(".last-result")).toContainText(original);
    await expect(rows).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
}
