import { z } from "zod";
import { MAX_GAMES, MIN_FRESH_GAMES } from "./feedValidation.mjs";

// This is our public interchange format, not a SteamDB API response. Accept
// only ranking observations. Store metadata and URLs have separate origins.
const chart = z.strictObject({
  source: z.literal("steamdb"),
  observedAt: z.iso.datetime(),
  games: z.array(z.strictObject({
    appId: z.number().int().positive().max(0xffffffff),
    name: z.string().trim().min(1).max(300).regex(/^[^\p{Cc}]+$/u),
    players: z.number().int().nonnegative(),
  })).min(MIN_FRESH_GAMES).max(MAX_GAMES),
});

export function parseSteamDbSnapshot(text, previous, now = Date.now()) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 48 * 1024) {
    throw new Error("Expected a SteamDB snapshot up to 48 KiB");
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Invalid SteamDB snapshot JSON");
  }
  const result = chart.safeParse(raw);
  if (!result.success) {
    throw new Error("Invalid SteamDB snapshot at " + result.error.issues[0].path.join(".") +
      " (see docs/DEVELOPMENT.md)");
  }

  const { observedAt, games } = result.data;
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(observed) || observed > now || now - observed >= 86_400_000) {
    throw new Error("SteamDB observation must be within the past 24 hours");
  }
  if (previous && observed <= Date.parse(previous.fetchedAt)) {
    throw new Error("SteamDB snapshot must be newer than the published observation");
  }
  if (new Set(games.map(game => game.appId)).size !== games.length) {
    throw new Error("Duplicate SteamDB App ID");
  }
  if (games.some((game, i) => i > 0 && game.players > games[i - 1].players)) {
    throw new Error("SteamDB games must be ordered by concurrent players");
  }

  // Never advance the age of a chart just because it was imported later.
  const fetchedAt = new Date(observed).toISOString();
  return {
    fetchedAt, attemptedAt: fetchedAt, note: "SteamDB chart snapshot.",
    games: games.map(({ appId, name, players }, index) => ({
      appId, name, providerId: String(appId), rank: index + 1, score: players,
      source: "steamdb", url: `https://steamdb.info/app/${appId}/`,
    })),
  };
}
