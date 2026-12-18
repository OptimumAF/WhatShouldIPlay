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
  steamImportGames: z.array(gameMetadataSchema).default([]),
});

// Portable snapshots deliberately omit the locally stored Steam API key.
export const portableSteamImportSchema = z.object({
  steamId: pathFreeString.default(""),
  steamImportGames: z.array(gameMetadataSchema.extend({ name: pathFreeString, providerId: pathFreeString.optional(), url: portableUrl, artworkUrl: portableUrl, source: z.literal("steamImport").default("steamImport") })).default([]),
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

const accountProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  updatedAt: z.string(),
  settings: cloudSettingsSchema,
});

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
  exportedAt: z.string().optional(),
  settings: cloudSettingsSchema.optional(),
  spinHistory: spinHistorySchema.optional(),
  manualGames: z.array(pathFreeString.refine((name) => name.trim().length > 0)).optional(),
  manualRecords: manualRecordListSchema.optional(),
  steamImport: portableSteamImportSchema.optional(),
  exclusions: storedExclusionsSchema.optional(),
  notifications: storedNotificationSettingsSchema.optional(),
  attributes: attributesSchema.optional(),
  collections: collectionsSchema.optional(),
  journal: journalSchema.optional(),
  profiles: z
    .object({
      activeProfileId: z.string().optional(),
      items: z.array(accountProfileSchema).max(20).default([]),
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

export const accountProfilesSchema = z.array(accountProfileSchema).max(20);

export type CloudSyncSnapshot = z.infer<typeof cloudSyncSnapshotSchema>;

export async function fetchTopGames(): Promise<TopGamesPayload> {
  const url = `${import.meta.env.BASE_URL}data/top-games.json`;
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Unable to load game data (${response.status})`);
  }
  const json = await response.json();
  return payloadSchema.parse(json) as TopGamesPayload;
}
