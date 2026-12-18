import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

for (const es of [false, true]) {
  test(`source and user evidence stay separate in ${es ? "Spanish" : "English"}`, async ({page}) => {
    const feed = JSON.parse(readFileSync(new URL("../fixtures/top-games-producer-v1.json", import.meta.url), "utf8"));
    const item = feed.sources.steamcharts.games[0];
    item.features = ["controller-full", "category_99099"];
    item.tags.push("category_99099");
    item.contentType = "game";
    await page.route("**/data/top-games.json", route => route.fulfill({json:feed}));
    await page.addInitScript(language => {
      localStorage.setItem("pickagame.onboarding.v1", "true");
      localStorage.setItem("pickagame.lang", language);
    }, es ? "es" : "en");
    await page.goto("/#library");
    const scope = page.getByRole("combobox",{name: es ? "Colección / descubrimiento" : "Collection / discovery"});
    await scope.selectOption("all");
    const detail = page.locator(".catalog-detail");
    const open = () => page.getByRole("button", {name: es ? "Detalles de USD Paid" : "Details for USD Paid"}).click();
    await open();
    await detail.getByText(es ? "Observaciones y procedencia" : "Source observations and provenance").click();
    const observation = detail.locator(".catalog-observation").filter({hasText:"SteamCharts"});
    await expect(observation.locator("time").nth(0)).toHaveAttribute("datetime",feed.sources.steamcharts.fetchedAt);
    await expect(observation.locator("time").nth(1)).toHaveAttribute("datetime",item.metadataObservedAt);
    await expect(observation).toContainText(es ? "12,99 USD" : "12.99 USD");
    await expect(observation).toContainText(es ? "Estimación por género · Confianza baja" : "Estimated from genre · Low confidence");
    await expect(observation).toContainText(es ? "Compatibilidad total con mando" : "Full controller support");
    await expect(detail).not.toContainText(/genreHeuristic|category_99099|controller-full/);
    const minutes = detail.getByLabel(es ? "Duración estimada de sesión en minutos" : "Session estimate in minutes");
    await minutes.fill("24");
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.workspace.v2"))).toContain('"sessionMinutes":24');
    item.price = {amount:11, currency:"EUR"};
    await page.reload();
    await scope.selectOption("all");
    await open();
    await expect(minutes).toHaveValue("24");
    await detail.getByText(es ? "Observaciones y procedencia" : "Source observations and provenance").click();
    await expect(observation).toContainText("11 EUR");
    await detail.getByRole("button", {name:es ? "Restablecer datos del proveedor" : "Reset details to provider"}).click();
    await expect(minutes).toHaveValue("");
    await expect(observation).toContainText("11 EUR");
  });
}
