import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { challengeWinnerIndex, createPublicResult, createSeededChallenge, decodePublicShare, encodePublicShare, publicShareLink, publicShareText } from "../../src/lib/publicShare";

test("public result allowlist drops identity, private source, session and path fields", () => {
  const source = { id: "manual:private", name: "Test Game", appId: 42, url: "file:///private", steamId: "canary-steam", gistToken: "canary-token", odds: 0.25 };
  const result = createPublicResult(source);
  assert.deepEqual(result, { version: 1, kind: "result", game: { name: "Test Game", appId: 42 } });
  const encoded = encodePublicShare(result);
  assert.deepEqual(decodePublicShare(encoded), result);
  assert.equal(publicShareText(result), "Game chosen: Test Game (Steam App ID 42)");
  assert.equal(publicShareLink({ origin: "https://example.test", pathname: "/app/" }, result).startsWith("https://example.test/app/#share="), true);
  assert.notEqual(encoded, publicShareText(result));
});

test("seeded challenge pins ordered pool and generator, including duplicate names", () => {
  const games = [{ name: "One" }, { name: "Two" }, { name: "Two", appId: 123 }];
  const challenge = createSeededChallenge(games, 42);
  assert.equal(challenge.algorithm, "lcg32-v1");
  const winner = challengeWinnerIndex(challenge);
  assert.equal(challengeWinnerIndex(decodePublicShare(encodePublicShare(challenge)) as typeof challenge), winner);
  assert.equal(winner, 0);
  assert.equal(challenge.games.length, 3);
  assert.match(publicShareText(challenge), /lcg32-v1/);
  assert.throws(() => createSeededChallenge([], 42));
  assert.throws(() => createSeededChallenge(games, -1));
});

test("share decoder rejects hostile shapes, bad encodings and oversized content", () => {
  assert.throws(() => createPublicResult({ name: "C:\\private\\file.exe" }));
  assert.throws(() => decodePublicShare("#share=!!"));
  assert.throws(() => decodePublicShare("#share=" + "A".repeat(5001)));
  const hostile = btoa(JSON.stringify({ version: 1, kind: "result", game: { name: "Test", url: "javascript:alert(1)" } })).replace(/=+$/, "");
  assert.throws(() => decodePublicShare("#share=" + hostile));
  assert.equal(decodePublicShare("#other"), null);
});

test("web and desktop agree on public result, seeded picks and rejected shares", () => {
  const examples = JSON.parse(readFileSync("tests/fixtures/public-exchange.json", "utf8"));
  for (const {fragment, winner} of examples) {
    if (!winner) {
      assert.throws(() => decodePublicShare(fragment));
      continue;
    }
    const item = decodePublicShare(fragment);
    assert.ok(item);
    assert.equal(item.kind === "result" ? item.game.name : item.games[challengeWinnerIndex(item)].name, winner);
  }
});
