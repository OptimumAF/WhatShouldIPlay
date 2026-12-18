import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { defaultFilters, sourceKeys, type EnabledSources, type SourceWeights } from "../../src/lib/appConfig";
import { buildSelectionPool, deriveSelection, calculateEffectiveWeights, drawWeightedIndex, createDecisionTrace } from "../../src/lib/selection";
import type { GameEntry } from "../../src/types";

const shared = JSON.parse(readFileSync(new URL("../fixtures/selection-golden-v1.json", import.meta.url), "utf8"));
const enabled = Object.fromEntries(sourceKeys.map((source) => [source, true])) as EnabledSources;
const weights = Object.fromEntries(sourceKeys.map((source) => [source, 1])) as SourceWeights;
const base = buildSelectionPool(shared.entries as GameEntry[], enabled, weights);
const inputs = {
  pool: base, filters: defaultFilters, weightedMode: true, adaptiveRecommendations: false,
  playedRecords: [], completedRecords: [], playedGames: [], completedGames: [],
  excludePlayed: true, excludeCompleted: true, spinHistory: [], cooldownSpins: 0,
};

test("shared fixture: eligibility, odds, decision trace and supplied draws", () => {
  for (const fixture of shared.cases) {
    const derived = deriveSelection({
      ...inputs, weightedMode: fixture.weighted, adaptiveRecommendations: fixture.adaptive,
      playedRecords: fixture.played.map((id: string) => ({ id, name: "Twin" })),
      spinHistory: fixture.cooldown.map((id: string) => ({ id, name: "Twin", sources: [], odds: 1, spunAt: "" })),
      cooldownSpins: fixture.cooldown.length,
    });
    assert.equal(derived.selectionMode, fixture.mode);
    assert.deepEqual(derived.activePool.map((game) => game.id), fixture.ids);
    assert.equal(derived.statusExcludedCount, fixture.statusExcluded);
    assert.equal(derived.cooldownExcludedCount, fixture.cooldownExcluded);
    assert.equal(derived.adaptivePoolWeights.length, fixture.weights.length);
    derived.adaptivePoolWeights.forEach((weight, index) => assert.ok(Math.abs(weight - fixture.weights[index]) < 1e-9));
    const effective = calculateEffectiveWeights(derived.adaptivePoolWeights, fixture.ids.length);
    const winner = drawWeightedIndex(effective.weights, effective.total, fixture.unit);
    if (fixture.winner === null) assert.equal(winner, -1);
    else {
      const trace = createDecisionTrace(derived.selectionMode, derived.activePool, effective.weights, winner);
      assert.equal(trace.winnerId, fixture.winner);
      assert.ok(Math.abs(trace.candidates.reduce((sum, candidate) => sum + candidate.odds, 0) - 1) < 1e-9);
      assert.equal(trace.version, 1);
    }
  }
});

test("effective weights reject invalid values, skip zero at boundaries and survive overflow", () => {
  const invalid = calculateEffectiveWeights([0, -3, NaN, Infinity, 3], 5);
  assert.deepEqual(invalid.weights, [0, 0, 0, 0, 3]);
  assert.equal(drawWeightedIndex(invalid.weights, invalid.total, 0), 4);
  assert.deepEqual(calculateEffectiveWeights([0, 0], 2).weights, [1, 1]);
  assert.deepEqual(calculateEffectiveWeights([5], 2).weights, [1, 1]);
  const huge = calculateEffectiveWeights([Number.MAX_VALUE, Number.MAX_VALUE, 0], 3);
  assert.equal(huge.total, 2);
  assert.equal(drawWeightedIndex(huge.weights, huge.total, 0.5), 1);
  assert.equal(drawWeightedIndex(huge.weights, huge.total, 1), 1);
  const tiny = calculateEffectiveWeights([1e-13, 2e-13], 2);
  assert.ok(Math.abs(tiny.odds[1] - 2 / 3) < 1e-9);
});

test("strict constraints and missing tags explain exhaustion without mutating preferences", () => {
  const filters = { ...defaultFilters, tag: "Unavailable" };
  const strict = deriveSelection({ ...inputs, filters });
  assert.equal(strict.activePool.length, 0);
  assert.equal(strict.filterTagUnavailable, true);
  assert.equal(strict.filterReasonCounts.tag, 3);
  assert.equal(strict.unknownExcludedCount, 3);
  assert.equal(filters.tag, "Unavailable");
  const include = deriveSelection({ ...inputs, filters: { ...filters, includeUnknowns: true } });
  assert.equal(include.activePool.length, 3);
  const hard = deriveSelection({ ...inputs, filters: { ...defaultFilters, platform: "windows", includeUnknowns: true } });
  assert.equal(hard.activePool.length, 0);
  assert.equal(hard.filterReasonCounts.platform, 3);
  const contradiction = deriveSelection({ ...inputs, filters: { ...defaultFilters, releaseFrom: "2020-01-01", releaseTo: "2010-01-01" } });
  assert.equal(contradiction.invalidFilterRange, true);
  assert.equal(contradiction.filterExcludedCount, 3);
  assert.equal(deriveSelection({ ...inputs, pool: [] }).activePool.length, 0);
});

test("links share status and cooldown without merging unlinked same-name games", () => {
  const attributes = { "manual:alpha": { linkedTo: "steam:101" } };
  const pool = buildSelectionPool(shared.entries, enabled, weights, attributes);
  assert.deepEqual(pool.map((game) => game.id), ["steam:101", "steam:202"]);
  const selection = deriveSelection({
    ...inputs, pool, catalog: base, attributes, playedRecords: [{ id: "manual:alpha", name: "Twin" }],
  });
  assert.deepEqual(selection.activePool.map((game) => game.id), ["steam:202"]);
});

test("deterministic statistical smoke test has tolerant expected frequencies", () => {
  const effective = calculateEffectiveWeights([1, 3], 2);
  let state = 8675309;
  const counts = [0, 0];
  for (let index = 0; index < 10000; index++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    counts[drawWeightedIndex(effective.weights, effective.total, state / 2 ** 32)]++;
  }
  assert.ok(Math.abs(counts[0] / 10000 - 0.25) < 0.025);
});
