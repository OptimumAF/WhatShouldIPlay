import assert from "node:assert/strict";
import test from "node:test";
import { defaultEnabledSources, defaultSourceWeights, sanitizeSteamImport } from "../../src/lib/appConfig";
import { mergePortableBackups, serializePortableSnapshot } from "../../src/lib/portableSnapshot";
import { buildSelectionPool } from "../../src/lib/selection";
import { parseSteamManifest, scanSteamManifests, type SteamFolder } from "../../src/lib/steamManifests";
import { parseSteamFile, previewSteamImport } from "../../src/lib/steamFileImport";

const text = String.raw`"AppState"
{
  "appid" "101"
  "LastOwner" "private"
  "installdir" "private folder"
  "name" "Estación \"Uno\""
  "UserConfig" { "name" "Nested" "appid" "666" }
}`;
const filename = "appmanifest_101.acf";
const file = (data = text, name = filename) => new File([data], name);

test("Steam manifests require consistent positive IDs and a portable top-level title", () => {
  const row = parseSteamManifest(filename, text);
  assert.deepEqual(row, { appId: 101, name: 'Estación "Uno"', source: "steamImport",
    manifestOnly: true, url: "https://store.steampowered.com/app/101/" });
  for (const bad of [text.slice(0,-1), text + "}", text.replace("101","103"),
    text.replace("Estación","C:\\private"), text.replace("101\"", '101" "appid" "101"'),
    text.replace("name","nickname"), text.replace("AppState","Unknown")]) {
    assert.equal(parseSteamManifest(filename, bad), null);
  }
  for (const id of ["0", "01", "4294967296", "../101"]) {
    assert.equal(parseSteamManifest("appmanifest_" + id + ".acf", text.replace("101", id)), null);
  }
});

test("only direct manifests are opened, cancellation stops reads and malformed or oversized inputs cannot erase games", async () => {
  let reads = 0;
  const folder = {
    name: "steamapps",
    async *values() {
      yield { kind: "directory" };
      yield { kind: "file", name: "loginusers.vdf", getFile: async () => { reads += 50; return file(); } };
      for (let i = 0; i < 3; i++) yield { kind: "file", name: filename, getFile: async () => { reads++; return file(); } };
    },
  } as SteamFolder;
  assert.equal(await scanSteamManifests(folder, () => reads > 0), null);
  assert.equal(reads, 1);
  const scan = await scanSteamManifests(folder, () => false);
  assert.equal(reads, 4);
  assert.equal(scan?.games.length, 1);
  assert.equal(scan?.duplicateRows, 2);
  const empty = await scanSteamManifests([file("bad"), file("x".repeat(524289)), new File([new Uint8Array([255])],filename)], () => false);
  assert.equal(empty?.skipped, 3);
  assert.equal(empty?.explicitEmpty, false);
});

test("local scans survive save and backup without ownership, API and file evidence survives rescanning", async () => {
  const scan = (await scanSteamManifests([file()], () => false))!;
  const saved = sanitizeSteamImport({ steamApiKey: "", steamId: "", steamImportGames: scan.games });
  const restored = parseSteamFile(JSON.stringify({ version: 2, steamImport: saved }), "backup.json");
  const pool = (games: typeof scan.games) => buildSelectionPool(games, { ...defaultEnabledSources, steamImport: true }, defaultSourceWeights);
  assert.equal(pool(restored.games)[0].observations.ownership.status, "unknown");
  assert.equal(JSON.stringify(restored).includes("private"), false);
  const library = parseSteamFile("appid,name,playtimeMinutes\n101,Original,32", "steam.csv");
  const scanBackup = serializePortableSnapshot({ version: 2, steamImport: saved });
  const accountBackup = serializePortableSnapshot({ version: 2, steamImport: { steamImportGames: library.games } });
  for (const result of [mergePortableBackups(scanBackup, accountBackup), mergePortableBackups(accountBackup, scanBackup)]) {
    assert.equal(result.steamImport?.steamImportGames.length, 1);
    assert.equal(result.steamImport?.steamImportGames[0].score, 32);
    assert.ok(!result.steamImport?.steamImportGames[0].manifestOnly);
  }
  const updated = previewSteamImport(restored.games, library).merged;
  const again = previewSteamImport(updated, scan).merged;
  assert.equal(again[0].score, 32);
  assert.equal(pool(again)[0].observations.ownership.status, "observed");
  assert.deepEqual(previewSteamImport(again, scan).merged, again);
});
