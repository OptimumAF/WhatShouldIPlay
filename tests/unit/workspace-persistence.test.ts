import assert from "node:assert/strict";
import test from "node:test";
import { defaultFilters, fallbackSettings } from "../../src/lib/appConfig";
import { parseManualCsv, parsePortableBackup, mergePortableBackups, MAX_BACKUP_BYTES } from "../../src/lib/portableSnapshot";
import { clearWorkspace, commitWorkspace, createWorkspaceReader, loadWorkspace, readWorkspaceValue, scrubLegacyCredentials, WorkspaceConflict } from "../../src/lib/workspacePersistence";
import * as keys from "../../src/lib/storageKeys";

const canary = "synthetic-secret";
const values = () => ({
  [keys.SETTINGS_STORAGE_KEY]: { ...fallbackSettings, filters: defaultFilters },
  [keys.HISTORY_STORAGE_KEY]: [],
  [keys.MANUAL_GAMES_STORAGE_KEY]: ["A"],
  [keys.MANUAL_RECORDS_STORAGE_KEY]: [{ id: "manual:a", name: "A" }],
  [keys.STEAM_IMPORT_STORAGE_KEY]: { steamId: "", steamImportGames: [], steamApiKey: canary },
  [keys.EXCLUSION_STORAGE_KEY]: {},
  [keys.NOTIFICATION_STORAGE_KEY]: {},
  [keys.CLOUD_SYNC_STORAGE_KEY]: { provider: "githubGist", gistId: "", gistToken: canary },
  [keys.ACCOUNT_PROFILES_STORAGE_KEY]: [],
  [keys.ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY]: "",
  [keys.CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY]: [],
  [keys.CLOUD_SYNC_REFERENCE_STORAGE_KEY]: "",
  [keys.THEME_STORAGE_KEY]: "system",
  [keys.ATTRIBUTES_STORAGE_KEY]: { "manual:a": { owned: true, launcherPath: "C:\\secrets\\launcher.exe" } },
  [keys.COLLECTIONS_STORAGE_KEY]: [],
  [keys.JOURNAL_STORAGE_KEY]: [],
});

class MemoryStorage {
  readonly data = new Map<string, string>();
  failKey: string | undefined;
  readonly reads = new Map<string, number>();
  getItem(key: string) { this.reads.set(key, (this.reads.get(key) ?? 0) + 1); return this.data.get(key) ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) {
    if (key === this.failKey) throw new Error("quota");
    this.data.set(key, value);
  }
}

test("portable import rejects future/corrupt/oversize and strips private fields", () => {
  assert.throws(() => parsePortableBackup('{"version":3,"manualGames":[]}'));
  assert.throws(() => parsePortableBackup("{"));
  assert.throws(() => parsePortableBackup('{"version":2,"unsupported":true}'));
  assert.throws(() => parsePortableBackup(" ".repeat(MAX_BACKUP_BYTES + 1)));
  const parsed = parsePortableBackup(JSON.stringify({
    version: 2, manualRecords: [{ id: "manual:a", name: "A", steamApiKey: canary }],
    attributes: { "manual:a": { owned: true, launcherPath: "C:\\secrets\\launcher.exe" } },
    steamImport: { steamId: "", steamImportGames: [{ name: "Local", url: "file:///C:/secrets" }] },
    journal: [{ id: "j", gameId: "manual:a", at: "2026-01-01", kind: "chosen" }],
  }));
  assert.equal(parsed.manualRecords?.[0].id, "manual:a");
  assert.equal(parsed.attributes?.["manual:a"].owned, true);
  assert.equal(parsed.steamImport?.steamImportGames[0].url, undefined);
  assert.equal(JSON.stringify(parsed).includes(canary), false);
  assert.equal(JSON.stringify(parsed).includes("secrets"), false);
});

test("merge keeps local ID conflicts, independent duplicate titles and journal events", () => {
  const local = parsePortableBackup(JSON.stringify({ version: 2, manualRecords: [{ id: "manual:a", name: "Local" }], collections: [{ id: "c", name: "Shelf", gameIds: ["manual:a"] }] }));
  const other = parsePortableBackup(JSON.stringify({ version: 2, manualRecords: [{ id: "manual:a", name: "Remote" }, { id: "manual:b", name: "Local" }], journal: [{ id: "j", gameId: "manual:b", at: "2026-01-01", kind: "started" }] }));
  const merged = mergePortableBackups(local, other);
  assert.deepEqual(merged.manualRecords, [{ id: "manual:a", name: "Local" }, { id: "manual:b", name: "Local" }]);
  assert.deepEqual(merged.collections?.[0].gameIds, ["manual:a"]);
  assert.equal(merged.journal?.[0].kind, "started");
  assert.equal(parsePortableBackup(JSON.stringify(merged)).manualRecords?.length, 2);
});

test("manual CSV supports quotes, commas and CRLF; malformed and blank names reject", () => {
  let sequence = 0;
  assert.deepEqual(parseManualCsv('name,notes\r\n"Game, One","note ""quoted"""\r\nGame Two,other\r\n', () => `manual:${++sequence}`), [
    { id: "manual:1", name: "Game, One" },
    { id: "manual:2", name: "Game Two" },
  ]);
  assert.throws(() => parseManualCsv('name\n"unterminated'));
  assert.throws(() => parseManualCsv("wrong\nname"));
});

test("canonical local commit, recovery, conflict and quota failure preserve prior accepted data", () => {
  const storage = new MemoryStorage();
  storage.setItem(keys.MANUAL_GAMES_STORAGE_KEY, '["Legacy"]');
  assert.deepEqual(readWorkspaceValue(storage, keys.MANUAL_GAMES_STORAGE_KEY, []), ["Legacy"]);
  const first = commitWorkspace(storage, null, "first", values());
  assert.equal(first.includes(canary), false);
  assert.equal(first.includes("launcher.exe"), false);
  assert.throws(() => commitWorkspace(storage, null, "stale", values()), WorkspaceConflict);
  const secondValues = { ...values(), [keys.MANUAL_GAMES_STORAGE_KEY]: ["B"] };
  storage.failKey = keys.WORKSPACE_STORAGE_KEY;
  assert.throws(() => commitWorkspace(storage, first, "second", secondValues), /quota/);
  assert.equal(storage.getItem(keys.WORKSPACE_STORAGE_KEY), first);
  storage.failKey = undefined;
  const second = commitWorkspace(storage, first, "second", secondValues);
  storage.setItem(keys.MANUAL_GAMES_STORAGE_KEY, '["Outdated"]');
  assert.deepEqual(readWorkspaceValue(storage, keys.MANUAL_GAMES_STORAGE_KEY, []), ["B"]);
  storage.setItem(keys.WORKSPACE_STORAGE_KEY, "{broken");
  assert.equal(loadWorkspace(storage).corrupted, true);
  assert.deepEqual(readWorkspaceValue(storage, keys.MANUAL_GAMES_STORAGE_KEY, []), ["A"]);
  assert.throws(() => commitWorkspace(storage, "{broken", "retry", values()), /recovery/);
  assert.notEqual(second, first);
});

test("workspace hydration captures one canonical revision even for several field reads", () => {
  const storage = new MemoryStorage();
  const first = commitWorkspace(storage, null, "first", values());
  storage.reads.clear();
  const read = createWorkspaceReader(storage);
  assert.deepEqual(read(keys.MANUAL_GAMES_STORAGE_KEY, []), ["A"]);
  assert.equal(read(keys.THEME_STORAGE_KEY, "none"), "system");
  assert.equal(storage.reads.get(keys.WORKSPACE_STORAGE_KEY), 1);
  commitWorkspace(storage, first, "second", { ...values(), [keys.MANUAL_GAMES_STORAGE_KEY]: ["B"] });
  assert.deepEqual(read(keys.MANUAL_GAMES_STORAGE_KEY, []), ["A"]);
  assert.throws(() => commitWorkspace(storage, read.startup.raw, "stale-hydration", values()), WorkspaceConflict);
  assert.deepEqual(createWorkspaceReader(storage)(keys.MANUAL_GAMES_STORAGE_KEY, []), ["B"]);
});


test("legacy corruption remains archived during explicit recovery and scoped clear preserves unrelated data", () => {
  const storage = new MemoryStorage();
  storage.setItem(keys.MANUAL_GAMES_STORAGE_KEY, '["Legacy title"]');
  storage.setItem(keys.HISTORY_STORAGE_KEY, "{partially written");
  storage.setItem(keys.STEAM_IMPORT_STORAGE_KEY, JSON.stringify({ steamApiKey: canary, steamId: "42", steamImportGames: [] }));
  storage.setItem("another-app", "keep this value");
  scrubLegacyCredentials(storage);
  assert.equal(JSON.parse(storage.getItem(keys.STEAM_IMPORT_STORAGE_KEY)!).steamApiKey, undefined);
  assert.equal(JSON.parse(storage.getItem(keys.STEAM_IMPORT_STORAGE_KEY)!).steamId, "42");
  const reader = createWorkspaceReader(storage);
  assert.equal(reader.startup.status, "recovery");
  assert.deepEqual(reader(keys.MANUAL_GAMES_STORAGE_KEY, []), ["Legacy title"]);
  const repaired = commitWorkspace(storage, reader.startup.raw, "repair", values(), true);
  const damaged = storage.getItem(keys.WORKSPACE_DAMAGED_KEY)!;
  assert.match(damaged, /partially written/);
  assert.match(damaged, /Legacy title/);
  assert.equal(damaged.includes(canary), false);
  assert.throws(() => clearWorkspace(storage, null), WorkspaceConflict);
  assert.equal(storage.getItem(keys.WORKSPACE_STORAGE_KEY), repaired);
  clearWorkspace(storage, repaired);
  assert.deepEqual([...storage.data.entries()], [["another-app", "keep this value"]]);
});
