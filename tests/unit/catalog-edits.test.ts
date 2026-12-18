import assert from "node:assert/strict";
import test from "node:test";
import { changeCatalogCollection, changeCatalogStatus, removeManualEntries, renameManualEntry, restoreCatalogUndo, sameCatalogEdit, type CatalogEditState } from "../../src/lib/catalogEdits";
import { previewManualTitles } from "../../src/lib/manualImportPreview";

const at = "2026-12-18T20:00:00.000Z";
const receipt = { id: "receipt", gameId: "manual:a", name: "Twin", kind: "chosen" as const, at };
const fixture = (): CatalogEditState => ({
  manualRecords: [
    { id: "manual:a", name: "Twin" }, { id: "manual:b", name: "Twin" }, { id: "manual:unique", name: "Unique" },
  ],
  attributes: {
    "manual:a": { owned: true, genres: ["shooter"] },
    "manual:b": { linkedTo: "manual:a", favorite: true, status: "playing" },
    "steam:42": { linkedTo: "manual:a", installed: true },
    "steam:43": { tags: ["unaffected"] },
  },
  collections: [
    { id: "shelf", name: "Shelf", gameIds: ["manual:a", "manual:b", "steam:42", "manual:unique"] },
    { id: "other", name: "Other", gameIds: ["steam:43"] },
  ],
  playedRecords: [{ id: "manual:a", name: "Twin" }, { id: "manual:unique", name: "Unique" }],
  completedRecords: [{ id: "manual:b", name: "Twin" }, { id: "steam:43", name: "Other" }],
  playedGames: ["Twin", "Unique", "Legacy only"],
  completedGames: [],
  journal: [receipt],
});

test("manual removal cleans exact relationships, preserves unrelated and ambiguous records, and undo restores the snapshot", () => {
  const before = fixture();
  const after = removeManualEntries(before, ["manual:a", "manual:unique", "steam:43"], before.manualRecords);
  assert.deepEqual(after.manualRecords, [{ id: "manual:b", name: "Twin" }]);
  assert.equal(after.attributes["manual:a"], undefined);
  assert.deepEqual(after.attributes["manual:b"], { favorite: true, status: "playing" });
  assert.deepEqual(after.attributes["steam:42"], { installed: true });
  assert.deepEqual(after.attributes["steam:43"], before.attributes["steam:43"]);
  assert.deepEqual(after.collections[0].gameIds, ["manual:b", "steam:42"]);
  assert.equal(after.collections[1], before.collections[1]);
  assert.deepEqual(after.playedRecords, []);
  assert.deepEqual(after.completedRecords, before.completedRecords);
  assert.deepEqual(after.playedGames, ["Twin", "Legacy only"]);
  assert.equal(after.journal, before.journal);
  const subsequent = { id: "later", gameId: "steam:43", kind: "chosen" as const, at };
  assert.deepEqual(restoreCatalogUndo({ ...after, journal: [subsequent, receipt] }, { before, after, manual: true }),
    { ...before, journal: [subsequent, receipt] });
  assert.equal(restoreCatalogUndo({ ...after, attributes: { ...after.attributes, "steam:43": { favorite: true } } },
    { before, after, manual: true }), null);
});

test("linked status is canonical, replaces previous state, clears alias status, and generates one idempotent event", () => {
  const before = fixture();
  const selected = before.manualRecords.slice(0, 2);
  const result = changeCatalogStatus(before, selected, before.manualRecords, "played", at);
  assert.equal(result.legacyRetained, false);
  assert.deepEqual(result.next.playedRecords, [{ id: "manual:unique", name: "Unique" }, { id: "manual:a", name: "Twin" }]);
  assert.deepEqual(result.next.completedRecords, [{ id: "steam:43", name: "Other" }]);
  assert.equal(result.next.attributes["manual:b"].status, undefined);
  assert.equal(result.next.attributes["manual:b"].linkedTo, "manual:a");
  assert.equal(result.next.journal[0].gameId, "manual:a");
  assert.equal(result.next.journal[0].kind, "played");
  assert.equal(result.next.journal.length, 2);
  const repeated = changeCatalogStatus(result.next, selected, before.manualRecords, "played", at).next;
  assert.ok(sameCatalogEdit(result.next, repeated));
  assert.deepEqual(restoreCatalogUndo(result.next, { before, after: result.next, manual: false }), before);
});

test("ambiguous legacy title-wide status survives selecting only one identity", () => {
  const before = fixture();
  // Unlink identical titles so a name-only exclusion remains ambiguous.
  before.attributes["manual:b"] = { favorite: true };
  const result = changeCatalogStatus(before, [before.manualRecords[0]], before.manualRecords, "clear", at);
  assert.equal(result.legacyRetained, true);
  assert.ok(result.next.playedGames.includes("Twin"));
  assert.ok(result.next.completedRecords.some(record => record.id === "manual:b"));
  assert.ok(!result.next.playedRecords.some(record => record.id === "manual:a"));
  const renamed = renameManualEntry(before, "manual:b", "Renamed", before.manualRecords);
  assert.equal(renamed.completedRecords.find(record => record.id === "manual:b")?.name, "Renamed");
  assert.equal(renamed.playedGames[0], "Twin");
  assert.equal(renamed.journal, before.journal);
});

test("1,000 exact collection and status changes, bounded journal restoration, no-op repeat, and no input mutation", () => {
  const before = fixture();
  before.manualRecords = Array.from({ length: 1000 }, (_, index) => ({ id: "manual:" + index, name: "Same title" }));
  before.journal = Array.from({ length: 1000 }, (_, index) => ({ ...receipt, id: "old:" + index }));
  const original = structuredClone(before);
  const ids = before.manualRecords.map(record => record.id);
  const selected = changeCatalogCollection(before, "shelf", ids, false);
  assert.equal(selected.collections[0].gameIds.length, ids.length + 4);
  assert.equal(selected.collections[1], before.collections[1]);
  const marked = changeCatalogStatus(selected, before.manualRecords, before.manualRecords, "completed", at).next;
  assert.equal(marked.completedRecords.length, 1002);
  assert.equal(marked.journal.length, 1000);
  assert.ok(marked.journal.every(event => event.kind === "completed"));
  const repeated = changeCatalogStatus(marked, before.manualRecords, before.manualRecords, "completed", at).next;
  assert.ok(sameCatalogEdit(marked, repeated));
  assert.deepEqual(restoreCatalogUndo(marked, { before: selected, after: marked, manual: false }), selected);
  assert.deepEqual(before, original);
  assert.deepEqual(changeCatalogCollection(selected, "shelf", ids, true).collections, before.collections);
});

test("CSV preview identifies invalid rows and preserves distinct quoted titles; malformed quotes and local paths cannot apply", () => {
  const records = fixture().manualRecords;
  const preview = previewManualTitles('name,notes\r\n"Twin, Deluxe",ok\r\n,missing\r\nTwin,ok', true, records);
  assert.deepEqual(preview.names, ["Twin, Deluxe", "Twin"]);
  assert.deepEqual(preview.issues, [{ kind: "invalid-row", row: 3 }]);
  assert.equal(previewManualTitles('name\n"unterminated', true, records).issues[0].kind, "malformed-csv");
  assert.deepEqual(previewManualTitles("Valid\nD:\\Private\\game", false, records).issues, [{ kind: "invalid-name", row: 2 }]);
  assert.equal(previewManualTitles("Twin\nTwin", false, records).names.length, 2);
});
