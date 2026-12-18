import assert from "node:assert/strict";
import test from "node:test";
import { deriveGroupPool, drawGroupResult, type GroupParticipant } from "../../src/lib/groupSelection";
import { buildSelectionPool } from "../../src/lib/selection";
import { defaultEnabledSources, defaultSourceWeights } from "../../src/lib/appConfig";

const catalog = buildSelectionPool([
  { id: "manual:a", name: "A", source: "manual" },
  { id: "manual:b", name: "B", source: "manual" },
  { id: "manual:c", name: "C", source: "manual" },
  { id: "manual:d", name: "D", source: "manual" },
], defaultEnabledSources, defaultSourceWeights);
const participants: GroupParticipant[] = [
  { id: "p1", name: "A", platform: "windows", confirmedGameIds: ["manual:a", "manual:b", "manual:c"], ready: true },
  { id: "p2", name: "B", platform: "mac", confirmedGameIds: ["manual:a", "manual:b", "manual:d"], ready: true },
];
test("group intersection excludes unconfirmed ownership, missing player capacity and unknown crossplay", () => {
  const common = deriveGroupPool(catalog, participants, { capacity: { "manual:a": 2, "manual:b": 1 }, crossplayConfirmedIds: [] }, []);
  assert.equal(common.commonAvailability.length, 2);
  assert.equal(common.capacityExcludedCount, 1);
  assert.equal(common.crossplayExcludedCount, 1);
  assert.equal(common.eligible.length, 0);
  assert.equal(drawGroupResult(common), null);
  const confirmed = deriveGroupPool(catalog, participants, { capacity: { "manual:a": 2, "manual:b": 2 }, crossplayConfirmedIds: ["manual:a", "manual:b"] }, []);
  assert.deepEqual(confirmed.eligible.map((game) => game.id), ["manual:a", "manual:b"]);
  const pick = drawGroupResult(confirmed, () => 0.75);
  assert.equal(pick?.game.id, "manual:b");
  assert.equal(pick?.trace.mode, "equal");
  assert.equal(pick?.trace.candidates[1].odds, 0.5);
});

test("public veto removes only selected identity, readiness and participant changes affect group", () => {
  const evidence = { capacity: { "manual:a": 2, "manual:b": 2 }, crossplayConfirmedIds: ["manual:a", "manual:b"] };
  const afterVeto = deriveGroupPool(catalog, participants, evidence, ["manual:a"]);
  assert.deepEqual(afterVeto.eligible.map((game) => game.id), ["manual:b"]);
  assert.equal(afterVeto.vetoExcludedCount, 1);
  assert.equal(drawGroupResult(deriveGroupPool(catalog, [{ ...participants[0], ready: false }, participants[1]], evidence, [])), null);
  assert.equal(drawGroupResult(deriveGroupPool(catalog, participants.slice(0, 1), evidence, [])), null);
  assert.equal(drawGroupResult(deriveGroupPool(catalog, participants, evidence, ["manual:a", "manual:b"])), null);
});

test("group canonical aliases intersect once, explicit unknown capacity stays unknown and resets are local", () => {
  const linked = { "manual:a": { linkedTo: "manual:b" }, "manual:b": { players: 2 } };
  const people: GroupParticipant[] = [
    { id: "a", name: "A", platform: "windows", ready: true, confirmedGameIds: ["manual:a"] },
    { id: "b", name: "B", platform: "windows", ready: true, confirmedGameIds: ["manual:b"] },
  ];
  const group = deriveGroupPool(catalog, people, { capacity: {}, crossplayConfirmedIds: [] }, [], linked);
  assert.deepEqual(group.eligible.map((game) => game.id), ["manual:b"]);
  const unknown = deriveGroupPool(catalog, people, { capacity: { "manual:b": null }, crossplayConfirmedIds: [] }, [], linked);
  assert.equal(unknown.eligible.length, 0);
});
