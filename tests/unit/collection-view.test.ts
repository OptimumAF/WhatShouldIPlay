import assert from "node:assert/strict";
import test from "node:test";
import { buildCollectionRows, COLLECTION_PAGE_SIZE, paginateCollectionRows } from "../../src/lib/collectionView";

test("5,000 catalog titles and orphaned members remain searchable in bounded pages", () => {
  const titles = Array.from({ length: 5000 }, (_, index) => ({ id: `manual:test-${index}`, name: `Synthetic title ${index}` }));
  const catalog = new Map(titles.map((game) => [game.id, game]));
  const orphan = "manual:removed-from-catalog";
  const memberIds = new Set([...titles.map(({ id }) => id), orphan]);
  const started = performance.now();
  const rows = buildCollectionRows(catalog, memberIds, "");
  assert.equal(rows.length, 5001);
  assert.equal(paginateCollectionRows(rows, 0).visible.length, COLLECTION_PAGE_SIZE);
  assert.equal(paginateCollectionRows(rows, 1).visible[0].id, titles[COLLECTION_PAGE_SIZE].id);
  const last = paginateCollectionRows(rows, 99_999);
  assert.equal(last.page, last.pageCount - 1);
  assert.deepEqual(last.visible.at(-1), { id: orphan, name: orphan, available: false });
  const filtered = buildCollectionRows(catalog, memberIds, orphan);
  assert.deepEqual(paginateCollectionRows(filtered, 100).visible, [{ id: orphan, name: orphan, available: false }]);
  assert.equal(memberIds.has(orphan), true);
  assert.equal(memberIds.size, 5001);
  assert.equal(paginateCollectionRows(buildCollectionRows(catalog, memberIds, "no matches"), 100).visible.length, 0);
  console.log(`5,000-title collection derivation and 3 searches: ${(performance.now() - started).toFixed(2)} ms`);
});
