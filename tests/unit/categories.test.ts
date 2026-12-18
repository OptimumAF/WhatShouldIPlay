import assert from "node:assert/strict";
import test from "node:test";
import fixture from "../fixtures/category-selection-v1.json";
import { categoriesOf, matchesCategories, type CategorySelection, type CategoryOverrides } from "../../src/lib/categories";
import { buildSelectionPool, deriveSelection } from "../../src/lib/selection";
import { defaultFilters, defaultSourceWeights, defaultEnabledSources } from "../../src/lib/appConfig";
import type { GameEntry } from "../../src/types";

test("shared taxonomy fixture selects exactly the contract IDs", () => {
  for (const scenario of fixture.cases) {
    assert.deepEqual(fixture.games.filter((game) => matchesCategories(game, scenario as CategorySelection, game.overrides as CategoryOverrides)).map((game) => game.id), scenario.eligibleIds, scenario.name);
  }
});

test("explicit provider classifications override legacy tags and user classification replaces a dimension", () => {
  assert.deepEqual(categoriesOf({ tags: ["FPS", "Single-player"], genres: [], playModes: ["online-coop"] }), { genres: [], playModes: ["online-coop"] });
  assert.equal(matchesCategories({ tags: ["PvP"] }, { playModes: ["single-player"] }), false);
  assert.equal(matchesCategories({ tags: ["Co-op"] }, { playModes: ["local-coop"] }), false);
  assert.equal(matchesCategories({ tags: ["Cross-Platform Multiplayer"] }, { playModes: ["online-coop"] }), false);
});

test("selection category filters compose with hard platform and cooldown and preserve unknown intent", () => {
  const entries: GameEntry[] = fixture.games.map((game) => ({ id: `manual:${game.id}`, name: game.id, source: "manual", tags: game.tags }));
  const pool = buildSelectionPool(entries, defaultEnabledSources, defaultSourceWeights);
  const attributes = Object.fromEntries(fixture.games.filter((game) => game.overrides).map((game) => [`manual:${game.id}`, game.overrides]));
  const selection = {
    pool, attributes, filters: { ...defaultFilters, genres: ["shooter"], playModes: ["single-player"] } as typeof defaultFilters,
    weightedMode: true, adaptiveRecommendations: true, playedGames: [], completedGames: [],
    playedRecords: [], completedRecords: [], excludePlayed: true, excludeCompleted: true, cooldownSpins: 0, spinHistory: [],
  };
  const derived = deriveSelection(selection);
  assert.deepEqual(derived.activePool.map((game) => game.id).sort(), fixture.cases[0].eligibleIds.map((id) => `manual:${id}`).sort());
  assert.ok(derived.categoryUnknownExcludedCount > 0);
  const hard = deriveSelection({ ...selection, filters: { ...selection.filters, platform: "windows", includeUnknownCategories: true } });
  assert.equal(hard.activePool.length, 0);
  const exhausted = deriveSelection({ ...selection, cooldownSpins: 10, spinHistory: derived.activePool.map((game) => ({
    id: game.id, name: game.name, sources: game.sources, odds: 1, spunAt: "",
  })) });
  assert.equal(exhausted.cooldownSaturated, true);
  assert.equal(exhausted.activePool.length, 0);
});
