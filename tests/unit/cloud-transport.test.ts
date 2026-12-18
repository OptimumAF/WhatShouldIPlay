import assert from "node:assert/strict";
import test from "node:test";
import { readSyncSnapshot, snapshotsEqual, updateSyncGist } from "../../src/lib/cloudSyncClient";

const request = { gistId: "synthetic", token: "canary-auth", noFileError: "No sync file", emptyFileError: "Empty sync file" };
const valid = { version: 2, manualRecords: [{ id: "manual:one", name: "Fictional" }] };
const makeResponse = (files: unknown, status = 200) => new Response(JSON.stringify({ files, history: [{ version: "revision" }] }), { status, headers: { etag: '"expected"' } });

test("sync reads exact expected file, strips unknown fields, rejects truncated and unsupported backups", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => makeResponse({ "not-a-backup.json": { content: JSON.stringify(valid) } });
    await assert.rejects(() => readSyncSnapshot(request), /No sync file/);
    globalThis.fetch = async () => makeResponse({ "whatshouldiplay-sync.json": { truncated: true, content: JSON.stringify(valid) } });
    await assert.rejects(() => readSyncSnapshot(request), /truncated/);
    globalThis.fetch = async () => makeResponse({ "whatshouldiplay-sync.json": { content: '{"version":99,"manualGames":[]}' } });
    await assert.rejects(() => readSyncSnapshot(request), /supported backup/);
    globalThis.fetch = async () => makeResponse({ "whatshouldiplay-sync.json": { content: JSON.stringify(valid) } });
    const result = await readSyncSnapshot(request);
    assert.equal(result.etag, '"expected"');
    assert.equal(result.revision, "revision");
    assert.equal(result.snapshot.manualRecords?.[0].id, "manual:one");
  } finally { globalThis.fetch = originalFetch; }
});

test("conditional transport passes revision and classifies precondition failure", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("if-match"), '"expected"');
      assert.equal(String(init?.body).includes("canary-auth"), false);
      return new Response("ignored server response", { status: 412 });
    };
    await assert.rejects(() => updateSyncGist({ ...request, snapshot: valid, expectedEtag: '"expected"' }), /Remote changed/);
  } finally { globalThis.fetch = originalFetch; }
});

test("snapshot comparison ignores export time and property order, detects edits", () => {
  assert.equal(snapshotsEqual({ version: 2, exportedAt: "a", manualGames: ["One"] }, { manualGames: ["One"], version: 2, exportedAt: "b" }), true);
  assert.equal(snapshotsEqual({ version: 2, manualGames: ["One"] }, { version: 2, manualGames: ["Two"] }), false);
});
