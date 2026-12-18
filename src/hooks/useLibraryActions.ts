import { type Dispatch, type SetStateAction, useCallback } from "react";

interface ModePresetLike<TEnabledSources, TSourceWeights> {
  id: string;
  enabledSources: TEnabledSources;
  sourceWeights: TSourceWeights;
  weightedMode: boolean;
  cooldownSpins: number;
}


type ToastTone = "info" | "success" | "error";

interface UseLibraryActionsInput<TEnabledSources extends { steamImport: boolean }, TSourceWeights> {
  normalizeGames: (entries: string[]) => string[];
  t: (key: string, options?: Record<string, unknown>) => string;
  pushToast: (tone: ToastTone, text: string) => void;
  suggestedSourceWeights: TSourceWeights;
  weightedMode: boolean;
  manualInput: string;
  exclusionInput: string;
  completedGames: string[];
  setActivePreset: Dispatch<SetStateAction<string>>;
  setEnabledSources: Dispatch<SetStateAction<TEnabledSources>>;
  setSourceWeights: Dispatch<SetStateAction<TSourceWeights>>;
  setWeightedMode: Dispatch<SetStateAction<boolean>>;
  setCooldownSpins: Dispatch<SetStateAction<number>>;
  setManualInput: Dispatch<SetStateAction<string>>;
  setManualGames: Dispatch<SetStateAction<string[]>>;
  setPlayedGames: Dispatch<SetStateAction<string[]>>;
  setCompletedGames: Dispatch<SetStateAction<string[]>>;
  setExclusionInput: Dispatch<SetStateAction<string>>;
}

export const useLibraryActions = <TEnabledSources extends { steamImport: boolean }, TSourceWeights>({
  normalizeGames,
  t,
  pushToast,
  suggestedSourceWeights,
  weightedMode,
  manualInput,
  exclusionInput,
  completedGames,
  setActivePreset,
  setEnabledSources,
  setSourceWeights,
  setWeightedMode,
  setCooldownSpins,
  setManualInput,
  setManualGames,
  setPlayedGames,
  setCompletedGames,
  setExclusionInput,
}: UseLibraryActionsInput<TEnabledSources, TSourceWeights>) => {
  const markCustom = useCallback(() => {
    setActivePreset("custom");
  }, [setActivePreset]);

  const applyPreset = useCallback(
    (preset: ModePresetLike<TEnabledSources, TSourceWeights>) => {
      setEnabledSources(preset.enabledSources);
      setSourceWeights(preset.sourceWeights);
      setWeightedMode(preset.weightedMode);
      setCooldownSpins(preset.cooldownSpins);
      setActivePreset(preset.id);
    },
    [setActivePreset, setCooldownSpins, setEnabledSources, setSourceWeights, setWeightedMode],
  );

  const applySuggestedWeights = useCallback(() => {
    setSourceWeights(suggestedSourceWeights);
    if (!weightedMode) {
      setWeightedMode(true);
    }
    markCustom();
    pushToast("success", t("messages.appliedSuggestedWeights"));
  }, [markCustom, pushToast, setSourceWeights, setWeightedMode, suggestedSourceWeights, t, weightedMode]);

  const addManualGames = useCallback(() => {
    const incoming = manualInput.split(/\r?\n|,/g).map((name) => name.trim()).filter(Boolean);
    setManualGames((current) => [...current, ...incoming]);
    setManualInput("");
    markCustom();
  }, [manualInput, markCustom, setManualGames, setManualInput]);

  const clearManualGames = useCallback(() => {
    setManualGames([]);
    markCustom();
  }, [markCustom, setManualGames]);



  const markGamesPlayed = useCallback(
    (names: string[]) => {
      const incoming = normalizeGames(names);
      if (incoming.length === 0) return;
      const completedSet = new Set(completedGames.map((name) => name.toLowerCase()));
      setPlayedGames((current) =>
        normalizeGames([...current, ...incoming]).filter((name) => !completedSet.has(name.toLowerCase())),
      );
    },
    [completedGames, normalizeGames, setPlayedGames],
  );

  const markGamesCompleted = useCallback(
    (names: string[]) => {
      const incoming = normalizeGames(names);
      if (incoming.length === 0) return;
      const incomingSet = new Set(incoming.map((name) => name.toLowerCase()));
      setCompletedGames((current) => normalizeGames([...current, ...incoming]));
      setPlayedGames((current) => current.filter((name) => !incomingSet.has(name.toLowerCase())));
    },
    [normalizeGames, setCompletedGames, setPlayedGames],
  );

  const removePlayedGame = useCallback(
    (name: string) => {
      const key = name.toLowerCase();
      setPlayedGames((current) => current.filter((entry) => entry.toLowerCase() !== key));
    },
    [setPlayedGames],
  );

  const removeCompletedGame = useCallback(
    (name: string) => {
      const key = name.toLowerCase();
      setCompletedGames((current) => current.filter((entry) => entry.toLowerCase() !== key));
    },
    [setCompletedGames],
  );

  const addExclusionFromInput = useCallback(
    (target: "played" | "completed") => {
      const incoming = normalizeGames(exclusionInput.split(/\r?\n|,/g));
      if (incoming.length === 0) return;
      if (target === "played") {
        markGamesPlayed(incoming);
      } else {
        markGamesCompleted(incoming);
      }
      setExclusionInput("");
    },
    [exclusionInput, markGamesCompleted, markGamesPlayed, normalizeGames, setExclusionInput],
  );

  return {
    markCustom,
    applyPreset,
    applySuggestedWeights,
    addManualGames,
    clearManualGames,
    markGamesPlayed,
    markGamesCompleted,
    removePlayedGame,
    removeCompletedGame,
    addExclusionFromInput,
  };
};
