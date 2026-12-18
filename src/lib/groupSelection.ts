import { calculateEffectiveWeights, createDecisionTrace, drawWeightedIndex } from "./selectionWeights";
import { canonicalIdentity, type SelectionAttributeMap } from "./selection";
import type { PoolGame } from "./appConfig";

export type GroupPlatform = "windows" | "mac" | "linux";
export interface GroupParticipant {
  id: string;
  name: string;
  platform: GroupPlatform;
  // Each check is an explicit confirmation of access and playable platform
  // from this participant. A platform change clears these confirmations.
  confirmedGameIds: string[];
  ready: boolean;
}
export interface GroupEvidence {
  capacity: Record<string, number | null | undefined>;
  crossplayConfirmedIds: string[];
}
export const MAX_VETO_ROUNDS = 2;

export const canonicalGroupCatalog = (catalog: readonly PoolGame[], attributes: SelectionAttributeMap = {}): PoolGame[] => {
  const byId = new Map<string, PoolGame>();
  for (const game of catalog) {
    const id = canonicalIdentity(game.id, attributes);
    const current = byId.get(id);
    if (!current) {
      byId.set(id, { ...game, id, sources: [...game.sources] });
      continue;
    }
    const representative = game.id === id ? game : current;
    byId.set(id, { ...representative, id, sources: [...new Set([...current.sources, ...game.sources])] });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
};

export const deriveGroupPool = (
  catalog: readonly PoolGame[],
  participants: readonly GroupParticipant[],
  evidence: GroupEvidence,
  vetoedIds: readonly string[],
  attributes: SelectionAttributeMap = {},
) => {
  const unique = canonicalGroupCatalog(catalog, attributes);
  const confirmed = participants.map((person) => new Set(person.confirmedGameIds.map((id) => canonicalIdentity(id, attributes))));
  const commonAvailability = participants.length >= 2 ? unique.filter((game) => confirmed.every((ids) => ids.has(game.id))) : [];
  const mixedPlatforms = new Set(participants.map((participant) => participant.platform)).size > 1;
  const capacityAt = (id: string) => Object.hasOwn(evidence.capacity, id) ? evidence.capacity[id] : attributes[id]?.players;
  const capacityPool = commonAvailability.filter((game) => {
    const capacity = capacityAt(game.id);
    return Number.isInteger(capacity) && (capacity ?? 0) >= participants.length;
  });
  const crossplay = new Set(evidence.crossplayConfirmedIds.map((id) => canonicalIdentity(id, attributes)));
  const crossplayPool = mixedPlatforms ? capacityPool.filter((game) => crossplay.has(game.id)) : capacityPool;
  const vetoed = new Set(vetoedIds.map((id) => canonicalIdentity(id, attributes)));
  const eligible = crossplayPool.filter((game) => !vetoed.has(game.id));
  return {
    commonAvailability, eligible, mixedPlatforms,
    unavailableCount: unique.length - commonAvailability.length,
    capacityExcludedCount: commonAvailability.length - capacityPool.length,
    crossplayExcludedCount: capacityPool.length - crossplayPool.length,
    vetoExcludedCount: crossplayPool.length - eligible.length,
    ready: participants.length >= 2 && participants.length <= 8 && participants.every((participant) => participant.ready && participant.name.trim()),
  };
};

export const drawGroupResult = (
  group: ReturnType<typeof deriveGroupPool>,
  random: () => number = Math.random,
) => {
  if (!group.ready || !group.eligible.length) return null;
  const effective = calculateEffectiveWeights(undefined, group.eligible.length);
  const index = drawWeightedIndex(effective.weights, effective.total, random());
  const game = group.eligible[index];
  return {
    game: { id: game.id, name: game.name, sources: [...game.sources], appId: game.appId },
    trace: createDecisionTrace("equal", group.eligible, effective.weights, index),
  };
};
