import assert from "node:assert/strict";
import test from "node:test";
import { CATALOG_PAGE_SIZE, canLinkIdentity, catalogGameStatus, catalogStatusIndex, defaultCatalogFilters, filterCatalog } from "../../src/lib/catalog";
import { buildSelectionPool, deriveSelection } from "../../src/lib/selection";
import { defaultEnabledSources, defaultFilters, defaultSourceWeights } from "../../src/lib/appConfig";
import type { GameEntry } from "../../src/types";

const emptyStatus = { playedRecords: [], completedRecords: [] };
const entries: GameEntry[] = [
  { name: "Twin", id: "manual:one", source: "manual", tags: ["FPS", "Single-player"] },
  { name: "Twin", id: "manual:two", source: "manual" },
  { name: "Twin", source: "steamImport", appId: 42 },
  { name: "Discovery", source: "steamdb", appId: 43, tags: ["Puzzle"] },
];

test("catalog distinguishes same-title IDs, strict ownership/installation and separate browsing filters", () => {
  const catalog = buildSelectionPool(entries, defaultEnabledSources, defaultSourceWeights);
  const all = filterCatalog(catalog, { ...defaultCatalogFilters, availability: "all" }, {}, emptyStatus);
  assert.equal(all.length, 4);
  const collection = filterCatalog(catalog, defaultCatalogFilters, {}, emptyStatus);
  assert.equal(collection.length, 3);
  const owners = filterCatalog(catalog, { ...defaultCatalogFilters, availability: "owned" }, {}, emptyStatus);
  assert.deepEqual(owners.map((game) => game.id), ["steam:42"]);
  const installed = filterCatalog(catalog, { ...defaultCatalogFilters, availability: "installed" }, { "manual:one": { installed: true } }, emptyStatus);
  assert.deepEqual(installed.map((game) => game.id), ["manual:one"]);
  const shooter = filterCatalog(catalog, { ...defaultCatalogFilters, genres: ["shooter"], playModes: ["single-player"] }, {}, emptyStatus);
  assert.deepEqual(shooter.map((game) => game.id), ["manual:one"]);
  assert.equal(defaultCatalogFilters.genres?.length, 0);
});

test("explicit link validation blocks cycles, and linked statuses survive separate raw catalog identities", () => {
  const catalog = buildSelectionPool(entries, defaultEnabledSources, defaultSourceWeights);
  const attributes = { "manual:one": { linkedTo: "steam:42" } };
  assert.equal(canLinkIdentity(catalog, attributes, "steam:42", "manual:one"), false);
  assert.equal(canLinkIdentity(catalog, attributes, "manual:two", "missing"), false);
  assert.equal(canLinkIdentity(catalog, attributes, "manual:two", "steam:42"), true);
  const played = filterCatalog(catalog, { ...defaultCatalogFilters, status: "played" }, attributes, { playedRecords: [{ id: "manual:one", name: "Twin" }], completedRecords: [] });
  assert.deepEqual(played.map((game) => game.id), ["manual:one", "steam:42"]);
});

test("5,000-game catalog search returns full count and bounded render page size", () => {
  const many: GameEntry[] = Array.from({ length: 5000 }, (_, index) => ({ name: `Synthetic Game ${String(index).padStart(4,"0")}`, id: `manual:${index}`, source: "manual" }));
  const catalog = buildSelectionPool(many, defaultEnabledSources, defaultSourceWeights);
  const all = filterCatalog(catalog, defaultCatalogFilters, {}, emptyStatus);
  assert.equal(all.length, 5000);
  assert.equal(all.slice(0, CATALOG_PAGE_SIZE).length, 40);
  const found = filterCatalog(catalog, { ...defaultCatalogFilters, query: "4999" }, {}, emptyStatus);
  assert.deepEqual(found.map((game) => game.id), ["manual:4999"]);
});

test("known non-game exclusion is explicit, artwork references are validated, unknown type stays eligible", () => {
  const typed = [
    { name: "Utility", source: "manual", id: "manual:utility", contentType: "software" },
    { name: "Unknown", source: "manual", id: "manual:unknown", artworkUrl: "file:///private" },
    { name: "Game", source: "manual", id: "manual:game", contentType: "game", artworkUrl: "https://example.test/cover.png" },
  ] as GameEntry[];
  const pool = buildSelectionPool(typed, defaultEnabledSources, defaultSourceWeights);
  const result = deriveSelection({ pool, filters: { ...defaultFilters, gamesOnly: true }, weightedMode: false, adaptiveRecommendations: false,
    playedRecords: [], completedRecords: [], playedGames: [], completedGames: [], excludePlayed: true, excludeCompleted: true, spinHistory: [], cooldownSpins: 0 });
  assert.deepEqual(result.activePool.map((game) => game.id), ["manual:game", "manual:unknown"]);
  assert.equal(result.filterReasonCounts.contentType, 1);
  assert.equal(pool.find((game) => game.id === "manual:unknown")?.artworkUrl, undefined);
  assert.equal(pool.find((game) => game.id === "manual:game")?.artworkUrl, "https://example.test/cover.png");
});

test("catalog browsing supports tags, shelves and distinct playing/resting state", () => {
  const catalog = buildSelectionPool(entries, defaultEnabledSources, defaultSourceWeights);
  const attributes = {
    "manual:one": { status: "playing" as const, tags: ["Relaxed"] },
    "manual:two": { snoozeUntil: "2026-01-01T18:00:00Z" },
  };
  const status = { ...emptyStatus, now: Date.parse("2026-01-01T17:00:00Z"),
    collections: [{ id: "shelf", name: "Weekend", gameIds: ["manual:one"] }] };
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, query: "relaxed" }, attributes, status).map((game) => game.id), ["manual:one"]);
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, shelfId: "shelf" }, attributes, status).map((game) => game.id), ["manual:one"]);
  assert.equal(filterCatalog(catalog, { ...defaultCatalogFilters, shelfId: "missing" }, attributes, status).length, 0);
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, status: "playing" }, attributes, status).map((game) => game.id), ["manual:one"]);
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, status: "resting" }, attributes, status).map((game) => game.id), ["manual:two"]);
});

test("canonical favorite and outcome status agree across linked rows, including previous snooze and expiry", () => {
  const catalog = buildSelectionPool(entries, defaultEnabledSources, defaultSourceWeights);
  const attributes = {
    "manual:one": { linkedTo: "steam:42", favorite: true, status: "playing" as const, snoozeUntil: "2026-01-01T18:00:00Z" },
  };
  const now = Date.parse("2026-01-01T17:00:00Z");
  const status = { ...emptyStatus, now, playedRecords: [{ id: "steam:42", name: "Twin" }] };
  for (const filter of ["played", "favorite"] as const) {
    assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, status: filter }, attributes, status).map(game => game.id), ["manual:one", "steam:42"]);
  }
  assert.equal(filterCatalog(catalog, { ...defaultCatalogFilters, status: "resting" }, attributes, status).length, 0);
  const index = catalogStatusIndex(attributes, status);
  assert.deepEqual(catalogGameStatus({ name: "Twin" }, "steam:42", index, now), { stage: "played", played: true, favorite: true });
  assert.deepEqual(catalogGameStatus({ name: "Twin" }, "manual:two", index, now), { stage: "unplayed", played: false, favorite: false });
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, status: "resting" }, attributes, { ...emptyStatus, now }).map(game => game.id), ["manual:one", "steam:42"]);
  assert.deepEqual(filterCatalog(catalog, { ...defaultCatalogFilters, status: "playing" }, attributes, { ...emptyStatus, now: Date.parse("2026-01-01T18:00:00Z") }).map(game => game.id), ["manual:one", "steam:42"]);
});
