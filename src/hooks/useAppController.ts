import type { CatalogPanelProps } from "../features/library/CatalogPanel";
import type { CatalogEditState, CatalogUndo } from "../lib/catalogEdits";
import { createManualRecord } from "../lib/manualIdentity";
import { validManualTitle } from "../lib/manualImportPreview";
import { appendEvent, eventFor } from "../lib/journal";
import { usePlayJournal } from "./usePlayJournal";
import type { SpinHistoryItem } from "../lib/appConfig";
import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeGames } from "../lib/wheel";
import { formatList, formatOdds } from "../lib/appUtils";
import { fetchTopGames } from "../lib/appSchemas";
import {
  onboardingSteps,
  sanitizeAccountProfiles,
  sanitizeExclusions,
  sanitizeFilters,
  sanitizeNotificationSettings,
  sanitizeSettings,
  sanitizeSteamImport,
  sourceKeys,
  type AdvancedFilters,
  type EnabledSources,
  type SourceWeights,
  type SpinSpeedProfile,
} from "../lib/appConfig";
import { useStoredSettingsState } from "./useStoredSettingsState";
import { useSpinController } from "./useSpinController";
import { useLibraryActions } from "./useLibraryActions";
import { useRuntimeActions } from "./useRuntimeActions";
import { useCloudWorkspace } from "./useCloudWorkspace";
import { useFeedbackCenter } from "./useFeedbackCenter";
import { useShellLayoutEffects } from "./useShellLayoutEffects";
import { useRuntimeEffects } from "./useRuntimeEffects";
import { useModalFocusEffects } from "./useModalFocusEffects";
import { useActiveProfileSelection } from "./useActiveProfileSelection";
import { useNavigationActions } from "./useNavigationActions";
import { usePersistenceBridge } from "./usePersistenceBridge";
import { useGamePoolData } from "./useGamePoolData";
import { useUiDerivedData } from "./useUiDerivedData";
import { useAppState } from "./useAppState";
import { useSettingsInteractions } from "./useSettingsInteractions";
import { useAppShellLayoutProps } from "./useAppShellLayoutProps";
import {
  SW_NOTIFICATION_PREFS_MESSAGE,
  SW_SKIP_WAITING_MESSAGE,
  SW_TOP_GAMES_UPDATED_MESSAGE,
  SW_UPDATE_READY_EVENT,
} from "../lib/pwa";
import type { SettingsContentProps } from "../features/settings/SettingsContent";
import type { MainContentPanelsProps } from "../features/layout/MainContentPanels";
import { ONBOARDING_STORAGE_KEY } from "../lib/storageKeys";
import type { SourceId } from "../types";

export const useAppController = () => {
  const { t, i18n } = useTranslation();
  const sourceLabelList = useCallback((sources: SourceId[]) =>
    formatList(sources.map(source => t(`sourceNames.${source}`))), [t]);
  const { workspaceStartup, initialHistory, settings, library, exclusions, notifications, cloud, runtime, layout } = useAppState();
  const {
    enabledSources, setEnabledSources, sourceWeights, setSourceWeights, weightedMode, setWeightedMode,
    learningResetAt, setLearningResetAt, adaptiveRecommendations, setAdaptiveRecommendations, cooldownSpins, setCooldownSpins, spinSpeedProfile,
    setSpinSpeedProfile, reducedSpinAnimation, setReducedSpinAnimation, activePreset, setActivePreset, filters, setFilters,
  } = settings;
  const {
    attributes, setAttributes, collections, setCollections, journal, setJournal,
    manualInput, setManualInput, manualGames, setManualGames, manualRecords, setManualRecords, steamImportGames, setSteamImportGames,
    steamId, setSteamId,
  } = library;
  const {
    excludePlayed, setExcludePlayed, excludeCompleted, setExcludeCompleted, playedGames, setPlayedGames,
    completedGames, setCompletedGames, playedRecords, setPlayedRecords, completedRecords, setCompletedRecords,
    exclusionInput, setExclusionInput,
  } = exclusions;
  const [catalogUndo, setCatalogUndo] = useState<CatalogUndo | null>(null);
  const {
    notificationsEnabled, setNotificationsEnabled, trendNotifications, setTrendNotifications, reminderNotifications,
    setReminderNotifications, reminderIntervalMinutes, setReminderIntervalMinutes, notificationStatus, setNotificationStatus,
  } = notifications;
  const {
    cloudProvider, gistId, setGistId, gistToken, setGistToken, cloudSyncStatus, setCloudSyncStatus,
    cloudSyncLoading, setCloudSyncLoading, accountProfiles, setAccountProfiles, activeAccountProfileId,
    setActiveAccountProfileId, accountProfileDraftName, setAccountProfileDraftName, cloudSyncReferenceAt,
    setCloudSyncReferenceAt, cloudRestorePoints, setCloudRestorePoints, pendingCloudConflictSnapshot,
    setPendingCloudConflictSnapshot,
  } = cloud;
  const {
    installPrompt, setInstallPrompt, swUpdateReady, setSwUpdateReady, updateInProgress, setUpdateInProgress,
    dismissedUpdate, setDismissedUpdate, freshTrendsNotice, setFreshTrendsNotice,
  } = runtime;
  const {
    sidebarOpen, setSidebarOpen, themeMode, setThemeMode,
    activeTab, setActiveTab, isMobileLayout, setIsMobileLayout, showOnboarding, setShowOnboarding,
    onboardingStep, setOnboardingStep,
  } = layout;
  const {
    toasts,
    screenReaderPolite,
    screenReaderAssertive,
    dismissToast,
    announceForScreenReader,
    pushToast,
  } = useFeedbackCenter();

  const outcomes = usePlayJournal({attributes, setAttributes, journal, setJournal, learningResetAt, playedRecords, setPlayedRecords, completedRecords, setCompletedRecords});
  const [past, setPast] = useState<SpinHistoryItem | null>(null);
  const {
    rotation,
    spinning,
    wheelGames, wheelIndex, decisionTrace,
    wheelSpinDurationMs,
    winner,
    winnerMeta,
    showWinnerPopup,
    winnerPulse,
    spinHistory,
    setShowWinnerPopup,
    setSpinHistory,
    spin,
    onSpinEnd,
    clearHistory,
  } = useSpinController<SourceId>({
    initialHistory,
    onWinnerResolved: (selectedWinner, meta) => {
      setPast(null);
      if (meta.id) {
        const chosen = eventFor({id:meta.id, name:selectedWinner},"chosen",new Date().toISOString());
        setJournal(events => appendEvent(events, chosen));
      }
      announceForScreenReader(
        "success",
        t("messages.winnerAnnouncement", {name: selectedWinner, odds: formatOdds(meta.odds), sources: sourceLabelList(meta.sources)}),
      );
    },
  });
  const receiptTrigger = useRef<HTMLElement | null>(null);
  const winnerPopupCloseRef = useRef<HTMLButtonElement | null>(null);
  const winnerPopupRef = useRef<HTMLDivElement | null>(null);
  const onboardingCardRef = useRef<HTMLDivElement | null>(null);

  const topGamesQuery = useQuery({
    queryKey: ["top-games"],
    queryFn: ({ client, queryKey, signal }) => fetchTopGames(client.getQueryData(queryKey), signal),
    staleTime: 1000 * 60 * 10,
  });

  const topGames = topGamesQuery.data;

  const {
    previewSelection, categoryUnknownExcludedCount, catalog, basePoolCount, filterReasonCounts, invalidFilterRange, filterTagUnavailable, unknownExcludedCount,
    behaviorSignalsCount,
    suggestedSourceWeights,
    availableTags,
    activePool,
    adaptivePoolWeights,
    filterExcludedCount,
    snoozedCount, statusExcludedCount,
    cooldownExcludedCount,
    advancedFilterExhausted,
    statusExhausted,
    cooldownSaturated,
  } = useGamePoolData({
    attributes, collections, journal, learningResetAt,
    topGames,
    manualRecords,
    steamImportGames,
    enabledSources,
    sourceWeights,
    weightedMode,
    playedGames,
    completedGames,
    playedRecords,
    completedRecords,
    spinHistory,
    adaptiveRecommendations,
    filters,
    setFilters,
    excludePlayed,
    excludeCompleted,
    cooldownSpins,
  });

  const persistence = usePersistenceBridge({
    workspaceStartup,
    attributes, collections, journal, learningResetAt,
    enabledSources,
    sourceWeights,
    weightedMode,
    adaptiveRecommendations,
    cooldownSpins,
    spinSpeedProfile,
    reducedSpinAnimation,
    activePreset,
    filters,
    spinHistory,
    manualGames,
    manualRecords,
    steamId,
    steamImportGames,
    excludePlayed,
    excludeCompleted,
    playedGames,
    completedGames,
    playedRecords,
    completedRecords,
    notificationsEnabled,
    trendNotifications,
    reminderNotifications,
    reminderIntervalMinutes,
    cloudProvider,
    gistId,
    accountProfiles,
    activeAccountProfileId,
    cloudRestorePoints,
    cloudSyncReferenceAt,
    themeMode,
  });

  useActiveProfileSelection({
    accountProfiles,
    activeAccountProfileId,
    setActiveAccountProfileId,
  });

  useShellLayoutEffects({
    themeMode,
    setIsMobileLayout,
    activeTab,
    setActiveTab,
    isMobileLayout,
    showOnboarding,
    sidebarOpen,
    setSidebarOpen,
    onboardingStep,
    onboardingSteps,
  });

  useRuntimeEffects({
    t,
    pushToast,
    topGamesIsError: topGamesQuery.isError,
    topGamesError: topGamesQuery.error,
    notificationsEnabled,
    trendNotifications,
    reminderNotifications,
    reminderIntervalMinutes,
    setNotificationsEnabled,
    setNotificationStatus,
    setFreshTrendsNotice,
    setInstallPrompt,
    setSwUpdateReady,
    setDismissedUpdate,
    setUpdateInProgress,
    notificationPrefsMessageType: SW_NOTIFICATION_PREFS_MESSAGE,
    topGamesUpdatedMessageType: SW_TOP_GAMES_UPDATED_MESSAGE,
    updateReadyEventName: SW_UPDATE_READY_EVENT,
  });

  const { completeOnboarding, closeSettings, handleSidebarToggle, handleOpenQuickTour, handleHeaderTabChange } = useNavigationActions({
    activeTab,
    isMobileLayout,
    setShowOnboarding,
    setOnboardingStep,
    setActiveTab,
    setSidebarOpen,
    pushToast,
    t,
    onboardingStorageKey: ONBOARDING_STORAGE_KEY,
  });

  useModalFocusEffects({
    receiptTrigger,
    showWinnerPopup,
    winnerPopupRef,
    winnerPopupCloseRef,
    setShowWinnerPopup,
    showOnboarding,
    onboardingCardRef,
    setShowOnboarding,
  });


  const {
    markCustom,
    applyPreset,
    applySuggestedWeights,
    addManualGames,
    clearManualGames,
    markGamesPlayed,
    markGamesCompleted,
    removePlayedGame,
    removeCompletedGame,
    addExclusionFromInput,
  } = useLibraryActions<EnabledSources, SourceWeights>({
    normalizeGames,
    t,
    pushToast,
    suggestedSourceWeights,
    weightedMode,
    manualInput,
    exclusionInput,
    completedGames,
    setActivePreset,
    setEnabledSources,
    setSourceWeights,
    setWeightedMode,
    setCooldownSpins,
    setManualInput,
    setManualGames,
    setPlayedGames,
    setCompletedGames,
    setExclusionInput,
  });
  const renameManualGame = useCallback((id: string, name: string) => {
    const cleaned = name.trim();
    if (!cleaned) return;
    setManualRecords((current) => current.map((record) =>
      record.id === id ? { ...record, name: cleaned } : record));
    setPlayedRecords((current) => current.map((record) => record.id === id ? { ...record, name: cleaned } : record));
    setCompletedRecords((current) => current.map((record) => record.id === id ? { ...record, name: cleaned } : record));
    markCustom();
  }, [markCustom, setCompletedRecords, setManualRecords, setPlayedRecords]);
  const addManualFromLibrary = () => {
    const names = manualInput.split(/\r?\n|,/).map(name => name.trim()).filter(Boolean);
    const spanish = i18n.resolvedLanguage?.startsWith("es");
    if (!names.length) return;
    if (names.some(name => !validManualTitle(name))) {
      pushToast("error", spanish ? "Corrige los títulos no válidos antes de añadirlos." : "Correct invalid game titles before adding.");
      return;
    }
    const before: CatalogEditState = { manualRecords, attributes, collections, playedRecords, completedRecords, playedGames, completedGames, journal };
    const next = { ...before, manualRecords: [...manualRecords, ...names.map(createManualRecord)] };
    if (!persistence.beginTransaction(() => {
      setManualRecords(manualRecords);
      setManualInput(manualInput);
      setActivePreset(activePreset);
      setCatalogUndo(catalogUndo);
      pushToast("error", spanish ? "Error al guardar. Se restauraron los registros originales." : "Save failed. Original records restored.");
    })) {
      pushToast("error", spanish ? "El espacio está ocupado o sin guardar. Reintenta después de guardar." : "The workspace is busy or unsaved. Retry after saving.");
      return;
    }
    setManualRecords(next.manualRecords);
    setManualInput("");
    markCustom();
    setCatalogUndo({before, after:next, manual:true});
  };
  const markResolved = (kind: "played" | "completed", receipt = winnerMeta) => {
    if (!receipt?.id) {
      if (receipt?.name) (kind === "played" ? markGamesPlayed : markGamesCompleted)([receipt.name]);
      return;
    }
    outcomes.record({ id: receipt.id, name: receipt.name }, kind);
  };
  const { handleInstall, applyServiceWorkerUpdate, setNotificationsEnabledWithPermission } = useRuntimeActions({
    installPrompt,
    skipWaitingMessageType: SW_SKIP_WAITING_MESSAGE,
    clearInstallPrompt: () => setInstallPrompt(null),
    setUpdateInProgress,
    setSwUpdateReady,
    setNotificationsEnabled,
    setNotificationStatus,
  });

  const { currentSettingsSnapshot, applyStoredSettings } = useStoredSettingsState<
    EnabledSources,
    SourceWeights,
    SpinSpeedProfile,
    AdvancedFilters
  >({
    learningResetAt, setLearningResetAt,
    enabledSources,
    sourceWeights,
    weightedMode,
    adaptiveRecommendations,
    cooldownSpins,
    spinSpeedProfile,
    reducedSpinAnimation,
    activePreset,
    filters,
    sanitizeFilters: (value) => sanitizeFilters(value),
    setEnabledSources,
    setSourceWeights,
    setWeightedMode,
    setAdaptiveRecommendations,
    setCooldownSpins,
    setSpinSpeedProfile,
    setReducedSpinAnimation,
    setActivePreset,
    setFilters,
  });

  const {
    buildCloudSnapshot, applyCloudSnapshot, pushCloudRestorePoint, mergePendingCloudConflict,
    dismissCloudConflict,
    applyPendingCloudConflict,
    createAccountProfile,
    saveCurrentToActiveProfile,
    applyActiveAccountProfile,
    deleteActiveAccountProfile,
    pushCloudSync,
    createCloudSyncGist,
    pullCloudSync,
    cloudProfileOptions,
    cloudReferenceLabel,
    cloudConflict,
    cloudRestorePointOptions,
    onRestorePoint,
    onClearRestorePoints,
  } = useCloudWorkspace({
    attributes, setAttributes, collections, setCollections, journal, setJournal,
    t,
    pushToast,
    currentSettingsSnapshot,
    applyStoredSettings,
    spinHistory,
    setSpinHistory,
    manualGames,
    manualRecords,
    setManualRecords,
    steamId,
    setSteamId,
    steamImportGames,
    setSteamImportGames,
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
    notificationsEnabled,
    setNotificationsEnabled,
    trendNotifications,
    setTrendNotifications,
    reminderNotifications,
    setReminderNotifications,
    reminderIntervalMinutes,
    setReminderIntervalMinutes,
    activeAccountProfileId,
    setActiveAccountProfileId,
    accountProfiles,
    setAccountProfiles,
    accountProfileDraftName,
    setAccountProfileDraftName,
    gistId,
    setGistId,
    gistToken,
    setCloudSyncStatus,
    setCloudSyncLoading,
    cloudSyncReferenceAt,
    setCloudSyncReferenceAt,
    cloudRestorePoints,
    setCloudRestorePoints,
    pendingCloudConflictSnapshot,
    setPendingCloudConflictSnapshot,
    sanitizeSettings,
    sanitizeSteamImport,
    sanitizeExclusions,
    sanitizeNotifications: sanitizeNotificationSettings,
    sanitizeAccountProfiles,
  });

  const disconnectCloudSync = useCallback(() => {
    setGistToken("");
    setGistId("");
    setCloudSyncReferenceAt("");
    setPendingCloudConflictSnapshot(null);
    setCloudSyncStatus(t("messages.cloudDisconnected"));
  }, [setCloudSyncReferenceAt, setCloudSyncStatus, setGistId, setGistToken, setPendingCloudConflictSnapshot, t]);

  const displaySpinHistory = useMemo(() => {
    const names = new Map(manualRecords.map((record) => [record.id, record.name]));
    return spinHistory.map((item) => ({ ...item, name: item.id ? names.get(item.id) ?? item.name : item.name }));
  }, [manualRecords, spinHistory]);
  const {
    showSettingsPane,
    showPlayPane,
    showLibraryPane,
    showHistoryPane,
    settingsSidebarVisible,
    settingsSheetMode,
    settingsTabActive,
    historyDisplayItems,
    presetCards,
    sourceCards,
    sourceWeightRows,
    spinSpeedOptions,
    sourceLoadError,
    exclusionSummarySuffix,
    cooldownExcludedSuffix,
    effectiveSpinDurationMs,
    spinMotion,
  } = useUiDerivedData({
    t,
    activeTab,
    isMobileLayout,
    sidebarOpen,
    spinHistory: displaySpinHistory,
    sourceLabelList,
    formatOdds,
    topGames,
    topGamesIsLoading: topGamesQuery.isLoading,
    topGamesIsError: topGamesQuery.isError,
    topGamesError: topGamesQuery.error,
    enabledSources,
    manualGamesCount: manualGames.length,
    steamImportGamesCount: steamImportGames.length,
    sourceWeights,
    suggestedSourceWeights,
    filterExcludedCount,
    statusExcludedCount,
    cooldownSpins,
    cooldownExcludedCount,
    spinSpeedProfile,
    reducedSpinAnimation,
  });
  const {
    onApplyPreset,
    onToggleSource,
    onWeightedModeChange,
    onCooldownSpinsChange,
    onAdaptiveRecommendationsChange,
    onSpinSpeedProfileChange,
    onReducedSpinAnimationChange,
    onSourceWeightChange,
    onPlatformChange,
    onTagChange,
    onLengthChange,
    onReleaseFromChange,
    onReleaseToChange,
    onMaxPriceChange,
    onFreeOnlyChange,
    onResetFilters,
    onAddPlayed,
    onAddCompleted,
    onClearPlayed,
    onClearCompleted,
    onNotificationsEnabledChange,
  } = useSettingsInteractions({
    applyPreset,
    markCustom,
    setEnabledSources,
    setWeightedMode,
    setCooldownSpins,
    setAdaptiveRecommendations,
    setSpinSpeedProfile,
    setReducedSpinAnimation,
    setSourceWeights,
    setFilters,
    addExclusionFromInput,
    setPlayedGames,
    setCompletedGames,
    setPlayedRecords,
    setCompletedRecords,
    setNotificationsEnabledWithPermission,
  });

  const handleSpin = (instant = false, chosenId?: string) => {
    // A spinning button becomes disabled and can lose focus well before
    // the receipt mounts. Keep the initiating control for keyboard return.
    if (!spinning) {
      receiptTrigger.current = document.activeElement instanceof HTMLButtonElement
        ? document.activeElement : document.querySelector(".play-stage-actions button");
    }
    spin({
      chosenId,
      activePool,
      weightedMode,
      adaptiveRecommendations,
      adaptivePoolWeights,
      spinMotion,
      fallbackDurationMs: instant ? 0 : effectiveSpinDurationMs,
    });
  };

  const settingsContentProps: SettingsContentProps = {
    presetCards,
    activePreset,
    onApplyPreset,
    sourceCards,
    onToggleSource,
    weightedMode,
    onWeightedModeChange,
    cooldownSpins,
    onCooldownSpinsChange,
    adaptiveRecommendations,
    onAdaptiveRecommendationsChange,
    onApplySuggestedWeights: applySuggestedWeights,
    behaviorSignalsCount,
    spinSpeedProfile,
    spinSpeedOptions,
    onSpinSpeedProfileChange,
    effectiveSpinDurationMs,
    reducedSpinAnimation,
    onReducedSpinAnimationChange,
    sourceWeightRows,
    onSourceWeightChange,
    loadingData: topGamesQuery.isLoading,
    loadingError: sourceLoadError,
    filters,
    availableTags,
    onPlatformChange,
    onTagChange,
    onLengthChange,
    onReleaseFromChange,
    onReleaseToChange,
    onMaxPriceChange,
    onFreeOnlyChange,
    onResetFilters,
    excludePlayed,
    excludeCompleted,
    exclusionInput,
    playedGames,
    completedGames,
    playedRecords,
    completedRecords,
    onExcludePlayedChange: setExcludePlayed,
    onExcludeCompletedChange: setExcludeCompleted,
    onExclusionInputChange: setExclusionInput,
    onAddPlayed,
    onAddCompleted,
    onRemovePlayed: removePlayedGame,
    onRemoveCompleted: removeCompletedGame,
    onRemovePlayedRecord: (id) => setPlayedRecords((current) => current.filter((record) => record.id !== id)),
    onRemoveCompletedRecord: (id) => setCompletedRecords((current) => current.filter((record) => record.id !== id)),
    onClearPlayed,
    onClearCompleted,
    notificationsEnabled,
    trendNotifications,
    reminderNotifications,
    reminderIntervalMinutes,
    notificationStatus,
    onNotificationsEnabledChange,
    onTrendNotificationsChange: setTrendNotifications,
    onReminderNotificationsChange: setReminderNotifications,
    onReminderIntervalChange: setReminderIntervalMinutes,
    gistToken,
    gistId,
    cloudSyncLoading,
    cloudSyncStatus,
    onGistTokenChange: setGistToken,
    onGistIdChange: (value) => {
      if (value.trim() !== gistId.trim()) {
        setCloudSyncReferenceAt(""); setPendingCloudConflictSnapshot(null); setCloudSyncStatus("");
      }
      setGistId(value);
    },
    onCreateGistPush: createCloudSyncGist,
    onPushSync: pushCloudSync,
    onPullSync: pullCloudSync,
    onDisconnect: disconnectCloudSync,
    activeAccountProfileId,
    accountProfiles: cloudProfileOptions,
    accountProfileDraftName,
    onActiveAccountProfileChange: setActiveAccountProfileId,
    onAccountProfileDraftNameChange: setAccountProfileDraftName,
    onCreateProfile: createAccountProfile,
    onSaveCurrentToActive: saveCurrentToActiveProfile,
    onApplyActive: applyActiveAccountProfile,
    onDeleteActive: deleteActiveAccountProfile,
    cloudReferenceLabel,
    cloudConflict,
    onKeepLocal: dismissCloudConflict,
    onApplyRemote: applyPendingCloudConflict,
    cloudRestorePointOptions,
    onRestorePoint,
    onClearRestorePoints,
  };

  const mainContentProps: MainContentPanelsProps = {
    showPlayPane,
    recovery: {
      basePoolCount, filterReasonCounts, invalidFilterRange, filterTagUnavailable, unknownExcludedCount,
      snoozedCount, statusExcludedCount, cooldownExcludedCount, filters,
      loading: topGamesQuery.isLoading, unavailable: topGamesQuery.isError,
      retry: () => void topGamesQuery.refetch(),
      change: (patch) => { setFilters((value) => ({ ...value, ...patch })); markCustom(); },
      shorten: () => { setCooldownSpins(0); markCustom(); },
    },
    activePoolCount: activePool.length,
    activePresetLabel:
      presetCards.find((preset) => preset.id === activePreset)?.label ??
      t("modePreset.balanced.label"),
    enabledSourceLabels: sourceKeys
      .filter((source) => enabledSources[source])
      .map((source) => t(`sourceNames.${source}`)),
    weightedMode,
    cooldownSpins,
    exclusionSummarySuffix,
    cooldownExcludedSuffix,
    advancedFilterExhausted,
    statusExhausted,
    cooldownSaturated,
    games: wheelGames ?? activePool.map((candidate) => candidate.name),
    rotation,
    spinning,
    spinDurationMs: wheelSpinDurationMs ?? effectiveSpinDurationMs,
    onSpinEnd,
    onSpin: () => handleSpin(),
    onClearHistory: clearHistory,
    winner,
    winnerMeta,
    formatSourceList: sourceLabelList,
    formatOdds,
    onMarkPlayed: () => markResolved("played"),
    onMarkCompleted: () => markResolved("completed"),
    onOpenLibrary: () => handleHeaderTabChange("library"),
    onOpenSettings: () => handleHeaderTabChange("settings"),
    showLibraryPane,
    manualInput,
    manualRecords,
    onRenameManual: renameManualGame,
    onManualInputChange: setManualInput,
    onAddManual: addManualFromLibrary,
    onClearManual: clearManualGames,
    showHistoryPane,
    historyDisplayItems,
  };

  const shellLayoutProps = useAppShellLayoutProps({
    t,
    sidebarOpen,
    settingsSidebarVisible,
    activeTab,
    settingsTabActive,
    themeMode,
    installAvailable: Boolean(installPrompt),
    swUpdateReady,
    dismissedUpdate,
    updateInProgress,
    freshTrendsNotice,
    settingsSheetMode,
    showSettingsPane,
    showOnboarding,
    onboardingStep,
    onboardingSteps,
    toasts,
    winner: past?.name ?? winner,
    winnerMeta: past ?? winnerMeta,
    winnerPulse,
    showWinnerPopup,
    winnerPopupRef,
    winnerPopupCloseRef,
    onboardingCardRef,
    screenReaderPolite,
    screenReaderAssertive,
    onToggleSidebar: handleSidebarToggle,
    onOpenQuickTour: handleOpenQuickTour,
    onInstall: handleInstall,
    onThemeModeChange: setThemeMode,
    onTabChange: handleHeaderTabChange,
    onApplyServiceWorkerUpdate: applyServiceWorkerUpdate,
    onDismissUpdate: () => setDismissedUpdate(true),
    onDismissFreshTrends: () => setFreshTrendsNotice(false),
    onCloseSettings: closeSettings,
    onStepSelect: setOnboardingStep,
    onSkipOnboarding: () => completeOnboarding(),
    onBackOnboarding: () => setOnboardingStep((current) => current - 1),
    onNextOnboarding: () => setOnboardingStep((current) => current + 1),
    onFinishOnboarding: () => completeOnboarding("play"),
    onDismissToast: dismissToast,
    formatSourceList: sourceLabelList,
    formatOdds,
    onCloseWinner: () => setShowWinnerPopup(false),
    onMarkWinnerPlayed: () => markResolved("played", past ?? winnerMeta),
    onMarkWinnerCompleted: () => markResolved("completed", past ?? winnerMeta),
  });

  return {
    room: {
      learningResetAt, resetLearning: () => setLearningResetAt(new Date().toISOString()),
      outcomes, history: spinHistory, setHistory: setSpinHistory,
      showReceipt: (entry?: SpinHistoryItem) => {
        if (!entry && !winnerMeta) return;
        receiptTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPast(entry ?? null);
        setShowWinnerPopup(true);
      },
      workspace: {
        buildSnapshot: buildCloudSnapshot, applySnapshot: applyCloudSnapshot, pushRestorePoint: pushCloudRestorePoint,
        restorePoints: cloudRestorePoints, profiles: accountProfiles, activeProfileId: activeAccountProfileId,
        setProfiles: setAccountProfiles, setActiveProfileId: setActiveAccountProfileId, currentSettings: currentSettingsSnapshot,
        useCollection: (id: string) => {
          setFilters(current => ({ ...current, collectionId: id }));
          markCustom();
          handleHeaderTabChange("play");
        },
        applySettings: applyStoredSettings, collections, setCollections, journal, setJournal, catalog, persistence,
      },
      previewCount: (draft: AdvancedFilters) => previewSelection(draft).activePool.length, availableTags,
      commitChoice: (id: string) => handleSpin(true, id),
      wheelIndex, decisionTrace, categoryUnknownExcludedCount, instantPick: () => handleSpin(true), adaptiveRecommendations,
      mergePendingCloudConflict, attributes, setAttributes, activePool, adaptivePoolWeights, filters, setFilters,
      catalogProps: {
        catalog, manualRecords, setManualRecords, attributes, setAttributes, collections, setCollections,
        playedRecords, setPlayedRecords, completedRecords, setCompletedRecords, playedGames, setPlayedGames, completedGames, setCompletedGames,
        journal, setJournal, undo:catalogUndo, setUndo:setCatalogUndo, persistence,
        onFavorite: (game, favorite) => outcomes.record(game, "favorite", { favorite }),
        onTransferFilters: next => {
          setFilters(current => ({...current, ...next}));
          markCustom();
          handleHeaderTabChange("play");
          requestAnimationFrame(() => document.querySelector<HTMLElement>(".task-trigger.is-active")?.focus());
        },
      } satisfies CatalogPanelProps,
      themeMode, setThemeMode, topGames, fetchingTrends: topGamesQuery.isFetching, trendsFailed: topGamesQuery.isError,
      retryTrends: () => topGamesQuery.refetch({ cancelRefetch: false }),
      openSettings: () => handleHeaderTabChange("settings"),
      steamImportGames,
      applySteamImport: (games: typeof steamImportGames) => {
        if (!persistence.beginTransaction(() => {
          setSteamImportGames(steamImportGames);
          setEnabledSources(enabledSources);
          setActivePreset(activePreset);
        })) return false;
        setSteamImportGames(games);
        if (games.length) setEnabledSources(current => ({ ...current, steamImport: true }));
        markCustom();
        return true;
      },
      manualInput, setManualInput,
      startWithList: () => {
        if (!/[^,\s]/.test(manualInput)) return;
        addManualGames();
        setEnabledSources({ manual: true, steamImport: false, itchio: false, steamdb: false, steamcharts: false, twitchmetrics: false });
        setWeightedMode(false);
        completeOnboarding("play");
      },
      openImport: () => completeOnboarding("settings"),
    },
    ...shellLayoutProps,
    settingsContentProps,
    mainContentProps,
  };
};
