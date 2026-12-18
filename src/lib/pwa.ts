import { NOTIFICATION_STORAGE_KEY } from "./storageKeys";
import { loadWorkspace } from "./workspacePersistence";

export const supportsPageNotifications = () => typeof Notification !== "undefined" &&
  "serviceWorker" in navigator && typeof ServiceWorkerRegistration !== "undefined" &&
  typeof ServiceWorkerRegistration.prototype.showNotification === "function";

export const acceptedNotificationPrefs = (storage: Pick<Storage, "getItem">, locale: string, granted: boolean) => {
  // Read only the accepted canonical revision. A stale tab must not overwrite
  // the accepted preference by resending its old in-memory copy.
  const prefs = loadWorkspace(storage).current?.values[NOTIFICATION_STORAGE_KEY];
  return { enabled: granted && prefs?.notificationsEnabled === true, newTrends: prefs?.trendNotifications === true,
    reminders: prefs?.reminderNotifications === true, reminderMinutes: Math.max(15, Math.min(720, prefs?.reminderIntervalMinutes ?? 60)),
    locale: locale.startsWith("es") ? "es" : "en" };
};

export const SW_UPDATE_READY_EVENT = "pickagame:sw-update-ready";

export const SW_SKIP_WAITING_MESSAGE = "SKIP_WAITING";
export const SW_NOTIFICATION_PREFS_MESSAGE = "UPDATE_NOTIFICATION_PREFS";
export const SW_SPIN_REMINDER_MESSAGE = "REQUEST_SPIN_REMINDER";
export const SW_TOP_GAMES_UPDATED_MESSAGE = "TOP_GAMES_UPDATED";
export const SW_GET_OFFLINE_STATUS_MESSAGE = "GET_OFFLINE_STATUS";
export const SW_OFFLINE_STATUS_MESSAGE = "OFFLINE_STATUS";
