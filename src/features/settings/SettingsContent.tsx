import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { SteamImportPanel } from "./SteamImportPanel";
import { FiltersPanel } from "./FiltersPanel";
import { ExclusionsPanel } from "./ExclusionsPanel";
import { NotificationsPanel } from "./NotificationsPanel";
import { useRoom } from "../RoomContext";
import { LocalWorkspacePanel } from "./LocalWorkspacePanel";
import { CloudSyncPanel } from "./CloudSyncPanel";
import { SourceCatalogPanel } from "./SourceCatalogPanel";
import { SelectionRulesPanel } from "./SelectionRulesPanel";
import type { AdvancedFilters, GameStatusRecord, SourceToggleKey, SpinSpeedProfile } from "../../lib/appConfig";
import { useTranslation } from "react-i18next";

interface PresetCard {
  id: string;
  label: string;
  description: string;
}

interface SourceCard {
  source: SourceToggleKey;
  label: string;
  enabled: boolean;
  loadedCount: number;
  loading: boolean;
  fetchedAt: string | null;
  note?: string;
}

interface SourceWeightRow {
  source: SourceToggleKey;
  label: string;
  value: number;
  suggested: number;
}

interface SpinSpeedOption {
  id: SpinSpeedProfile;
  label: string;
}

interface CloudProfileOption {
  id: string;
  name: string;
  updatedAtLabel: string;
}

interface CloudConflictState {
  remoteLabel: string;
  localLabel: string;
}

interface CloudRestorePointOption {
  id: string;
  timestampLabel: string;
  reason: string;
}

export interface SettingsContentProps {
  presetCards: PresetCard[];
  activePreset: string;
  onApplyPreset: (presetId: string) => void;
  sourceCards: SourceCard[];
  onToggleSource: (source: SourceToggleKey) => void;
  weightedMode: boolean;
  onWeightedModeChange: (value: boolean) => void;
  cooldownSpins: number;
  onCooldownSpinsChange: (value: number) => void;
  adaptiveRecommendations: boolean;
  onAdaptiveRecommendationsChange: (value: boolean) => void;
  onApplySuggestedWeights: () => void;
  behaviorSignalsCount: number;
  spinSpeedProfile: SpinSpeedProfile;
  spinSpeedOptions: SpinSpeedOption[];
  onSpinSpeedProfileChange: (value: SpinSpeedProfile) => void;
  effectiveSpinDurationMs: number;
  reducedSpinAnimation: boolean;
  onReducedSpinAnimationChange: (value: boolean) => void;
  sourceWeightRows: SourceWeightRow[];
  onSourceWeightChange: (source: SourceToggleKey, value: number) => void;
  loadingData: boolean;
  loadingError: string | null;
  filters: AdvancedFilters;
  availableTags: string[];
  onPlatformChange: (value: string) => void;
  onTagChange: (value: string) => void;
  onLengthChange: (value: string) => void;
  onReleaseFromChange: (value: string) => void;
  onReleaseToChange: (value: string) => void;
  onMaxPriceChange: (value: number) => void;
  onFreeOnlyChange: (value: boolean) => void;
  onResetFilters: () => void;
  excludePlayed: boolean;
  excludeCompleted: boolean;
  exclusionInput: string;
  playedGames: string[];
  completedGames: string[];
  playedRecords: GameStatusRecord[];
  completedRecords: GameStatusRecord[];
  onExcludePlayedChange: (value: boolean) => void;
  onExcludeCompletedChange: (value: boolean) => void;
  onExclusionInputChange: (value: string) => void;
  onAddPlayed: () => void;
  onAddCompleted: () => void;
  onRemovePlayed: (name: string) => void;
  onRemoveCompleted: (name: string) => void;
  onRemovePlayedRecord: (id: string) => void;
  onRemoveCompletedRecord: (id: string) => void;
  onClearPlayed: () => void;
  onClearCompleted: () => void;
  notificationsEnabled: boolean;
  trendNotifications: boolean;
  reminderNotifications: boolean;
  reminderIntervalMinutes: number;
  notificationStatus: string;
  onNotificationsEnabledChange: (value: boolean) => void;
  onTrendNotificationsChange: (value: boolean) => void;
  onReminderNotificationsChange: (value: boolean) => void;
  onReminderIntervalChange: (value: number) => void;
  gistToken: string;
  gistId: string;
  cloudSyncLoading: boolean;
  cloudSyncStatus: string;
  onGistTokenChange: (value: string) => void;
  onGistIdChange: (value: string) => void;
  onCreateGistPush: (snapshot: import("../../lib/appSchemas").CloudSyncSnapshot) => void;
  onPushSync: (snapshot: import("../../lib/appSchemas").CloudSyncSnapshot) => void;
  onPullSync: () => void;
  onDisconnect: () => void;
  activeAccountProfileId: string;
  accountProfiles: CloudProfileOption[];
  accountProfileDraftName: string;
  onActiveAccountProfileChange: (value: string) => void;
  onAccountProfileDraftNameChange: (value: string) => void;
  onCreateProfile: () => void;
  onSaveCurrentToActive: () => void;
  onApplyActive: () => void;
  onDeleteActive: () => void;
  cloudReferenceLabel: string;
  cloudConflict: CloudConflictState | null;
  onKeepLocal: () => void;
  onApplyRemote: () => void;
  cloudRestorePointOptions: CloudRestorePointOption[];
  onRestorePoint: (id: string) => void;
  onClearRestorePoints: () => void;
}

export function SettingsContent({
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
  onApplySuggestedWeights,
  behaviorSignalsCount,
  spinSpeedProfile,
  spinSpeedOptions,
  onSpinSpeedProfileChange,
  effectiveSpinDurationMs,
  reducedSpinAnimation,
  onReducedSpinAnimationChange,
  sourceWeightRows,
  onSourceWeightChange,
  loadingData,
  loadingError,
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
  onExcludePlayedChange,
  onExcludeCompletedChange,
  onExclusionInputChange,
  onAddPlayed,
  onAddCompleted,
  onRemovePlayed,
  onRemoveCompleted,
  onRemovePlayedRecord,
  onRemoveCompletedRecord,
  onClearPlayed,
  onClearCompleted,
  notificationsEnabled,
  trendNotifications,
  reminderNotifications,
  reminderIntervalMinutes,
  notificationStatus,
  onNotificationsEnabledChange,
  onTrendNotificationsChange,
  onReminderNotificationsChange,
  onReminderIntervalChange,
  gistToken,
  gistId,
  cloudSyncLoading,
  cloudSyncStatus,
  onGistTokenChange,
  onGistIdChange,
  onCreateGistPush,
  onPushSync,
  onPullSync,
  onDisconnect,
  activeAccountProfileId,
  accountProfiles,
  accountProfileDraftName,
  onActiveAccountProfileChange,
  onAccountProfileDraftNameChange,
  onCreateProfile,
  onSaveCurrentToActive,
  onApplyActive,
  onDeleteActive,
  cloudReferenceLabel,
  cloudConflict,
  onKeepLocal,
  onApplyRemote,
  cloudRestorePointOptions,
  onRestorePoint,
  onClearRestorePoints,
}: SettingsContentProps) {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const l = (en: string, translated: string) => es ? translated : en;
  const names = {
    sources: t("settingsSection.sources.title"), rules: t("settingsSection.rules.title"),
    filters: l("Filters", "Filtros"), access: l("Appearance & language", "Apariencia e idioma"),
    backup: l("Backup & sync", "Copias y sincronización"), alerts: l("Notifications", "Notificaciones"),
  };
  const { workspace, mergePendingCloudConflict, themeMode, setThemeMode } = useRoom();
  const [activeSection, setActiveSection] = useState<keyof typeof names>("sources");
  const sectionOrder = useMemo(() => ["sources", "rules", "filters", "access", "backup", "alerts"] as const, []);
  const previousSectionRef = useRef<typeof activeSection>(activeSection);
  const sectionDirection =
    sectionOrder.indexOf(activeSection) >= sectionOrder.indexOf(previousSectionRef.current) ? "is-forward" : "is-backward";

  useEffect(() => {
    previousSectionRef.current = activeSection;
  }, [activeSection]);

  return (
    <>
      <section className="panel settings-section-shell" aria-labelledby="settings-section-heading">
        <h2 id="settings-section-heading" className="section-heading">
          <span className="heading-label">{t("settingsSection.title")}</span>
        </h2>
        <p className="muted">{l("Changes save on this device.", "Los cambios se guardan en este dispositivo.")} · {l("Web build", "Versión web")} {import.meta.env.VITE_BUILD_SHA?.slice(0, 8)}</p>
        <div className="settings-section-switcher" role="tablist" aria-label={t("settingsSection.title")}>
          {sectionOrder.map((section) => (
            <button
              key={section}
              type="button"
              className={clsx("ghost settings-section-trigger", activeSection === section && "is-active")}
              role="tab"
              aria-selected={activeSection === section}
              id={"settings-" + section}
              tabIndex={activeSection === section ? 0 : -1}
              onKeyDown={event => {
                const index = sectionOrder.indexOf(section);
                const count = sectionOrder.length;
                const target = { Home: 0, End: count - 1, ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count }[event.key];
                if (target === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
                event.preventDefault();
                const next = sectionOrder[target];
                setActiveSection(next);
                document.getElementById("settings-" + next)?.focus();
              }}
              onClick={() => setActiveSection(section)}
            >
              {names[section]}
            </button>
          ))}
        </div>
      </section>

      <div role="tabpanel" aria-labelledby={"settings-" + activeSection}>
      {activeSection === "sources" ? (
        <div className={clsx("section-transition", sectionDirection)} key="sources">
          <SourceCatalogPanel sourceCards={sourceCards} onToggleSource={onToggleSource} />
          <SteamImportPanel />
          <button className="ghost" type="button" onClick={() => { setActiveSection("backup"); document.getElementById("settings-backup")?.focus(); }}>{l("Import a full backup or a list of titles", "Importar una copia o una lista de títulos")}</button>
        </div>
      ) : null}

      {activeSection === "rules" ? (
        <div className={clsx("section-transition", sectionDirection)} key="rules">
          <SelectionRulesPanel
            presetCards={presetCards}
            activePreset={activePreset}
            onApplyPreset={onApplyPreset}
            weightedMode={weightedMode}
            onWeightedModeChange={onWeightedModeChange}
            cooldownSpins={cooldownSpins}
            onCooldownSpinsChange={onCooldownSpinsChange}
            adaptiveRecommendations={adaptiveRecommendations}
            onAdaptiveRecommendationsChange={onAdaptiveRecommendationsChange}
            onApplySuggestedWeights={onApplySuggestedWeights}
            behaviorSignalsCount={behaviorSignalsCount}
            spinSpeedProfile={spinSpeedProfile}
            spinSpeedOptions={spinSpeedOptions}
            onSpinSpeedProfileChange={onSpinSpeedProfileChange}
            effectiveSpinDurationMs={effectiveSpinDurationMs}
            reducedSpinAnimation={reducedSpinAnimation}
            onReducedSpinAnimationChange={onReducedSpinAnimationChange}
            weightRows={sourceWeightRows}
            onSourceWeightChange={onSourceWeightChange}
            loadingData={loadingData}
            loadingError={loadingError}
          />
        </div>
      ) : null}

      {activeSection === "access" && <section className="panel">
        <h2>{names.access}</h2>
        <div className="hero-utility">
          <label className="lang-picker">
            <span>{t("language.label")}</span>
            <select
              value={i18n.resolvedLanguage?.startsWith("es") ? "es" : "en"}
              onChange={(event) => {
                void i18n.changeLanguage(event.target.value);
              }}
            >
              <option value="en">{t("language.english")}</option>
              <option value="es">{t("language.spanish")}</option>
            </select>
          </label>
          <label className="theme-picker">
            <span>{t("theme.label")}</span>
            <select
              value={themeMode}
              onChange={(event) => {
                setThemeMode(event.target.value as typeof themeMode);
              }}
            >
              <option value="system">{t("theme.system")}</option>
              <option value="light">{t("theme.light")}</option>
              <option value="dark">{t("theme.dark")}</option>
              <option value="high-contrast">{t("theme.highContrast")}</option>
            </select>
          </label>
        </div>

        <label className="category-option">
          <input type="checkbox" checked={reducedSpinAnimation} onChange={e => onReducedSpinAnimationChange(e.target.checked)} />
          {t("reducedSpinAnimation")}
        </label>
        <p>{l("Your system’s reduced motion preference always applies.", "Se respeta la preferencia de movimiento reducido del sistema.")}</p>
      </section>}
      {activeSection === "filters" && <div className="settings-group">
            <FiltersPanel
              filters={filters}
              availableTags={availableTags}
              onPlatformChange={onPlatformChange}
              onTagChange={onTagChange}
              onLengthChange={onLengthChange}
              onReleaseFromChange={onReleaseFromChange}
              onReleaseToChange={onReleaseToChange}
              onMaxPriceChange={onMaxPriceChange}
              onFreeOnlyChange={onFreeOnlyChange}
              onReset={onResetFilters}
            />

            <ExclusionsPanel
              excludePlayed={excludePlayed}
              excludeCompleted={excludeCompleted}
              exclusionInput={exclusionInput}
              playedGames={playedGames}
              completedGames={completedGames}
              playedRecords={playedRecords}
              completedRecords={completedRecords}
              onExcludePlayedChange={onExcludePlayedChange}
              onExcludeCompletedChange={onExcludeCompletedChange}
              onExclusionInputChange={onExclusionInputChange}
              onAddPlayed={onAddPlayed}
              onAddCompleted={onAddCompleted}
              onRemovePlayed={onRemovePlayed}
              onRemoveCompleted={onRemoveCompleted}
              onRemovePlayedRecord={onRemovePlayedRecord}
              onRemoveCompletedRecord={onRemoveCompletedRecord}
              onClearPlayed={onClearPlayed}
              onClearCompleted={onClearCompleted}
            />

      </div>}
      {activeSection === "alerts" && <NotificationsPanel
              notificationsEnabled={notificationsEnabled}
              trendNotifications={trendNotifications}
              reminderNotifications={reminderNotifications}
              reminderIntervalMinutes={reminderIntervalMinutes}
              notificationStatus={notificationStatus}
              onNotificationsEnabledChange={onNotificationsEnabledChange}
              onTrendNotificationsChange={onTrendNotificationsChange}
              onReminderNotificationsChange={onReminderNotificationsChange}
              onReminderIntervalChange={onReminderIntervalChange}
            />

      }
      {activeSection === "backup" && <div className="settings-group">
            <LocalWorkspacePanel area="settings" {...workspace} />
            <CloudSyncPanel
              gistToken={gistToken}
              gistId={gistId}
              cloudSyncLoading={cloudSyncLoading}
              cloudSyncStatus={cloudSyncStatus}
              onGistTokenChange={onGistTokenChange}
              onGistIdChange={onGistIdChange}
              onCreateGistPush={onCreateGistPush}
              onPushSync={onPushSync}
              onPullSync={onPullSync}
              onDisconnect={onDisconnect}
              activeAccountProfileId={activeAccountProfileId}
              accountProfiles={accountProfiles}
              accountProfileDraftName={accountProfileDraftName}
              onActiveAccountProfileChange={onActiveAccountProfileChange}
              onAccountProfileDraftNameChange={onAccountProfileDraftNameChange}
              onCreateProfile={onCreateProfile}
              onSaveCurrentToActive={onSaveCurrentToActive}
              onApplyActive={onApplyActive}
              onDeleteActive={onDeleteActive}
              cloudReferenceLabel={cloudReferenceLabel}
              onMerge={mergePendingCloudConflict}
              conflict={cloudConflict}
              onKeepLocal={onKeepLocal}
              onApplyRemote={onApplyRemote}
              restorePoints={cloudRestorePointOptions}
              onRestorePoint={onRestorePoint}
              onClearRestorePoints={onClearRestorePoints}
            />
      </div>}
      </div>
    </>
  );
}
