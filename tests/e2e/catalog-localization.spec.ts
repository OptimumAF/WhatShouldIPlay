import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" }, viewport: { width: 390, height: 844 } });

for (const locale of ["en", "es"] as const) {
  test(`Library counts, duplicate identities and inherited category evidence agree in ${locale}`, async ({ page }) => {
    const es = locale === "es";
    const l = (en: string, spanish: string) => es ? spanish : en;
    const at = "2026-12-18T20:00:00.000Z";
    await page.route("**/data/top-games.json", route => route.fulfill({ json: {
      schemaVersion: 1, generatedAt: at,
      sources: Object.fromEntries(["steamcharts", "steamdb", "twitchmetrics", "itchio"].map(id =>
        [id, { id, label: id, fetchedAt: at, games: [] }])),
    } }));
    await page.addInitScript(language => {
      localStorage.setItem("pickagame.lang", language);
      localStorage.setItem("pickagame.onboarding.v1", "true");
      if (localStorage.getItem("pickagame.workspace.v2")) return;
      localStorage.setItem("pickagame.manual-records.v1", JSON.stringify(
        Array.from({ length: 1001 }, (_, index) => ({ id: "manual:" + String(index).padStart(4, "0"), name: "Twin" }))));
      localStorage.setItem("pickagame.steam-import.v1", JSON.stringify({
        steamId: "", steamImportGames: [{ appId: 1234567, name: "Twin", source: "steamImport" }],
      }));
      localStorage.setItem("pickagame.attributes.v1", JSON.stringify({
        "manual:0000": { genres: ["shooter"], playModes: ["single-player"], favorite: true, sessionMinutes: 1000 },
        "manual:0001": { linkedTo: "manual:0000" },
      }));
      localStorage.setItem("pickagame.exclusions.v1", JSON.stringify({
        playedGames: [], completedGames: [], playedRecords: [{ id: "manual:0000", name: "Twin" }], completedRecords: [],
      }));
    }, locale);
    await page.goto("/#library");
    const resultCount = page.getByTestId("catalog-result-count");
    const row = (id: string) => page.locator(`[data-catalog-game-id="${id}"]`);
    await expect(resultCount).toHaveText(l("1,002 of 1,002 games", "1.002 de 1.002 juegos"));
    await expect(page.getByText(l("Page 1 of 26", "Página 1 de 26"), { exact: true })).toBeVisible();
    await expect(row("manual:0000")).toContainText(l("Manual · 1/1,002", "Manual · 1/1.002"));
    await expect(row("manual:0000")).toContainText(l("1,000 min", "1.000 min"));
    await expect(row("manual:0000").locator("[data-status]")).toHaveText(l("Played ★", "Jugado ★"));
    await expect(row("manual:0001").locator("[data-status]")).toHaveText(l("Played ★", "Jugado ★"));
    await expect(row("manual:0002").locator("[data-status]")).toHaveText(l("Unplayed", "No jugado"));

    await row("manual:0000").getByRole("checkbox").check();
    await page.getByRole("button", { name: l("Select all matches", "Seleccionar coincidencias"), exact: true }).click();
    await expect(page.locator(".catalog-bulk")).toContainText(l("1,002 selected", "1.002 seleccionados"));
    await page.getByRole("button", { name: l("Clear selection", "Borrar selección"), exact: true }).click();
    await page.getByRole("button", { name: l("Next", "Siguiente"), exact: true }).click();
    await expect(page.getByText(l("Page 2 of 26", "Página 2 de 26"), { exact: true })).toBeVisible();

    // Both linked titles inherit the same evidence. Neither may be counted as
    // category-unknown when the catalog filter accepts it.
    const shooter = page.locator("#catalog-categories-genre-shooter");
    await shooter.locator("xpath=ancestor::details[1]/summary").click();
    await shooter.check();
    await expect(resultCount).toHaveText(l("2 of 1,002 games", "2 de 1.002 juegos"));
    await expect(page.locator(".category-filters")).toContainText(l("1,000 excluded for unknown category information", "1.000 excluidos por categoría desconocida"));
    await expect(row("manual:0001").locator(".catalog-category-text")).toContainText(l("Shooter · Single-player", "Disparos · Un jugador"));
    await expect(page.locator(".category-filter-group").first()).toContainText(l("1 selected", "1 seleccionado"));
    await page.getByRole("button", { name: l("Clear category filters", "Borrar filtros de categorías"), exact: true }).click();

    await page.locator("#catalog-search").fill("steam:1234567");
    await expect(resultCount).toHaveText(l("1 of 1,002 games", "1 de 1.002 juegos"));
    await expect(row("steam:1234567")).toContainText(l("Steam Library · App ID 1234567", "Biblioteca de Steam · ID de aplicación 1234567"));
    await expect(row("steam:1234567").locator("[data-status]")).toHaveText(l("Unplayed", "No jugado"));

    await page.getByText(l("Manual library tools", "Herramientas de biblioteca manual"), { exact: true }).click();
    const paste = page.getByRole("textbox", { name: l("Paste titles", "Pegar títulos"), exact: true });
    await paste.fill(Array.from({ length: 1000 }, (_, index) => "New title " + index).join("\n"));
    await page.getByRole("button", { name: l("Preview paste", "Vista previa de texto"), exact: true }).click();
    await expect(page.getByText(l("1,000 titles, 0 duplicate names", "1.000 títulos, 0 nombres duplicados"), { exact: true })).toBeVisible();
    await paste.fill("Twin");
    await page.getByRole("button", { name: l("Preview paste", "Vista previa de texto"), exact: true }).click();
    await expect(page.getByText(l("1 title, 1 duplicate name", "1 título, 1 nombre duplicado"), { exact: true })).toBeVisible();
    await page.getByRole("button", { name: l("Cancel preview", "Cancelar vista previa"), exact: true }).click();
    await expect(paste).toBeFocused();
  });
}
