import { expect, test } from "@playwright/test";

test("English and Spanish locale switching persists across reload and retains the saved library", async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("pickagame.lang")) localStorage.setItem("pickagame.lang", "en");
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
  });
  await page.goto("/");
  const language = page.locator(".lang-picker select");
  const appearance = async (es: boolean) => {
    await page.getByRole("tab", { name: es ? "Ajustes" : "Settings", exact: true }).click();
    await page.getByRole("tab", { name: es ? "Apariencia e idioma" : "Appearance & language" }).click();
  };
  await appearance(false);
  await expect(language).toHaveValue("en");
  await language.selectOption("es");
  await page.getByRole("tab", { name: "Biblioteca" }).click();
  await page.locator("#manual-input").fill("Lago de las Estrellas");
  await page.getByRole("button", { name: "Agregar juegos", exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.manual-games.v1") ?? "[]")))
    .toContain("Lago de las Estrellas");
  await page.reload();
  await appearance(true);
  await expect(language).toHaveValue("es");
  await page.getByRole("tab", { name: "Biblioteca" }).click();
  await expect(page.getByRole("button", { name: "Agregar juegos", exact: true })).toBeVisible();
  await appearance(true);
  await language.selectOption("en");
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.getByRole("button", { name: "Add Games", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.manual-games.v1") ?? "[]")))
    .toContain("Lago de las Estrellas");
});
