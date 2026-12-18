import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });
test("a recent publication can carry stale observations and retry preserves the local workspace", async ({page}) => {
  const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
  const now = new Date().toISOString();
  feed.generatedAt = now;
  Object.assign(feed.sources.steamcharts, {attemptedAt:now, status:"cached", fetchedAt:"2020-06-15T12:00:00Z"});
  Object.assign(feed.sources.steamdb, {status:"fresh", fetchedAt:now});
  feed.sources.itchio.games = [];
  let loads = 0;
  await page.route("**/data/top-games.json", async route => {
    loads++;
    await route.fulfill({json: feed});
  });
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/#settings");
  const steam = page.locator(".source-card").filter({hasText:"SteamCharts"});
  await expect(steam).toContainText("Cached · stale");
  await expect(steam).toContainText("2020");
  await expect(steam).toContainText("Last attempt");
  await expect(page.locator(".source-card").filter({hasText:"SteamDB"})).toContainText("Fresh");
  await expect(page.locator(".source-card").filter({hasText:"itch.io"})).toContainText("Unavailable");
  await page.getByRole("button", {name:"Retry latest feed"}).click();
  await expect.poll(() => loads).toBeGreaterThan(1);
  await page.getByRole("tab", {name:"Sources"}).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", {name:"Rules"})).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", {name:"Notifications"})).toHaveAttribute("aria-selected","true");
});
