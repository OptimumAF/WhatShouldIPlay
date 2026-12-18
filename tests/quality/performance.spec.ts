import { expect, test, type Locator, type Page } from "@playwright/test";
import { cpus, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import { seedQualityProfile, pickAction, taskNav } from "./fixtures";

async function measurePaint(page: Page, locator: Locator, eventType: "click" | "input" | "paste", action: () => Promise<void>) {
  await locator.evaluate((element, eventType) => {
    const metrics = (window as any).qualityMetrics;
    metrics.interactionMs = 0;
    element.addEventListener(eventType, () => {
      const started = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        metrics.interactionMs = performance.now() - started;
      }));
    }, { once: true, capture: true });
  }, eventType);
  await action();
  await page.waitForFunction(() => (window as any).qualityMetrics.interactionMs > 0);
  return Number(await page.evaluate(() => (window as any).qualityMetrics.interactionMs));
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

for (const size of [100, 1000, 5000]) {
  test(`profile real import, catalog search and wheel render for ${size} entries`, async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedQualityProfile(page, { games: [], manualOnly: true });
    await page.goto("/");
    await taskNav(page).nth(1).click();
    const names = Array.from({ length: size }, (_, index) => `Quality game ${String(index).padStart(6, "0")}`);
    const input = page.locator("#manual-input");
    const pasteStarted = performance.now();
    // Exercise the actual bulk paste handler. Playwright fill uses insertText
    // (no paste event), and writing to the machine clipboard would overwrite
    // unrelated user data. Small lists retain the normal native input path.
    const list = names.join("\n");
    const bulk = size >= 1000;
    const pastePaintMs = await measurePaint(page, input, bulk ? "paste" : "input", async () => {
      if (!bulk) return input.fill(list);
      await input.focus();
      const handled = await input.evaluate((field, text) => {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
        return !field.dispatchEvent(event);
      }, list);
      expect(handled).toBe(true);
    });
    await expect(input).toHaveValue(list);
    const pasteReadyMs = performance.now() - pasteStarted;
    const add = page.getByRole("button", { name: "Add Games", exact: true });
    const importStarted = performance.now();
    const importMs = await measurePaint(page, add, "click", () => add.click());
    const resultCount = page.getByTestId("catalog-result-count");
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.manual-records.v1") ?? "[]").length)).toBe(size);
    const importPersistedMs = performance.now() - importStarted;
    await expect(resultCount).toBeVisible();
    await expect.poll(async () => Number((await resultCount.innerText()).split(" of ")[0].replace(/[^0-9]/g, ""))).toBe(size);
    const search = page.locator("#catalog-search");
    const rows = page.locator(".catalog-row");
    expect(await rows.count()).toBeLessThanOrEqual(40);
    expect(await rows.count()).toBeGreaterThan(0);
    const filterMs: number[] = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      filterMs.push(await measurePaint(page, search, "input", () => search.fill(names[99])));
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(names[99]);
      await measurePaint(page, search, "input", () => search.fill(""));
      await expect.poll(() => rows.count()).toBeGreaterThan(1);
      expect(await rows.count()).toBeLessThanOrEqual(40);
    }
    const tonight = taskNav(page).nth(0);
    const wheelMs = await measurePaint(page, tonight, "click", () => tonight.click());
    await expect(pickAction(page)).toBeEnabled();
    await expect(page.locator(".wheel")).toHaveAttribute("aria-label", new RegExp(`containing ${size.toLocaleString("en-US")} games`));
    await expect(page.locator(".wheel-label")).toHaveCount(8);
    await page.evaluate(() => document.fonts.ready);
    const drawStarted = performance.now();
    const drawPaintMs = await measurePaint(page, pickAction(page), "click", () => pickAction(page).click());
    await expect(page.locator(".winner-popup")).toBeVisible();
    const drawResultMs = performance.now() - drawStarted;
    const runtime = await page.evaluate(() => {
      const metrics = (window as any).qualityMetrics;
      return {
        longTasksMs: metrics.longTasks,
        nonInputLayoutShift: metrics.layoutShifts.reduce((sum: number, entry: number) => sum + entry, 0),
        wheelLabels: document.querySelectorAll(".wheel-label").length,
        domElements: document.querySelectorAll("*").length,
        userAgent: navigator.userAgent,
        logicalProcessors: navigator.hardwareConcurrency,
      };
    });
    const report = {
      hardware: { cpu: cpus()[0]?.model ?? "unknown", physicalMemoryBytes: totalmem(), runner: process.platform },
      browser: browser.version(), node: process.version, viewport: page.viewportSize(),
      fixtureEntries: size, inputMethod: bulk ? "synthetic clipboard event" : "Playwright fill", pastePaintMs, pasteReadyMs, importMs, importPersistedMs, filterMs, medianFilterMs: median(filterMs), wheelMs, drawPaintMs, drawResultMs,
      budget: { typicalFilterMs: 100, investigateLongTasksOverMs: 50 },
      ...runtime,
    };
    await testInfo.attach(`performance-${size}.json`, {
      body: JSON.stringify(report, null, 2), contentType: "application/json",
    });
    console.log(JSON.stringify(report));
    // The small catalog is the typical interactive reference. The larger
    // measured runs retain every timing and long task for deliberate profiling.
    if (bulk) expect(pasteReadyMs).toBeLessThan(5000);
    if (size === 100) expect(report.medianFilterMs).toBeLessThanOrEqual(100);
  });
}
