import type { GameStatusRecord } from "./appConfig";
import type { Collection, JournalEvent } from "./appSchemas";
import { eventFor } from "./journal";
import type { ManualGameRecord } from "./manualIdentity";
import { MAX_JOURNAL_EVENTS } from "./portableSnapshot";
import { canonicalIdentity, type SelectionAttributeMap } from "./selection";

export interface CatalogEditState {
  manualRecords: ManualGameRecord[];
  attributes: SelectionAttributeMap;
  collections: Collection[];
  playedRecords: GameStatusRecord[];
  completedRecords: GameStatusRecord[];
  playedGames: string[];
  completedGames: string[];
  journal: JournalEvent[];
}

export interface CatalogUndo {
  before: CatalogEditState;
  after: CatalogEditState;
  manual: boolean;
}

const titleKey = (name: string) => name.trim().toLowerCase();
export const sameCatalogEdit = (a: CatalogEditState, b: CatalogEditState) =>
  JSON.stringify(a) === JSON.stringify(b);

export function removeManualEntries(state: CatalogEditState, requested: readonly string[], catalog: readonly GameStatusRecord[]): CatalogEditState {
  const requestedIds = new Set(requested);
  const removed = state.manualRecords.filter(record => requestedIds.has(record.id));
  if (!removed.length) return state;
  const ids = new Set(removed.map(record => record.id));
  const matching = new Map<string, Set<string>>();
  for (const game of [...catalog, ...state.manualRecords]) {
    const key = titleKey(game.name);
    const matches = matching.get(key) ?? new Set();
    matches.add(game.id);
    matching.set(key, matches);
  }
  // Legacy title-wide exclusions are also used for provider entries. Only
  // remove one when the exact removed record is the single known match and
  // the corresponding ID-based status confirms the relationship.
  const dropLegacy = (names: string[], statuses: GameStatusRecord[]) => {
    const statusIds = new Set(statuses.map(record => record.id));
    const titles = new Set(removed.filter(record => statusIds.has(record.id) &&
      matching.get(titleKey(record.name))?.size === 1).map(record => titleKey(record.name)));
    return names.filter(name => !titles.has(titleKey(name)));
  };
  const attributes = { ...state.attributes };
  for (const [id, value] of Object.entries(attributes)) {
    if (ids.has(id)) delete attributes[id];
    else if (value.linkedTo && ids.has(value.linkedTo)) {
      const next = { ...value };
      delete next.linkedTo;
      attributes[id] = next;
    }
  }
  return {
    ...state,
    manualRecords: state.manualRecords.filter(record => !ids.has(record.id)),
    attributes,
    collections: state.collections.map(collection => collection.gameIds.some(id => ids.has(id))
      ? { ...collection, gameIds: collection.gameIds.filter(id => !ids.has(id)) } : collection),
    playedRecords: state.playedRecords.filter(record => !ids.has(record.id)),
    completedRecords: state.completedRecords.filter(record => !ids.has(record.id)),
    playedGames: dropLegacy(state.playedGames, state.playedRecords),
    completedGames: dropLegacy(state.completedGames, state.completedRecords),
  };
}

export function renameManualEntry(state: CatalogEditState, id: string, name: string, catalog: readonly GameStatusRecord[]): CatalogEditState {
  const record = state.manualRecords.find(item => item.id === id);
  if (!record || record.name === name) return state;
  const title = titleKey(record.name);
  const knownMatches = new Set([...catalog, ...state.manualRecords].filter(item => titleKey(item.name) === title).map(item => item.id));
  const carryLegacy = (statuses: GameStatusRecord[], names: string[]) => {
    if (statuses.some(item => item.id === id)) return statuses.map(item => item.id === id ? { id, name } : item);
    if (knownMatches.size === 1 && names.some(value => titleKey(value) === title)) return [...statuses, { id, name }];
    return statuses;
  };
  const completedRecords = carryLegacy(state.completedRecords, state.completedGames);
  return {
    ...state,
    manualRecords: state.manualRecords.map(item => item.id === id ? { ...item, name } : item),
    playedRecords: carryLegacy(state.playedRecords, state.playedGames)
      .filter(item => item.id !== id || !completedRecords.some(completed => completed.id === id)),
    completedRecords,
  };
}

export function changeCatalogStatus(
  state: CatalogEditState, selected: readonly GameStatusRecord[], catalog: readonly GameStatusRecord[],
  kind: "played" | "completed" | "clear", at: string,
): { next: CatalogEditState; legacyRetained: boolean } {
  const canonical = (id: string) => canonicalIdentity(id, state.attributes);
  const changes = new Map<string, GameStatusRecord>();
  for (const game of selected) {
    const id = canonical(game.id);
    if (!changes.has(id)) changes.set(id, { id, name: game.name });
  }
  if (!changes.size) return { next: state, legacyRetained: false };
  const selectedIds = new Set(changes.keys());
  const titles = new Map<string, Set<string>>();
  for (const game of [...catalog, ...selected]) {
    const key = titleKey(game.name);
    const members = titles.get(key) ?? new Set();
    members.add(canonical(game.id));
    titles.set(key, members);
  }
  let legacyRetained = false;
  const clearLegacy = (names: string[]) => names.filter(name => {
    const members = titles.get(titleKey(name));
    if (!members || ![...members].some(id => selectedIds.has(id))) return true;
    if ([...members].every(id => selectedIds.has(id))) return false;
    legacyRetained = true;
    return true;
  });
  const priorPlayed = new Set(state.playedRecords.map(record => canonical(record.id)));
  const priorCompleted = new Set(state.completedRecords.map(record => canonical(record.id)));
  const legacyIds = (names: string[]) => new Set(names.flatMap(name => [...(titles.get(titleKey(name)) ?? [])]));
  const legacyPlayed = legacyIds(state.playedGames);
  const legacyCompleted = legacyIds(state.completedGames);
  const events: JournalEvent[] = [];
  const playedRecords = state.playedRecords.filter(record => !selectedIds.has(canonical(record.id)));
  const completedRecords = state.completedRecords.filter(record => !selectedIds.has(canonical(record.id)));
  const attributes = { ...state.attributes };
  if (kind !== "clear") {
    for (const [id, value] of Object.entries(attributes)) {
      if (!value.status || !selectedIds.has(canonical(id))) continue;
      const next = { ...value };
      delete next.status;
      attributes[id] = next;
    }
    for (const game of [...changes.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      const previous = priorCompleted.has(game.id) ? "completed" : priorPlayed.has(game.id) ? "played" :
        legacyCompleted.has(game.id) ? "completed" : legacyPlayed.has(game.id) ? "played" : "clear";
      (kind === "played" ? playedRecords : completedRecords).push(game);
      if (previous !== kind) events.push(eventFor(game, kind, at));
    }
  }
  const playedGames = clearLegacy(state.playedGames);
  const completedGames = clearLegacy(state.completedGames);
  return {
    legacyRetained,
    next: { ...state, attributes, playedRecords, completedRecords, playedGames, completedGames,
      journal: events.length ? [...events.reverse(), ...state.journal].slice(0, MAX_JOURNAL_EVENTS) : state.journal },
  };
}

export function changeCatalogCollection(state: CatalogEditState, id: string, gameIds: readonly string[], remove: boolean): CatalogEditState {
  const selected = new Set(gameIds);
  return {
    ...state,
    collections: state.collections.map(collection => collection.id !== id ? collection : {
      ...collection,
      gameIds: remove ? collection.gameIds.filter(gameId => !selected.has(gameId)) :
        [...new Set([...collection.gameIds, ...selected])],
    }),
  };
}

// Undo a single accepted change. A newer library mutation invalidates it,
// while unrelated receipt/journal events are retained.
export function restoreCatalogUndo(current: CatalogEditState, undo: CatalogUndo): CatalogEditState | null {
  if (!sameCatalogEdit({ ...current, journal: undo.after.journal }, undo.after)) return null;
  const before = new Set(undo.before.journal.map(event => event.id));
  const after = new Set(undo.after.journal.map(event => event.id));
  const journal = current.journal.filter(event => !after.has(event.id) || before.has(event.id));
  const retained = new Set(journal.map(event => event.id));
  for (const event of undo.before.journal) {
    if (!after.has(event.id) && !retained.has(event.id)) journal.push(event);
  }
  return { ...undo.before, journal: journal.slice(0, MAX_JOURNAL_EVENTS) };
}
