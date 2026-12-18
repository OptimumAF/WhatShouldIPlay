import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import {
  sourceKeys, type AdvancedFilters, type EnabledSources, type GameStatusRecord,
  type SourceWeights, type SpinHistoryItem,
} from "../lib/appConfig";
import type { GameEntry, TopGamesPayload } from "../types";
import { topGameSourceIds } from "../contracts/topGamesContract";
import type { ManualGameRecord } from "../lib/manualIdentity";
import { buildSelectionPool, deriveSelection, type SelectionAttributeMap } from "../lib/selection";
import { nextSnoozeCheck } from "../lib/journal";

interface UseGamePoolDataInput {
  topGames: TopGamesPayload | undefined;
  manualRecords: ManualGameRecord[];
  steamImportGames: GameEntry[];
  enabledSources: EnabledSources;
  sourceWeights: SourceWeights;
  weightedMode: boolean;
  playedGames: string[];
  completedGames: string[];
  playedRecords: GameStatusRecord[];
  completedRecords: GameStatusRecord[];
  spinHistory: SpinHistoryItem[];
  adaptiveRecommendations: boolean;
  filters: AdvancedFilters;
  setFilters?: Dispatch<SetStateAction<AdvancedFilters>>;
  excludePlayed: boolean;
  excludeCompleted: boolean;
  cooldownSpins: number;
  journal?: readonly import("../lib/appSchemas").JournalEvent[];
  learningResetAt?: string;
  collections?: readonly import("../lib/appSchemas").Collection[];
  attributes?: SelectionAttributeMap;
}

const allSources = Object.fromEntries(sourceKeys.map((source) => [source, true])) as EnabledSources;

export const useGamePoolData = ({
  topGames, manualRecords, steamImportGames, enabledSources, sourceWeights, attributes, ...rules
}: UseGamePoolDataInput) => {
  const allEntries = useMemo<GameEntry[]>(() => {
    const entries: GameEntry[] = [];
    if (topGames) {
      topGameSourceIds.forEach((source) => {
        const payload = topGames.sources[source];
        entries.push(...payload.games.map((game) => ({ ...game, sourceFetchedAt: payload.fetchedAt })));
      });
    }
    entries.push(...manualRecords.map((record): GameEntry => ({ id: record.id, name: record.name, source: "manual" })));
    entries.push(...steamImportGames);
    return entries;
  }, [manualRecords, steamImportGames, topGames]);

  const catalog = useMemo(() => buildSelectionPool(allEntries, allSources, sourceWeights), [allEntries, sourceWeights]);
  const basePool = useMemo(() =>
    buildSelectionPool(allEntries, enabledSources, sourceWeights, attributes),
    [allEntries, enabledSources, sourceWeights, attributes]);
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const values = Object.values(attributes ?? {});
    const sync = () => setNow(new Date().toISOString());
    const delay = nextSnoozeCheck(values, Date.now());
    if (delay === undefined) return;
    const timer = window.setTimeout(sync, delay);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [attributes, now]);
  const previewSelection = useCallback((filters: AdvancedFilters) => deriveSelection({ pool: basePool, catalog, attributes, now: new Date().toISOString(), ...rules, filters }), [basePool, catalog, attributes, rules.journal, rules.learningResetAt, rules.collections, rules.adaptiveRecommendations, rules.weightedMode, rules.playedGames, rules.completedGames, rules.playedRecords, rules.completedRecords, rules.spinHistory, rules.excludePlayed, rules.excludeCompleted, rules.cooldownSpins]);
  const selection = useMemo(() => previewSelection(rules.filters), [previewSelection, rules.filters, now]);
  return { ...selection, allEntries, catalog, previewSelection };
};
