import { useEffect, useRef } from "react";
import i18n from "i18next";
import type { BeforeInstallPromptEvent } from "../lib/appConfig";
import { formatFeedError } from "../lib/appUtils";
import { SW_SPIN_REMINDER_MESSAGE } from "../lib/pwa";

type ToastTone = "info" | "success" | "error";

interface UseRuntimeEffectsInput {
  t: (key: string, options?: Record<string, unknown>) => string;
  pushToast: (tone: ToastTone, text: string) => void;
  topGamesIsError: boolean;
  topGamesError: unknown;
  notificationsEnabled: boolean;
  trendNotifications: boolean;
  reminderNotifications: boolean;
  reminderIntervalMinutes: number;
  setNotificationsEnabled: (value: boolean) => void;
  setNotificationStatus: (value: string) => void;
  setFreshTrendsNotice: (value: boolean) => void;
  setInstallPrompt: (value: BeforeInstallPromptEvent | null) => void;
  setSwUpdateReady: (value: boolean) => void;
  setDismissedUpdate: (value: boolean) => void;
  setUpdateInProgress: (value: boolean) => void;
  notificationPrefsMessageType: string;
  topGamesUpdatedMessageType: string;
  updateReadyEventName: string;
}

export const useRuntimeEffects = ({
  t,
  pushToast,
  topGamesIsError,
  topGamesError,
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
  notificationPrefsMessageType,
  topGamesUpdatedMessageType,
  updateReadyEventName,
}: UseRuntimeEffectsInput) => {
  const lastTopGamesErrorRef = useRef("");

  useEffect(() => {
    if (!topGamesIsError) {
      lastTopGamesErrorRef.current = "";
      return;
    }
    const errorText = formatFeedError(topGamesError, t);
    if (lastTopGamesErrorRef.current === errorText) return;
    lastTopGamesErrorRef.current = errorText;
    pushToast("error", `${errorText} ${t("messages.retryHint")}`);
  }, [pushToast, t, topGamesError, topGamesIsError]);

  useEffect(() => {
    if (!notificationsEnabled) return;
    let cancelled = false;
    let permissionState: PermissionStatus | undefined;
    const reconcilePermission = () => {
      const supportsNotifications = "Notification" in window && "serviceWorker" in navigator;
      if (!supportsNotifications || Notification.permission !== "granted") {
        setNotificationsEnabled(false);
        setNotificationStatus(t(supportsNotifications ? "notificationsDeniedStatus" : "notificationsUnsupportedStatus"));
      }
    };
    reconcilePermission();
    window.addEventListener("focus", reconcilePermission);
    document.addEventListener("visibilitychange", reconcilePermission);
    if (navigator.permissions) {
      void navigator.permissions.query({ name: "notifications" }).then((status) => {
        if (cancelled) return;
        permissionState = status;
        status.addEventListener("change", reconcilePermission);
      }).catch(() => {});
    }
    return () => {
      cancelled = true;
      window.removeEventListener("focus", reconcilePermission);
      document.removeEventListener("visibilitychange", reconcilePermission);
      permissionState?.removeEventListener("change", reconcilePermission);
    };
  }, [notificationsEnabled, setNotificationsEnabled, setNotificationStatus, t]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let cancelled = false;

    const postPrefs = async () => {
      const payload = {
        enabled: notificationsEnabled && "Notification" in window && Notification.permission === "granted",
        newTrends: trendNotifications,
        reminders: reminderNotifications,
        reminderMinutes: reminderIntervalMinutes,
        locale: i18n.language?.startsWith("es") ? "es" : "en",
      };
      try {
        const registration = await navigator.serviceWorker.ready;
        if (cancelled) return;
        (navigator.serviceWorker.controller ?? registration.active)?.postMessage({ type: notificationPrefsMessageType, payload });
      } catch {
        // Best effort only.
      }
    };

    void postPrefs();
    const onControllerChange = () => { void postPrefs(); };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, [notificationPrefsMessageType, notificationsEnabled, trendNotifications, reminderNotifications, reminderIntervalMinutes, t]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== topGamesUpdatedMessageType) return;
      setFreshTrendsNotice(true);
    };

    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onServiceWorkerMessage);
    };
  }, [setFreshTrendsNotice, topGamesUpdatedMessageType]);

  useEffect(() => {
    if (!notificationsEnabled || !reminderNotifications) return;
    if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" || Notification.permission !== "granted") return;
      navigator.serviceWorker.controller?.postMessage({ type: SW_SPIN_REMINDER_MESSAGE });
    }, Math.max(15, reminderIntervalMinutes) * 60 * 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [notificationsEnabled, reminderIntervalMinutes, reminderNotifications, t]);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      const promptEvent = event as BeforeInstallPromptEvent;
      promptEvent.preventDefault();
      setInstallPrompt(promptEvent);
    };

    const onInstalled = () => {
      setInstallPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt as EventListener);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt as EventListener);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [setInstallPrompt]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;

    const refreshUpdateState = async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (cancelled) return;
        setSwUpdateReady(Boolean(registration?.waiting));
      } catch {
        if (cancelled) return;
        setSwUpdateReady(false);
      }
    };

    const onUpdateReady = () => {
      setDismissedUpdate(false);
      setUpdateInProgress(false);
      void refreshUpdateState();
    };

    let previousController = navigator.serviceWorker.controller;
    const onControllerChange = () => {
      const nextController = navigator.serviceWorker.controller;
      const replacedActiveWorker = Boolean(previousController && nextController && previousController !== nextController);
      previousController = nextController;
      if (replacedActiveWorker) {
        // A worker is shared by all tabs. Keep existing UI state intact even
        // when a different tab activates the update.
        setSwUpdateReady(false);
        setUpdateInProgress(false);
      }
    };

    window.addEventListener(updateReadyEventName, onUpdateReady);
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    void refreshUpdateState();

    return () => {
      cancelled = true;
      window.removeEventListener(updateReadyEventName, onUpdateReady);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, [setDismissedUpdate, setSwUpdateReady, setUpdateInProgress, updateReadyEventName]);
};
