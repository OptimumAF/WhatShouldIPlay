import { sourcePayloadSchema, topGamesPayloadSchema } from "../../src/contracts/topGamesContract.ts";
import { dedupeFeedGames } from "./feedIdentity.mjs";

export const MAX_GAMES = 30;
export const MAX_FEED_BYTES = 1024 * 1024;
export const MIN_FRESH_GAMES = 10;

function isTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function assertSafeGame(game, sourceId) {
  if (game.source !== sourceId || !game.name.trim() || game.name.length > 300) {
    throw new Error(`${sourceId}: mismatched source or invalid game name`);
  }
  for (const [key, min] of [["rank", 1], ["score", 0], ["appId", 1]]) {
    if (game[key] !== undefined && (!Number.isSafeInteger(game[key]) || game[key] < min)) {
      throw new Error(`${sourceId}: invalid ${key}`);
    }
  }
  if (game.appId && game.providerId && game.providerId !== String(game.appId)) {
    throw new Error(`${sourceId}: conflicting application identifiers`);
  }
  if (game.url !== undefined) {
    const url = new URL(game.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error(`${sourceId}: invalid game URL`);
    }
  }
  if (game.metadataObservedAt !== undefined && !isTimestamp(game.metadataObservedAt)) {
    throw new Error(`${sourceId}: invalid metadata observation time`);
  }
}

export function validateSource(candidate, id, minimumGames = 1) {
  const source = sourcePayloadSchema.parse(candidate);
  if (source.id !== id || !source.label.trim() || !isTimestamp(source.fetchedAt)) {
    throw new Error(`${id}: invalid source identity or observation time`);
  }
  if (source.attemptedAt !== undefined && !isTimestamp(source.attemptedAt)) {
    throw new Error(`${id}: invalid attempt time`);
  }
  if (source.status && !source.attemptedAt) throw new Error(`${id}: status requires attempt time`);
  if (source.status === "fresh" && Date.parse(source.attemptedAt) > Date.parse(source.fetchedAt)) {
    throw new Error(`${id}: source observation precedes fresh attempt`);
  }
  if (source.status === "cached" && Date.parse(source.attemptedAt) < Date.parse(source.fetchedAt)) {
    throw new Error(`${id}: cached attempt precedes observation`);
  }
  if (source.games.length < minimumGames || source.games.length > MAX_GAMES) {
    throw new Error(`${id}: expected ${minimumGames}-${MAX_GAMES} games, got ${source.games.length}`);
  }
  for (const game of source.games) assertSafeGame(game, id);
  if (dedupeFeedGames(source.games).length !== source.games.length) {
    throw new Error(`${id}: duplicate games in source`);
  }
  return source;
}

// Compare the same app IDs within each fresh Steam list. Rankings change,
// and an explicit move to free-to-play is not a missing quote.
export function checkSteamPriceCoverage(source, previous, log) {
  if (source.status !== "fresh") return;
  const previouslyPriced = new Set(previous?.games
    .filter(game => game.appId && game.price && game.isFree !== true)
    .map(game => game.appId));
  const returning = source.games.filter(game => previouslyPriced.has(game.appId) && game.isFree !== true);
  const covered = returning.filter(game => game.price).length;
  const priced = source.games.filter(game => game.price).length;
  const summary = `${source.id} price coverage: ${covered}/${returning.length} returning priced apps, ` +
    `${priced}/${source.games.length} total rows with a price`;
  log(summary);
  // Use the same 60% floor as source counts, with a tolerance for isolated gaps.
  if (returning.length - covered >= 3 && covered < returning.length * 0.6) {
    throw new Error(`${summary}. Check Steam storefront and currency responses. Previous feed preserved.`);
  }
}

export function validatePayload(payload) {
  const parsed = topGamesPayloadSchema.parse(payload);
  if (!isTimestamp(parsed.generatedAt)) throw new Error("Invalid feed generation time");
  for (const [id, candidate] of Object.entries(parsed.sources)) {
    const source = validateSource(candidate, id);
    if (Date.parse(source.fetchedAt) > Date.parse(parsed.generatedAt)) {
      throw new Error(`${id}: source observation occurs after feed generation`);
    }
    if (source.attemptedAt && Date.parse(source.attemptedAt) > Date.parse(parsed.generatedAt)) {
      throw new Error(`${id}: source attempt occurs after feed generation`);
    }
  }
  const serialized = JSON.stringify(parsed, null, 2) + "\n";
  if (Buffer.byteLength(serialized) > MAX_FEED_BYTES) throw new Error("Feed exceeds size limit");
  return serialized;
}
