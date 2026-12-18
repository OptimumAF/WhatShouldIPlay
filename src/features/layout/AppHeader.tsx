import { Download, History, Library, Play, Settings2, WandSparkles } from "lucide-react";
import { useRoom } from "../RoomContext";
import { useTranslation } from "react-i18next";

type HeaderTab = "play" | "library" | "history" | "settings";
type ThemeMode = "system" | "light" | "dark" | "high-contrast";

interface AppHeaderProps {
  sidebarOpen: boolean;
  settingsSidebarVisible: boolean;
  activeTab: HeaderTab;
  settingsTabActive: boolean;
  themeMode: ThemeMode;
  installAvailable: boolean;
  onToggleSidebar: () => void;
  onOpenQuickTour: () => void;
  onInstall: () => void;
  onThemeModeChange: (value: ThemeMode) => void;
  onTabChange: (value: HeaderTab) => void;
}

export function AppHeader({
  activeTab,
  settingsTabActive,
  installAvailable,
  onOpenQuickTour,
  onInstall,
  onTabChange,
}: AppHeaderProps) {
  const { t, i18n } = useTranslation();
  const { workspace } = useRoom();
  const es = i18n.language.startsWith("es");

  return (
    <header className="hero hero-masthead">
      <div className="hero-topline">
        <h1 className="wordmark" aria-label="WhatShouldIPlay">What should<br/>I <em>play?</em></h1>
        <div className="hero-utility">
          <label className="header-profile">
            <span className="sr-only">{es ? "Perfil local" : "Local profile"}</span>
            <select value={workspace.activeProfileId || ""} onChange={event => {
              const id = event.target.value;
              if (id === "manage") { onTabChange("library"); return; }
              const target = workspace.profiles.find(profile => profile.id === id);
              if (!target || id === workspace.activeProfileId) return;
              const previous = workspace.currentSettings();
              const active = workspace.profiles.find(profile => profile.id === workspace.activeProfileId);
              if (active && JSON.stringify(previous) !== JSON.stringify(active.settings)) {
                if (!window.confirm(es ? "¿Guardar los cambios en el perfil actual antes de cambiar?" : "Save changes to the current profile before switching?")) return;
                workspace.setProfiles(current => current.map(profile => profile.id === active.id
                  ? {...profile, settings: previous, updatedAt: new Date().toISOString()} : profile));
              }
              workspace.setActiveProfileId(id);
              workspace.applySettings(target.settings);
            }}>
              {!workspace.activeProfileId && <option value="">{es ? "Perfil local" : "Local profile"}</option>}
              {workspace.profiles.map(profile => <option value={profile.id} key={profile.id}>{profile.name}</option>)}
              <option value="manage">{es ? "Gestionar en Biblioteca" : "Manage in Library"}</option>
            </select>
          </label>
        </div>
      </div>
      <div className="hero-main">
        <div className="hero-actions hero-actions-primary">
          <button type="button" className="text-action ghost" onClick={onOpenQuickTour}>
            <span className="button-label">
              <WandSparkles className="ui-icon" aria-hidden="true" />
              {t("quickTour")}
            </span>
          </button>
          {installAvailable ? (
            <button type="button" onClick={onInstall}>
              <span className="button-label">
                <Download className="ui-icon" aria-hidden="true" />
                {t("installApp")}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <nav className="task-nav" aria-label={t("workspaceSectionsAria")} role="tablist"
        onKeyDown={(event) => {
          const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const index = tabs.indexOf(event.target as HTMLButtonElement);
          const target = { ArrowLeft: (index + 3) % 4, ArrowRight: (index + 1) % 4, Home: 0, End: 3 }[event.key];
          if (target === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          tabs[target].focus();
          tabs[target].click();
        }}>
        <button
          type="button"
          className={`ghost task-trigger ${activeTab === "play" && !settingsTabActive ? "is-active" : ""}`}
          role="tab"
          aria-selected={activeTab === "play" && !settingsTabActive}
          aria-current={activeTab === "play" && !settingsTabActive ? "page" : undefined}
          tabIndex={activeTab === "play" && !settingsTabActive ? 0 : -1}
          onClick={() => onTabChange("play")}
        >
          <span className="button-label">
            <Play className="ui-icon" aria-hidden="true" />
            {t("tabs.play")}
          </span>
        </button>
        <button
          type="button"
          className={`ghost task-trigger ${activeTab === "library" && !settingsTabActive ? "is-active" : ""}`}
          role="tab"
          aria-selected={activeTab === "library" && !settingsTabActive}
          aria-current={activeTab === "library" && !settingsTabActive ? "page" : undefined}
          tabIndex={activeTab === "library" && !settingsTabActive ? 0 : -1}
          onClick={() => onTabChange("library")}
        >
          <span className="button-label">
            <Library className="ui-icon" aria-hidden="true" />
            {t("tabs.library")}
          </span>
        </button>
        <button
          type="button"
          className={`ghost task-trigger ${activeTab === "history" && !settingsTabActive ? "is-active" : ""}`}
          role="tab"
          aria-selected={activeTab === "history" && !settingsTabActive}
          aria-current={activeTab === "history" && !settingsTabActive ? "page" : undefined}
          tabIndex={activeTab === "history" && !settingsTabActive ? 0 : -1}
          onClick={() => onTabChange("history")}
        >
          <span className="button-label">
            <History className="ui-icon" aria-hidden="true" />
            {t("tabs.history")}
          </span>
        </button>
        <button
          type="button"
          className={`ghost task-trigger ${settingsTabActive ? "is-active" : ""}`}
          role="tab"
          aria-selected={settingsTabActive}
          aria-current={settingsTabActive ? "page" : undefined}
          tabIndex={settingsTabActive ? 0 : -1}
          onClick={() => onTabChange("settings")}
        >
          <span className="button-label">
            <Settings2 className="ui-icon" aria-hidden="true" />
            {t("tabs.settings")}
          </span>
        </button>
      </nav>
    </header>
  );
}
