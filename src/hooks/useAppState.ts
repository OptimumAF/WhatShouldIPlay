import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { attributesSchema, collectionsSchema, journalSchema, spinHistorySchema, type Collection, type JournalEvent, type CloudSyncSnapshot } from "../lib/appSchemas";
import type { SelectionAttributeMap } from "../lib/selection";
import { createWorkspaceReader, unavailableWorkspaceStartup } from "../lib/workspacePersistence";
import {
  sanitizeAccountProfiles,
  sanitizeCloudRestorePoints,
  sanitizeCloudSync,
  sanitizeExclusions,
  migrateLegacyManualExclusions,
  sanitizeFilters,
  sanitizeNotificationSettings,
  sanitizeSettings,
  sanitizeSteamImport,
  sanitizeThemeMode,
  type AccountProfilePreset,
  type AdvancedFilters,
  type BeforeInstallPromptEvent,
  type CloudRestorePoint,
  type EnabledSources,
  type GameStatusRecord,
  type SourceWeights,
  type SpinHistoryItem,
  type SpinSpeedProfile,
  type StoredCloudSync,
  type StoredExclusions,
  type StoredNotificationSettings,
  type StoredSettings,
  type StoredSteamImport,
  type ThemeMode,
  type WorkspaceTab,
} from "../lib/appConfig";
import { normalizeGames } from "../lib/wheel";
import { attachLegacyManualHistoryIds, reconcileManualNames, sanitizeManualRecords, type ManualGameRecord } from "../lib/manualIdentity";
import {
  ATTRIBUTES_STORAGE_KEY,
  COLLECTIONS_STORAGE_KEY,
  JOURNAL_STORAGE_KEY,
  ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY,
  ACCOUNT_PROFILES_STORAGE_KEY,
  CLOUD_SYNC_REFERENCE_STORAGE_KEY,
  CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY,
  CLOUD_SYNC_STORAGE_KEY,
  EXCLUSION_STORAGE_KEY,
  HISTORY_STORAGE_KEY,
  MANUAL_GAMES_STORAGE_KEY,
  MANUAL_RECORDS_STORAGE_KEY,
  NOTIFICATION_STORAGE_KEY,
  ONBOARDING_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  STEAM_IMPORT_STORAGE_KEY,
  THEME_STORAGE_KEY,
} from "../lib/storageKeys";
import type { GameEntry } from "../types";

export const useAppState = () => {
  const [hydrated] = useState(() => {
    let read = <T,>(_key: string, fallback: T): T => fallback;
    let workspaceStartup = unavailableWorkspaceStartup;
    try { const reader = createWorkspaceReader(localStorage); read = reader; workspaceStartup = reader.startup; } catch { /* unavailable storage starts in memory */ }
    const initialSettings = sanitizeSettings(read<StoredSettings | null>(SETTINGS_STORAGE_KEY, null));
    const initialManualGames = normalizeGames(read<unknown[]>(MANUAL_GAMES_STORAGE_KEY, []).filter((value): value is string => typeof value === "string"));
    const manual = sanitizeManualRecords(read<unknown>(MANUAL_RECORDS_STORAGE_KEY, null), initialManualGames);
    const initialHistory = attachLegacyManualHistoryIds(
      read<SpinHistoryItem[]>(HISTORY_STORAGE_KEY, []).flatMap((entry) => {
        const parsed = spinHistorySchema.element.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }), manual);
    const initialSteamImport = { ...sanitizeSteamImport(read<StoredSteamImport | null>(STEAM_IMPORT_STORAGE_KEY, null)), steamApiKey: "" };
    const rawExclusions = read<StoredExclusions | null>(EXCLUSION_STORAGE_KEY, null);
    const initialExclusions = migrateLegacyManualExclusions(sanitizeExclusions(rawExclusions), manual, rawExclusions);
    const initialNotifications = sanitizeNotificationSettings(read<StoredNotificationSettings | null>(NOTIFICATION_STORAGE_KEY, null));
    const initialCloudSync = { ...sanitizeCloudSync(read<StoredCloudSync | null>(CLOUD_SYNC_STORAGE_KEY, null)), gistToken: "" };
    const initialAccountProfiles = sanitizeAccountProfiles(read<AccountProfilePreset[] | null>(ACCOUNT_PROFILES_STORAGE_KEY, null));
    const requestedProfileId = read<string | null>(ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY, null) ?? "";
    const normalizedInitialActiveProfileId = initialAccountProfiles.some((profile) => profile.id === requestedProfileId)
      ? requestedProfileId : initialAccountProfiles[0]?.id ?? "";
    return {
      workspaceStartup, manual, initialSettings, initialHistory, initialSteamImport, initialExclusions, initialNotifications,
      initialCloudSync, initialAccountProfiles, normalizedInitialActiveProfileId,
      initialCloudRestorePoints: sanitizeCloudRestorePoints(read<CloudRestorePoint[] | null>(CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY, null)),
      initialCloudSyncReference: read<string | null>(CLOUD_SYNC_REFERENCE_STORAGE_KEY, null) ?? "",
      initialThemeMode: sanitizeThemeMode(read<ThemeMode | null>(THEME_STORAGE_KEY, null)),
      initialOnboardingDone: read<boolean | null>(ONBOARDING_STORAGE_KEY, null) === true,
      initialAttributes: attributesSchema.catch({}).parse(read(ATTRIBUTES_STORAGE_KEY, {})),
      initialCollections: collectionsSchema.catch([]).parse(read(COLLECTIONS_STORAGE_KEY, [])),
      initialJournal: journalSchema.catch([]).parse(read(JOURNAL_STORAGE_KEY, [])),
    };
  });
  const { initialSettings, initialHistory, initialSteamImport, initialExclusions, initialNotifications, initialCloudSync,
    initialAccountProfiles, normalizedInitialActiveProfileId, initialCloudRestorePoints, initialCloudSyncReference,
    initialThemeMode, initialOnboardingDone, initialAttributes, initialCollections, initialJournal } = hydrated;
  const [manualRecords, setManualRecords] = useState<ManualGameRecord[]>(hydrated.manual);
  const manualGames = useMemo(() => manualRecords.map((record) => record.name), [manualRecords]);
  const setManualGames = useCallback<Dispatch<SetStateAction<string[]>>>((next) => {
    setManualRecords((current) => {
      const currentNames = current.map((record) => record.name);
      const names = typeof next === "function" ? next(currentNames) : next;
      return reconcileManualNames(current, names);
    });
  }, []);
  const [enabledSources, setEnabledSources] = useState<EnabledSources>(initialSettings.enabledSources);
  const [sourceWeights, setSourceWeights] = useState<SourceWeights>(initialSettings.sourceWeights);
  const [weightedMode, setWeightedMode] = useState(initialSettings.weightedMode);
  const [learningResetAt, setLearningResetAt] = useState(initialSettings.learningResetAt);
  const [adaptiveRecommendations, setAdaptiveRecommendations] = useState(initialSettings.adaptiveRecommendations);
  const [cooldownSpins, setCooldownSpins] = useState(initialSettings.cooldownSpins);
  const [spinSpeedProfile, setSpinSpeedProfile] = useState<SpinSpeedProfile>(initialSettings.spinSpeedProfile);
  const [reducedSpinAnimation, setReducedSpinAnimation] = useState(initialSettings.reducedSpinAnimation);
  const [activePreset, setActivePreset] = useState(initialSettings.activePreset);
  const [filters, setFilters] = useState<AdvancedFilters>(() => sanitizeFilters(initialSettings.filters));

  const [attributes, setAttributes] = useState<SelectionAttributeMap>(initialAttributes);
  const [collections, setCollections] = useState<Collection[]>(initialCollections);
  const [journal, setJournal] = useState<JournalEvent[]>(initialJournal);
  const [manualInput, setManualInput] = useState("");
  const [steamImportGames, setSteamImportGames] = useState<GameEntry[]>(initialSteamImport.steamImportGames);
  // Legacy stored credentials are intentionally not loaded into a new browser session.
  const [steamId, setSteamId] = useState(initialSteamImport.steamId);
  const [excludePlayed, setExcludePlayed] = useState(initialExclusions.excludePlayed);
  const [excludeCompleted, setExcludeCompleted] = useState(initialExclusions.excludeCompleted);
  const [playedGames, setPlayedGames] = useState<string[]>(initialExclusions.playedGames);
  const [completedGames, setCompletedGames] = useState<string[]>(initialExclusions.completedGames);
  const [playedRecords, setPlayedRecords] = useState<GameStatusRecord[]>(initialExclusions.playedRecords);
  const [completedRecords, setCompletedRecords] = useState<GameStatusRecord[]>(initialExclusions.completedRecords);
  const [exclusionInput, setExclusionInput] = useState("");
  const [notificationsEnabled, setNotificationsEnabled] = useState(initialNotifications.notificationsEnabled);
  const [trendNotifications, setTrendNotifications] = useState(initialNotifications.trendNotifications);
  const [reminderNotifications, setReminderNotifications] = useState(initialNotifications.reminderNotifications);
  const [reminderIntervalMinutes, setReminderIntervalMinutes] = useState(initialNotifications.reminderIntervalMinutes);
  const [notificationStatus, setNotificationStatus] = useState("");
  const [freshTrendsNotice, setFreshTrendsNotice] = useState(false);
  const [cloudProvider] = useState<StoredCloudSync["provider"]>(initialCloudSync.provider);
  const [gistId, setGistId] = useState(initialCloudSync.gistId);
  const [gistToken, setGistToken] = useState("");
  const [cloudSyncStatus, setCloudSyncStatus] = useState("");
  const [cloudSyncLoading, setCloudSyncLoading] = useState(false);
  const [accountProfiles, setAccountProfiles] = useState<AccountProfilePreset[]>(initialAccountProfiles);
  const [activeAccountProfileId, setActiveAccountProfileId] = useState(normalizedInitialActiveProfileId);
  const [accountProfileDraftName, setAccountProfileDraftName] = useState("");
  const [cloudSyncReferenceAt, setCloudSyncReferenceAt] = useState(initialCloudSyncReference);
  const [cloudRestorePoints, setCloudRestorePoints] = useState<CloudRestorePoint[]>(initialCloudRestorePoints);
  const [pendingCloudConflictSnapshot, setPendingCloudConflictSnapshot] = useState<CloudSyncSnapshot | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [updateInProgress, setUpdateInProgress] = useState(false);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initialThemeMode);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("play");
  const [isMobileLayout, setIsMobileLayout] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(!initialOnboardingDone);
  const [onboardingStep, setOnboardingStep] = useState(0);

  return {
    workspaceStartup: hydrated.workspaceStartup,
    initialHistory,
    settings: {
      enabledSources,
      setEnabledSources,
      sourceWeights,
      setSourceWeights,
      weightedMode,
      setWeightedMode,
      learningResetAt, setLearningResetAt,
      adaptiveRecommendations,
      setAdaptiveRecommendations,
      cooldownSpins,
      setCooldownSpins,
      spinSpeedProfile,
      setSpinSpeedProfile,
      reducedSpinAnimation,
      setReducedSpinAnimation,
      activePreset,
      setActivePreset,
      filters,
      setFilters,
    },
    library: {
      attributes, setAttributes, collections, setCollections, journal, setJournal,
      manualInput,
      setManualInput,
      manualGames,
      setManualGames,
      manualRecords,
      setManualRecords,
      steamImportGames,
      setSteamImportGames,
      steamId,
      setSteamId,
    },
    exclusions: {
      excludePlayed,
      setExcludePlayed,
      excludeCompleted,
      setExcludeCompleted,
      playedGames,
      setPlayedGames,
      completedGames,
      setCompletedGames,
      playedRecords,
      setPlayedRecords,
      completedRecords,
      setCompletedRecords,
      exclusionInput,
      setExclusionInput,
    },
    notifications: {
      notificationsEnabled,
      setNotificationsEnabled,
      trendNotifications,
      setTrendNotifications,
      reminderNotifications,
      setReminderNotifications,
      reminderIntervalMinutes,
      setReminderIntervalMinutes,
      notificationStatus,
      setNotificationStatus,
    },
    cloud: {
      cloudProvider,
      gistId,
      setGistId,
      gistToken,
      setGistToken,
      cloudSyncStatus,
      setCloudSyncStatus,
      cloudSyncLoading,
      setCloudSyncLoading,
      accountProfiles,
      setAccountProfiles,
      activeAccountProfileId,
      setActiveAccountProfileId,
      accountProfileDraftName,
      setAccountProfileDraftName,
      cloudSyncReferenceAt,
      setCloudSyncReferenceAt,
      cloudRestorePoints,
      setCloudRestorePoints,
      pendingCloudConflictSnapshot,
      setPendingCloudConflictSnapshot,
    },
    runtime: {
      installPrompt,
      setInstallPrompt,
      swUpdateReady,
      setSwUpdateReady,
      updateInProgress,
      setUpdateInProgress,
      dismissedUpdate,
      setDismissedUpdate,
      freshTrendsNotice,
      setFreshTrendsNotice,
    },
    layout: {
      sidebarOpen,
      setSidebarOpen,
      themeMode,
      setThemeMode,
      activeTab,
      setActiveTab,
      isMobileLayout,
      setIsMobileLayout,
      showOnboarding,
      setShowOnboarding,
      onboardingStep,
      setOnboardingStep,
    },
  };
};
