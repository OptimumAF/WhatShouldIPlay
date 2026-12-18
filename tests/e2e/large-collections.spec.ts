import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("5,000-game collection pages and searches retain orphaned membership and journal identity", async ({ page }) => {
  test.setTimeout(90_000);
  const games = Array.from({ length: 5000 }, (_, index) => ({
    id: `manual:collection-fixture-${index}`,
    name: `Collection fixture ${String(index).padStart(4, "0")}`,
  }));
  const missing = "manual:missing-legacy-id";
  await page.addInitScript(({ games, missing }) => {
    if (localStorage.getItem("pickagame.lang")) return;
    localStorage.setItem("pickagame.lang", "en");
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(games.map(({ name }) => name)));
    localStorage.setItem("pickagame.manual-records.v1", JSON.stringify(games));
    localStorage.setItem("pickagame.collections.v1", JSON.stringify([{
      id: "fixture-collection", name: "Large fixture", gameIds: [games[0].id, missing],
    }]));
    localStorage.setItem("pickagame.journal.v1", JSON.stringify([
      { id: "last-game", gameId: games[4999].id, kind: "chosen", at: "2026-01-02T04:00:00Z" },
      { id: "missing-game", gameId: missing, kind: "snoozed", at: "2026-01-01T04:00:00Z" },
    ]));
    localStorage.setItem("pickagame.settings.v1", JSON.stringify({
      enabledSources: { steamcharts: false, steamdb: false, twitchmetrics: false, itchio: false, manual: true, steamImport: false },
      reducedSpinAnimation: true,
    }));
  }, { games, missing });
  await page.route("**/data/top-games.json", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({
      schemaVersion: 1, generatedAt: "2026-01-02T04:00:00Z",
      sources: Object.fromEntries(["steamcharts", "steamdb", "twitchmetrics", "itchio"].map((id) => [
        id, { id, label: id, fetchedAt: "2026-01-02T04:00:00Z", games: [] },
      ])),
    }),
  }));
  await page.goto("/");
  await page.getByRole("tab", { name: "Library" }).click();
  const collection = page.locator("#collection-select");
  await collection.selectOption("fixture-collection");
  const rows = page.getByTestId("collection-member-row");
  const results = page.getByTestId("collection-result-count");
  await expect(results).toContainText("5,001");
  await expect(rows).toHaveCount(40);
  await expect(rows.first()).toContainText(games[0].name);
  const firstPageTitle = await rows.first().textContent();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(rows).toHaveCount(40);
  await expect(results).toContainText("41–80");
  await expect(rows.first()).not.toHaveText(firstPageTitle ?? "");
  const search = page.locator("#collection-search");
  await search.fill(missing);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(`Unavailable: ${missing}`);
  await expect(rows.first().getByRole("checkbox")).toBeChecked();
  await search.fill(games[4999].name);
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByRole("checkbox")).not.toBeChecked();
  await rows.first().getByRole("checkbox").check();
  await search.fill(missing);
  await expect(rows.first().getByRole("checkbox")).toBeChecked();
  await page.reload();
  await page.getByRole("tab", { name: "Library" }).click();
  await collection.selectOption("fixture-collection");
  await search.fill(missing);
  await expect(rows.first().getByRole("checkbox")).toBeChecked();
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.getByText(`${games[4999].name} · Chosen`, { exact: false })).toBeVisible();
  await expect(page.getByText(`${missing} · Snoozed`, { exact: false })).toBeVisible();
  const journalSearch = page.getByRole("searchbox", { name: "Search events" });
  await journalSearch.fill(games[4999].name);
  await expect(page.getByText(`${games[4999].name} · Chosen`, { exact: false })).toBeVisible();
  await expect(page.getByText(`${missing} · Snoozed`, { exact: false })).toHaveCount(0);
});
