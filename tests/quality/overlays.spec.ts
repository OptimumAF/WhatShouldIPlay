import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { captureQualityPage, fixtureGames, pickAction, seedQualityProfile, taskNav } from "./fixtures";

const sizes = [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const;
const themes = ["light", "dark", "high-contrast"] as const;
const languages = ["en", "es"] as const;
const nativeBackup = readFileSync(new URL("../fixtures/portable-native-v2.json", import.meta.url));

async function capture(page: Page, testInfo: TestInfo, name: string, anchor?: Locator) {
  if (anchor) {
    await expect(anchor).toBeVisible();
    await anchor.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await captureQualityPage(page, testInfo, name);
}

for (const language of languages) {
  const l = (en: string, es: string) => language === "en" ? en : es;
  for (const theme of themes) {
    for (const size of sizes) {
      const variant = `${language}-${theme}-${size.width}x${size.height}`;
      test(`visual overlays ${variant} session, group, share and import previews`, async ({ page }, testInfo) => {
        await page.setViewportSize(size);
        await seedQualityProfile(page, { language, theme, manualOnly: true });
        await page.addInitScript(() => {
          localStorage.setItem("pickagame.attributes.v1", JSON.stringify({
            "manual:quality-0": { genres: ["adventure"], playModes: ["single-player", "local-coop"], sessionMinutes: 15, players: 2, platforms: ["windows"] },
            "manual:quality-1": { genres: ["rpg"], playModes: ["single-player", "online-coop"], sessionMinutes: 20, players: 2, platforms: ["windows", "mac"] },
            "manual:quality-2": { genres: ["puzzle"], playModes: ["single-player"], sessionMinutes: 30, players: 1 },
            "manual:quality-3": { genres: ["racing"], playModes: ["single-player"], sessionMinutes: 90, players: 1 },
          }));
        });
        const feedReady = page.waitForResponse(response => response.url().endsWith("/data/top-games.json") && response.status() === 200);
        await page.goto("/");
        await feedReady;
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(taskNav(page)).toHaveCount(4);

        // Session preview, validation and bounded shortlist use the same
        // deterministic manual-only pool and authored time/player estimates.
        await expect(page.locator(".wheel-label")).toHaveCount(5);
        await page.locator(".session-prompt > summary").click();
        const session = page.locator(".session-controls");
        const minutes = session.getByLabel(l("Time budget (minutes)", "Tiempo disponible (minutos)"));
        await minutes.fill("30");
        await expect(session.getByRole("status")).toHaveText(l("Preview: 3 eligible games", "Vista previa: 3 juegos elegibles"));
        await expect(page.locator(".wheel-label")).toHaveCount(5);
        await capture(page, testInfo, `${variant}-session-preview`, session.getByRole("status"));
        await minutes.fill("0");
        const applySession = session.getByRole("button", { name: l("Apply session choices", "Aplicar opciones de sesión"), exact: true });
        await expect(applySession).toBeDisabled();
        await expect(session.getByRole("alert")).toContainText(l("Use a whole-number time budget", "Usa minutos enteros"));
        await capture(page, testInfo, `${variant}-session-invalid`, session.getByRole("alert"));
        await minutes.fill("30");
        await applySession.click();
        await expect(page.locator(".wheel-label")).toHaveCount(3);
        await page.locator(".session-prompt > summary").click();
        await page.getByRole("button", { name: l("Show three", "Mostrar tres"), exact: true }).click();
        const shortlist = page.locator(".shortlist-card");
        await expect(shortlist).toHaveCount(3);
        expect((await shortlist.getByRole("heading").allTextContents()).sort()).toEqual(fixtureGames.slice(0, 3).sort());
        await capture(page, testInfo, `${variant}-shortlist`, shortlist.first());
        await page.getByRole("button", { name: l("Close shortlist", "Cerrar lista de opciones"), exact: true }).click();
        await page.locator(".session-prompt > summary").click();
        await session.getByRole("button", { name: l("Reset session choices", "Restablecer opciones de sesión"), exact: true }).click();
        await page.locator(".session-prompt > summary").click();

        // Two fictional participants initially lack cross-platform evidence.
        // Confirm only fixture titles and capture the recovered group result.
        const group = page.locator(".social-group");
        await group.locator(":scope > summary").click();
        const people = group.locator(".group-person");
        await expect(people).toHaveCount(2);
        await people.nth(0).getByLabel(l("Participant name", "Nombre del participante")).fill("Mina");
        await people.nth(1).getByLabel(l("Participant name", "Nombre del participante")).fill("Ivo");
        await people.nth(1).getByRole("combobox", { name: l("Platform", "Plataforma"), exact: true }).selectOption("mac");
        await capture(page, testInfo, `${variant}-group-setup`, people.first());
        await people.nth(0).locator("details > summary").click();
        await people.nth(1).locator("details > summary").click();
        for (const title of fixtureGames.slice(0, 2)) {
          await group.getByLabel(l("Find group titles", "Buscar títulos del grupo")).fill(title);
          for (const person of [people.nth(0), people.nth(1)]) {
            await person.locator(".social-title-choice").filter({ hasText: title }).getByRole("checkbox").check();
          }
        }
        await expect(group.locator(".group-pool-summary")).toContainText(l("0 common eligible games", "0 juegos comunes elegibles"));
        const groupDraw = group.getByRole("button", { name: l("Pick for the group", "Elegir para el grupo"), exact: true });
        await expect(groupDraw).toBeDisabled();
        await capture(page, testInfo, `${variant}-group-empty`, group.locator(".group-pool-summary"));
        const crossplay = group.getByLabel(l("Cross-platform play confirmed for this group", "Juego multiplataforma confirmado para este grupo"));
        await expect(crossplay).toHaveCount(2);
        await crossplay.nth(0).check();
        await crossplay.nth(1).check();
        await expect(group.locator(".group-pool-summary")).toContainText(l("2 common eligible games", "2 juegos comunes elegibles"));
        for (const person of [people.nth(0), people.nth(1)]) {
          await person.getByLabel(l("Ready and consent to the group draw", "Listo y de acuerdo con la selección grupal")).check();
        }
        await groupDraw.click();
        const groupResult = group.locator(".group-result");
        await expect(groupResult).toContainText(language === "en" ? /50\.0%/ : /50,0\s*%/);
        await capture(page, testInfo, `${variant}-group-result`, groupResult);
        await group.getByRole("button", { name: l("End group session", "Terminar sesión grupal"), exact: true }).click();
        await expect(group).not.toHaveAttribute("open");

        // Personal result sharing and the pinned challenge are captured before
        // any copy/download/send. Only selected public content is previewed.
        await page.getByRole("button", { name: l("Instant pick", "Elegir al instante"), exact: true }).click();
        await expect(page.locator(".winner-popup")).toBeVisible();
        await page.getByRole("button", { name: l("Close result", "Cerrar resultado"), exact: true }).click();
        const share = page.locator(".social-share");
        await share.getByRole("button", { name: l("Preview result to share", "Vista previa para compartir"), exact: true }).click();
        const sharePreview = share.locator(".share-preview");
        const shareHeading = sharePreview.getByRole("heading", { name: l("Public preview", "Vista previa pública"), exact: true });
        await expect(shareHeading).toBeFocused();
        await expect(sharePreview.getByRole("button", { name: l("Copy link", "Copiar enlace"), exact: true })).toBeDisabled();
        await capture(page, testInfo, `${variant}-share-result-preview`, sharePreview.getByLabel(l("I want to share this public content", "Quiero compartir este contenido público")));
        await sharePreview.getByRole("button", { name: l("Close preview", "Cerrar vista previa"), exact: true }).click();
        await share.getByText(l("Create a reproducible challenge", "Crear un reto reproducible"), { exact: true }).click();
        for (const title of fixtureGames.slice(0, 2)) {
          await share.getByLabel(l("Find titles", "Buscar títulos")).fill(title);
          await share.locator(".social-title-choice").filter({ hasText: title }).getByRole("checkbox").check();
        }
        await share.getByLabel(l("Challenge seed", "Semilla del reto")).fill("2468");
        await share.getByRole("button", { name: l("Preview challenge", "Vista previa del reto"), exact: true }).click();
        await sharePreview.getByLabel(l("I want to share this public content", "Quiero compartir este contenido público")).check();
        const challengeLink = await sharePreview.getByRole("textbox", { name: l("Share link", "Enlace para compartir"), exact: true }).inputValue();
        await expect(sharePreview.getByRole("button", { name: l("Copy link", "Copiar enlace"), exact: true })).toBeEnabled();
        await capture(page, testInfo, `${variant}-share-challenge-preview`, sharePreview.getByLabel(l("I want to share this public content", "Quiero compartir este contenido público")));
        await sharePreview.getByRole("button", { name: l("Close preview", "Cerrar vista previa"), exact: true }).click();

        // Manual pasted duplicate preview, Steam file preview and validation,
        // then JSON/CSV backup previews. No fixture import is committed.
        await taskNav(page).nth(1).click();
        const manual = page.locator(".catalog-management");
        await manual.locator(":scope > summary").click();
        await manual.getByLabel(l("Paste titles", "Pegar títulos"), { exact: true }).fill(`${fixtureGames[0]}\nTwilight Archive\nTwilight Archive`);
        await manual.getByRole("button", { name: l("Preview paste", "Vista previa de texto"), exact: true }).click();
        const duplicate = manual.getByText(l("3 titles, 2 duplicate names", "3 títulos, 2 nombres duplicados"), { exact: true });
        await expect(duplicate).toBeVisible();
        await manual.getByLabel(l("Keep duplicate titles as separate entries", "Conservar títulos duplicados como entradas distintas")).check();
        await capture(page, testInfo, `${variant}-manual-import-preview`, duplicate);
        await manual.getByRole("button", { name: l("Cancel preview", "Cancelar vista previa"), exact: true }).click();
        await taskNav(page).nth(3).click();
        await page.locator("#settings-sources").click();
        const steam = page.locator('section[aria-labelledby="steam-file-import-heading"]');
        const steamFile = steam.getByLabel(l("Choose Steam library file", "Elegir archivo de biblioteca Steam"));
        await steamFile.setInputFiles({ name: "fictional-steam.csv", mimeType: "text/csv", buffer: Buffer.from("appid,name,playtimeMinutes\n101,Imaginary Station,40\n101,Imaginary Station,40\n202,Twilight Archive,0\n") });
        const steamPreview = steam.getByRole("heading", { name: l("Import preview", "Vista previa de importación"), exact: true });
        await expect(steamPreview).toBeVisible();
        await expect(steam).toContainText(l("2 new App IDs", "2 ID de aplicación nuevos"));
        await expect(steam).toContainText(l("1 duplicate input row collapsed", "1 fila duplicada consolidada"));
        await capture(page, testInfo, `${variant}-steam-import-preview`, steamPreview);
        await steam.getByRole("button", { name: l("Cancel import", "Cancelar importación"), exact: true }).click();
        await steamFile.setInputFiles({ name: "invalid-steam.json", mimeType: "application/json", buffer: Buffer.from("{") });
        const steamError = steam.getByText(l("The file is malformed, incomplete or unsupported.", "El archivo no es válido, está incompleto o no es compatible."), { exact: false });
        await expect(steamError).toBeVisible();
        await capture(page, testInfo, `${variant}-steam-import-error`, steamError);

        await page.locator("#settings-backup").click();
        const backup = page.locator(".local-workspace");
        await expect(backup.getByText(l("Saved on this device.", "Guardado en este dispositivo."), { exact: true })).toBeVisible();
        const backupFile = backup.getByLabel(l("Preview JSON or name-column CSV", "Vista previa JSON o CSV con columna name"));
        await backupFile.setInputFiles({ name: "fictional-native.json", mimeType: "application/json", buffer: nativeBackup });
        const backupPreview = backup.getByText(l("Backup preview:", "Vista previa de la copia:"), { exact: false });
        await expect(backupPreview).toBeVisible();
        await expect(backup.getByRole("button", { name: l("Replace included sections", "Reemplazar secciones incluidas"), exact: true })).toBeVisible();
        await capture(page, testInfo, `${variant}-backup-json-preview`, backup.getByRole("button", { name: l("Merge backup", "Combinar copia"), exact: true }));
        await backup.getByRole("button", { name: l("Cancel import", "Cancelar importación"), exact: true }).click();
        await backupFile.setInputFiles({ name: "fictional-titles.csv", mimeType: "text/csv", buffer: Buffer.from("name\nTwilight Archive\nTwilight Archive\n") });
        const csvPreview = backup.getByText(l("CSV adds manual titles", "CSV añade títulos manuales"), { exact: false });
        await expect(csvPreview).toBeVisible();
        await expect(backup.getByRole("button", { name: l("Replace included sections", "Reemplazar secciones incluidas"), exact: true })).toHaveCount(0);
        await capture(page, testInfo, `${variant}-backup-csv-preview`, backup.getByRole("button", { name: l("Merge backup", "Combinar copia"), exact: true }));
        await backup.getByRole("button", { name: l("Cancel import", "Cancelar importación"), exact: true }).click();
        await backupFile.setInputFiles({ name: "invalid-backup.json", mimeType: "application/json", buffer: Buffer.from("{") });
        const backupError = backup.getByText(l("Could not read the backup.", "No se pudo leer el archivo."), { exact: false });
        await expect(backupError).toBeVisible();
        await capture(page, testInfo, `${variant}-backup-error`, backupError);

        // Public links are resolved within the local test origin only.
        expect(new URL(challengeLink).origin).toBe(new URL(page.url()).origin);
        if (size.width === 390) {
          await page.keyboard.press("Escape");
          await expect(page.locator(".settings-sheet-close")).toHaveCount(0);
        }
        await taskNav(page).nth(0).click();
        await page.goto(challengeLink);
        await expect(page.getByRole("heading", { name: l("A shared challenge", "Un reto compartido"), exact: true })).toBeVisible();
        await capture(page, testInfo, `${variant}-received-challenge`);
        await page.goto("/#share=INVALID!!");
        await expect(page.getByRole("heading", { name: l("Invalid share link", "Enlace no válido"), exact: true })).toBeVisible();
        await capture(page, testInfo, `${variant}-invalid-share`);
      });

      // The original suite already captures these exact default variants.
      // Supplement every other language/theme/viewport combination.
      if (language === "en" && theme === "light" && size.width === 390) continue;
      for (const feedMode of ["success", "loading", "error"] as const) {
        test(`visual ${variant} empty library with ${feedMode} trend request`, async ({ page }, testInfo) => {
          await page.setViewportSize(size);
          const fixture = await seedQualityProfile(page, { language, theme, games: [], manualOnly: true, feedMode });
          try {
            const feedRequest = page.waitForRequest(request => request.url().endsWith("/data/top-games.json"));
            await page.goto("/");
            await feedRequest;
            await expect(taskNav(page)).toHaveCount(4);
            await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
            await expect(pickAction(page)).toBeDisabled();
            const errorText = l("Unable to load game data (503).", "No se pudieron cargar los datos de juegos (503).");
            const error = page.getByText(errorText, { exact: false }).first();
            if (feedMode === "error") await expect(error).toBeVisible({ timeout: 20_000 });
            const emptyPrompt = page.locator(".import-empty-state");
            if (feedMode === "success") await expect(emptyPrompt).toBeVisible();
            await capture(page, testInfo, `${variant}-empty-${feedMode}-tonight`, feedMode === "success" ? emptyPrompt.locator("h3") : feedMode === "error" ? error : undefined);
            await taskNav(page).nth(1).click();
            const emptyCatalog = page.getByText(l("No matching games. Clear filters or add titles.", "No hay juegos que coincidan. Borra filtros o añade títulos."), { exact: true });
            await capture(page, testInfo, `${variant}-empty-${feedMode}-library`, emptyCatalog);
            await taskNav(page).nth(3).click();
            await page.locator("#settings-rules").click();
            const sidebar = page.locator("#settings-sidebar");
            if (feedMode === "loading") {
              const loading = sidebar.getByText(l("Loading source data...", "Cargando datos de fuentes..."), { exact: true }).first();
              await capture(page, testInfo, `${variant}-empty-${feedMode}-settings-rules`, loading);
            } else if (feedMode === "error") {
              const rulesError = sidebar.getByRole("alert").filter({ hasText: l("Unable to load top game data.", "No se pudieron cargar los datos de juegos populares.") });
              await capture(page, testInfo, `${variant}-empty-${feedMode}-settings-rules`, rulesError);
            } else {
              await capture(page, testInfo, `${variant}-empty-${feedMode}-settings-rules`, page.locator("#weights-heading"));
            }
            if (feedMode === "loading") {
              // Finish the intercepted response before the test closes its
              // context, so the pending route does not leave a worker hanging.
              const loaded = page.waitForResponse(response => response.url().endsWith("/data/top-games.json") && response.status() === 200);
              fixture.releaseLoading();
              await loaded;
            }
          } finally {
            fixture.releaseLoading();
          }
        });
      }
    }
  }
}
