import { Download, History, Library, PanelLeft, Play, Settings2, WandSparkles } from "lucide-react";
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
  sidebarOpen,
  settingsSidebarVisible,
  activeTab,
  settingsTabActive,
  themeMode,
  installAvailable,
  onToggleSidebar,
  onOpenQuickTour,
  onInstall,
  onThemeModeChange,
  onTabChange,
}: AppHeaderProps) {
  const { t, i18n } = useTranslation();

  return (
    <header className="hero hero-masthead">
      <div className="hero-topline">
        <p className="kicker">{t("appName")}</p>
        <div className="hero-utility">
          <label className="lang-picker">
            <span className="sr-only">{t("language.label")}</span>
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
            <span className="sr-only">{t("theme.label")}</span>
            <select
              value={themeMode}
              onChange={(event) => {
                onThemeModeChange(event.target.value as ThemeMode);
              }}
            >
              <option value="system">{t("theme.system")}</option>
              <option value="light">{t("theme.light")}</option>
              <option value="dark">{t("theme.dark")}</option>
              <option value="high-contrast">{t("theme.highContrast")}</option>
            </select>
          </label>
        </div>
      </div>

      <div className="hero-main">
        <div className="hero-copy">
          <h1>{t("heroTitle")}</h1>
          <p>{t("heroDescription")}</p>
        </div>

        <div className="hero-actions hero-actions-primary">
          <button
            type="button"
            className="ghost"
            aria-controls="settings-sidebar"
            aria-expanded={settingsSidebarVisible}
            onClick={onToggleSidebar}
          >
            <span className="button-label">
              <PanelLeft className="ui-icon" aria-hidden="true" />
              {sidebarOpen ? t("hideSettings") : t("showSettings")}
            </span>
          </button>
          <button type="button" className="ghost" onClick={onOpenQuickTour}>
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
