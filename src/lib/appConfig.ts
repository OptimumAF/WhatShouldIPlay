import { normalizeGames } from "./wheel";
import { MAX_CLOUD_RESTORE_POINTS } from "./storageKeys";
import {
  accountProfilesSchema,
  MAX_PORTABLE_PROFILES,
  cloudRestorePointsSchema,
  storedCloudSyncSchema,
  storedExclusionsSchema,
  storedNotificationSettingsSchema,
  storedSteamImportSchema,
  type CloudSyncSnapshot,
} from "./appSchemas";
import type { GameEntry, GameLength, GameLengthEstimate, GamePlatform, GamePrice, SourceId } from "../types";
import { sanitizeCategorySelection, type GenreId, type PlayModeId } from "./categories";
import { gameIdentity } from "./gameIdentity";
import type { GameObservations } from "./gameObservations";
import { uniqueManualIdForName, type ManualGameRecord } from "./manualIdentity";

export const sourceKeys = ["steamcharts", "steamdb", "twitchmetrics", "itchio", "manual", "steamImport"] as const;
export type SourceToggleKey = (typeof sourceKeys)[number];

export type EnabledSources = Record<SourceToggleKey, boolean>;
export type SourceWeights = Record<SourceToggleKey, number>;
export type ThemeMode = "system" | "light" | "dark" | "high-contrast";
export type WorkspaceTab = "play" | "library" | "history" | "settings";
export type SpinSpeedProfile = "cinematic" | "balanced" | "rapid";

export interface PoolSourceObservation {
  source: SourceId;
  fetchedAt?: string;
  providerId?: string;
  url?: string;
  platforms?: GamePlatform[];
  tags?: string[];
  genres?: GenreId[];
  playModes?: PlayModeId[];
  features?: string[];
  contentType?: "game" | "software" | "dlc" | "demo" | "unknown";
  artworkUrl?: string;
  releaseDate?: string;
  priceUsd?: number;
  price?: GamePrice;
  isFree?: boolean;
  estimatedLength?: GameLength;
  lengthEstimate?: GameLengthEstimate;
  metadataObservedAt?: string;
}

export interface PoolGame {
  id: string;
  name: string;
  sources: SourceId[];
  observations: GameObservations;
  weight: number;
  appId?: number;
  providerId?: string;
  url?: string;
  platforms?: GamePlatform[];
  tags?: string[];
  genres?: GenreId[];
  playModes?: PlayModeId[];
  features?: string[];
  contentType?: "game" | "software" | "dlc" | "demo" | "unknown";
  artworkUrl?: string;
  releaseDate?: string;
  priceUsd?: number;
  price?: GamePrice;
  isFree?: boolean;
  estimatedLength?: GameLength;
  lengthEstimate?: GameLengthEstimate;
  metadataObservedAt?: string;
  sourceObservations: PoolSourceObservation[];
}

export interface WinnerInfo {
  id?: string;
  name: string;
  sources: SourceId[];
  odds: number;
  choiceMethod?: "shortlist";
  eligibleCount?: number;
  mode?: "equal" | "weighted" | "adaptive";
  appId?: number;
  url?: string;
}

export interface SpinHistoryItem extends WinnerInfo {
  spunAt: string;
}

export interface ModePreset {
  id: string;
  label: string;
  description: string;
  enabledSources: EnabledSources;
  sourceWeights: SourceWeights;
  weightedMode: boolean;
  cooldownSpins: number;
}

export interface StoredSettings {
  learningResetAt?: string;
  enabledSources: EnabledSources;
  sourceWeights: SourceWeights;
  weightedMode: boolean;
  adaptiveRecommendations: boolean;
  cooldownSpins: number;
  spinSpeedProfile: SpinSpeedProfile;
  reducedSpinAnimation: boolean;
  activePreset: string;
  filters: AdvancedFilters;
}

export type PlatformFilter = "any" | GamePlatform;
export type LengthFilter = "any" | GameLength;

export interface AdvancedFilters {
  platform: PlatformFilter;
  tag: string;
  length: LengthFilter;
  releaseFrom: string;
  releaseTo: string;
  freeOnly: boolean;
  maxPriceUsd: number;
  includeUnknowns?: boolean;
  availability?: "any" | "owned" | "installed";
  sessionMinutes?: number;
  minPlayers?: number;
  preferenceTag?: string;
  genres?: GenreId[];
  playModes?: PlayModeId[];
  includeUnknownCategories?: boolean;
  gamesOnly?: boolean;
  collectionId?: string;
  selectionScope?: "any" | "collection" | "discover";
  sessionParty?: "any" | "solo" | "group";
  includeUnknownSession?: boolean;
}

export interface StoredSteamImport {
  steamApiKey: string;
  steamId: string;
  steamImportGames: GameEntry[];
}

export interface StoredExclusions {
  excludePlayed: boolean;
  excludeCompleted: boolean;
  playedGames: string[];
  completedGames: string[];
  playedRecords: GameStatusRecord[];
  completedRecords: GameStatusRecord[];
}

export interface GameStatusRecord {
  id: string;
  name: string;
}

export interface StoredNotificationSettings {
  notificationsEnabled: boolean;
  trendNotifications: boolean;
  reminderNotifications: boolean;
  reminderIntervalMinutes: number;
}

export interface StoredCloudSync {
  provider: "githubGist";
  gistId: string;
  gistToken: string;
}

export interface CloudRestorePoint {
  id: string;
  createdAt: string;
  reason: string;
  snapshot: CloudSyncSnapshot;
}

export interface AccountProfilePreset {
  id: string;
  name: string;
  updatedAt: string;
  settings: StoredSettings;
}

export interface ToastMessage {
  id: string;
  tone: "info" | "success" | "error";
  text: string;
}

export interface ScreenReaderAnnouncement {
  id: number;
  text: string;
}

export interface OnboardingStep {
  titleKey: string;
  descriptionKey: string;
  focusTab: WorkspaceTab;
}

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
}

export const sourceLabels: Record<SourceToggleKey, string> = {
  steamcharts: "SteamCharts",
  steamdb: "SteamDB",
  twitchmetrics: "TwitchMetrics",
  itchio: "itch.io",
  manual: "Manual",
  steamImport: "Steam Library",
};

export const defaultEnabledSources: EnabledSources = {
  steamcharts: true,
  steamdb: true,
  twitchmetrics: true,
  itchio: false,
  manual: true,
  steamImport: true,
};

export const defaultSourceWeights: SourceWeights = {
  steamcharts: 1.2,
  steamdb: 1.15,
  twitchmetrics: 1,
  itchio: 0.95,
  manual: 0.9,
  steamImport: 1.35,
};

export const modePresets: ModePreset[] = [
  {
    id: "balanced",
    label: "Balanced Mix",
    description: "Weighted by popularity + source confidence, with light anti-repeat cooldown.",
    enabledSources: { ...defaultEnabledSources },
    sourceWeights: { ...defaultSourceWeights },
    weightedMode: true,
    cooldownSpins: 2,
  },
  {
    id: "quick",
    label: "Quick Pick",
    description: "Simple equal odds. Fast and unpredictable.",
    enabledSources: { ...defaultEnabledSources },
    sourceWeights: { ...defaultSourceWeights },
    weightedMode: false,
    cooldownSpins: 0,
  },
  {
    id: "no-repeats",
    label: "No Repeats",
    description: "Aggressive cooldown to force variety across spins.",
    enabledSources: { ...defaultEnabledSources },
    sourceWeights: { ...defaultSourceWeights },
    weightedMode: true,
    cooldownSpins: 8,
  },
  {
    id: "owned-first",
    label: "Owned Focus",
    description: "Favors games you actually own/imported from Steam.",
    enabledSources: {
      steamcharts: false,
      steamdb: false,
      twitchmetrics: false,
      itchio: false,
      manual: true,
      steamImport: true,
    },
    sourceWeights: {
      steamcharts: 0.6,
      steamdb: 0.6,
      twitchmetrics: 0.6,
      itchio: 0.8,
      manual: 1.1,
      steamImport: 1.8,
    },
    weightedMode: true,
    cooldownSpins: 5,
  },
];

export const modePresetTranslationKeys: Record<string, { label: string; description: string }> = {
  balanced: { label: "modePreset.balanced.label", description: "modePreset.balanced.description" },
  quick: { label: "modePreset.quick.label", description: "modePreset.quick.description" },
  "no-repeats": { label: "modePreset.noRepeats.label", description: "modePreset.noRepeats.description" },
  "owned-first": { label: "modePreset.ownedFirst.label", description: "modePreset.ownedFirst.description" },
};

export const defaultFilters: AdvancedFilters = {
  platform: "any",
  tag: "any",
  length: "any",
  releaseFrom: "",
  releaseTo: "",
  freeOnly: false,
  maxPriceUsd: 70,
};

export const spinSpeedProfiles: Record<
  SpinSpeedProfile,
  { label: string; durationMs: number; revolutions: number; jitterRatio: number }
> = {
  cinematic: {
    label: "Cinematic",
    durationMs: 6200,
    revolutions: 10.5,
    jitterRatio: 0.28,
  },
  balanced: {
    label: "Balanced",
    durationMs: 4800,
    revolutions: 8,
    jitterRatio: 0.24,
  },
  rapid: {
    label: "Rapid",
    durationMs: 3200,
    revolutions: 6.4,
    jitterRatio: 0.2,
  },
};

export const fallbackSettings: StoredSettings = {
  enabledSources: defaultEnabledSources,
  sourceWeights: defaultSourceWeights,
  weightedMode: true,
  adaptiveRecommendations: false,
  cooldownSpins: 2,
  spinSpeedProfile: "balanced",
  reducedSpinAnimation: false,
  activePreset: "balanced",
  filters: defaultFilters,
};

export const fallbackSteamImport: StoredSteamImport = {
  steamApiKey: "",
  steamId: "",
  steamImportGames: [],
};

export const fallbackExclusions: StoredExclusions = {
  excludePlayed: true,
  excludeCompleted: true,
  playedGames: [],
  completedGames: [],
  playedRecords: [],
  completedRecords: [],
};

export const fallbackNotificationSettings: StoredNotificationSettings = {
  notificationsEnabled: false,
  trendNotifications: true,
  reminderNotifications: false,
  reminderIntervalMinutes: 120,
};

export const fallbackCloudSync: StoredCloudSync = {
  provider: "githubGist",
  gistId: "",
  gistToken: "",
};

export const onboardingSteps: OnboardingStep[] = [
  {
    titleKey: "onboarding.buildLibraryTitle",
    descriptionKey: "onboarding.buildLibraryDescription",
    focusTab: "library",
  },
  {
    titleKey: "onboarding.tuneRulesTitle",
    descriptionKey: "onboarding.tuneRulesDescription",
    focusTab: "settings",
  },
  {
    titleKey: "onboarding.spinCommitTitle",
    descriptionKey: "onboarding.spinCommitDescription",
    focusTab: "play",
  },
];

export const sourceLabelList = (sources: SourceId[]) =>
  sources
    .map((source) => sourceLabels[source as SourceToggleKey] ?? source)
    .filter((value, index, arr) => arr.indexOf(value) === index)
    .join(" + ");

export const gameWeight = (entry: GameEntry, sourceWeights: SourceWeights, weightedMode: boolean) => {
  if (!weightedMode) return 1;
  const sourceWeight = sourceWeights[entry.source as SourceToggleKey] ?? 1;
  const rankBoost = entry.rank ? Math.max(0.7, 1.45 - (entry.rank - 1) / 40) : 1;
  const scoreBoost = entry.score ? Math.min(1.9, 1 + Math.log10(entry.score + 10) / 4) : 1;
  return Math.max(0.1, sourceWeight * rankBoost * scoreBoost);
};

export const sanitizeFilters = (input: AdvancedFilters | null | undefined): AdvancedFilters => {
  if (!input) return defaultFilters;
  const validPlatforms: PlatformFilter[] = ["any", "windows", "mac", "linux"];
  const validLengths: LengthFilter[] = ["any", "short", "medium", "long"];

  return {
    platform: validPlatforms.includes(input.platform) ? input.platform : defaultFilters.platform,
    tag: typeof input.tag === "string" && input.tag.trim() ? input.tag.trim() : "any",
    length: validLengths.includes(input.length) ? input.length : defaultFilters.length,
    releaseFrom: typeof input.releaseFrom === "string" ? input.releaseFrom : "",
    releaseTo: typeof input.releaseTo === "string" ? input.releaseTo : "",
    freeOnly: Boolean(input.freeOnly),
    includeUnknowns: input.includeUnknowns === true,
    ...sanitizeCategorySelection(input),
    gamesOnly: input.gamesOnly === true,
    collectionId: input.collectionId?.trim() || undefined,
    selectionScope: input.selectionScope === "collection" || input.selectionScope === "discover" ? input.selectionScope : "any",
    sessionParty: input.sessionParty === "solo" || input.sessionParty === "group" ? input.sessionParty : "any",
    includeUnknownSession: input.includeUnknownSession ?? input.includeUnknowns === true,
    availability: input.availability === "owned" || input.availability === "installed" ? input.availability : "any",
    sessionMinutes: Number.isFinite(input.sessionMinutes) && input.sessionMinutes! > 0 ? input.sessionMinutes : undefined,
    minPlayers: Number.isFinite(input.minPlayers) && input.minPlayers! > 0 ? Math.round(input.minPlayers!) : undefined,
    preferenceTag: typeof input.preferenceTag === "string" ? input.preferenceTag.trim() || undefined : undefined,
    maxPriceUsd:
      typeof input.maxPriceUsd === "number" && Number.isFinite(input.maxPriceUsd)
        ? Math.max(0, Math.min(120, input.maxPriceUsd))
        : defaultFilters.maxPriceUsd,
  };
};

export const sanitizeSpinSpeedProfile = (input: unknown): SpinSpeedProfile => {
  if (input === "cinematic" || input === "balanced" || input === "rapid") {
    return input;
  }
  return fallbackSettings.spinSpeedProfile;
};

export const sanitizeSettings = (input: StoredSettings | null): StoredSettings => {
  if (!input) return fallbackSettings;
  // Imported clients may have no preset identifier. Even a named preset is
  // only a default for missing fields; explicit saved values must survive.
  const matchedPreset = modePresets.find((preset) => preset.id === input.activePreset);
  const enabledSources = Object.fromEntries(sourceKeys.map((source) => [
    source, typeof input.enabledSources?.[source] === "boolean"
      ? input.enabledSources[source] : matchedPreset?.enabledSources[source] ?? defaultEnabledSources[source],
  ])) as EnabledSources;
  const sourceWeights = Object.fromEntries(sourceKeys.map((source) => [
    source, typeof input.sourceWeights?.[source] === "number" && Number.isFinite(input.sourceWeights[source])
      ? Math.max(0, Math.min(3, input.sourceWeights[source])) : matchedPreset?.sourceWeights[source] ?? defaultSourceWeights[source],
  ])) as SourceWeights;
  const weightedMode = typeof input.weightedMode === "boolean" ? input.weightedMode : matchedPreset?.weightedMode ?? fallbackSettings.weightedMode;
  const cooldownSpins = typeof input.cooldownSpins === "number" && Number.isFinite(input.cooldownSpins)
    ? Math.max(0, Math.min(20, Math.round(input.cooldownSpins))) : matchedPreset?.cooldownSpins ?? fallbackSettings.cooldownSpins;
  const presetMatches = Boolean(matchedPreset && matchedPreset.weightedMode === weightedMode && matchedPreset.cooldownSpins === cooldownSpins &&
    sourceKeys.every((source) => enabledSources[source] === matchedPreset.enabledSources[source] && sourceWeights[source] === matchedPreset.sourceWeights[source]));
  return {
    enabledSources,
    sourceWeights,
    weightedMode,
    learningResetAt: input.learningResetAt && Number.isFinite(Date.parse(input.learningResetAt)) ? input.learningResetAt : undefined,
    adaptiveRecommendations: typeof input.adaptiveRecommendations === "boolean" ? input.adaptiveRecommendations : fallbackSettings.adaptiveRecommendations,
    cooldownSpins,
    spinSpeedProfile: sanitizeSpinSpeedProfile(input.spinSpeedProfile),
    reducedSpinAnimation: typeof input.reducedSpinAnimation === "boolean" ? input.reducedSpinAnimation : fallbackSettings.reducedSpinAnimation,
    activePreset: presetMatches ? matchedPreset!.id : "custom",
    filters: sanitizeFilters(input.filters),
  };
};
export const sanitizeSteamImport = (input: StoredSteamImport | null): StoredSteamImport => {
  if (!input) return fallbackSteamImport;
  const parsed = storedSteamImportSchema.safeParse(input);
  if (!parsed.success) return fallbackSteamImport;

  const deduped = new Map<string, GameEntry>();
  parsed.data.steamImportGames.forEach((entry) => {
    const cleaned = entry.name.trim();
    if (!cleaned) return;
    const key = gameIdentity({ ...entry, name: cleaned, source: "steamImport" });
    if (deduped.has(key)) return;
    deduped.set(key, { ...entry, name: cleaned, source: "steamImport" });
  });

  return {
    steamApiKey: parsed.data.steamApiKey,
    steamId: parsed.data.steamId,
    steamImportGames: [...deduped.values()],
  };
};

export const sanitizeExclusions = (input: StoredExclusions | null): StoredExclusions => {
  if (!input) return fallbackExclusions;
  const parsed = storedExclusionsSchema.safeParse(input);
  if (!parsed.success) return fallbackExclusions;

  const completedGames = normalizeGames(parsed.data.completedGames);
  const completedSet = new Set(completedGames.map((name) => name.toLowerCase()));
  const playedGames = normalizeGames(parsed.data.playedGames).filter((name) => !completedSet.has(name.toLowerCase()));

  const normalizeRecords = (entries: GameStatusRecord[]) => {
    const byId = new Map<string, GameStatusRecord>();
    entries.forEach((entry) => {
      const id = entry.id.trim();
      const name = entry.name.trim();
      if (id && name) byId.set(id, { id, name });
    });
    return [...byId.values()];
  };
  const completedRecords = normalizeRecords(parsed.data.completedRecords);
  const completedIds = new Set(completedRecords.map((entry) => entry.id));
  const playedRecords = normalizeRecords(parsed.data.playedRecords).filter((entry) => !completedIds.has(entry.id));

  return {
    excludePlayed: parsed.data.excludePlayed,
    excludeCompleted: parsed.data.excludeCompleted,
    playedGames,
    completedGames,
    playedRecords,
    completedRecords,
  };
};

export const migrateLegacyManualExclusions = (
  exclusions: StoredExclusions,
  manualRecords: ManualGameRecord[],
  rawExclusions: unknown,
): StoredExclusions => {
  const raw = rawExclusions && typeof rawExclusions === "object" && !Array.isArray(rawExclusions)
    ? rawExclusions as Record<string, unknown>
    : {};
  const migrate = (names: string[], existing: GameStatusRecord[], recordField: string) => {
    const identified = [...existing];
    // Once a snapshot has the ID field, an empty array may be an intentional
    // removal. Only attach IDs while first reading a name-only legacy shape.
    if (Object.prototype.hasOwnProperty.call(raw, recordField)) return identified;
    names.forEach((name) => {
      const id = uniqueManualIdForName(manualRecords, name);
      if (id) {
        if (!identified.some((record) => record.id === id)) identified.push({ id, name });
      }
    });
    return identified;
  };
  const completed = migrate(exclusions.completedGames, exclusions.completedRecords, "completedRecords");
  const played = migrate(exclusions.playedGames, exclusions.playedRecords, "playedRecords");
  const completedIds = new Set(completed.map((record) => record.id));
  return {
    ...exclusions,
    // A legacy name may also describe a Steam or trend entry. Keep the original
    // name exclusion while adding the manual ID so renames cannot discard it.
    completedRecords: completed,
    playedRecords: played.filter((record) => !completedIds.has(record.id)),
  };
};

export const sanitizeNotificationSettings = (input: StoredNotificationSettings | null): StoredNotificationSettings => {
  if (!input) return fallbackNotificationSettings;
  const parsed = storedNotificationSettingsSchema.safeParse(input);
  if (!parsed.success) return fallbackNotificationSettings;
  return {
    notificationsEnabled: parsed.data.notificationsEnabled,
    trendNotifications: parsed.data.trendNotifications,
    reminderNotifications: parsed.data.reminderNotifications,
    reminderIntervalMinutes: Math.max(15, Math.min(720, Math.round(parsed.data.reminderIntervalMinutes))),
  };
};

export const sanitizeCloudSync = (input: StoredCloudSync | null): StoredCloudSync => {
  if (!input) return fallbackCloudSync;
  const parsed = storedCloudSyncSchema.safeParse(input);
  if (!parsed.success) return fallbackCloudSync;
  return {
    provider: "githubGist",
    gistId: parsed.data.gistId.trim(),
    gistToken: parsed.data.gistToken.trim(),
  };
};

export const sanitizeThemeMode = (input: ThemeMode | null): ThemeMode => {
  if (input === "light" || input === "dark" || input === "high-contrast" || input === "system") {
    return input;
  }
  return "system";
};

export const sanitizeCloudRestorePoints = (input: CloudRestorePoint[] | null): CloudRestorePoint[] => {
  if (!input) return [];
  const parsed = cloudRestorePointsSchema.safeParse(input);
  if (!parsed.success) return [];
  return parsed.data.slice(0, MAX_CLOUD_RESTORE_POINTS);
};

export const sanitizeAccountProfiles = (input: AccountProfilePreset[] | null): AccountProfilePreset[] => {
  if (!input) return [];
  const parsed = accountProfilesSchema.safeParse(input);
  if (!parsed.success) return [];

  const deduped = new Map<string, AccountProfilePreset>();
  parsed.data.forEach((entry) => {
    const id = entry.id.trim();
    const name = entry.name.trim();
    if (!id || !name) return;
    deduped.set(id, {
      id,
      name,
      updatedAt: entry.updatedAt,
      settings: sanitizeSettings(entry.settings as StoredSettings),
    });
  });
  return [...deduped.values()].slice(0, MAX_PORTABLE_PROFILES);
};
