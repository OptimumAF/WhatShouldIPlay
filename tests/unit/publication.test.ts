import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyPublication } from "../../scripts/verify-publication.mjs";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const revision = "a".repeat(40);
const files = { "index.html": "<main>Installed</main>", "sw.js": "self.skipWaiting()", "data/top-games.json": "{}\n" };
const manifest = JSON.stringify({
  revision, sha256: Object.fromEntries(Object.entries(files).map(([key, body]) => [key, hash(body)])),
});
const base = "https://example.invalid/WhatShouldIPlay";
function reader(changes: Record<string, string> = {}) {
  const published: Record<string, string> = { ...files, "publication.json": manifest, ...changes };
  return async (url: URL) => {
    assert.equal(url.origin, "https://example.invalid");
    assert.equal(url.search, "");
    assert.match(url.pathname, /^\/WhatShouldIPlay\//);
    const body = published[url.pathname.slice("/WhatShouldIPlay/".length)];
    return body ? new Response(body) : new Response("", { status: 404 });
  };
}

test("a subpath publication binds feed, deployed shell, worker and commit to the original build", async () => {
  const result = await verifyPublication(base, revision, hash(manifest), reader());
  assert.equal(result.revision, revision);
  await assert.rejects(verifyPublication(base, "b".repeat(40), hash(manifest), reader()), /revision/);
  for (const path of [...Object.keys(files), "publication.json"]) {
    await assert.rejects(verifyPublication(base, revision, hash(manifest), reader({ [path]: "older copy" })), /Unexpected published bytes/);
  }
});

test("a partial or oversized feed publication cannot pass", async () => {
  for (const [body, message] of [["", /404/], ["a".repeat(1024 * 1024 + 1), /limit/]] as const) {
    await assert.rejects(verifyPublication(base, revision, hash(manifest), reader({ "data/top-games.json": body })), message);
  }
  await assert.rejects(verifyPublication(base, revision, "", reader()), /digest/);
});
