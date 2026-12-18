import { calculateEffectiveWeights, drawWeightedIndex } from "./selectionWeights";

export const COLOR_PALETTE = [
  "#f25f5c",
  "#247ba0",
  "#70c1b3",
  "#ffe066",
  "#ff9f1c",
  "#2ec4b6",
  "#e76f51",
  "#118ab2",
  "#8ac926",
  "#ef476f",
];

export const normalizeGames = (games: string[]) => {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const game of games) {
    const cleaned = game.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(cleaned);
  }
  return normalized;
};

export const pickSpin = (count: number, currentRotation: number) => {
  return pickSpinWithWeights(count, currentRotation);
};

interface SpinMotionOptions {
  revolutions?: number;
  jitterRatio?: number;
}

export const pickSpinWithWeights = (
  count: number,
  currentRotation: number,
  weights?: number[],
  motion?: SpinMotionOptions,
  random: () => number = Math.random,
) => {
  if (count <= 0) {
    return {
      nextRotation: currentRotation,
      winnerIndex: -1,
    };
  }

  const effective = calculateEffectiveWeights(weights, count);
  const winnerIndex = drawWeightedIndex(effective.weights, effective.total, random());
  return landOnIndex(count, currentRotation, winnerIndex, motion, random);
};

export const landOnIndex = (count: number, currentRotation: number, winnerIndex: number,
  motion?: SpinMotionOptions, random: () => number = Math.random) => {
  if (!Number.isInteger(winnerIndex) || winnerIndex < 0 || winnerIndex >= count) {
    return { nextRotation: currentRotation, winnerIndex: -1 };
  }
  const segment = 360 / count;
  const revolutions =
    typeof motion?.revolutions === "number" && Number.isFinite(motion.revolutions)
      ? Math.max(0.5, Math.min(16, motion.revolutions))
      : 8;
  const jitterRatio =
    typeof motion?.jitterRatio === "number" && Number.isFinite(motion.jitterRatio)
      ? Math.max(0, Math.min(0.49, motion.jitterRatio))
      : 0.3;
  const winnerCenter = winnerIndex * segment + segment / 2;
  const jitter = (random() * 2 - 1) * segment * jitterRatio;
  const normalizeAngle = (angle: number) => ((angle % 360) + 360) % 360;
  const targetOrientation = normalizeAngle(-winnerCenter + jitter);
  const forwardOffset = normalizeAngle(targetOrientation - normalizeAngle(currentRotation));
  const wholeTurns = Math.max(1, Math.round(revolutions));
  const nextRotation = currentRotation + 360 * wholeTurns + forwardOffset;

  return {
    nextRotation,
    winnerIndex,
  };
};
