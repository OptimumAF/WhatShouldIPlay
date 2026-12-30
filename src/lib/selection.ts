import {
  defaultFilters, defaultSourceWeights, sourceKeys,
  type AdvancedFilters, type EnabledSources, type GameStatusRecord, type PoolGame,
  type PoolSourceObservation, type SourceToggleKey, type SourceWeights, type SpinHistoryItem,
} from "./appConfig";
import type { GameEntry } from "../types";
import { categoriesOf, evaluateCategories, isReadableTag, type CategoryMetadata, type GenreId, type PlayModeId } from "./categories";
import { gameIdentity } from "./gameIdentity";
import { isSnoozed } from "./journal";
import { observeGameSources } from "./gameObservations";
import { calculateEffectiveWeights, selectionModeFor, sourceContribution } from "./selectionWeights";

export * from "./selectionWeights";

export interface SelectionAttributes {
  owned?: boolean;
  installed?: boolean;
  favorite?: boolean;
  enjoyed?: boolean;
  snoozeUntil?: string;
  sessionMinutes?: number;
  players?: number;
  tags?: string[];
  genres?: GenreId[];
  playModes?: PlayModeId[];
  updatedAt?: string;
  platforms?: ("windows" | "linux" | "mac")[];
  linkedTo?: string;
  cover?: string;
  status?: "started" | "playing" | "abandoned" | "saved";
  reason?: string;
}

export type SelectionAttributeMap = Record<string, SelectionAttributes>;

export const safeArtworkUrl = (value?: string): string | undefined => {
  if (!value) return undefined;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? url.href : undefined; } catch { return undefined; }
};

// Compare Unicode scalar values, matching the Rust UTF-8 string order.
const compareIdentity = (a: string, b: string) => {
  const left = [...a];
  const right = [...b];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const diff = left[i].codePointAt(0)! - right[i].codePointAt(0)!;
    if (diff !== 0) return diff;
  }
  return left.length - right.length;
};

const consistentContentType = (observations: PoolSourceObservation[]): PoolGame["contentType"] => {
  const known = [...new Set(observations.flatMap((observation) => observation.contentType && observation.contentType !== "unknown" ? [observation.contentType] : []))];
  return known.length === 1 ? known[0] : known.length > 1 || observations.some((observation) => observation.contentType === "unknown") ? "unknown" : undefined;
};

export const buildSelectionPool = (
  allEntries: readonly GameEntry[],
  enabledSources: EnabledSources,
  sourceWeights: SourceWeights,
  attributes: SelectionAttributeMap = {},
): PoolGame[] => {
    const byId = new Map<string, Omit<PoolGame, "observations">>();
    const observedImports = new Set<string>();
    const contributions = new Map<string, Map<SourceToggleKey, number>>();

    for (const entry of allEntries) {
      const source = entry.source as SourceToggleKey;
      if (!sourceKeys.includes(source) || !enabledSources[source]) continue;
      const cleaned = entry.name.trim();
      if (!cleaned) continue;
      const key = canonicalIdentity(gameIdentity({ ...entry, name: cleaned }), attributes);
      if (source === "steamImport" && !entry.manifestOnly) observedImports.add(key);
      const computedWeight = sourceContribution(sourceWeights[source], source === "manual" ? undefined : entry.rank);
      const sourceWeightsById = contributions.get(key) ?? new Map<SourceToggleKey, number>();
      sourceWeightsById.set(source, Math.max(sourceWeightsById.get(source) ?? 0, computedWeight));
      contributions.set(key, sourceWeightsById);
      const metadata = entry as GameEntry & CategoryMetadata & Pick<PoolGame, "features" | "contentType" | "artworkUrl">;
      const categories = categoriesOf(metadata);
      const priceUsd = entry.price
        ? entry.price.currency === "USD" ? entry.price.amount : undefined
        : entry.priceUsd;
      const sourceObservation: PoolSourceObservation = {
        source: entry.source,
        fetchedAt: entry.sourceFetchedAt,
        providerId: entry.providerId,
        url: entry.url,
        platforms: entry.platforms,
        tags: entry.tags,
        genres: categories.genres,
        playModes: categories.playModes,
        features: metadata.features,
        contentType: metadata.contentType,
        artworkUrl: safeArtworkUrl(metadata.artworkUrl),
        releaseDate: entry.releaseDate,
        priceUsd,
        price: entry.price,
        isFree: entry.isFree,
        estimatedLength: entry.estimatedLength,
        lengthEstimate: entry.lengthEstimate,
        metadataObservedAt: entry.metadataObservedAt,
      };
      const current = byId.get(key);
      if (current) {
        current.genres = [...new Set([...(current.genres ?? []), ...categories.genres])];
        current.playModes = [...new Set([...(current.playModes ?? []), ...categories.playModes])];
        current.features = [...new Set([...(current.features ?? []), ...(metadata.features ?? [])])];
        current.artworkUrl ||= safeArtworkUrl(metadata.artworkUrl);

        if (!current.sources.includes(entry.source)) {
          current.sources.push(entry.source);
        }
        current.appId ||= entry.appId;
        current.providerId ||= entry.providerId;
        current.url ||= entry.url;
        if (entry.platforms?.length) {
          current.platforms = [...new Set([...(current.platforms ?? []), ...entry.platforms])];
        }
        if (entry.tags?.length) {
          current.tags = [...new Set([...(current.tags ?? []), ...entry.tags])];
        }
        current.releaseDate ||= entry.releaseDate;
        current.price ||= entry.price;
        const incompatibleCurrency = current.sourceObservations.some((observation) =>
          observation.price && observation.price.currency !== "USD") ||
          Boolean(entry.price && entry.price.currency !== "USD");
        const prices = [current.priceUsd, priceUsd].filter((price): price is number => typeof price === "number" && Number.isFinite(price) && price >= 0);
        current.priceUsd = incompatibleCurrency || !prices.length ? undefined : Math.max(...prices);
        if (current.isFree !== false) current.isFree = entry.isFree === false ? false : current.isFree ?? entry.isFree;
        current.estimatedLength ||= entry.estimatedLength;
        current.lengthEstimate ||= entry.lengthEstimate;
        current.metadataObservedAt ||= entry.metadataObservedAt;
        current.sourceObservations.push(sourceObservation);
      } else {
        byId.set(key, {
          id: key,
          name: cleaned,
          sources: [entry.source],
          weight: computedWeight,
          appId: entry.appId,
          providerId: entry.providerId,
          url: entry.url,
          platforms: entry.platforms,
          tags: entry.tags,
        genres: categories.genres,
        playModes: categories.playModes,
        features: metadata.features,
        contentType: metadata.contentType,
        artworkUrl: safeArtworkUrl(metadata.artworkUrl),
          releaseDate: entry.releaseDate,
          priceUsd,
          price: entry.price,
          isFree: entry.isFree,
          estimatedLength: entry.estimatedLength,
          lengthEstimate: entry.lengthEstimate,
          metadataObservedAt: entry.metadataObservedAt,
          sourceObservations: [sourceObservation],
        });
      }
    }

    return [...byId.values()].sort((a, b) => compareIdentity(a.id, b.id)).map((entry) => ({
      ...entry,
      contentType: consistentContentType(entry.sourceObservations),
      weight: [...contributions.get(entry.id)!.values()].reduce((sum, contribution) => sum + contribution, 0),
      observations: observeGameSources(entry.sources, observedImports.has(entry.id)),
    }));
};

export const canonicalIdentity = (id: string, attributes: SelectionAttributeMap) => {
  const visited = new Set<string>();
  let current = id;
  while (attributes[current]?.linkedTo) {
    if (visited.has(current)) return id; // reject malformed legacy cycles
    visited.add(current);
    current = attributes[current].linkedTo!;
  }
  return current;
};

// Explicit links carry authored evidence through a disabled or temporarily
// absent source. Deterministic alias order gives the target's own values precedence.
export const canonicalSelectionAttributes = (attributes: SelectionAttributeMap): SelectionAttributeMap => {
  const resolved: SelectionAttributeMap = {};
  const ids = Object.keys(attributes).sort(compareIdentity);
  const apply = (id: string, target: string) => {
    const patch = Object.fromEntries(Object.entries(attributes[id]).filter(([key, value]) => key !== "linkedTo" && value !== undefined));
    resolved[target] = { ...resolved[target], ...patch };
  };
  for (const id of ids) {
    const target = canonicalIdentity(id, attributes);
    if (target !== id) apply(id, target);
  }
  for (const id of ids) if (canonicalIdentity(id, attributes) === id) apply(id, id);
  return resolved;
};

export const validDateOnly = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
};

type FilterReason = "collection" | "scope" | "party" | "contentType" | "genre" | "playMode" | "availability" | "platform" | "tag" | "length" | "releaseDate" | "price" | "sessionMinutes" | "players";
export type FilterReasonCounts = Record<FilterReason, number>;

export const invalidRangeReason = (filters: AdvancedFilters): FilterReason | undefined => {
  if ((filters.releaseFrom && !validDateOnly(filters.releaseFrom)) || (filters.releaseTo && !validDateOnly(filters.releaseTo)) ||
      (filters.releaseFrom && filters.releaseTo && filters.releaseFrom > filters.releaseTo)) return "releaseDate";
  if (!Number.isFinite(filters.maxPriceUsd) || filters.maxPriceUsd < 0 || filters.maxPriceUsd > 120) return "price";
  if (filters.sessionMinutes !== undefined && (!Number.isSafeInteger(filters.sessionMinutes) || filters.sessionMinutes < 1 || filters.sessionMinutes > 10080)) return "sessionMinutes";
  if (filters.minPlayers !== undefined && (!Number.isSafeInteger(filters.minPlayers) || filters.minPlayers < 1 ||
      filters.minPlayers > 64 || (filters.sessionParty === "solo" && filters.minPlayers > 1) || (filters.sessionParty === "group" && filters.minPlayers < 2))) return "players";
  return undefined;
};

interface SelectionInput {
  pool: readonly PoolGame[];
  catalog?: readonly PoolGame[];
  filters: AdvancedFilters;
  weightedMode: boolean;
  adaptiveRecommendations: boolean;
  playedGames: readonly string[];
  completedGames: readonly string[];
  playedRecords: readonly GameStatusRecord[];
  completedRecords: readonly GameStatusRecord[];
  excludePlayed: boolean;
  excludeCompleted: boolean;
  spinHistory: readonly SpinHistoryItem[];
  cooldownSpins: number;
  journal?: readonly import("./appSchemas").JournalEvent[];
  learningResetAt?: string;
  collections?: readonly import("./appSchemas").Collection[];
  attributes?: SelectionAttributeMap;
  now?: string;
}

export const deriveSelection = ({
  pool, catalog = pool, filters, weightedMode, adaptiveRecommendations, playedGames, completedGames,
  playedRecords, completedRecords, excludePlayed, excludeCompleted, spinHistory, cooldownSpins,
  journal = [], learningResetAt, collections = [], attributes = {}, now = "",
}: SelectionInput) => {
  const selectionMode = selectionModeFor(weightedMode, adaptiveRecommendations);
  const resolveId = (id: string) => canonicalIdentity(id, attributes);
  const catalogById = new Map<string, PoolGame[]>();
  for (const game of catalog) {
    const id = resolveId(game.id);
    const entries = catalogById.get(id);
    if (entries) entries.push(game); else catalogById.set(id, [game]);
  }
  const canonicalAttributes = canonicalSelectionAttributes(attributes);
  const attributed = (game: PoolGame) => canonicalAttributes[game.id] ?? {};
  const members = filters.collectionId
    ? new Set(collections.find(item => item.id === filters.collectionId)?.gameIds.map(resolveId) ?? []) : null;
  const counts: FilterReasonCounts = { collection: 0, scope: 0, party: 0, contentType: 0, genre: 0, playMode: 0, availability: 0, platform: 0, tag: 0, length: 0, releaseDate: 0, price: 0, sessionMinutes: 0, players: 0 };
  let unknownExcludedCount = 0;
  let categoryUnknownExcludedCount = 0;
  const invalidReason = invalidRangeReason(filters);
  const invalidFilterRange = invalidReason !== undefined;
  if (invalidReason) counts[invalidReason] = pool.length;
  const availableTags = [...new Set(pool.flatMap((game) => [...(game.tags ?? []), ...(attributed(game).tags ?? [])]))]
    .filter(isReadableTag).sort((a, b) => a.localeCompare(b));
  const filterTagUnavailable = filters.tag !== "any" && !availableTags.some((tag) => tag.toLowerCase() === filters.tag.toLowerCase());

  // Hard ownership and platform constraints always require supporting evidence.
  // Other missing metadata is accepted only by the explicit include-unknowns option.
  const advancedPool = invalidFilterRange ? [] : pool.filter((game) => {
    const attr = attributed(game);
    const reject = (reason: FilterReason, unknown = false) => {
      counts[reason]++;
      if (unknown) unknownExcludedCount++;
      return false;
    };
    if (members && !members.has(game.id)) return reject("collection");
    const allows = (value: boolean | undefined) => value === true || (value === undefined && filters.includeUnknowns === true);
    const allowsSession = (value: boolean | undefined) => value === true || (value === undefined && filters.includeUnknownSession === true);
    const platforms = [...new Set([...(game.platforms ?? []), ...(attr.platforms ?? [])])];
    const tags = [...new Set([...(game.tags ?? []), ...(attr.tags ?? [])])];
    const observedOwned = catalogById.get(game.id)?.some((candidate) => candidate.observations.ownership.status === "observed") ? true : undefined;
    const owned = attr.owned ?? observedOwned;
    const inCollection = owned === true || attr.installed === true || catalogById.get(game.id)?.some((entry) => entry.sources.includes("manual") || entry.sources.includes("steamImport"));
    if (filters.selectionScope === "collection" && !inCollection) return reject("scope");
    if (filters.selectionScope === "discover" && inCollection) return reject("scope");
    if (filters.availability === "owned" && owned !== true) return reject("availability", owned === undefined);
    if (filters.availability === "installed" && attr.installed !== true) return reject("availability", attr.installed === undefined);
    if (filters.platform !== "any" && !platforms.includes(filters.platform)) return reject("platform", platforms.length === 0);
    if (filters.gamesOnly && game.contentType && game.contentType !== "unknown" && game.contentType !== "game") return reject("contentType");
    const categoryMatch = evaluateCategories(game, filters, attr);
    if (!categoryMatch.genreMatches || !categoryMatch.modeMatches) {
      const unknown = !categoryMatch.genreMatches ? categoryMatch.genreUnknown : categoryMatch.modeUnknown;
      if (unknown) categoryUnknownExcludedCount++;
      return reject(!categoryMatch.genreMatches ? "genre" : "playMode", unknown);
    }
    if (filters.tag !== "any" && !allows(tags.length ? tags.some((tag) => tag.toLowerCase() === filters.tag.toLowerCase()) : undefined))
      return reject("tag", tags.length === 0);
    if (filters.length !== "any") {
      const lengths = game.sourceObservations.map(item => item.lengthEstimate?.value ?? item.estimatedLength).filter(Boolean);
      if (!lengths.length && (game.lengthEstimate?.value ?? game.estimatedLength)) lengths.push(game.lengthEstimate?.value ?? game.estimatedLength);
      if (!allows(lengths.length ? lengths.some(length => length === filters.length) : undefined)) return reject("length", !lengths.length);
    }
    if (filters.releaseFrom || filters.releaseTo) {
      const dates = game.sourceObservations.flatMap(item => item.releaseDate && validDateOnly(item.releaseDate) ? [item.releaseDate] : []);
      if (!dates.length && game.releaseDate && validDateOnly(game.releaseDate)) dates.push(game.releaseDate);
      if (!allows(dates.length ? dates.some(date => (!filters.releaseFrom || date >= filters.releaseFrom) && (!filters.releaseTo || date <= filters.releaseTo)) : undefined))
        return reject("releaseDate", !dates.length);
    }
    if (filters.freeOnly) {
      if (!allows(game.isFree)) return reject("price", game.isFree === undefined);
    } else if (filters.maxPriceUsd !== defaultFilters.maxPriceUsd && game.isFree !== true) {
      const price = game.priceUsd;
      if (!allows(price !== undefined && Number.isFinite(price) && price >= 0 ? price <= filters.maxPriceUsd : undefined))
        return reject("price", price === undefined || !Number.isFinite(price));
    }
    if (filters.sessionMinutes !== undefined && filters.sessionMinutes > 0) {
      if (!allowsSession(attr.sessionMinutes === undefined ? undefined : attr.sessionMinutes <= filters.sessionMinutes))
        return reject("sessionMinutes", attr.sessionMinutes === undefined);
    }
    if (filters.sessionParty === "solo") {
      const mode = evaluateCategories(game, { playModes: ["single-player"], includeUnknownCategories: filters.includeUnknownSession }, attr);
      if (!mode.modeMatches) return reject("party", mode.modeUnknown);
    }
    if (filters.sessionParty === "group") {
      const mode = evaluateCategories(game, { playModes: ["multiplayer"], includeUnknownCategories: true }, attr);
      if (!mode.modeMatches) return reject("party");
    }
    const minimumPlayers = filters.sessionParty === "group" ? Math.max(2, filters.minPlayers ?? 2) : filters.minPlayers;
    if (minimumPlayers !== undefined && minimumPlayers > 0) {
      if (!allowsSession(attr.players === undefined ? undefined : attr.players >= minimumPlayers))
        return reject("players", attr.players === undefined);
    }
    return true;
  });

  const blockedIds = new Set([
    ...(excludePlayed ? playedRecords : []), ...(excludeCompleted ? completedRecords : []),
  ].map((record) => resolveId(record.id)));
  const blockedNames = new Set([
    ...(excludePlayed ? playedGames : []), ...(excludeCompleted ? completedGames : []),
  ].map((name) => name.trim().toLowerCase()));
  let snoozedCount = 0;
  const statusPool = advancedPool.filter((game) => {
    const snoozed = attributed(game).snoozeUntil;
    if (isSnoozed(snoozed, now)) { snoozedCount++; return false; }
    return !blockedIds.has(game.id) && !blockedNames.has(game.name.toLowerCase());
  });
  const cooldownIds = new Set(spinHistory.slice(0, cooldownSpins).flatMap((entry) => entry.id ? [resolveId(entry.id)] : []));
  const cooldownNames = new Set(spinHistory.slice(0, cooldownSpins).flatMap((entry) => entry.id ? [] : [entry.name.trim().toLowerCase()]));
  const activePool = statusPool.filter((game) => !cooldownIds.has(game.id) && !cooldownNames.has(game.name.toLowerCase()));

  const scores = Object.fromEntries(sourceKeys.map((source) => [source, 0])) as SourceWeights;
  const scoredIds = new Map<string, number>();
  const applySignal = (records: readonly GameStatusRecord[], names: readonly string[], score: number) => {
    for (const record of records) {
      const id = resolveId(record.id);
      scoredIds.set(id, Math.max(scoredIds.get(id) ?? 0, score));
    }
    for (const name of names) {
      const matching = catalog.filter((game) => game.name.toLowerCase() === name.trim().toLowerCase());
      // Ambiguous legacy names must not train multiple unrelated identities.
      const ids = [...new Set(matching.map((game) => resolveId(game.id)))];
      if (ids.length === 1) scoredIds.set(ids[0], Math.max(scoredIds.get(ids[0]) ?? 0, score));
    }
  };
  const cutoff = Date.parse(learningResetAt ?? "");
  const recent = Number.isFinite(cutoff)
    ? new Set(journal.filter(event => Date.parse(event.at) > cutoff && (event.kind !== "feedback" || event.enjoyed === true))
        .map(event => event.kind + ":" + resolveId(event.gameId))) : null;
  const learns = (kind: string, id: string) => !recent || recent.has(kind + ":" + resolveId(id));
  applySignal(playedRecords.filter(item => learns("played", item.id)), recent ? [] : playedGames, 1.4);
  applySignal(completedRecords.filter(item => learns("completed", item.id)), recent ? [] : completedGames, 2.2);
  for (const id of Object.keys(canonicalAttributes)) {
    if ((canonicalAttributes[id].enjoyed === true && learns("feedback", id)) ||
        (canonicalAttributes[id].favorite === true && learns("favorite", id))) {
      const canonical = resolveId(id);
      scoredIds.set(canonical, Math.max(scoredIds.get(canonical) ?? 0, 2.2));
    }
  }
  for (const [id, signal] of scoredIds) {
    const sources = new Set((catalogById.get(id) ?? []).flatMap((game) => game.sources));
    for (const source of sources) if (sourceKeys.includes(source as SourceToggleKey)) scores[source as SourceToggleKey] += signal;
  }
  const maxScore = Math.max(0, ...Object.values(scores));
  const multipliers = Object.fromEntries(sourceKeys.map((source) =>
    [source, maxScore > 0 ? 0.78 + scores[source] / maxScore * 0.62 : 1])) as SourceWeights;
  const suggestedSourceWeights = Object.fromEntries(sourceKeys.map((source) =>
    [source, Math.max(0.1, Math.min(3, Math.round(defaultSourceWeights[source] * multipliers[source] * 10) / 10))])) as SourceWeights;
  const candidateWeights = activePool.map((game) => {
    if (selectionMode === "equal") return 1;
    const multiplier = selectionMode === "adaptive"
      ? game.sources.reduce((sum, source) => sum + (multipliers[source as SourceToggleKey] ?? 1), 0) / Math.max(1, game.sources.length)
      : 1;
    const preferred = filters.preferenceTag && filters.preferenceTag !== "any" &&
      [...(game.tags ?? []), ...(attributed(game).tags ?? [])].some((tag) => tag.toLowerCase() === filters.preferenceTag?.toLowerCase());
    return game.weight * multiplier * (preferred ? 1.25 : 1);
  });
  const effective = calculateEffectiveWeights(candidateWeights, activePool.length);
  return {
    selectionMode, behaviorSignalsCount: scoredIds.size, suggestedSourceWeights, availableTags, activePool,
    adaptivePoolWeights: effective.weights,
    basePoolCount: pool.length,
    filterExcludedCount: pool.length - advancedPool.length, unknownExcludedCount, categoryUnknownExcludedCount, filterReasonCounts: counts,
    snoozedCount, statusExcludedCount: advancedPool.length - statusPool.length,
    cooldownExcludedCount: statusPool.length - activePool.length,
    advancedFilterExhausted: advancedPool.length === 0 && pool.length > 0,
    statusExhausted: statusPool.length === 0 && advancedPool.length > 0,
    cooldownSaturated: activePool.length === 0 && statusPool.length > 0,
    invalidFilterRange, filterTagUnavailable,
  };
};
