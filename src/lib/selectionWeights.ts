export type SelectionMode = "equal" | "weighted" | "adaptive";

export const selectionModeFor = (weighted: boolean, adaptive: boolean): SelectionMode =>
  !weighted ? "equal" : adaptive ? "adaptive" : "weighted";

/** The same sanitized vector supplies both sampling and odds. */
export const calculateEffectiveWeights = (input: readonly number[] | undefined, count: number) => {
  let weights = input?.length === count
    ? input.map((weight) => Number.isFinite(weight) && weight > 0 ? weight : 0)
    : Array<number>(count).fill(0);
  let total = weights.reduce((sum, weight) => sum + weight, 0);
  const fallback = total === 0;
  if (fallback) {
    weights = weights.map(() => 1);
    total = count;
  } else if (!Number.isFinite(total)) {
    const maximum = weights.reduce((max, weight) => Math.max(max, weight), 0);
    weights = weights.map((weight) => weight / maximum);
    total = weights.reduce((sum, weight) => sum + weight, 0);
  }
  return { weights, total, odds: weights.map((weight) => weight / total), fallback };
};

export const drawWeightedIndex = (weights: readonly number[], total: number, unit: number): number => {
  if (weights.length === 0 || total <= 0) return -1;
  let cursor = Math.max(0, Math.min(1 - Number.EPSILON, Number.isFinite(unit) ? unit : 0)) * total;
  let lastPositive = -1;
  for (let index = 0; index < weights.length; index++) {
    const weight = weights[index];
    if (weight <= 0) continue;
    lastPositive = index;
    if (cursor < weight) return index;
    cursor -= weight;
  }
  return lastPositive;
};

// Rank is comparable within a provider. Provider-specific raw scores (viewers,
// players and playtime) are intentionally excluded from the weighting formula.
export const sourceContribution = (sourceWeight: number, rank?: number) => {
  const base = Number.isFinite(sourceWeight) && sourceWeight > 0 ? Math.min(3, sourceWeight) : 0;
  const boost = Number.isFinite(rank) && (rank ?? 0) >= 1
    ? Math.max(0.7, 1.45 - ((rank ?? 1) - 1) / 40)
    : 1;
  return base * boost;
};

export interface DecisionTrace {
  version: 1;
  mode: SelectionMode;
  candidates: { id: string; sources: string[]; weight: number; odds: number }[];
  winnerId: string;
  choiceMethod?: "shortlist";
}

export const createDecisionTrace = (
  mode: SelectionMode,
  entries: readonly { id: string; sources: readonly string[] }[],
  effectiveWeights: readonly number[],
  winnerIndex: number,
): DecisionTrace => {
  const total = effectiveWeights.reduce((sum, weight) => sum + weight, 0);
  return {
    version: 1,
    mode,
    candidates: entries.map((entry, index) => ({
      id: entry.id,
      sources: [...entry.sources],
      weight: effectiveWeights[index],
      odds: effectiveWeights[index] / total,
    })),
    winnerId: entries[winnerIndex].id,
  };
};
