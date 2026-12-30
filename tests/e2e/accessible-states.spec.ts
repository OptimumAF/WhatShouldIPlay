import { expect, test, type Page } from "@playwright/test";
import type * as axe from "axe-core";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" }, viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
});

const inspect = async (page: Page, state: string, includeAudit = true) => {
  const failures = await page.evaluate(async (runAxe) => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const problems = new Set<string>();
    if (document.documentElement.scrollWidth > window.innerWidth) problems.add("document overflow");
    const controls = document.querySelectorAll<HTMLElement>("button, input, select, summary, textarea, a[href], [role=tab]");
    for (const control of controls) {
      if (control.closest("[inert]")) continue;
      const target = control instanceof HTMLInputElement && control.matches("[type=checkbox],[type=radio]")
        ? control.labels?.[0] ?? control : control;
      const { width, height } = target.getBoundingClientRect();
      if (width && height && (width < 43.99 || height < 43.99)) {
        problems.add([target.tagName, target.className, target.innerText.slice(0, 20), width, height].join(" "));
      }
    }
    if (runAxe) {
      const result = await (window as Window & typeof globalThis & { axe: typeof axe }).axe.run(document);
      for (const violation of result.violations) {
        for (const node of violation.nodes) problems.add([violation.id, node.target, node.failureSummary].join(" "));
      }
    }
    return [...problems];
  }, includeAudit);
  expect.soft(failures, state).toEqual([]);
};

for (const [theme, locale] of [["light", "en"], ["dark", "es"], ["high-contrast", "en"]]) {
  test(theme + " checks meaningful " + locale + " states, keyboard return and touch targets", async ({page}) => {
    test.setTimeout(90_000);
    const es = locale === "es";
    await page.addInitScript(({theme, locale}) => {
      localStorage.setItem("pickagame.lang", locale);
      localStorage.setItem("pickagame.theme.v1", JSON.stringify(theme));
    }, {theme, locale});
    await page.route("**/data/top-games.json", route => route.abort());
    await page.goto("/");
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator("#starter-list")).toBeVisible();
    await inspect(page, "onboarding");
    await page.locator("#starter-list").fill("W".repeat(128) + ", Second");
    await page.getByRole("button", { name: es ? "Usar mi lista" : "Use my list" }).press("Enter");
    const draw = page.getByRole("button", { name: es ? "Elegir un juego" : "Pick my game", exact: true });
    await expect(draw).toBeInViewport({ratio: 1});
    await inspect(page, "tonight");
    await draw.press("Enter");
    await expect(page.locator("#winner-title")).toBeVisible();
    await inspect(page, "result");
    await page.keyboard.press("Escape");
    await expect(draw).toBeFocused();
    for (const name of es ? ["Biblioteca", "Diario", "Ajustes"] : ["Library", "Journal", "Settings"]) {
      await page.getByRole("tab", {name, exact:true}).press("Enter");
      await inspect(page, name);
    }
    await expect(page.locator(".settings-sheet-close")).toBeFocused();
    await page.getByLabel(es ? "Manifiestos de Steam" : "Steam manifests", {exact:true}).setInputFiles({
      name:"appmanifest_123.acf", mimeType:"text/plain",
      buffer: Buffer.from('"AppState" { "appid" "123" "name" "' + "W".repeat(125) + '" }')
    });
    await expect(page.getByRole("heading", {name: es ? "Vista previa de importación" : "Import preview"})).toBeFocused();
    await inspect(page, "Steam scan preview");
    await page.getByRole("button",{name:es ? "Cancelar importación" : "Cancel import"}).press("Enter");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tab", { name: es ? "Ajustes" : "Settings", exact:true })).toBeFocused();
  });
}

for (const width of [320, 360, 390, 768, 1024, 1440]) {
  test("Spanish reflow, missing fonts, provider failure and long titles at " + width, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await page.addInitScript(() => localStorage.setItem("pickagame.lang", "es"));
    await page.route("**/*.woff*", route => route.abort());
    await page.route("**/data/top-games.json", route => route.abort());
    await page.goto("/");
    await expect(page.locator("#starter-list")).toBeVisible();
    await inspect(page, "intro", false);
    await page.locator("#starter-list").fill("L".repeat(144));
    await page.getByRole("button", { name: "Usar mi lista" }).click();
    const draw = page.getByRole("button", {name:"Elegir un juego", exact:true});
    if (width === 390) await expect(draw).toBeInViewport({ratio: 1});
    await inspect(page, "tonight", false);
    await draw.click();
    await expect(page.locator("#winner-title")).toBeVisible();
    await inspect(page, "result", false);
    // Diagonal rotations have the widest rectangular transform bounds.
    const wheel = page.locator(".wheel");
    await wheel.evaluate(el => (el as HTMLElement).style.setProperty("--rotation", "45deg"));
    await inspect(page, "diagonal wheel", false);
    await wheel.evaluate(el => (el as HTMLElement).style.removeProperty("--rotation"));
    await page.keyboard.press("Escape");
    for (const size of [100, 200]) {
      await page.evaluate(percent => document.documentElement.style.fontSize = percent + "%", size);
      for (const name of ["Biblioteca","Diario","Ajustes"]) {
        await page.getByRole("tab", {name, exact:true}).click();
        await inspect(page, name + " " + size, false);
      }
      if (width <= 980) await page.keyboard.press("Escape");
    }
  });
}

test("help stays readable with an on-screen keyboard and Escape keeps the sheet open", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button", {name:"Skip", exact:true}).click();
  await page.evaluate(() => document.documentElement.style.fontSize = "200%");
  await page.getByRole("tab", { name:"Library" }).click();
  expect((await page.locator("#manual-input").boundingBox())!.width).toBeGreaterThan(140);
  await page.getByRole("tab", { name:"Settings", exact:true }).click();
  await page.setViewportSize({width:390,height:410});
  const help = page.getByRole("button", { name:"More information" }).first();
  await help.press("Enter");
  const tip = page.locator(".help-tip-bubble").first();
  await expect(tip).toBeVisible();
  await tip.scrollIntoViewIfNeeded();
  const bounds = await tip.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(help).toBeFocused();
  await expect(help).toBeInViewport();
});
