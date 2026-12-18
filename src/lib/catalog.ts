import type { Collection } from "./appSchemas";
import type { PoolGame, GameStatusRecord } from "./appConfig";
import { categoriesOf, matchesCategories, type CategorySelection } from "./categories";
import { canonicalIdentity, safeArtworkUrl, type SelectionAttributeMap } from "./selection";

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
export const filterCatalog = (
  catalog: readonly PoolGame[],
  filters: CatalogViewFilters,
  attributes: SelectionAttributeMap,
  status: CatalogStatus,
) => {
  const playedIds = new Set(status.playedRecords.map((record) => canonicalIdentity(record.id, attributes)));
  const completedIds = new Set(status.completedRecords.map((record) => canonicalIdentity(record.id, attributes)));
  const playedNames = new Set((status.playedGames ?? []).map(normalized));
  const completedNames = new Set((status.completedGames ?? []).map(normalized));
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
    const completed = completedIds.has(canonical) || completedNames.has(normalized(game.name));
    const played = completed || playedIds.has(canonical) || playedNames.has(normalized(game.name));
    const categories = categoriesOf(game, attr);
    const platforms = new Set([...(attr.platforms ?? []), ...(game.platforms ?? [])]);
    if (query && ![game.name, game.id, ...(game.tags ?? []), ...(attr.tags ?? []), ...categories.genres, ...categories.playModes].some((value) => normalized(value).includes(query))) return false;
    if (shelfIds && !shelfIds.has(canonical)) return false;
    if (filters.source !== "all" && !game.sources.includes(filters.source as PoolGame["sources"][number])) return false;
    if (filters.availability === "collection" && !collection) return false;
    if (filters.availability === "discover" && collection) return false;
    if (filters.availability === "owned" && !owned) return false;
    if (filters.availability === "installed" && !installed) return false;
    if (filters.status === "played" && (!played || completed)) return false;
    if (filters.status === "completed" && !completed) return false;
    if (filters.status === "unplayed" && played) return false;
    if (filters.status === "favorite" && !attr.favorite) return false;
    if (filters.status === "playing" && attr.status !== "playing" && attr.status !== "started") return false;
    if (filters.status === "resting" && !(attr.snoozeUntil && Date.parse(attr.snoozeUntil) > now)) return false;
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
