import { z } from "zod";

const gameName = z.string().trim().min(1).max(180).refine((name) =>
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(name) && !/(?:^|:|\s|~)\//.test(name));
const publicGameSchema = z.object({
  name: gameName,
  appId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
}).strict();
const resultSchema = z.object({
  version: z.literal(1), kind: z.literal("result"), game: publicGameSchema,
}).strict();
const challengeSchema = z.object({
  version: z.literal(1), kind: z.literal("challenge"), algorithm: z.literal("lcg32-v1"),
  seed: z.number().int().nonnegative().max(0xffffffff), games: z.array(publicGameSchema).min(1).max(12),
}).strict();
const shareSchema = z.discriminatedUnion("kind", [resultSchema, challengeSchema]);

export type PublicGame = z.infer<typeof publicGameSchema>;
export type PublicShare = z.infer<typeof shareSchema>;
export type SeededChallenge = z.infer<typeof challengeSchema>;

const extractGame = (game: { name: string; appId?: number }): PublicGame =>
  publicGameSchema.parse({ name: game.name, appId: Number.isSafeInteger(game.appId) && (game.appId ?? 0) > 0 ? game.appId : undefined });

export const createPublicResult = (winner: { name: string; appId?: number }): PublicShare =>
  resultSchema.parse({ version: 1, kind: "result", game: extractGame(winner) });

export const createSeededChallenge = (games: readonly { name: string; appId?: number }[], seed: number): SeededChallenge =>
  challengeSchema.parse({ version: 1, kind: "challenge", algorithm: "lcg32-v1", seed, games: games.map(extractGame) });

// The generator advances once from the exact unsigned 32-bit seed. Its output
// selects a position in the pinned ordered title list, including duplicates.
export const challengeWinnerIndex = (challenge: SeededChallenge) => {
  const data = challengeSchema.parse(challenge);
  const state = (Math.imul(1664525, data.seed) + 1013904223) >>> 0;
  return Math.floor(state / 2 ** 32 * data.games.length);
};

const MAX_HASH_LENGTH = 5000;
export const encodePublicShare = (payload: PublicShare): string => {
  const value = shareSchema.parse(payload);
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (code.length > MAX_HASH_LENGTH) throw new Error("Share payload is too large.");
  return `#share=${code}`;
};

export const decodePublicShare = (hash: string): PublicShare | null => {
  if (!hash.startsWith("#share=")) return null;
  const code = hash.slice(7);
  if (!code || code.length > MAX_HASH_LENGTH || !/^[a-zA-Z0-9_-]+$/.test(code)) throw new Error("Invalid share link.");
  const raw = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
  return shareSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
};

export const publicShareText = (payload: PublicShare, spanish = false) => {
  const data = shareSchema.parse(payload);
  const formatGame = (game: PublicGame) => game.appId ? `${game.name} (Steam App ID ${game.appId})` : game.name;
  if (data.kind === "result") return `${spanish ? "Juego elegido" : "Game chosen"}: ${formatGame(data.game)}`;
  const winner = data.games[challengeWinnerIndex(data)];
  return [
    `${spanish ? "Reto de selección" : "Game-pick challenge"} • lcg32-v1 • ${spanish ? "Semilla" : "Seed"} ${data.seed}`,
    ...data.games.map((game, index) => `${index + 1}. ${formatGame(game)}`),
    `${spanish ? "Resultado reproducible" : "Reproducible result"}: ${formatGame(winner)}`,
  ].join("\n");
};

export const publicShareLink = (location: Pick<Location, "origin" | "pathname">, payload: PublicShare) =>
  location.origin + location.pathname + encodePublicShare(payload);
