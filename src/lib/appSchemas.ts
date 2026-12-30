import { z } from "zod";
import { normalizeGenres, normalizePlayModes } from "./categories";
import {
  gameMetadataSchema,
  sourceIdSchema,
  topGameSourceIds,
  topGamesPayloadSchema,
} from "../contracts/topGamesContract";
import type { TopGamesPayload } from "../types";

export const payloadSchema = topGamesPayloadSchema;

export const pathFreeString = z.string().refine((value) =>
  !/(?:^|:)(?:[a-z]:[\\/]|\\\\|file:\/\/|\/)/i.test(value), "Local paths are not portable.");
const portableText = pathFreeString.refine((value) =>
  !/[\u0000-\u001f\u007f]/.test(value) && !/(?:[a-z]:[\\/]|\\\\|file:\/\/)/i.test(value), "Local paths and control characters are not portable.");
const portableName = portableText.refine((value) => value.trim().length > 0 && new TextEncoder().encode(value).length <= 1024, "Invalid portable name.");
const portableObjectId = z.string().regex(/^[a-zA-Z0-9:._-]{1,256}$/);
const uniqueIds = (records: { id: string }[]) => new Set(records.map(({ id }) => id)).size === records.length;
export const MAX_PORTABLE_PROFILES = 100;
const portableUrl = z.string().optional().transform((value) => {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash ? value : undefined;
  } catch { return undefined; }
});

export const steamOwnedSchema = z.object({
  response: z
    .object({
      game_count: z.number().optional(),
      games: z
        .array(
          z.object({
            appid: z.number(),
            name: z.string(),
            playtime_forever: z.number().optional(),
          }),
        )
        .optional(),
    })
    .default({}),
});

export const storedSteamImportSchema = z.object({
  steamApiKey: z.string().default(""),
  steamId: z.string().default(""),
  steamImportGames: z.array(gameMetadataSchema.extend({ manifestOnly: z.boolean().optional() })).default([]),
});

// Portable snapshots deliberately omit the locally stored Steam API key.
export const portableSteamImportSchema = z.object({
  steamId: portableText.optional(),
  steamImportGames: z.array(gameMetadataSchema.extend({
    name: portableName,
    manifestOnly: z.boolean().optional(),
    providerId: portableText.optional(),
    appId: z.number().int().positive().max(0xffff_ffff).optional(),
    tags: z.array(portableText).optional(), genres: z.array(portableText).optional(),
    playModes: z.array(portableText).optional(), features: z.array(portableText).optional(),
    releaseDate: portableText.optional(), metadataObservedAt: portableText.optional(),
    url: portableUrl, artworkUrl: portableUrl, source: z.literal("steamImport").default("steamImport"),
  })).refine((games) => {
    const ids = games.flatMap((game) => game.appId === undefined ? [] : [game.appId]);
    return new Set(ids).size === ids.length;
  }, "Steam App IDs must be unique.").default([]),
});

export const storedExclusionsSchema = z.object({
  excludePlayed: z.boolean().default(true),
  excludeCompleted: z.boolean().default(true),
  playedGames: z.array(z.string()).default([]),
  completedGames: z.array(z.string()).default([]),
  playedRecords: z.array(z.object({ id: pathFreeString, name: pathFreeString })).default([]),
  completedRecords: z.array(z.object({ id: pathFreeString, name: pathFreeString })).default([]),
});

export const storedNotificationSettingsSchema = z.object({
  notificationsEnabled: z.boolean().default(false),
  trendNotifications: z.boolean().default(true),
  reminderNotifications: z.boolean().default(false),
  reminderIntervalMinutes: z.number().default(120),
});

export const storedCloudSyncSchema = z.object({
  provider: z.literal("githubGist").default("githubGist"),
  gistId: z.string().default(""),
  gistToken: z.string().default(""),
});

export const spinHistorySchema = z.array(
  z.object({
    id: pathFreeString.optional(),
    name: pathFreeString,
    sources: z.array(sourceIdSchema),
    odds: z.number(),
    choiceMethod: z.literal("shortlist").optional(),
    eligibleCount: z.number().int().positive().optional(),
    mode: z.enum(["equal","weighted","adaptive"]).optional(),
    appId: z.number().optional(),
    url: portableUrl,
    spunAt: z.string(),
  }),
);

const sourceToggleIdSchema = z.enum([...topGameSourceIds, "manual", "steamImport"]);
export const cloudSettingsSchema = z.object({
  learningResetAt: z.iso.datetime({offset:true}).optional(),
  enabledSources: z.partialRecord(sourceToggleIdSchema, z.boolean()).optional(),
  sourceWeights: z.partialRecord(sourceToggleIdSchema, z.number()).optional(),
  weightedMode: z.boolean().optional(),
  adaptiveRecommendations: z.boolean().optional(),
  cooldownSpins: z.number().optional(),
  spinSpeedProfile: z.enum(["cinematic", "balanced", "rapid"]).optional(),
  reducedSpinAnimation: z.boolean().optional(),
  activePreset: z.string().optional(),
  filters: z
    .object({
      platform: z.string().optional(),
      tag: z.string().optional(),
      length: z.string().optional(),
      releaseFrom: z.string().optional(),
      releaseTo: z.string().optional(),
      freeOnly: z.boolean().optional(),
      maxPriceUsd: z.number().optional(),
      includeUnknowns: z.boolean().optional(),
      availability: z.enum(["any", "owned", "installed"]).optional(),
      sessionMinutes: z.number().optional(),
      minPlayers: z.number().optional(),
      preferenceTag: z.string().optional(),
      genres: z.array(z.string()).transform(normalizeGenres).optional(),
      playModes: z.array(z.string()).transform(normalizePlayModes).optional(),
      includeUnknownCategories: z.boolean().optional(),
      gamesOnly: z.boolean().optional(),
      collectionId: pathFreeString.optional(),
      selectionScope: z.enum(["any", "collection", "discover"]).optional(),
      sessionParty: z.enum(["any", "solo", "group"]).optional(),
      includeUnknownSession: z.boolean().optional(),
    })
    .optional(),
});

const portableSettingsSchema = cloudSettingsSchema.extend({
  activePreset: portableText.optional(),
  sourceWeights: z.partialRecord(sourceToggleIdSchema, z.number().min(0).max(3)).optional(),
  cooldownSpins: z.number().int().min(0).max(20).optional(),
  filters: cloudSettingsSchema.shape.filters.unwrap().extend({
    platform: z.enum(["any", "windows", "linux", "mac"]).optional(),
    length: z.enum(["any", "short", "medium", "long"]).optional(),
    tag: portableText.refine((value) => new TextEncoder().encode(value).length <= 256).optional(),
    releaseFrom: z.iso.date().or(z.literal("")).optional(), releaseTo: z.iso.date().or(z.literal("")).optional(),
    preferenceTag: portableText.refine((value) => new TextEncoder().encode(value).length <= 256).optional(),
    collectionId: portableObjectId.or(z.literal("")).optional(),
    sessionMinutes: z.number().int().min(0).max(10080).optional(),
    minPlayers: z.number().int().min(0).max(64).optional(),
    maxPriceUsd: z.number().min(0).max(120).optional(),
  }).optional(),
});

const accountProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  updatedAt: z.string(),
  settings: cloudSettingsSchema,
});

const portableProfilesSchema = z.array(accountProfileSchema.extend({
  id: portableObjectId,
  name: portableName,
  updatedAt: portableText,
  settings: portableSettingsSchema,
})).max(MAX_PORTABLE_PROFILES).refine(uniqueIds, "Profile IDs must be unique.");

export const gameAttributesSchema = z.object({
  owned: z.boolean().optional(),
  installed: z.boolean().optional(),
  favorite: z.boolean().optional(),
  enjoyed: z.boolean().optional(),
  snoozeUntil: z.string().optional(),
  sessionMinutes: z.number().positive().optional(),
  players: z.number().int().positive().optional(),
  tags: z.array(z.string()).max(100).optional(),
  genres: z.array(z.string()).max(100).transform(normalizeGenres).optional(),
  playModes: z.array(z.string()).max(100).transform(normalizePlayModes).optional(),
  platforms: z.array(z.enum(["windows", "linux", "mac"])).max(3).optional(),
  linkedTo: pathFreeString.optional(),
  updatedAt: z.string().optional(),
  status: z.enum(["started", "playing", "abandoned", "saved"]).optional(),
  reason: z.string().optional(),
  cover: portableUrl,
});
export const attributesSchema = z.record(pathFreeString, gameAttributesSchema);
export const collectionsSchema = z.array(z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  gameIds: z.array(pathFreeString),
})).max(1000);
export const journalSchema = z.array(z.object({
  id: z.string().min(1),
  gameId: pathFreeString,
  name: pathFreeString.optional(),
  kind: z.enum(["chosen", "played", "favorite", "started", "playing", "completed", "abandoned", "feedback", "saved", "snoozed"]),
  at: z.string(),
  reason: z.string().optional(),
  enjoyed: z.boolean().optional(),
})).max(10000);

export type Collection = z.infer<typeof collectionsSchema>[number];
export type JournalEvent = z.infer<typeof journalSchema>[number];

export const manualRecordListSchema = z.array(z.object({ id: z.string().regex(/^manual:[a-zA-Z0-9-]+$/), name: pathFreeString.refine((name) => name.trim().length > 0) })).refine((records) => new Set(records.map((record) => record.id)).size === records.length, "Manual IDs must be unique.");

export const cloudSyncSnapshotSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]).default(1),
  exportedAt: portableText.optional(),
  settings: portableSettingsSchema.optional(),
  spinHistory: z.array(spinHistorySchema.element.extend({ odds: z.number().min(0).max(1), name: portableName, spunAt: portableText })).optional(),
  manualGames: z.array(portableName).optional(),
  manualRecords: manualRecordListSchema.refine((records) => records.every((record) => portableName.safeParse(record.name).success), "Invalid portable manual name.").optional(),
  steamImport: portableSteamImportSchema.optional(),
  exclusions: storedExclusionsSchema.extend({
    excludePlayed: z.boolean().optional(), excludeCompleted: z.boolean().optional(),
    playedGames: z.array(portableName).default([]), completedGames: z.array(portableName).default([]),
    playedRecords: z.array(z.object({ id: portableText, name: portableName })).default([]),
    completedRecords: z.array(z.object({ id: portableText, name: portableName })).default([]),
  }).optional(),
  notifications: storedNotificationSettingsSchema.optional(),
  attributes: z.record(pathFreeString, gameAttributesSchema.extend({
    tags: z.array(portableText.refine((tag) => new TextEncoder().encode(tag).length <= 256)).max(100).optional(),
    reason: portableText.optional(), updatedAt: portableText.optional(), snoozeUntil: portableText.optional(),
  })).optional(),
  collections: z.array(collectionsSchema.element.extend({
    id: portableObjectId,
    name: portableName.refine((name) => new TextEncoder().encode(name).length <= 256),
    gameIds: z.array(portableText).max(100000).refine((ids) => new Set(ids).size === ids.length, "Duplicate collection member."),
  })).max(1000).refine(uniqueIds, "Collection IDs must be unique.").optional(),
  journal: z.array(journalSchema.element.extend({ id: portableObjectId, gameId: portableText, at: portableText, reason: portableText.optional(), name: portableText.optional() })).max(10000).refine(uniqueIds, "Journal IDs must be unique.").optional(),
  profiles: z
    .object({
      activeProfileId: portableObjectId.or(z.literal("")).optional(),
      items: portableProfilesSchema.default([]),
    })
    .optional(),
});

export const cloudRestorePointsSchema = z.array(
  z.object({
    id: z.string(),
    createdAt: z.string(),
    reason: z.string(),
    snapshot: cloudSyncSnapshotSchema,
  }),
);

export const accountProfilesSchema = z.array(accountProfileSchema).max(MAX_PORTABLE_PROFILES);

export type CloudSyncSnapshot = z.infer<typeof cloudSyncSnapshotSchema>;

export async function fetchTopGames(previous?: TopGamesPayload, signal?: AbortSignal): Promise<TopGamesPayload> {
  const url = `${import.meta.env.BASE_URL}data/top-games.json`;
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) {
    throw new Error(`Unable to load game data (${response.status})`);
  }
  const json = await response.json();
  const next = payloadSchema.parse(json);
  if (!Number.isFinite(Date.parse(next.generatedAt))) throw new Error("Invalid feed publication time");
  if (previous && Date.parse(previous.generatedAt) > Date.parse(next.generatedAt)) return previous;
  // Mirror the worker's source-level recovery on first visit and without a worker.
  for (const id of topGameSourceIds) {
    const prior = previous?.sources[id];
    const incoming = next.sources[id];
    const observed = Date.parse(incoming.fetchedAt);
    const valid = Number.isFinite(observed) && incoming.games.length <= 30 &&
      incoming.games.every(game => game.source === id && game.name.trim());
    if (prior?.games.length && (!valid || !incoming.games.length || observed < Date.parse(prior.fetchedAt))) {
      next.sources = { ...next.sources, [id]: { ...prior, status: "cached" } };
    } else if (!valid) {
      throw new Error("Invalid trend observation");
    }
  }
  return next;
}
