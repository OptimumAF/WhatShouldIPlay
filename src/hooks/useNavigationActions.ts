import { useCallback, useEffect } from "react";
import type { WorkspaceTab } from "../lib/appConfig";

type ToastTone = "info" | "success" | "error";

interface UseNavigationActionsInput {
  activeTab: WorkspaceTab;
  isMobileLayout: boolean;
  setShowOnboarding: (value: boolean) => void;
  setOnboardingStep: (value: number) => void;
  setActiveTab: (value: WorkspaceTab) => void;
  setSidebarOpen: (value: boolean | ((current: boolean) => boolean)) => void;
  pushToast: (tone: ToastTone, text: string) => void;
  t: (key: string, options?: Record<string, unknown>) => string;
  onboardingStorageKey: string;
}

export const useNavigationActions = ({
  activeTab,
  isMobileLayout,
  setShowOnboarding,
  setOnboardingStep,
  setActiveTab,
  setSidebarOpen,
  pushToast,
  t,
  onboardingStorageKey,
}: UseNavigationActionsInput) => {
  const selectTab = useCallback((tab: WorkspaceTab) => {
    setSidebarOpen(tab === "settings");
    if (tab !== "settings" || !isMobileLayout) setActiveTab(tab);
  }, [isMobileLayout, setSidebarOpen, setActiveTab]);

  useEffect(() => {
    const follow = () => {
      const routes: Record<string, WorkspaceTab> = { "#tonight": "play", "#library": "library", "#journal": "history", "#settings": "settings" };
      if (location.hash && !routes[location.hash]) return;
      selectTab(routes[location.hash] ?? "play");
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [selectTab]);

  const handleHeaderTabChange = useCallback((value: WorkspaceTab, replace = false) => {
    const hash = "#" + ({ play: "tonight", library: "library", history: "journal", settings: "settings" })[value];
    if (location.hash !== hash) {
      if (replace) history.replaceState(null, "", hash);
      else history.pushState(null, "", hash);
    }
    selectTab(value);
  }, [selectTab]);

  const completeOnboarding = useCallback((nextTab?: WorkspaceTab) => {
    setShowOnboarding(false);
    setOnboardingStep(0);
    if (nextTab) handleHeaderTabChange(nextTab);
    else if (location.hash === "#settings") selectTab("settings");
    try { localStorage.setItem(onboardingStorageKey, JSON.stringify(true)); }
    catch { pushToast("error", t("storageUnavailable")); }
  }, [onboardingStorageKey, pushToast, setOnboardingStep, setShowOnboarding, t, handleHeaderTabChange, selectTab]);

  const closeSettings = () => handleHeaderTabChange(activeTab === "settings" ? "play" : activeTab, true);
  const handleSidebarToggle = () => location.hash === "#settings" || activeTab === "settings"
    ? closeSettings() : handleHeaderTabChange("settings");
  const handleOpenQuickTour = () => {
    setOnboardingStep(0);
    setShowOnboarding(true);
  };
  return { completeOnboarding, handleSidebarToggle, handleOpenQuickTour, handleHeaderTabChange, closeSettings };
};
