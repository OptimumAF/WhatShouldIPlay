import assert from "node:assert/strict";
import test from "node:test";
import { defaultFilters, defaultEnabledSources, defaultSourceWeights, sanitizeFilters, type AdvancedFilters, type SpinHistoryItem } from "../../src/lib/appConfig";
import { buildSelectionPool, canonicalSelectionAttributes, deriveSelection, type SelectionAttributeMap } from "../../src/lib/selection";
import { sampleShortlist, shortlistSignature } from "../../src/lib/shortlist";
import { resetSessionFilters } from "../../src/lib/session";
import fixture from "../fixtures/session-decision-v1.json";
import type { GameEntry } from "../../src/types";

const pool = buildSelectionPool([
  { name: "Solo", source: "manual", id: "manual:solo", tags: ["Single-player", "Relaxed"] },
  { name: "Coop", source: "manual", id: "manual:coop", tags: ["Online Co-op"] },
  { name: "Hybrid", source: "manual", id: "manual:hybrid", tags: ["Single-player", "Online Co-op"] },
  { name: "Unknown", source: "steamdb", appId: 4 },
], defaultEnabledSources, defaultSourceWeights);
const input = {
  pool, filters: defaultFilters, weightedMode: true, adaptiveRecommendations: false, playedGames: [], completedGames: [],
  playedRecords: [], completedRecords: [], excludePlayed: true, excludeCompleted: true, spinHistory: [], cooldownSpins: 0,
  attributes: { "manual:solo": { sessionMinutes: 30 }, "manual:coop": { sessionMinutes: 60, players: 4 }, "manual:hybrid": { sessionMinutes: 90, players: 2 } },
};

test("session solo/group, scope and time constraints compose with explicit unknown policy", () => {
  const solo = deriveSelection({ ...input, filters: { ...defaultFilters, sessionParty: "solo", sessionMinutes: 45 } });
  assert.deepEqual(solo.activePool.map((game) => game.id), ["manual:solo"]);
  const group = deriveSelection({ ...input, filters: { ...defaultFilters, sessionParty: "group", minPlayers: 3 } });
  assert.deepEqual(group.activePool.map((game) => game.id), ["manual:coop"]);
  const discovers = deriveSelection({ ...input, filters: { ...defaultFilters, selectionScope: "discover" } });
  assert.deepEqual(discovers.activePool.map((game) => game.id), ["steam:4"]);
  const unknown = deriveSelection({ ...input, filters: { ...defaultFilters, sessionMinutes: 30, includeUnknownSession: true } });
  assert.deepEqual(unknown.activePool.map((game) => game.id), ["manual:solo", "steam:4"]);
  const strictTime = deriveSelection({ ...input, filters: { ...defaultFilters, sessionMinutes: 30, includeUnknowns: true } });
  assert.deepEqual(strictTime.activePool.map((game) => game.id), ["manual:solo"]);
});

test("mood preference affects weighted mode only and reset preserves other constraints", () => {
  const base = deriveSelection(input);
  const preferred = deriveSelection({ ...input, filters: { ...defaultFilters, preferenceTag: "Relaxed" } });
  const index = preferred.activePool.findIndex((game) => game.id === "manual:solo");
  assert.equal(preferred.adaptivePoolWeights[index], base.adaptivePoolWeights[index] * 1.25);
  const equal = deriveSelection({ ...input, weightedMode: false, filters: { ...defaultFilters, preferenceTag: "Relaxed" } });
  assert.deepEqual(equal.adaptivePoolWeights, [1, 1, 1, 1]);
  const reset = resetSessionFilters({ ...defaultFilters, platform: "windows", genres: ["shooter"], includeUnknowns: true, sessionMinutes: 60, minPlayers: 3 });
  assert.equal(reset.sessionMinutes, undefined);
  assert.equal(reset.minPlayers, undefined);
  assert.equal(reset.platform, "windows");
  assert.deepEqual(reset.genres, ["shooter"]);
  assert.equal(reset.includeUnknowns, true);
});

test("shortlist samples eligible identities without replacement, never picks zero weight or fabricates missing choices", () => {
  const derived = deriveSelection({ ...input, filters: { ...defaultFilters, sessionParty: "solo" }, weightedMode: false });
  const shortlist = sampleShortlist(derived.activePool, derived.adaptivePoolWeights, () => 0);
  assert.deepEqual(shortlist.map((choice) => choice.game.id), derived.activePool.map((game) => game.id));
  assert.deepEqual(shortlist.map((choice) => choice.odds), [0.5, 0.5]);
  assert.equal(sampleShortlist(pool, [0, 1, 0, 1], () => 0.5).length, 2);
  assert.equal(sampleShortlist([], []).length, 0);
  assert.equal(sampleShortlist(pool, [1, 1, 1, 1], () => 0.5).length, 3);
  assert.notEqual(shortlistSignature(pool, [1, 1, 1, 1]), shortlistSignature(pool, [2, 1, 1, 1]));
});

test("snooze compares actual timestamps across offset changes", () => {
  const attr = { "manual:solo": { snoozeUntil: "2026-01-01T09:00:00-08:00" } };
  const before = deriveSelection({ ...input, attributes: attr, now: "2026-01-01T16:59:00Z" });
  assert.ok(!before.activePool.some((game) => game.id === "manual:solo"));
  const after = deriveSelection({ ...input, attributes: attr, now: "2026-01-01T17:00:00Z" });
  assert.ok(after.activePool.some((game) => game.id === "manual:solo"));
});

test("named collections retain missing IDs and do not broaden a stale profile", () => {
  const filters = { ...defaultFilters, collectionId: "shelf" };
  assert.equal(deriveSelection({ ...input, filters }).activePool.length, 0);
  const collections = [{id: "shelf", name: "Friday", gameIds: ["manual:coop", "manual:missing"]}];
  const picked = deriveSelection({ ...input, filters, collections });
  assert.deepEqual(picked.activePool.map(game => game.id), ["manual:coop"]);
  assert.deepEqual(collections[0].gameIds, ["manual:coop", "manual:missing"]);
  assert.equal(resetSessionFilters(filters).collectionId, undefined);
});

test("adaptive reset leaves records intact and ignores historical feedback until a new signal", () => {
  const settings = {...input,adaptiveRecommendations:true, excludePlayed:false,
    playedRecords:[{id:"manual:coop",name:"Coop"}],attributes:{"manual:solo":{enjoyed:true,favorite:true}}};
  const before = deriveSelection(settings);
  assert.equal(before.behaviorSignalsCount,2);
  const learningResetAt = "2026-12-01T03:00:00Z";
  const journal = [{id:"old",gameId:"manual:solo",kind:"feedback" as const,at:"2026-12-01T03:59:00+01:00",enjoyed:true}];
  const reset = deriveSelection({...settings,learningResetAt,journal});
  assert.equal(reset.behaviorSignalsCount,0);
  assert.deepEqual(reset.adaptivePoolWeights,deriveSelection({...settings,adaptiveRecommendations:false}).adaptivePoolWeights);
  assert.equal(settings.playedRecords.length,1);
  assert.equal(deriveSelection({...settings,learningResetAt,journal:[...journal,{...journal[0],id:"new",at:"2026-12-01T03:00:01Z"}]}).behaviorSignalsCount,1);
});
test("a snooze expires at the exact absolute instant", () => {
  const attrs = {"manual:solo":{snoozeUntil:"2026-12-01T06:00:00+03:00"}};
  assert.equal(deriveSelection({...input,attributes:attrs,now:"2026-12-01T02:59:59.999Z"}).snoozedCount,1);
  assert.equal(deriveSelection({...input,attributes:attrs,now:"2026-12-01T03:00:00Z"}).snoozedCount,0);
});


test("shared web and native session eligibility fixture reconciles all stages", () => {
  const attributes = Object.fromEntries(fixture.games.map(game => [game.id, game.attributes])) as SelectionAttributeMap;
  const pool = buildSelectionPool(fixture.games as GameEntry[], defaultEnabledSources, defaultSourceWeights);
  for (const entry of fixture.cases) {
    const history=(entry.cooldown??[]).map(id=>({ id, name: id, sources:["manual"], odds:1, spunAt:fixture.now })) as SpinHistoryItem[];
    const result=deriveSelection({...input,pool,attributes,filters:{...defaultFilters,...entry.filters} as AdvancedFilters,
      spinHistory:history,cooldownSpins:history.length,playedRecords:(entry.played??[]).map(id=>({id,name:id})),now:entry.now??fixture.now});
    assert.deepEqual(result.activePool.map(game=>game.id),entry.expected,entry.name);
    assert.deepEqual([result.filterExcludedCount,result.snoozedCount,result.statusExcludedCount-result.snoozedCount,result.cooldownExcludedCount],entry.excluded,entry.name);
    assert.equal(Object.values(result.filterReasonCounts).reduce((a,b)=>a+b,0),result.filterExcludedCount,entry.name);
    assert.equal(result.activePool.length+result.filterExcludedCount+result.statusExcludedCount+result.cooldownExcludedCount,result.basePoolCount);
    assert.deepEqual(sampleShortlist(result.activePool,result.adaptivePoolWeights,()=>0).every(choice=>entry.expected.includes(choice.game.id)),true);
  }
});

test("linked authored data survives provider absence and an explicit target denial wins",()=>{
  const attributes={"manual:alias":{linkedTo:"steam:4",players:4,owned:true,favorite:true}, "steam:4":{owned:false,favorite:false}};
  assert.deepEqual(canonicalSelectionAttributes(attributes)["steam:4"],{players:4,owned:false,favorite:false});
  const strict=deriveSelection({...input,attributes,filters:{...defaultFilters,availability:"owned"},catalog:pool});
  assert.equal(strict.activePool.length,0);
  assert.equal(strict.unknownExcludedCount,3);
  assert.equal(sanitizeFilters({...defaultFilters,includeUnknowns:true,includeUnknownSession:undefined}).includeUnknownSession,false);
});
