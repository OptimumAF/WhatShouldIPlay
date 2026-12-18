import type { PoolGame } from "./appConfig";
import { calculateEffectiveWeights, drawWeightedIndex } from "./selectionWeights";

export const MAX_SHORTLIST_REFRESHES = 3;

export interface ShortlistChoice {
  game: PoolGame;
  odds: number;
}

// Draw without replacement from the exact same effective vector used by a spin.
// Zero-weight candidates remain unavailable while any positive weight exists.
export const sampleShortlist = (
  pool: readonly PoolGame[],
  weights: readonly number[],
  random: () => number = Math.random,
  limit = 3,
): ShortlistChoice[] => {
  const effective = calculateEffectiveWeights(weights, pool.length);
  const remaining = pool.map((game, index) => ({ game, weight: effective.weights[index], odds: effective.odds[index] }));
  const result: ShortlistChoice[] = [];
  for (let draw = 0; draw < Math.min(3, Math.max(0, limit)); draw++) {
    const total = remaining.reduce((sum, entry) => sum + entry.weight, 0);
    if (total <= 0) break;
    const index = drawWeightedIndex(remaining.map((entry) => entry.weight), total, random());
    const selected = remaining[index];
    if (!selected) break;
    result.push({
      game: {
        ...selected.game, sources: [...selected.game.sources],
        sourceObservations: selected.game.sourceObservations.map((observation) => ({ ...observation })),
      },
      odds: selected.odds,
    });
    const id = selected.game.id;
    for (let index = remaining.length - 1; index >= 0; index--) if (remaining[index].game.id === id) remaining.splice(index, 1);
  }
  return result;
};

export const shortlistSignature = (pool: readonly PoolGame[], weights: readonly number[]) =>
  JSON.stringify(pool.map((game, index) => [game.id, game.name, weights[index], game.sources, game.appId, game.estimatedLength, game.contentType]));
