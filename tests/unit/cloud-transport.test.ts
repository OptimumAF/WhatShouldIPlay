import assert from "node:assert/strict";
import test from "node:test";
import {
  CloudSyncError, guardedUpdateSyncGist, isAcceptedRemoteRevision, makeReviewReference, parseReviewReference,
  MAX_GIST_FILE_BYTES, createSyncGist, prepareSyncUpload, readSyncSnapshot, remoteRevisionReference, snapshotsEqual, updateSyncGist,
} from "../../src/lib/cloudSyncClient";
import type { CloudSyncSnapshot } from "../../src/lib/appSchemas";
import { parsePortableBackup, serializePortableSnapshot } from "../../src/lib/portableSnapshot";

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

test("Gist limits count UTF-8 bytes before creating or updating and preserve larger local backups", async () => {
  const originalFetch = globalThis.fetch;
  const large = {
    version: 2,
    manualRecords: Array.from({ length: 600 }, (_, index) => ({
      id: `manual:${index}`, name: `${index} ${"é".repeat(420)}`,
    })),
  };
  const content = JSON.stringify(serializePortableSnapshot(large), null, 2);
  assert.ok(content.length < MAX_GIST_FILE_BYTES);
  assert.ok(Buffer.byteLength(content) > MAX_GIST_FILE_BYTES);
  assert.equal(parsePortableBackup(content).manualRecords?.length, 600);

  let requests = 0;
  try {
    globalThis.fetch = async () => {
      requests++;
      return new Response(null, { status: 500 });
    };
    const tooLarge = { messageKey: "cloudSnapshotTooLarge" };
    assert.throws(() => prepareSyncUpload(large), tooLarge);
    await assert.rejects(() => createSyncGist({ token: request.token, snapshot: large }), tooLarge);
    await assert.rejects(() => updateSyncGist({ ...request, snapshot: large }), tooLarge);
    await assert.rejects(() => guardedUpdateSyncGist({
      ...request, snapshot: { ...large, version: 2 }, expected: accepted,
      beforeWrite: () => assert.fail("an oversized review must never be marked as sent"),
    }), tooLarge);
    assert.equal(requests, 0);

    const smaller = { ...large, manualRecords: large.manualRecords.slice(0, 500) };
    const reviewed = prepareSyncUpload(serializePortableSnapshot(smaller));
    assert.equal(reviewed.bytes, Buffer.byteLength(reviewed.body));
    const uploads: string[] = [];
    globalThis.fetch = async (_url, init) => {
      const sent = JSON.parse(String(init?.body));
      uploads.push(sent.files["whatshouldiplay-sync.json"].content);
      return new Response(JSON.stringify({ id: request.gistId }));
    };
    await updateSyncGist({ ...request, snapshot: reviewed.snapshot });
    assert.equal(await createSyncGist({ token: request.token, snapshot: reviewed.snapshot }), request.gistId);
    assert.equal(uploads.length, 2);
    assert.ok(uploads.every(content => content === reviewed.body));
  } finally { globalThis.fetch = originalFetch; }
});

test("Gist reads bound both the reported size and the received bytes", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const content = JSON.stringify(valid).padEnd(MAX_GIST_FILE_BYTES);
    const read = (file: { content: string; size?: number }) => {
      globalThis.fetch = async () => makeResponse({ "whatshouldiplay-sync.json": file });
      return readSyncSnapshot(request);
    };
    assert.equal((await read({ content })).snapshot.manualRecords?.[0].name, "Fictional");
    await assert.rejects(() => read({ content: content + " ", size: 1 }), { messageKey: "cloudFileTooLarge" });
    await assert.rejects(() => read({ content: JSON.stringify(valid), size: MAX_GIST_FILE_BYTES + 1 }), { messageKey: "cloudFileTooLarge" });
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
  assert.equal(snapshotsEqual({version:2,attributes:{exportedAt:{owned:true}}}, {version:2,attributes:{exportedAt:{owned:false}}}), false);
  assert.equal(snapshotsEqual({version:2,manualGames:["Same"]}, {version:2,manualGames:["Same"],manualRecords:[{id:"manual:different",name:"Same"}]}), false);
});

const local: CloudSyncSnapshot = { version: 2, manualGames: ["Local edit"] };
const previous: CloudSyncSnapshot = { version: 2, manualGames: ["Previous accepted"] };
const competing: CloudSyncSnapshot = { version: 2, manualGames: ["Other device edit"] };
const accepted = { snapshot: previous, revision: "r0", etag: '"r0"', history: ["r0"] };
const revisionResponse = (snapshot: CloudSyncSnapshot, history: string[]) => new Response(JSON.stringify({
  files: { "whatshouldiplay-sync.json": { content: JSON.stringify(snapshot) } },
  history: history.map((version) => ({ version })),
}), { headers: { etag: `"${history[0]}"` } });

test("revision-bound authorization rejects legacy timestamp, unbound revision and another Gist", () => {
  const reference = remoteRevisionReference(accepted, "synthetic");
  assert.equal(reference, "gist:synthetic:revision:r0");
  assert.equal(isAcceptedRemoteRevision(reference, accepted, "synthetic"), true);
  assert.equal(isAcceptedRemoteRevision(reference, accepted, "different"), false);
  assert.equal(isAcceptedRemoteRevision("revision:r0", accepted, "synthetic"), false);
  assert.equal(isAcceptedRemoteRevision("2026-01-01T00:00:00Z", accepted, "synthetic"), false);
});

test("guarded upload verifies exact outgoing file, predecessor and resulting snapshot", async () => {
  const originalFetch = globalThis.fetch;
  const methods: string[] = [];
  try {
    globalThis.fetch = async (_url, init) => {
      const method = init?.method ?? "GET";
      methods.push(method);
      if (method === "PATCH") {
        assert.equal(new Headers(init?.headers).get("if-match"), '"r0"');
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(Object.keys(body.files), ["whatshouldiplay-sync.json"]);
        assert.deepEqual(JSON.parse(body.files["whatshouldiplay-sync.json"].content).manualGames, local.manualGames);
        return revisionResponse(local, ["r1", "r0"]);
      }
      return methods.length === 1 ? revisionResponse(previous, ["r0"]) : revisionResponse(local, ["r1", "r0"]);
    };
    const result = await guardedUpdateSyncGist({ ...request, expected: accepted, snapshot: local, beforeWrite: () => {} });
    assert.equal(result.kind, "verified");
    if (result.kind === "verified") {
      assert.equal(result.wrote, true);
      assert.equal(result.remote.revision, "r1");
    }
    assert.deepEqual(methods, ["GET", "PATCH", "GET"]);
  } finally { globalThis.fetch = originalFetch; }
});

test("a changed preflight revision or local edit prevents any PATCH", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let writes = 0;
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PATCH") writes++;
      return revisionResponse(competing, ["rOther", "r0"]);
    };
    const result = await guardedUpdateSyncGist({ ...request, snapshot: local, expected: accepted, beforeWrite: () => {} });
    assert.equal(result.kind, "conflict");
    assert.equal(writes, 0);
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PATCH") writes++;
      return revisionResponse(previous, ["r0"]);
    };
    await assert.rejects(() => guardedUpdateSyncGist({
      ...request, snapshot: local, expected: accepted,
      beforeWrite: () => { throw new CloudSyncError("Local changed", "cloudLocalChanged"); },
    }), /Local changed/);
    assert.equal(writes, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("an ignored If-Match race recovers the competing exact file from immutable revision history", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  try {
    globalThis.fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${String(url)}`);
      if (String(url).endsWith("/rOther")) return revisionResponse(competing, ["rOther", "r0"]);
      if (method === "PATCH") return revisionResponse(local, ["rMine", "rOther", "r0"]);
      return calls.length === 1
        ? revisionResponse(previous, ["r0"])
        : revisionResponse(local, ["rMine", "rOther", "r0"]);
    };
    const result = await guardedUpdateSyncGist({ ...request, expected: accepted, snapshot: local, beforeWrite: () => {} });
    assert.equal(result.kind, "conflict");
    if (result.kind === "conflict") {
      assert.equal(result.writeOccurred, true);
      assert.equal(result.head.revision, "rMine");
      assert.deepEqual(result.review.snapshot.manualGames, competing.manualGames);
      const marker = makeReviewReference("synthetic", result.head, result.review);
      assert.deepEqual(parseReviewReference(marker, "synthetic"), { headRevision: "rMine", reviewRevision: "rOther" });
      assert.equal(parseReviewReference(marker, "different"), null);
    }
    assert.equal(calls.filter((call) => call.startsWith("PATCH")).length, 1);
    assert.match(calls.at(-1)!, /GET.*\/gists\/synthetic\/rOther$/);
  } finally { globalThis.fetch = originalFetch; }
});

test("post-upload remote change or failed verification never reports successful synchronization", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let reads = 0;
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PATCH") return revisionResponse(local, ["rMine", "r0"]);
      return ++reads === 1 ? revisionResponse(previous, ["r0"]) : revisionResponse(competing, ["rOther", "rMine", "r0"]);
    };
    const conflict = await guardedUpdateSyncGist({ ...request, expected: accepted, snapshot: local, beforeWrite: () => {} });
    assert.equal(conflict.kind, "conflict");
    if (conflict.kind === "conflict") assert.equal(conflict.review.revision, "rOther");
    reads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/rOther")) return revisionResponse(competing, ["rOther", "r0"]);
      if (init?.method === "PATCH") return revisionResponse(local, ["rMine", "rOther", "r0"]);
      return ++reads === 1 ? revisionResponse(previous, ["r0"]) : revisionResponse(previous, ["rLater", "rMine", "rOther", "r0"]);
    };
    const doubleRace = await guardedUpdateSyncGist({ ...request, expected: accepted, snapshot: local, beforeWrite: () => {} });
    assert.equal(doubleRace.kind, "conflict");
    if (doubleRace.kind === "conflict") {
      assert.equal(doubleRace.head.revision, "rMine");
      assert.equal(doubleRace.review.revision, "rOther");
    }
    reads = 0;
    let patches = 0;
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PATCH") { patches++; return revisionResponse(local, ["rMine", "r0"]); }
      if (++reads === 1) return revisionResponse(previous, ["r0"]);
      throw new TypeError("offline after upload");
    };
    await assert.rejects(() => guardedUpdateSyncGist({ ...request, expected: accepted, snapshot: local, beforeWrite: () => {} }),
      (error: CloudSyncError) => error.messageKey === "cloudWriteUnverified");
    assert.equal(patches, 1);
  } finally { globalThis.fetch = originalFetch; }
});
