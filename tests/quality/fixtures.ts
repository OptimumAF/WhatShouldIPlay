import { expect, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";

const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-producer-v1.json", import.meta.url), "utf8"));

export const fixtureGames = [
  "Paper Observatory",
  "The Long and Improbably Elaborate Voyage of the Cobalt Cartographer",
  "Fable of the Midnight Garden",
  "Río de las Estrellas",
  "Écho Harbor",
];

export async function seedQualityProfile(page: Page, options: {
  language?: "en" | "es";
  theme?: "light" | "dark" | "high-contrast";
  games?: string[];
  onboarding?: boolean;
  feedMode?: "success" | "error" | "loading";
  manualOnly?: boolean;
} = {}) {
  const {
    language = "en", theme = "light", games = fixtureGames,
    onboarding = true, feedMode = "success", manualOnly = false,
  } = options;
  await page.clock.setFixedTime(new Date("2026-01-02T05:00:00.000Z"));
  await page.addInitScript(({ language, theme, games, onboarding, manualOnly }) => {
    Math.random = () => 0.42;
    const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem("pickagame.lang", language);
    write("pickagame.theme.v1", theme);
    write("pickagame.onboarding.v1", onboarding);
    write("pickagame.manual-games.v1", games);
    write("pickagame.manual-records.v1", games.map((name, index) => ({ id: `manual:quality-${index}`, name })));
    write("pickagame.settings.v1", {
      enabledSources: {
        steamcharts: !manualOnly, steamdb: !manualOnly, twitchmetrics: !manualOnly, itchio: !manualOnly,
        manual: true, steamImport: false,
      },
      sourceWeights: { steamcharts: 1, steamdb: 1, twitchmetrics: 1, itchio: 1, manual: 1, steamImport: 1 },
      activePreset: "custom", weightedMode: false, adaptiveRecommendations: false,
      cooldownSpins: 0, reducedSpinAnimation: true, spinSpeedProfile: "rapid",
    });
    const qualityMetrics = { layoutShifts: [] as number[], shiftSources: [] as string[][], longTasks: [] as number[], interactionMs: 0 };
    Object.assign(window, { qualityMetrics });
    if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
          if (!shift.hadRecentInput) {
            qualityMetrics.layoutShifts.push(shift.value);
            const sources = (entry as PerformanceEntry & { sources?: { node?: Element }[] }).sources;
            qualityMetrics.shiftSources.push((sources ?? []).map(({ node }) =>
              node?.id || node?.className || node?.nodeName || "detached"));
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    }
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      new PerformanceObserver((list) => {
        qualityMetrics.longTasks.push(...list.getEntries().map((entry) => entry.duration));
      }).observe({ type: "longtask", buffered: true });
    }
    if (games.length) {
      write("pickagame.spin-history.v1", [{
        id: "manual:quality-0", name: games[0], sources: ["manual"], odds: 0.2,
        spunAt: "2026-01-02T04:00:00.000Z",
      }]);
    }
  }, { language, theme, games, onboarding, manualOnly });
  let releaseLoading = () => {};
  const loadingGate = new Promise<void>((resolve) => { releaseLoading = resolve; });
  // A controlled build must never depend on outside image hosts or a live API.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname)) await route.continue();
    else await route.fulfill({ status: 404 });
  });
  await page.route("**/data/top-games.json", async (route) => {
    if (feedMode === "error") return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    if (feedMode === "loading") {
      // Keep the app's request pending until the loading-state screenshot has completed.
      await loadingGate;
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(feed) });
  });
  return { releaseLoading };
}

export const taskNav = (page: Page) => page.locator(".task-nav .task-trigger");
export const pickAction = (page: Page) => page.locator(".play-stage-actions button").first();

export async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(1);
}

export async function captureQualityPage(page: Page, testInfo: TestInfo, name: string) {
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await expectNoHorizontalOverflow(page);
  if (process.env.WSIP_VISUAL_COMPARE === "1") {
    await expect(page).toHaveScreenshot(`${name}.png`, { animations: "disabled", caret: "hide", maxDiffPixelRatio: 0.005 });
  } else {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, animations: "disabled", caret: "hide" });
    await testInfo.attach(name, { path, contentType: "image/png" });
  }
}
