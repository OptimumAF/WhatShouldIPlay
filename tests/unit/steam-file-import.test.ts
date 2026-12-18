import assert from "node:assert/strict";
import test from "node:test";
import { classifySteamImportFailure, parseSteamFile, previewSteamImport, SteamFileImportError } from "../../src/lib/steamFileImport";

test("owned-games JSON preserves App IDs and playtime, deduplicates by ID not name, strips private fields", () => {
  const parsed = parseSteamFile(JSON.stringify({ response: { game_count: 3, games: [
    { appid: 10, name: "Twin", playtime_forever: 5, steamApiKey: "canary", path: "C:\\private" },
    { appid: 10, name: "Twin", playtime_forever: 15 },
    { appid: 20, name: "Twin", playtime_forever: 0 },
  ] } }), "owned.json");
  assert.equal(parsed.duplicateRows, 1);
  assert.deepEqual(parsed.games.map((game) => [game.appId, game.name, game.score]), [[10, "Twin", 15], [20, "Twin", 0]]);
  assert.equal(JSON.stringify(parsed).includes("canary"), false);
  assert.equal(JSON.stringify(parsed).includes("private"), false);
  assert.equal(parsed.games[0].url, "https://store.steampowered.com/app/10/");
});

test("private, missing, explicit empty, malformed and unknown-version file cases are distinct", () => {
  assert.throws(() => parseSteamFile('{"response":{}}', "owned.json"), (error: SteamFileImportError) => error.code === "privateOrHidden");
  assert.throws(() => parseSteamFile('{"unrelated":true}', "owned.json"), (error: SteamFileImportError) => error.code === "missingGames");
  assert.throws(() => parseSteamFile('{"response":{"game_count":1,"games":[{"appid":7}]}}', "owned.json"), (error: SteamFileImportError) => error.code === "missingNames");
  assert.throws(() => parseSteamFile('{"response":{"game_count":1,"games":[]}}', "owned.json"), (error: SteamFileImportError) => error.code === "invalid");
  assert.throws(() => parseSteamFile('{"version":99,"steamImport":{"steamImportGames":[]}}', "owned.json"), (error: SteamFileImportError) => error.code === "invalid");
  assert.equal(parseSteamFile('{"response":{"game_count":0}}', "owned.json").explicitEmpty, true);
  assert.equal(classifySteamImportFailure(401), "authentication");
  assert.equal(classifySteamImportFailure(403), "authentication");
  assert.equal(classifySteamImportFailure(429), "rateLimit");
  assert.equal(classifySteamImportFailure(undefined), "network");
});

test("CSV and portable exports merge idempotently with previewed removal and preserve established observations", () => {
  const existing = parseSteamFile("appid,name,playtimeMinutes\n1,One,10\n2,Two,20", "owned.csv").games;
  existing[0].platforms = ["windows"];
  const incoming = parseSteamFile(JSON.stringify({ version: 2, steamImport: { steamApiKey: "canary", steamId: "private-id", steamImportGames: [
    { appId: 1, name: "Renamed", score: 50 }, { appId: 3, name: "Three", score: 0 },
  ] }}), "backup.json");
  const preview = previewSteamImport(existing, incoming);
  assert.deepEqual(preview.additions.map((game) => game.appId), [3]);
  assert.deepEqual(preview.removals.map((game) => game.appId), [2]);
  assert.deepEqual(preview.matches.map((game) => game.appId), [1]);
  assert.deepEqual(preview.replacement[0].platforms, ["windows"]);
  assert.equal(preview.replacement[0].name, "Renamed");
  assert.equal(preview.replacement[0].score, 50);
  assert.deepEqual(previewSteamImport(preview.merged, incoming).merged, preview.merged);
  assert.equal(JSON.stringify(incoming).includes("canary"), false);
  assert.equal(JSON.stringify(incoming).includes("private-id"), false);
  assert.throws(() => parseSteamFile("name\nNo App ID", "bad.csv"));
});
