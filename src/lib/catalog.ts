import type { Collection } from "./appSchemas";
import type { PoolGame, GameStatusRecord } from "./appConfig";
import { categoriesOf, matchesCategories, type CategorySelection } from "./categories";
import { canonicalIdentity, canonicalSelectionAttributes, safeArtworkUrl, type SelectionAttributeMap } from "./selection";
import { isSnoozed } from "./journal";

export interface CatalogViewFilters extends CategorySelection {
  query: string;
  source: string;
  availability: "all" | "collection" | "discover" | "owned" | "installed";
  status: "all" | "played" | "completed" | "unplayed" | "favorite" | "playing" | "resting";
  shelfId?: string;
  platform: "any" | "windows" | "mac" | "linux";
  missingDetails: boolean;
  gamesOnly: boolean;
  sort: "name" | "name-desc";
}
export const defaultCatalogFilters: CatalogViewFilters = {
  query: "", source: "all", availability: "collection", status: "all", platform: "any", genres: [], playModes: [], includeUnknownCategories: false,
  missingDetails: false, gamesOnly: false, sort: "name",
};
export const CATALOG_PAGE_SIZE = 40;
const normalized = (value: string) => value.normalize("NFKC").trim().toLowerCase();

export interface CatalogStatus {
  playedRecords: readonly GameStatusRecord[];
  completedRecords: readonly GameStatusRecord[];
  playedGames?: readonly string[];
  completedGames?: readonly string[];
  collections?: readonly Collection[];
  now?: number;
}
export function catalogStatusIndex(attributes: SelectionAttributeMap, status: CatalogStatus) {
  return {
    playedIds: new Set(status.playedRecords.map(record => canonicalIdentity(record.id, attributes))),
    completedIds: new Set(status.completedRecords.map(record => canonicalIdentity(record.id, attributes))),
    playedNames: new Set((status.playedGames ?? []).map(normalized)),
    completedNames: new Set((status.completedGames ?? []).map(normalized)),
    canonicalAttributes: canonicalSelectionAttributes(attributes),
  };
}

export function catalogGameStatus(
  game: Pick<PoolGame, "name">, canonicalId: string, index: ReturnType<typeof catalogStatusIndex>, now: number,
) {
  const attr = index.canonicalAttributes[canonicalId] ?? {};
  const completed = index.completedIds.has(canonicalId) || index.completedNames.has(normalized(game.name));
  const played = completed || index.playedIds.has(canonicalId) || index.playedNames.has(normalized(game.name));
  // The recorded outcome takes precedence over older session/snooze signals,
  // while those signals remain available for eligibility and journal history.
  const stage: "completed" | "played" | "resting" | "playing" | "saved" | "abandoned" | "unplayed" =
    completed ? "completed" : played ? "played" : isSnoozed(attr.snoozeUntil, now) ? "resting" :
    attr.status === "playing" || attr.status === "started" ? "playing" : attr.status === "saved" ? "saved" :
    attr.status === "abandoned" ? "abandoned" : "unplayed";
  return { stage, played, favorite: attr.favorite === true };
}

export const filterCatalog = (
  catalog: readonly PoolGame[],
  filters: CatalogViewFilters,
  attributes: SelectionAttributeMap,
  status: CatalogStatus,
  statusIndex = catalogStatusIndex(attributes, status),
) => {
  const query = normalized(filters.query);
  const shelf = status.collections?.find((item) => item.id === filters.shelfId);
  const shelfIds = shelf ? new Set(shelf.gameIds.map((id) => canonicalIdentity(id, attributes))) : undefined;
  if (filters.shelfId && !shelf) return [];
  const now = status.now ?? Date.now();
  const entries = catalog.filter((game) => {
    const canonical = canonicalIdentity(game.id, attributes);
    const attr = { ...attributes[game.id], ...attributes[canonical] };
    const owned = attr.owned ?? (game.observations.ownership.status === "observed");
    const installed = attr.installed === true;
    const collection = owned || installed || game.sources.includes("manual") || game.sources.includes("steamImport");
    const gameStatus = catalogGameStatus(game, canonical, statusIndex, now);
    const categories = categoriesOf(game, attr);
    const platforms = new Set([...(attr.platforms ?? []), ...(game.platforms ?? [])]);
    if (query && ![game.name, game.id, ...(game.tags ?? []), ...(attr.tags ?? []), ...categories.genres, ...categories.playModes].some((value) => normalized(value).includes(query))) return false;
    if (shelfIds && !shelfIds.has(canonical)) return false;
    if (filters.source !== "all" && !game.sources.includes(filters.source as PoolGame["sources"][number])) return false;
    if (filters.availability === "collection" && !collection) return false;
    if (filters.availability === "discover" && collection) return false;
    if (filters.availability === "owned" && !owned) return false;
    if (filters.availability === "installed" && !installed) return false;
    if (filters.status === "unplayed" && gameStatus.played) return false;
    if (filters.status === "favorite" && !gameStatus.favorite) return false;
    if (filters.status !== "all" && filters.status !== "unplayed" && filters.status !== "favorite" && filters.status !== gameStatus.stage) return false;
    if (filters.platform !== "any" && !platforms.has(filters.platform)) return false;
    if (filters.gamesOnly && game.contentType && game.contentType !== "unknown" && game.contentType !== "game") return false;
    if (filters.missingDetails && categories.genres.length && categories.playModes.length && platforms.size && safeArtworkUrl(attr.cover ?? game.artworkUrl)) return false;
    return matchesCategories(game, filters, attr);
  });
  return entries.sort((a, b) => {
    const comparison = normalized(a.name).localeCompare(normalized(b.name)) || a.id.localeCompare(b.id);
    return filters.sort === "name-desc" ? -comparison : comparison;
  });
};

export const canLinkIdentity = (catalog: readonly PoolGame[], attributes: SelectionAttributeMap, from: string, to: string): boolean => {
  if (from === to || !catalog.some((game) => game.id === from) || !catalog.some((game) => game.id === to)) return false;
  const seen = new Set([from]);
  let target: string | undefined = to;
  while (target) {
    if (seen.has(target)) return false;
    seen.add(target); target = attributes[target]?.linkedTo;
  }
  return true;
};
