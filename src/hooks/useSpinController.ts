import { calculateEffectiveWeights, createDecisionTrace, selectionModeFor, type DecisionTrace } from "../lib/selectionWeights";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { landOnIndex, pickSpinWithWeights } from "../lib/wheel";

interface PoolEntry<TSource extends string> {
  id?: string;
  name: string;
  sources: TSource[];
  appId?: number;
  url?: string;
}

interface WinnerInfo<TSource extends string> {
  id?: string;
  name: string;
  sources: TSource[];
  odds: number;
  choiceMethod?: "shortlist";
  eligibleCount?: number;
  mode?: "equal" | "weighted" | "adaptive";
  appId?: number;
  url?: string;
}

interface SpinHistoryItem<TSource extends string> extends WinnerInfo<TSource> {
  spunAt: string;
}

interface SpinMotion {
  revolutions: number;
  jitterRatio: number;
}

interface SpinOperation<TSource extends string> {
  readonly entries: ReadonlyArray<PoolEntry<TSource> & { readonly key: string }>;
  readonly effectiveWeights: ReadonlyArray<number>;
  readonly winnerIndex: number;
  readonly trace: DecisionTrace;
  readonly winner: WinnerInfo<TSource>;
  readonly durationMs: number;
}

interface UseSpinControllerInput<TSource extends string> {
  initialHistory: SpinHistoryItem<TSource>[];
  onWinnerResolved?: (winner: string, meta: WinnerInfo<TSource>) => void;
}

export const useSpinController = <TSource extends string>({
  initialHistory,
  onWinnerResolved,
}: UseSpinControllerInput<TSource>) => {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [showWinnerPopup, setShowWinnerPopup] = useState(false);
  const [winnerPulse, setWinnerPulse] = useState(0);
  const [spinHistory, setSpinHistory] = useState<SpinHistoryItem<TSource>[]>(initialHistory);
  const [wheelSnapshot, setWheelSnapshot] = useState<SpinOperation<TSource> | null>(null);
  const spinningRef = useRef(false);
  const rotationRef = useRef(0);
  const pendingOperationRef = useRef<SpinOperation<TSource> | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current === null) return;
    window.clearTimeout(fallbackTimerRef.current);
    fallbackTimerRef.current = null;
  }, []);

  const finalizeSpin = useCallback(() => {
    const operation = pendingOperationRef.current;
    if (!spinningRef.current || !operation) return;
    pendingOperationRef.current = null;
    spinningRef.current = false;
    clearFallbackTimer();
    const finalMeta = operation.winner;
    setSpinning(false);
    setSpinHistory((current) => [
      {
        ...finalMeta,
        spunAt: new Date().toISOString(),
      },
      ...current,
    ].slice(0, 50));
    onWinnerResolved?.(finalMeta.name, finalMeta);
    setWinnerPulse((current) => current + 1);
    setShowWinnerPopup(true);

  }, [clearFallbackTimer, onWinnerResolved]);

  const spin = useCallback((params: {
    activePool: PoolEntry<TSource>[];
    weightedMode: boolean;
    adaptiveRecommendations: boolean;
    adaptivePoolWeights: number[];
    spinMotion: SpinMotion;
    fallbackDurationMs?: number;
    chosenId?: string;
  }) => {
    const { activePool, weightedMode, adaptiveRecommendations, adaptivePoolWeights, spinMotion, fallbackDurationMs } = params;
    if (spinningRef.current || activePool.length === 0) {
      return;
    }
    const mode = selectionModeFor(weightedMode, adaptiveRecommendations);
    const entries = activePool.map((entry) => ({
      ...entry,
      sources: [...entry.sources],
      key: entry.id ?? (entry.appId ? `steam:${entry.appId}` : `source:${entry.sources[0] ?? "manual"}:${entry.name.toLowerCase()}`),
    }));
    const { weights: effectiveWeights, odds } = calculateEffectiveWeights(
      mode === "equal" ? undefined : adaptivePoolWeights, entries.length,
    );
    const explicit = params.chosenId !== undefined;
    const index = explicit ? entries.findIndex(entry => entry.key === params.chosenId) : -1;
    if (explicit && !(effectiveWeights[index] > 0)) return;
    const result = explicit
      ? landOnIndex(entries.length, rotationRef.current, index, { revolutions: 1, jitterRatio: 0 }, () => 0.5)
      : pickSpinWithWeights(entries.length, rotationRef.current, effectiveWeights, spinMotion);
    const selected = entries[result.winnerIndex];
    if (!selected) return;

    const trace = createDecisionTrace(mode, entries.map((entry) => ({ ...entry, id: entry.key })), effectiveWeights, result.winnerIndex);
    if (explicit) trace.choiceMethod = "shortlist";
    const winnerInfo: WinnerInfo<TSource> = {
      choiceMethod: trace.choiceMethod, eligibleCount: entries.length, mode,
      id: selected.key,
      name: selected.name,
      sources: [...selected.sources],
      odds: odds[result.winnerIndex],
      appId: selected.appId,
      url: selected.url,
    };
    const operation: SpinOperation<TSource> = {
      entries,
      trace,
      effectiveWeights,
      winnerIndex: result.winnerIndex,
      winner: winnerInfo,
      durationMs: fallbackDurationMs ?? 6400,
    };
    pendingOperationRef.current = operation;
    spinningRef.current = true;
    rotationRef.current = result.nextRotation;
    setWheelSnapshot(operation);
    setRotation(result.nextRotation);
    setSpinning(true);
    clearFallbackTimer();
    if (operation.durationMs === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Keep the synchronous double-click guard until this task has finished.
      queueMicrotask(finalizeSpin);
      return;
    }
    const fallbackDelay = Math.max(1200, operation.durationMs) + 450;
    fallbackTimerRef.current = window.setTimeout(() => {
      finalizeSpin();
    }, fallbackDelay);
  }, [clearFallbackTimer, finalizeSpin]);

  const onSpinEnd = useCallback(() => {
    finalizeSpin();
  }, [finalizeSpin]);

  useEffect(() => {
    return () => {
      clearFallbackTimer();
    };
  }, [clearFallbackTimer]);

  // A restore, pull or history edit replaces the receipt too. A pending draw
  // owns its immutable operation until it completes, even during a restore.
  const replaceHistory = useCallback<Dispatch<SetStateAction<SpinHistoryItem<TSource>[]>>>((entries) => {
    setSpinHistory(entries);
    setShowWinnerPopup(false);
    if (!spinningRef.current) setWheelSnapshot(null);
  }, []);
  const clearHistory = useCallback(() => replaceHistory([]), [replaceHistory]);
  const winnerMeta = spinning ? null : spinHistory[0] ?? null;
  const winner = winnerMeta?.name ?? "";

  return {
    rotation,
    spinning,
    decisionTrace: wheelSnapshot?.trace,
    wheelIndex: wheelSnapshot?.winnerIndex,
    wheelGames: wheelSnapshot?.entries.map((entry) => entry.name) ?? null,
    wheelSpinDurationMs: wheelSnapshot?.durationMs ?? null,
    winner,
    winnerMeta,
    showWinnerPopup,
    winnerPulse,
    spinHistory,
    setShowWinnerPopup,
    setSpinHistory: replaceHistory,
    spin,
    onSpinEnd,
    clearHistory,
  };
};
