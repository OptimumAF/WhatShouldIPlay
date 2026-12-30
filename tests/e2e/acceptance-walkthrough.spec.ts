import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test.describe(`Account-free walkthrough at ${viewport.width}px`, () => {
    test.use({ viewport, serviceWorkers: "block", contextOptions: { reducedMotion: viewport.width < 400 ? "reduce" : "no-preference" } });

    test("first pick through recovery and backup without a provider", async ({ page, browserName, browser, baseURL }, testInfo) => {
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
      const first = await page.locator("#winner-title").innerText();
      const odds = await page.locator("#winner-odds strong").innerText();
      await button("I’ll play this").press("Enter");
      await page.keyboard.press("Escape");
      await expect(button("Pick my game")).toBeFocused();
      await tab("Journal").click();
      await expect(page.getByText(new RegExp(first + " · Started"))).toBeVisible();
      await expect(page.getByText(new RegExp(first + " · Completed"))).toHaveCount(0);
      await button("Receipt for " + first).first().press("Enter");
      await expect(page.locator("#winner-title")).toHaveText(first);
      await expect(page.locator("#winner-odds strong")).toHaveText(odds);
      await page.keyboard.press("Escape");
      await tab("Tonight").click();
      await page.locator(".session-prompt summary").press("Enter");
      await page.getByLabel("Time budget").fill("30");
      await button("Apply session choices").press("Enter");
      await expect(button("Pick my game")).toBeDisabled();
      await expect(button("Show three")).toBeDisabled();
      await expect(page.locator(".pool-recovery")).toBeVisible();
      await button("Reset session choices").press("Enter");
      await expect(button("Pick my game")).toBeEnabled();
      await tab("Library").click();
      await page.locator("#manual-input").fill("Delta");
      await button("Add Games").press("Enter");
      await button("Details for Delta").press("Enter");
      await page.getByLabel("Session estimate in minutes").fill("20");
      await button("Close details").press("Enter");
      await tab("Tonight").click();
      const session = page.locator(".session-prompt");
      if (!await session.evaluate(node => node.hasAttribute("open"))) await session.locator("summary").press("Enter");
      await page.getByLabel("Time budget").fill("30");
      await button("Apply session choices").press("Enter");
      await expect(page.locator(".pool-list")).toContainText("Delta");
      await button("Instant pick").press("Enter");
      await expect(page.locator("#winner-title")).toHaveText("Delta");
      await page.keyboard.press("Escape");
      await tab("Settings").click();
      const steam = { name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from("appid,name,playtimeMinutes\n101,Epsilon,5") };
      await page.getByLabel("Choose Steam library file").setInputFiles(steam);
      await button("Cancel import").press("Enter");
      await expect(button("Merge Steam library")).toHaveCount(0);
      await page.getByLabel("Choose Steam library file").setInputFiles(steam);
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
      // A restore into a clean workspace catches omissions that a same-profile
      // preview would hide. Never touch the workspace used for the original draw.
      const second = await browser.newContext({ baseURL, viewport, serviceWorkers: "block" });
      try {
        const restored = await second.newPage();
        await restored.route("**/data/top-games.json", route => route.abort());
        await restored.goto("/");
        await restored.getByRole("button", { name: "Skip", exact: true }).click();
        await restored.getByRole("tab", { name: "Settings" }).click();
        await restored.getByRole("tab", { name: "Backup & sync" }).click();
        await restored.getByLabel("Preview JSON or name-column CSV").setInputFiles({
          name: "restore.json", mimeType: "application/json", buffer: bytes,
        });
        await restored.getByRole("button", { name: "Replace included sections" }).click();
        await expect(restored.getByText(/Backup applied in this workspace/)).toBeVisible();
        await expect(restored.getByText("Saved on this device.")).toBeVisible();
        await restored.reload();
        await restored.getByRole("tab", { name: "Sources", exact: true }).click();
        await expect(restored.getByText("1 currently imported game")).toBeVisible();
        await restored.keyboard.press("Escape");
        await restored.getByRole("tab", { name: "Library", exact: true }).click();
        for (const title of ["Alpha", "Beta", "Gamma", "Delta"]) {
          await expect(restored.getByRole("button", { name: "Details for " + title })).toBeVisible();
        }
      } finally {
        await second.close();
      }
      const timing = JSON.stringify({ browserName, viewport, pickMs, totalMs: Math.round(performance.now() - start), method: "automation" });
      await testInfo.attach("walkthrough", { body: timing, contentType: "application/json" });
      console.log(timing);
    });
  });
}
