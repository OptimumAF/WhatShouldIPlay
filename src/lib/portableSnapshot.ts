import { compareTimestampsNewestFirst } from "./journal";
import { cloudSyncSnapshotSchema, type CloudSyncSnapshot } from "./appSchemas";
import { attachLegacyManualHistoryIds, sanitizeManualRecords, uniqueManualIdForName, type ManualGameRecord } from "./manualIdentity";

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const MAX_JOURNAL_EVENTS = 1000;

const safeUrl = (value: string | undefined) => {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? value : undefined;
  } catch { return undefined; }
};

const legacyManualId = (name: string): string => {
  // FNV-1a 64-bit over the legacy normalized name produces a stable migration ID.
  // It is only for name-only legacy records; modern/manual IDs remain untouched.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(name)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `manual:legacy-${hash.toString(16).padStart(16, "0")}`;
};

const migrateLegacyManual = (names: readonly string[]): ManualGameRecord[] =>
  names.map((name, index) => ({ id: `${legacyManualId(name)}-${index}`, name: name.trim() }));
const localScanIdentity = (id: string | undefined) => Boolean(id?.startsWith("scan:") || id?.startsWith("source:scan:"));
/** Only the schema's named portable fields may cross a sync or restore boundary. */
export const serializePortableSnapshot = (candidate: unknown): CloudSyncSnapshot => {
  const snapshot = cloudSyncSnapshotSchema.parse(candidate);
  if (!snapshot.manualRecords && snapshot.manualGames) snapshot.manualRecords = migrateLegacyManual(snapshot.manualGames);
  if (snapshot.manualRecords) {
    snapshot.manualRecords = sanitizeManualRecords(snapshot.manualRecords, []);
    snapshot.manualGames = snapshot.manualRecords.map(record => record.name);
    if (snapshot.spinHistory) snapshot.spinHistory = attachLegacyManualHistoryIds(snapshot.spinHistory, snapshot.manualRecords);
    const rawExclusions = candidate && typeof candidate === "object" && "exclusions" in candidate ? candidate.exclusions : undefined;
    if (snapshot.exclusions && rawExclusions && typeof rawExclusions === "object") {
      const records = snapshot.manualRecords;
      const attach = (names: string[]) => names.flatMap((name) => {
        const id = uniqueManualIdForName(records, name); return id ? [{ id, name }] : [];
      });
      if (!Object.hasOwn(rawExclusions, "playedRecords")) snapshot.exclusions.playedRecords = attach(snapshot.exclusions.playedGames);
      if (!Object.hasOwn(rawExclusions, "completedRecords")) snapshot.exclusions.completedRecords = attach(snapshot.exclusions.completedGames);
    }
  }
  if (snapshot.exclusions) {
    snapshot.exclusions.completedRecords = snapshot.exclusions.completedRecords.filter(record => !localScanIdentity(record.id));
    const completed = new Set(snapshot.exclusions.completedRecords.map((entry) => entry.id));
    snapshot.exclusions.playedRecords = snapshot.exclusions.playedRecords.filter((entry) => !completed.has(entry.id) && !localScanIdentity(entry.id));
  }
  if (snapshot.spinHistory) snapshot.spinHistory = snapshot.spinHistory.map((entry) => ({
    ...entry, id: localScanIdentity(entry.id) ? undefined : entry.id, url: safeUrl(entry.url),
  }));
  if (snapshot.steamImport) snapshot.steamImport.steamImportGames =
    snapshot.steamImport.steamImportGames.map((entry) => ({ ...entry, url: safeUrl(entry.url) }));
  if (snapshot.attributes) snapshot.attributes = Object.fromEntries(
    Object.entries(snapshot.attributes).filter(([id]) => !localScanIdentity(id)).map(([id, value]) => [
      id, { ...value, linkedTo: localScanIdentity(value.linkedTo) ? undefined : value.linkedTo },
    ]),
  );
  if (snapshot.collections) snapshot.collections = snapshot.collections.map(collection => ({
    ...collection, gameIds: collection.gameIds.filter(id => !localScanIdentity(id)),
  }));
  if (snapshot.journal) snapshot.journal = snapshot.journal.filter(event => !localScanIdentity(event.gameId)).slice(0, MAX_JOURNAL_EVENTS);
  if (snapshot.profiles && !snapshot.profiles.items.some(profile => profile.id === snapshot.profiles?.activeProfileId)) {
    snapshot.profiles.activeProfileId = "";
  }
  return snapshot;
};

export const parsePortableBackup = (text: string): CloudSyncSnapshot => {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new Error("Backup exceeds the 10 MB limit.");
  const snapshot = serializePortableSnapshot(JSON.parse(text.replace(/^\uFEFF/, "")));
  if (!Object.keys(snapshot).some((key) => key !== "version" && key !== "exportedAt")) {
    throw new Error("The backup contains no supported data.");
  }
  return snapshot;
};

const byId = <T extends { id: string }>(local: T[], incoming: T[]): T[] => {
  const merged = new Map(local.map((entry) => [entry.id, entry]));
  for (const entry of incoming) if (!merged.has(entry.id)) merged.set(entry.id, entry);
  return [...merged.values()];
};
const manual = (snapshot: CloudSyncSnapshot) => snapshot.manualRecords ? sanitizeManualRecords(snapshot.manualRecords, []) : migrateLegacyManual(snapshot.manualGames ?? []);

export const mergePortableBackups = (local: CloudSyncSnapshot, incoming: CloudSyncSnapshot): CloudSyncSnapshot => {
  const manualRecords = byId(manual(local), manual(incoming));
  const history = new Map((local.spinHistory ?? []).map((entry) => [JSON.stringify([entry.id, entry.name, entry.spunAt]), entry]));
  for (const entry of incoming.spinHistory ?? []) {
    const key = JSON.stringify([entry.id, entry.name, entry.spunAt]);
    if (!history.has(key)) history.set(key, entry);
  }
  const steamGames = new Map((local.steamImport?.steamImportGames ?? []).map((entry) => [entry.appId ?? entry.name, entry]));
  const accountConflict = Boolean(local.steamImport?.steamId && incoming.steamImport?.steamId && local.steamImport.steamId !== incoming.steamImport.steamId);
  for (const entry of accountConflict ? [] : incoming.steamImport?.steamImportGames ?? []) {
    const key = entry.appId ?? entry.name;
    const previous = steamGames.get(key);
    if (!previous || (previous.manifestOnly && !entry.manifestOnly)) steamGames.set(key, entry);
  }
  const exclusions = local.exclusions ?? incoming.exclusions;
  const completedRecords = byId(local.exclusions?.completedRecords ?? [], incoming.exclusions?.completedRecords ?? []);
  return serializePortableSnapshot({
    ...incoming, ...local, version: 2,
    manualRecords,
    manualGames: manualRecords.map((entry) => entry.name),
    spinHistory: [...history.values()].sort((a, b) => compareTimestampsNewestFirst(a.spunAt,b.spunAt)).slice(0, 50),
    steamImport: { steamId: local.steamImport?.steamId || incoming.steamImport?.steamId, steamImportGames: [...steamGames.values()] },
    exclusions: exclusions && {
      ...exclusions,
      playedGames: [...new Set([...(local.exclusions?.playedGames ?? []), ...(incoming.exclusions?.playedGames ?? [])])],
      completedGames: [...new Set([...(local.exclusions?.completedGames ?? []), ...(incoming.exclusions?.completedGames ?? [])])],
      playedRecords: byId(local.exclusions?.playedRecords ?? [], incoming.exclusions?.playedRecords ?? []).filter((entry) => !completedRecords.some((completed) => completed.id === entry.id)),
      completedRecords,
    },
    profiles: { activeProfileId: local.profiles?.activeProfileId ?? incoming.profiles?.activeProfileId, items: byId(local.profiles?.items ?? [], incoming.profiles?.items ?? []) },
    attributes: { ...incoming.attributes, ...local.attributes },
    collections: byId(local.collections ?? [], incoming.collections ?? []),
    journal: byId(local.journal ?? [], incoming.journal ?? []).sort((a, b) => compareTimestampsNewestFirst(a.at,b.at)),
  });
};

export const backupSummary = (snapshot: CloudSyncSnapshot) => ({
  games: snapshot.manualRecords?.length ?? snapshot.manualGames?.length ?? 0,
  history: snapshot.spinHistory?.length ?? 0,
  profiles: snapshot.profiles?.items.length ?? 0,
  collections: snapshot.collections?.length ?? 0,
  journal: snapshot.journal?.length ?? 0,
});

export const parseCsvRows = (text: string): string[][] => {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new Error("CSV exceeds the 10 MB limit.");
  const rows: string[][] = [[]];
  let field = "", quoted = false, closed = false;
  const finish = () => { rows[rows.length - 1].push(field); field = ""; closed = false; };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') { field += '"'; index++; }
    else if (char === '"' && quoted) { quoted = false; closed = true; }
    else if (char === '"' && !field && !closed) quoted = true;
    else if (quoted) field += char;
    else if (char === ",") finish();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      finish(); rows.push([]);
    } else {
      if (closed || char === '"') throw new Error("CSV contains an invalid quoted field.");
      field += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quote.");
  finish();
  return rows;
};

export const parseManualCsv = (text: string, makeId: () => string = () => `manual:${crypto.randomUUID()}`): ManualGameRecord[] => {
  const rows = parseCsvRows(text);
  const header = rows.shift()?.map((value) => value.replace(/^\uFEFF/, "").trim().toLowerCase()) ?? [];
  const nameIndex = header.indexOf("name");
  if (nameIndex < 0) throw new Error('CSV requires a "name" column.');
  const records = rows.filter((row) => row.some((value) => value.trim())).map((row) => {
    if (row.length !== header.length || !row[nameIndex].trim()) throw new Error("CSV rows must have a name and match the header.");
    return { id: makeId(), name: row[nameIndex].trim() };
  });
  if (!records.length) throw new Error("CSV has no game rows.");
  return serializePortableSnapshot({ version: 2, manualRecords: records }).manualRecords!;
};
