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
  await expect(page.locator(".feed-check [role=status]")).toHaveText("No newer feed loaded.");
  await page.getByRole("tab", {name:"Sources"}).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", {name:"Rules"})).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", {name:"Notifications"})).toHaveAttribute("aria-selected","true");
});

test("the mobile workspace opens offline without a bundle request or a lost draft", async ({page, context}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto("/");
  await page.getByRole("button", {name:"Skip",exact:true}).click();
  await page.getByRole("tab", {name:"Library"}).click();
  const draft = page.locator("#manual-input");
  await draft.fill("Keep this draft");
  const scripts: string[] = [];
  page.on("request", request => { if (request.resourceType() === "script") scripts.push(request.url()); });
  await context.setOffline(true);
  const settings = page.getByRole("tab", {name:"Settings"});
  await settings.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#settings-sources")).toBeVisible();
  const backdrop = page.locator(".settings-sheet-backdrop");
  const color = () => backdrop.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.mouse.move(10, 10);
  const hover = await color();
  await page.mouse.move(180, 140);
  await expect.poll(color).toBe(hover);
  expect((await dialog.boundingBox())!.height).toBeGreaterThan(700);
  await dialog.getByRole("tab", {name:"Backup & sync"}).click();
  await expect(dialog.getByRole("button", {name:"Export JSON backup"})).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await expect(draft).toHaveValue("Keep this draft");
  expect(scripts).toEqual([]);
});

test("retry retains a missing or older source without hiding other provider updates", async ({page}) => {
  const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
  feed.sources.steamcharts.fetchedAt = "2026-01-15T12:00:00Z";
  feed.generatedAt = "2026-01-15T13:00:00Z";
  await page.route("**/data/top-games.json", route => route.fulfill({json: feed}));
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/#settings");
  const card = (hasText: string) => page.locator(".source-card").filter({hasText});
  await expect(card("SteamCharts")).toContainText("2026");
  feed.generatedAt = new Date().toISOString();
  feed.sources.steamcharts.fetchedAt = "2020-01-01T00:00:00Z";
  feed.sources.itchio.games = [];
  feed.sources.steamdb.fetchedAt = feed.generatedAt;
  await page.getByRole("button", {name:"Retry latest feed"}).click();
  await expect(page.locator(".feed-check [role=status]")).toHaveText("New feed loaded.");
  await expect(card("SteamDB")).toContainText("Fresh");
  await expect(card("SteamCharts")).toContainText("Cached");
  await expect(card("SteamCharts")).toContainText("2026");
  await expect(card("itch.io")).toContainText("Cached");
  await expect(card("itch.io")).not.toContainText("Unavailable");
});

test("source check explains throttling, handles a slow check once and recovers offline", async ({page, context}) => {
  const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
  Object.assign(feed.sources.itchio, {
    status: "cached", attemptedAt: new Date().toISOString(),
    note: "Using cached data from yesterday because refresh failed: Request failed (429) for https://itch.io/games/top-rated",
  });
  let loads = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/data/top-games.json", async route => {
    if (++loads > 1) await pending;
    await route.fulfill({ json: feed });
  });
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/#settings");
  await expect(page.getByText(/itch.io limited requests/)).toBeVisible();
  const button = page.locator(".feed-check button");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toBeDisabled();
  await expect(button).toHaveText("Checking…");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  release();
  await expect(button).toBeEnabled();
  await expect(page.locator(".feed-check [role=status]")).toHaveText("No newer feed loaded.");
  await expect(button).toBeFocused();
  expect(loads).toBe(2);
  await context.setOffline(true);
  await expect(button).toBeDisabled();
  await expect(page.locator(".feed-check")).toContainText("Reconnect");
  await context.setOffline(false);
  await expect(button).toBeEnabled();
});

test("a completed retry leaves focus where the user moved it", async ({page}) => {
  const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let loads = 0;
  await page.route("**/data/top-games.json", async route => {
    if (++loads > 1) await pending;
    await route.fulfill({ json: feed });
  });
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/#settings");
  const retry = page.getByRole("button", { name: "Retry latest feed" });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".feed-check button")).toHaveText("Checking…");
  await page.keyboard.press("Tab");
  const source = page.locator(".source-card input").first();
  await expect(source).toBeFocused();
  release();
  await expect(page.locator(".feed-check [role=status]")).toHaveText("No newer feed loaded.");
  await expect(source).toBeFocused();
});

test("feed details distinguish a SteamDB observation from Valve's fallback", async ({ page }) => {
  const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
  const now = Date.now();
  feed.generatedAt = new Date(now - 60000).toISOString();
  Object.assign(feed.sources.steamdb, {
    status: "fresh", fetchedAt: feed.generatedAt, attemptedAt: feed.generatedAt,
    note: "Steam charts API fallback. No SteamDB snapshot supplied.",
  });
  await page.route("**/data/top-games.json", route => route.fulfill({ json: feed }));
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/#settings");
  await page.getByText("Feed details", { exact: true }).click();
  const details = page.locator(".feed-details");
  await expect(details).toContainText("Used Steam’s charts API");
  feed.generatedAt = new Date(now).toISOString();
  Object.assign(feed.sources.steamdb, {
    fetchedAt: feed.generatedAt, attemptedAt: feed.generatedAt, note: "SteamDB chart snapshot.",
  });
  await page.getByRole("button", { name: "Retry latest feed" }).click();
  await expect(details).toContainText("Rankings from a SteamDB chart snapshot.");
  await expect(details).not.toContainText("Used Steam’s charts API");
  await expect(details.locator("p").filter({ hasText: /^SteamDB · .*refresh problem/ })).toHaveCount(0);
  await expect(details).toContainText("TwitchMetrics · The provider reported a refresh problem.");
});
