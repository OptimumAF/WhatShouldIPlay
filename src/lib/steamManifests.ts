import type { GameEntry } from "../types";
import { portableSteamImportSchema } from "./appSchemas";
import { deduplicateSteamGames, type ParsedSteamImport } from "./steamFileImport";

const filename = /^appmanifest_([1-9]\d{0,9})\.acf$/i;
const maxEntries = 10_000;
const maxBytes = 512 * 1024;
const portableName = portableSteamImportSchema.shape.steamImportGames.unwrap().element.shape.name;

// Only read the two top-level fields. Nested depot keys and local paths must
// never enter a game record, error message, backup or sync payload.
export function parseSteamManifest(name: string, text: string): GameEntry | null {
  const id = filename.exec(name)?.[1];
  if (!id || Number(id) > 0xffff_ffff || text.length > maxBytes) return null;
  const token = /\s*(?:"((?:[^"\\]|\\.)*)"|([{}])|(\/\/[^\r\n]*))/gy;
  let depth = 0;
  let key: string | undefined;
  let title: string | undefined;
  let appId: string | undefined;
  let opened = false;
  const input = text.trim();
  while (token.lastIndex < input.length) {
    const match = token.exec(input);
    if (!match) return null;
    if (match[3]) continue;
    if (match[2] === "{") {
      if (!key || depth >= 32 || (!depth && (opened || key !== "appstate"))) return null;
      depth++;
      opened = true;
      key = undefined;
    } else if (match[2] === "}") {
      if (key !== undefined || !depth) return null;
      depth--;
    } else if (key === undefined) {
      key = match[1].toLowerCase();
    } else {
      if (!depth) return null;
      if (depth === 1 && key === "appid") {
        if (appId !== undefined) return null;
        appId = match[1];
      }
      if (depth === 1 && key === "name") {
        if (title !== undefined) return null;
        title = match[1].replace(/\\(["\\])/g, "$1").trim();
      }
      key = undefined;
    }
  }
  if (depth || key !== undefined || appId !== id || !title || !portableName.safeParse(title).success) return null;
  return { appId: Number(id), name: title, source: "steamImport", manifestOnly: true,
    url: "https://store.steampowered.com/app/" + id + "/" };
}

interface FileHandle {
  name: string;
  kind: "file";
  getFile(): Promise<File>;
}
export interface SteamFolder {
  name: string;
  values(): AsyncIterable<FileHandle | {kind: "directory"}>;
  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandle>;
}
export type PickFolder = (options: { mode: "read" }) => Promise<SteamFolder>;
export class FolderLimitError extends Error {}

// A directory handle enumerates only direct children. A recursive file input
// would ask the browser to walk entire installed games before our code ran.
async function* directFiles(input: File[] | SteamFolder) {
  if (Array.isArray(input)) {
    if (input.length > maxEntries) throw new FolderLimitError();
    for (const file of input) yield { name: file.name, getFile: async () => file };
  } else {
    let count = 0;
    for await (const handle of input.values()) {
      if (++count > maxEntries) throw new FolderLimitError();
      yield handle.kind === "file" ? handle : null;
    }
  }
}

export async function scanSteamManifests(input: File[] | SteamFolder, canceled: () => boolean): Promise<ParsedSteamImport | null> {
  const rows: GameEntry[] = [];
  let skipped = 0;
  let bytes = 0;
  for await (const handle of directFiles(input)) {
    if (canceled()) return null;
    if (!handle || !filename.test(handle.name)) {
      if (Array.isArray(input)) skipped++;
      continue;
    }
    try {
      const file = await handle.getFile();
      if (canceled()) return null;
      if (file.name !== handle.name || file.size > maxBytes) { skipped++; continue; }
      bytes += file.size;
      if (bytes > 32 * 1024 * 1024) throw new FolderLimitError();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const game = parseSteamManifest(file.name, text);
      if (game) rows.push(game);
      else skipped++;
    } catch (error) {
      if (error instanceof FolderLimitError) throw error;
      skipped++;
    }
  }
  if (canceled()) return null;
  return { ...deduplicateSteamGames(rows), format: "manifest", explicitEmpty: false, skipped };
}
