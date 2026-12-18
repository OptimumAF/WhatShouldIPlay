import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

test("Spanish and English narrow journeys preserve journal identity and translate sync errors", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("pickagame.lang")) {
      localStorage.setItem("pickagame.lang", "es");
      localStorage.setItem("pickagame.onboarding.v1", "true");
      localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Faro de prueba"]));
      localStorage.setItem("pickagame.manual-records.v1", JSON.stringify([{ id: "manual:locale-test", name: "Faro de prueba" }]));
      localStorage.setItem("pickagame.journal.v1", JSON.stringify([{
        id: "event-locale-test", gameId: "manual:locale-test", kind: "snoozed", at: "2026-01-02T04:00:00Z",
      }]));
    }
  });
  await page.route("https://api.github.com/gists/**", (route) => route.fulfill({
    status: 403,
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
    body: "synthetic-secret-in-provider-error-body",
  }));
  await page.goto("/");
  const language = page.locator(".lang-picker select");
  const appearance = async (es: boolean) => {
    await page.getByRole("tab", { name: es ? "Ajustes" : "Settings", exact: true }).click();
    await page.getByRole("tab", { name: es ? "Apariencia e idioma" : "Appearance & language" }).click();
  };
  await appearance(true);
  await expect(language).toHaveValue("es");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Biblioteca" }).click();
  await expect(page.getByRole("button", { name: "Agregar juegos", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Diario" }).click();
  await expect(page.getByText(/Faro de prueba · Pospuesto/)).toBeVisible();
  await appearance(true);
  await language.selectOption("en");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Journal" }).click();
  await expect(page.getByText(/Faro de prueba · Snoozed/)).toBeVisible();
  await page.reload();
  await appearance(false);
  await expect(language).toHaveValue("en");
  await language.selectOption("es");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Diario" }).click();
  await expect(page.getByText(/Faro de prueba · Pospuesto/)).toBeVisible();

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.journal.v1") ?? "[]"));
  expect(saved[0].kind).toBe("snoozed");
  expect(saved[0].gameId).toBe("manual:locale-test");

  await page.getByRole("tab", { name: "Ajustes" }).click();
  const token = page.getByLabel("Token de GitHub con permiso gist");
  await page.getByRole("tab", { name: "Copias y sincronización" }).click();
  await token.fill("synthetic-session-token");
  await page.getByLabel("ID del Gist de sincronización").fill("synthetic-gist-id");
  await page.getByRole("button", { name: "Descargar cambios" }).click();
  await expect(page.getByText(/Falló la descarga de sincronización \(403\)/).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("synthetic-secret-in-provider-error-body");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(1);
});
