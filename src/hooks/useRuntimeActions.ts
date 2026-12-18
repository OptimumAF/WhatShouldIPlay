import { useCallback, useRef } from "react";
import { supportsPageNotifications } from "../lib/pwa";

interface UseRuntimeActionsInput {
  installPrompt: {
    prompt: () => Promise<void>;
    userChoice: Promise<unknown>;
  } | null;
  skipWaitingMessageType: string;
  clearInstallPrompt: () => void;
  setUpdateInProgress: (value: boolean) => void;
  setSwUpdateReady: (value: boolean) => void;
  setNotificationsEnabled: (value: boolean) => void;
  setNotificationStatus: (value: string) => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

export const useRuntimeActions = ({
  installPrompt,
  skipWaitingMessageType,
  clearInstallPrompt,
  setUpdateInProgress,
  setSwUpdateReady,
  setNotificationsEnabled,
  setNotificationStatus,
  t,
}: UseRuntimeActionsInput) => {
  const notificationPermissionRequest = useRef(0);
  const handleInstall = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    clearInstallPrompt();
  }, [clearInstallPrompt, installPrompt]);

  const applyServiceWorkerUpdate = useCallback(async () => {
    if (!("serviceWorker" in navigator)) return;

    setUpdateInProgress(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.waiting) {
        setSwUpdateReady(false);
        setUpdateInProgress(false);
        return;
      }

      registration.waiting.postMessage({ type: skipWaitingMessageType });
      window.setTimeout(() => {
        // Activation can fail or be delayed. Leave the update available for
        // retry instead of forcing navigation or discarding in-memory work.
        setUpdateInProgress(false);
      }, 15_000);
    } catch {
      setUpdateInProgress(false);
    }
  }, [setSwUpdateReady, setUpdateInProgress, skipWaitingMessageType]);

  const setNotificationsEnabledWithPermission = useCallback(
    async (enabled: boolean) => {
      const request = ++notificationPermissionRequest.current;
      if (!enabled) {
        setNotificationsEnabled(false);
        setNotificationStatus(t("notificationsDisabledStatus"));
        return;
      }

      if (!supportsPageNotifications()) {
        setNotificationsEnabled(false);
        setNotificationStatus(t("notificationsUnsupportedStatus"));
        return;
      }

      if (Notification.permission === "granted") {
        setNotificationsEnabled(true);
        setNotificationStatus(t("notificationsEnabledStatus"));
        return;
      }

      if (Notification.permission === "denied") {
        setNotificationsEnabled(false);
        setNotificationStatus(t("notificationsDeniedStatus"));
        return;
      }
      let permission: NotificationPermission;
      try {
        permission = await Notification.requestPermission();
        if (request !== notificationPermissionRequest.current) return;
      } catch {
        if (request !== notificationPermissionRequest.current) return;
        setNotificationsEnabled(false);
        setNotificationStatus(t("notificationsUnsupportedStatus"));
        return;
      }
      if (permission === "granted") {
        setNotificationsEnabled(true);
        setNotificationStatus(t("notificationsEnabledStatus"));
      } else {
        setNotificationsEnabled(false);
        setNotificationStatus(t("notificationsDeniedStatus"));
      }
    },
    [setNotificationStatus, setNotificationsEnabled, t],
  );

  return {
    handleInstall,
    applyServiceWorkerUpdate,
    setNotificationsEnabledWithPermission,
  };
};
