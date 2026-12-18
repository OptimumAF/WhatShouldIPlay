import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseManualCsv, parsePortableBackup, serializePortableSnapshot } from "../../src/lib/portableSnapshot";
import { sanitizeAccountProfiles } from "../../src/lib/appConfig";
import { profileDisplayName } from "../../src/lib/profileLabels";

const fixture = (name: string) => parsePortableBackup(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));

test("shared web fixture and actual native export retain portable identities, categories, shelves and profile references", () => {
  const web = fixture("portable-parity-v2.json");
  const native = fixture("portable-native-v2.json");
  for (const value of [web, native]) {
    assert.equal(value.profiles?.activeProfileId, "");
    assert.deepEqual(value.manualRecords?.map(record => record.id), ["manual:parity-alpha", "manual:parity-beta", "manual:parity-gamma"]);
    assert.equal(value.manualRecords?.[0].name, value.manualRecords?.[1].name);
    assert.deepEqual(value.settings?.filters?.genres, ["shooter", "rpg"]);
    assert.deepEqual(value.settings?.filters?.playModes, ["single-player", "online-coop"]);
    assert.equal(value.settings?.filters?.collectionId, "shelf-parity");
    assert.equal(value.settings?.sourceWeights?.manual, 1.7);
    assert.deepEqual(value.profiles?.items.map(profile => profile.id), ["profile-parity-alpha", "profile-parity-beta"]);
    assert.equal(value.profiles?.items[0].name, value.profiles?.items[1].name);
    assert.deepEqual(value.profiles?.items.map(profile => profile.settings.filters?.genres), [["shooter"], ["rpg"]]);
    assert.deepEqual(value.profiles?.items.map(profile => profile.settings.filters?.playModes), [["single-player"], ["online-coop"]]);
    assert.deepEqual(value.exclusions?.playedRecords.map(record => record.id), ["manual:parity-alpha"]);
    assert.deepEqual(value.exclusions?.completedRecords.map(record => record.id), ["manual:parity-beta"]);
    assert.deepEqual(value.collections?.[0].gameIds, ["manual:parity-alpha", "manual:parity-beta", "manual:parity-gamma", "manual:orphaned"]);
    assert.equal(value.attributes?.["manual:parity-gamma"].linkedTo, "steam:424242");
    assert.deepEqual(value.attributes?.["manual:parity-alpha"].genres, ["shooter"]);
    assert.equal(value.attributes?.["manual:parity-alpha"].cover, "https://example.test/alpha.png");
    assert.equal(value.steamImport?.steamImportGames[0].appId, 424242);
    assert.deepEqual(value.journal?.map(event => event.gameId), ["manual:parity-alpha", "manual:parity-beta"]);
    assert.doesNotMatch(JSON.stringify(value), /synthetic-(?:gist|steam)-canary|synthetic-local-path-canary|protected-(?:local|profile)-path/);
  }
  assert.equal(native.steamImport?.steamId, undefined);
  assert.equal(native.exclusions?.excludePlayed, undefined);
  assert.equal(native.exclusions?.excludeCompleted, undefined);
  assert.deepEqual(native.manualRecords, web.manualRecords);
  assert.deepEqual(native.spinHistory, web.spinHistory);
  assert.deepEqual(native.collections, web.collections);
  assert.deepEqual(native.attributes, web.attributes);
  assert.deepEqual(native.journal, web.journal);
  assert.deepEqual(serializePortableSnapshot(native), native);
  const profiles = sanitizeAccountProfiles(native.profiles!.items as Parameters<typeof sanitizeAccountProfiles>[0]);
  assert.equal(profiles.length, 2);
  assert.equal(profileDisplayName(profiles[0], profiles), "Evening · profile-parity-alpha");
  assert.equal(profileDisplayName(profiles[1], profiles), "Evening · profile-parity-beta");
});

test("legacy web and native migration share stable UTF-8 manual IDs and preserve ambiguity", () => {
  const value = fixture("portable-parity-legacy-v1.json");
  const expected = ["manual:legacy-9f8e1bfb612a2393-0", "manual:legacy-9f8e1bfb612a2393-1", "manual:legacy-ee8ba5702364221b-2"];
  assert.deepEqual(value.manualRecords?.map(record => record.id), expected);
  assert.equal(value.manualRecords?.[2].name, "Écho");
  assert.equal(value.spinHistory?.[0].id, expected[2]);
  assert.equal(value.spinHistory?.[1].id, undefined);
  assert.deepEqual(value.exclusions?.playedRecords.map(record => record.id), [expected[2]]);
  assert.deepEqual(value.exclusions?.completedRecords, []);
  assert.equal(value.profiles?.activeProfileId, "");
});

test("invalid known portable fields reject before apply and the shared profile cap is 100", () => {
  const profiles = Array.from({ length: 100 }, (_, index) => ({ id: `profile-${index}`, name: "Evening", updatedAt: "", settings: {} }));
  assert.equal(serializePortableSnapshot({ version: 2, profiles: { items: profiles } }).profiles?.items.length, 100);
  assert.equal(sanitizeAccountProfiles(profiles as Parameters<typeof sanitizeAccountProfiles>[0]).length, 100);
  assert.throws(() => serializePortableSnapshot({ version: 2, profiles: { items: [...profiles, { ...profiles[0], id: "extra" }] } }));
  assert.throws(() => serializePortableSnapshot({ version: 2, profiles: { items: [profiles[0], profiles[0]] } }));
  assert.throws(() => serializePortableSnapshot({ version: 2, settings: { cooldownSpins: 21 } }));
  assert.throws(() => serializePortableSnapshot({ version: 2, settings: { filters: { preferenceTag: "D:\\private" } } }));
  assert.throws(() => serializePortableSnapshot({ version: 2, collections: [{ id: "c", name: "Shelf", gameIds: ["manual:x", "manual:x"] }] }));
  assert.throws(() => serializePortableSnapshot({ version: 2, collections: [{ id: "c", name: "One", gameIds: [] }, { id: "c", name: "Two", gameIds: [] }] }));
  assert.throws(() => serializePortableSnapshot({ version: 2, profiles: { items: [{ ...profiles[0], name: "D:\\private" }] } }));
  assert.throws(() => serializePortableSnapshot({ version: 2, steamImport: { steamImportGames: [{ name: "Steam game", appId: 42 }, { name: "Same ID", appId: 42 }] } }));
  assert.throws(() => parseManualCsv("name\n\"Unclosed"));
  assert.throws(() => parseManualCsv("name\n\"Closed\"trailing"));
  assert.throws(() => parseManualCsv("name\n"));
  assert.throws(() => parseManualCsv("name\nD:\\private"));
});

test("portable export excludes machine-only scan references while retaining portable members and history provenance", () => {
  const value = serializePortableSnapshot({
    version: 2,
    manualGames: ["Manual game"],
    spinHistory: [{ id: "scan:local-only", name: "Scanned game", sources: ["scan"], odds: 1, spunAt: "" }],
    collections: [{ id: "shelf", name: "Shelf", gameIds: ["source:scan:local-only", "manual:missing"] }],
    attributes: { "scan:local-only": { installed: true }, "manual:missing": { linkedTo: "scan:local-only", favorite: true } },
    exclusions: { playedRecords: [{ id: "scan:local-only", name: "Scanned game" }] },
    journal: [{ id: "scan-event", gameId: "source:scan:local-only", kind: "played", at: "" }],
  });
  assert.doesNotMatch(JSON.stringify(value), /(?:source:)?scan:local-only/);
  assert.deepEqual(value.spinHistory?.[0].sources, ["scan"]);
  assert.equal(value.spinHistory?.[0].id, undefined);
  assert.deepEqual(value.collections?.[0].gameIds, ["manual:missing"]);
  assert.equal(value.attributes?.["manual:missing"].favorite, true);
  assert.deepEqual(value.journal, []);
});

test("thousand CSV rows retain distinct identities for equal display titles", () => {
  let index = 0;
  const records = parseManualCsv(`name\n${"Same display title\n".repeat(1000)}`, () => `manual:bulk-${index++}`);
  assert.equal(records.length, 1000);
  assert.equal(new Set(records.map(record => record.id)).size, 1000);
  assert.ok(records.every(record => record.name === "Same display title"));
});
