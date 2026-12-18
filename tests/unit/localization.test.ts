import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import i18next from "i18next";
import { resources } from "../../src/lib/i18n";
import { runtimeCopy } from "../../src/lib/runtimeCopy";
import { formatCount, formatCountLabel, formatCurrency, formatFeedError, formatNumber, formatOdds, formatRelativeFreshness, formatSyncTimestamp } from "../../src/lib/appUtils";
import { CloudSyncError, formatCloudSyncError } from "../../src/lib/cloudSyncClient";

function flatten(values: Record<string, unknown>, prefix = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string"
      ? [[path, value]]
      : Object.entries(flatten(value as Record<string, unknown>, path));
  }));
}

const variables = (value: string) => [...value.matchAll(/\{\{\s*([\w]+)(?:\s*,[^}]*)?\s*\}\}/g)]
  .map((match) => match[1]).sort();

test("English and Spanish dictionaries have the same messages and interpolation variables", () => {
  const en = flatten(resources.en.translation);
  const es = flatten(resources.es.translation);
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  for (const [key, value] of Object.entries(en)) {
    assert.ok(value.trim(), `Empty English translation: ${key}`);
    assert.ok(es[key]?.trim(), `Empty Spanish translation: ${key}`);
    assert.deepEqual(variables(value), variables(es[key]), `Interpolation mismatch: ${key}`);
  }
  assert.deepEqual(Object.keys(runtimeCopy("en")).sort(), Object.keys(runtimeCopy("es")).sort());
  assert.equal(runtimeCopy(undefined).offlineReady, runtimeCopy("en").offlineReady);
});

test("static translation calls and canonical journal and source labels are defined in both dictionaries", () => {
  const sourceRoot = fileURLToPath(new URL("../../src/", import.meta.url));
  const keys = new Set(Object.keys(flatten(resources.en.translation)));
  const missing: string[] = [];
  for (const file of readdirSync(sourceRoot, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file))) {
    const code = readFileSync(join(sourceRoot, file), "utf8");
    for (const [, key] of code.matchAll(/\bt\(\s*["']([^"']+)["']/g)) {
      if (!keys.has(key) && !keys.has(`${key}_other`)) missing.push(`${file}: ${key}`);
    }
  }
  for (const kind of ["chosen", "played", "favorite", "started", "playing", "completed", "abandoned", "feedback", "saved", "snoozed"]) {
    assert.ok(keys.has(`journalKinds.${kind}`));
  }
  for (const source of ["steamcharts", "steamdb", "twitchmetrics", "itchio", "manual", "steamImport", "scan"]) {
    assert.ok(keys.has(`sourceNames.${source}`));
  }
  assert.deepEqual(missing, []);
});

test("localized counts, status messages, and safe provider error codes retain semantics", async () => {
  const instance = i18next.createInstance();
  await instance.init({ lng: "en", fallbackLng: "en", resources });
  assert.equal(instance.t("messages.steamImported", { count: 1 }), "Imported 1 game from Steam.");
  assert.equal(instance.t("messages.steamImported", { count: 2 }), "Imported 2 games from Steam.");
  assert.equal(instance.t("messages.steamImported", { count: 1000 }), "Imported 1,000 games from Steam.");
  await instance.changeLanguage("es");
  assert.equal(instance.t("messages.steamImported", { count: 1 }), "Se importó 1 juego de Steam.");
  assert.equal(instance.t("messages.steamImported", { count: 2 }), "Se importaron 2 juegos de Steam.");
  assert.equal(instance.t("messages.steamImported", { count: 1000 }), "Se importaron 1.000 juegos de Steam.");
  assert.equal(instance.t("collectionPager.page", { current: 1000, total: 1200 }), "Página 1.000 de 1.200");
  assert.equal(instance.t("statusExcludedSuffix", { count: 1 }), " (1 excluido por estado de juego)");
  assert.match(instance.t("poolSummary", { count: 1, statusExcluded: "", cooldownExcluded: "" }), /^1 juego candidato/);
  const translate = (key: string, options?: Record<string, unknown>) => String(instance.t(key, options));
  assert.equal(formatFeedError(new Error("Unable to load game data (503)"), translate), "No se pudieron cargar los datos de juegos (503).");
  assert.equal(formatFeedError(new Error("synthetic-provider-diagnostic"), translate), "No se pudieron cargar los datos de juegos populares.");
  const error = new CloudSyncError("synthetic-raw-provider-diagnostic", "cloudUploadHttpError", 403);
  const displayed = formatCloudSyncError(error, translate);
  assert.match(displayed, /Falló la subida de sincronización \(403\)/);
  assert.match(displayed, /Comprueba el acceso del token/);
  assert.doesNotMatch(displayed, /synthetic|Cloud sync upload failed/);
  assert.equal(instance.t("sourceNames.steamImport"), "Biblioteca de Steam importada");
});

test("odds, known currencies, revisions, and relative freshness follow the chosen locale", () => {
  assert.equal(formatCount(1000, "en"), "1,000");
  assert.equal(formatCount(1000, "es"), "1.000");
  assert.equal(formatNumber(1234.5, { maximumFractionDigits: 1 }, "es"), "1.234,5");
  assert.equal(formatCountLabel(1, "en", "title", "titles", "título", "títulos"), "1 title");
  assert.equal(formatCountLabel(0, "es", "title", "titles", "título", "títulos"), "0 títulos");
  assert.equal(formatCountLabel(1000, "es", "title", "titles", "título", "títulos"), "1.000 títulos");
  assert.equal(formatOdds(0.123, "en"), "12.3%");
  assert.match(formatOdds(0.123, "es"), /^12,3\s*%$/);
  assert.match(formatCurrency(9.5, "EUR", "Unknown", "en"), /^EUR\s*9\.50$/);
  assert.match(formatCurrency(9.5, "EUR", "Desconocido", "es"), /^9,50\s*EUR$/);
  assert.match(formatCurrency(7, "CAD", "Unknown", "en"), /^CAD\s*7\.00$/);
  assert.equal(formatCurrency(undefined, undefined, "Desconocido", "es"), "Desconocido");
  assert.equal(formatCurrency(10, "$", "Unknown", "en"), "Unknown");
  assert.equal(formatSyncTimestamp("revision:abc123", "Desconocido", "es"), "Revisión abc123");
  assert.equal(formatSyncTimestamp("unrecognized", "Desconocido", "es"), "Desconocido");
  const now = Date.parse("2026-12-18T17:30:00Z");
  const observed = "2026-12-18T15:30:00Z";
  assert.equal(formatRelativeFreshness(observed, "Unknown", "en", now), "2 hours ago");
  assert.equal(formatRelativeFreshness(observed, "Desconocido", "es", now), "hace 2 horas");
  assert.equal(formatRelativeFreshness(null, "Desconocido", "es", now), "Desconocido");
});
