import { z } from "zod";
import type { GameEntry } from "../types";
import { portableSteamImportSchema } from "./appSchemas";
import { MAX_BACKUP_BYTES, parseCsvRows } from "./portableSnapshot";

export type SteamImportFailure = "oversize" | "invalid" | "missingGames" | "missingNames" | "privateOrHidden" | "authentication" | "rateLimit" | "network";
export class SteamFileImportError extends Error {
  readonly code: SteamImportFailure;
  constructor(code: SteamImportFailure) { super(code); this.code = code; }
}
export const classifySteamImportFailure = (status?: number): SteamImportFailure =>
  status === 401 || status === 403 ? "authentication" : status === 429 ? "rateLimit" : status === 404 ? "missingGames" : status === undefined || status >= 500 ? "network" : "invalid";

// The workspace uses the portable contract when saving accepted observations.
const portableGame = portableSteamImportSchema.shape.steamImportGames.unwrap().element;
const wholeNumber = z.number().int().nonnegative();
const minutes = wholeNumber.optional();
const rowSchema = z.object({
  appid: z.number().int().positive().max(0xffffffff),
  name: z.string().trim().max(500).pipe(portableGame.shape.name),
  playtime_forever: minutes,
});

export interface ParsedSteamImport {
  games: GameEntry[];
  duplicateRows: number;
  explicitEmpty: boolean;
  format: "ownedGames" | "portable" | "csv" | "manifest";
  skipped?: number;
}

const gameFromRow = (row: z.infer<typeof rowSchema>): GameEntry => {
  return {
    name: row.name,
    source: "steamImport",
    appId: row.appid,
    score: row.playtime_forever,
    url: `https://store.steampowered.com/app/${row.appid}/`,
  };
};

export const deduplicateSteamGames = (rows: GameEntry[]) => {
  const byId = new Map<number, GameEntry>();
  for (const game of rows) {
    const id = game.appId;
    if (id === undefined || !Number.isInteger(id) || id <= 0 || id > 0xffffffff || !minutes.safeParse(game.score).success)
      throw new SteamFileImportError("invalid");
    const existing = byId.get(id);
    if (!existing || (game.score ?? -1) > (existing.score ?? -1)) byId.set(id, game);
  }
  return { games: [...byId.values()].sort((a, b) => a.appId! - b.appId!), duplicateRows: rows.length - byId.size };
};

const readOwnedRows = (rows: unknown[]): GameEntry[] => rows.map((row) => {
  if (row && typeof row === "object" && !Array.isArray(row) && !Object.hasOwn(row, "name")) throw new SteamFileImportError("missingNames");
  const parsed = rowSchema.safeParse(row);
  if (!parsed.success) throw new SteamFileImportError("invalid");
  return gameFromRow(parsed.data);
});

const decimal = (field: string) => {
  const value = field.trim();
  if (!/^\d+$/.test(value)) throw new SteamFileImportError("invalid");
  return Number(value);
};

const readCsv = (text: string): ParsedSteamImport => {
  let rows: string[][];
  try { rows = parseCsvRows(text); }
  catch { throw new SteamFileImportError("invalid"); }
  const columns = rows.shift()?.map((value) => value.replace(/^\uFEFF/, "").trim().toLowerCase()) ?? [];
  const appIdIndex = columns.findIndex((value) => ["appid", "app_id"].includes(value));
  const nameIndex = columns.indexOf("name");
  const playtimeIndex = columns.findIndex((value) => ["playtime_forever", "playtimeminutes", "playtime_minutes"].includes(value));
  if (appIdIndex < 0 || nameIndex < 0) throw new SteamFileImportError("invalid");
  const data = rows.filter((row) => row.some((value) => value.trim())).map((row) => {
    if (row.length !== columns.length) throw new SteamFileImportError("invalid");
    return {
      appid: decimal(row[appIdIndex]),
      name: row[nameIndex],
      playtime_forever: playtimeIndex >= 0 && row[playtimeIndex].trim() ? decimal(row[playtimeIndex]) : undefined,
    };
  });
  return { ...deduplicateSteamGames(readOwnedRows(data)), explicitEmpty: data.length === 0, format: "csv" };
};

export const parseSteamFile = (text: string, filename: string): ParsedSteamImport => {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new SteamFileImportError("oversize");
  if (filename.toLowerCase().endsWith(".csv")) return readCsv(text);
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new SteamFileImportError("invalid"); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SteamFileImportError("invalid");
  const object = raw as Record<string, unknown>;
  if (object.version !== undefined) {
    if (object.version !== 1 && object.version !== 2) throw new SteamFileImportError("invalid");
    if (!object.steamImport || typeof object.steamImport !== "object" || !Object.hasOwn(object.steamImport, "steamImportGames"))
      throw new SteamFileImportError("missingGames");
    const parsed = portableSteamImportSchema.safeParse(object.steamImport);
    if (!parsed.success) throw new SteamFileImportError("invalid");
    const rows = parsed.data.steamImportGames.map((entry) => ({
      ...entry, source: "steamImport" as const, url: entry.appId ? `https://store.steampowered.com/app/${entry.appId}/` : undefined,
    }));
    return { ...deduplicateSteamGames(rows), explicitEmpty: rows.length === 0, format: "portable" };
  }
  if (!object.response || typeof object.response !== "object" || Array.isArray(object.response)) throw new SteamFileImportError("missingGames");
  const response = object.response as Record<string, unknown>;
  if (response.game_count !== undefined && !wholeNumber.safeParse(response.game_count).success)
    throw new SteamFileImportError("invalid");
  if (!Object.hasOwn(response, "games")) {
    if (response.game_count === 0) return { games: [], duplicateRows: 0, explicitEmpty: true, format: "ownedGames" };
    throw new SteamFileImportError("privateOrHidden");
  }
  if (!Array.isArray(response.games) || (response.game_count !== undefined && response.game_count !== response.games.length))
    throw new SteamFileImportError("invalid");
  const games = readOwnedRows(response.games);
  return { ...deduplicateSteamGames(games), explicitEmpty: games.length === 0, format: "ownedGames" };
};

const keyFor = (game: GameEntry) => game.appId ? `steam:${game.appId}` : `legacy:${game.name.trim().toLowerCase()}`;
export const previewSteamImport = (existing: readonly GameEntry[], incoming: ParsedSteamImport) => {
  const old = new Map(existing.map((game) => [keyFor(game), game]));
  const next = new Map(incoming.games.map((game) => [keyFor(game), game]));
  const additions = incoming.games.filter((game) => !old.has(keyFor(game)));
  const matches = incoming.games.filter((game) => old.has(keyFor(game)));
  const removals = existing.filter((game) => !next.has(keyFor(game)));
  const mergeGame = (game: GameEntry): GameEntry => {
    const previous = old.get(keyFor(game));
    const merged = {
      ...previous,
      ...Object.fromEntries(Object.entries(game).filter(([, value]) => value !== undefined)),
      source: "steamImport",
    } as GameEntry;
    // A local rescan neither confers nor erases a prior ownership observation.
    if (!game.manifestOnly || (previous && !previous.manifestOnly)) delete merged.manifestOnly;
    return merged;
  };
  const replacement = incoming.games.map(mergeGame);
  const merged = [...replacement, ...removals];
  return { additions, matches, removals, merged, replacement, duplicateRows: incoming.duplicateRows };
};
