import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`Account-free walkthrough at ${viewport.width}px`, () => {
    test.use({ viewport, serviceWorkers: "block", contextOptions: { reducedMotion: viewport.width < 400 ? "reduce" : "no-preference" } });

    test("first pick through recovery and backup without a provider", async ({ page, browserName }, testInfo) => {
      await page.route("**/data/top-games.json", route => route.abort());
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const tab = (name: string) => page.getByRole("tab", { name, exact: true });
      await page.goto("/");
      await expect(page.locator("#starter-list")).toBeVisible();
      const start = performance.now();
      await page.locator("#starter-list").fill("Alpha, Beta, Gamma");
      await button("Use my list").press("Enter");
      await button("Pick my game").press("Enter");
      await expect(page.locator("#winner-title")).toHaveText(/^(Alpha|Beta|Gamma)$/, { timeout: 15000 });
      const pickMs = Math.round(performance.now() - start);
      await button("I’ll play this").press("Enter");
      await page.keyboard.press("Escape");
      await expect(button("Pick my game")).toBeFocused();
      await page.locator(".session-prompt summary").press("Enter");
      await page.getByLabel("Time budget").fill("30");
      await button("Apply session choices").press("Enter");
      await expect(button("Pick my game")).toBeDisabled();
      await expect(button("Show three")).toBeDisabled();
      await button("Reset session choices").press("Enter");
      await expect(button("Pick my game")).toBeEnabled();
      await tab("Library").click();
      await page.locator("#manual-input").fill("Delta");
      await button("Add Games").press("Enter");
      await expect(button("Details for Delta")).toBeVisible();
      await tab("Settings").click();
      await page.getByLabel("Choose Steam library file").setInputFiles({
        name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from("appid,name,playtimeMinutes\n101,Epsilon,5"),
      });
      await button("Merge Steam library").press("Enter");
      await tab("Backup & sync").click();
      await expect(page.getByText("Saved on this device.")).toBeVisible();
      const download = page.waitForEvent("download");
      await button("Export JSON backup").press("Enter");
      const file = await download;
      const bytes = await readFile(await file.path());
      const snapshot = JSON.parse(bytes.toString("utf8"));
      expect(snapshot.manualRecords.map((r: { name: string }) => r.name).sort()).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
      expect(bytes.toString("utf8")).toContain("Epsilon");
      await page.getByLabel("Preview JSON or name-column CSV").setInputFiles({
        name: "review.json", mimeType: "application/json", buffer: bytes,
      });
      await expect(page.getByText(/Backup preview/)).toBeVisible();
      await button("Cancel import").press("Enter");
      await expect(page.getByText(/Backup preview/)).toHaveCount(0);
      const timing = JSON.stringify({ browserName, viewport, pickMs, totalMs: Math.round(performance.now() - start), method: "automation" });
      await testInfo.attach("walkthrough", { body: timing, contentType: "application/json" });
      console.log(timing);
    });
  });
}
