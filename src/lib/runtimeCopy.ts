const copy = {
  en: {
    activateUpdate: "Activate update",
    activationDescription: "The new version is ready to activate. Your open tabs keep their current work. Reload after saving any draft and finishing your spin.",
    activated: "New version activated. Reload when you have saved your work.",
    offlineReady: "Ready for offline use with saved trends and your library.",
    offline: "Offline. Saved games and cached trends remain available. Network actions require a connection.",
    offlineManual: "Offline. Saved manual games remain available. Trends and network actions require a connection.",
    notificationDescription: "Notifications are optional. Spin reminders require this page to remain open in the background; delivery can be delayed by the browser. Closing the app stops reminders.",
    trendDescription: "Trend notifications can appear when changed rankings are fetched while the app is open.",
    reminderDescription: "Reminders use the interval as a quiet period between alerts from your open background tabs.",
  },
  es: {
    activateUpdate: "Activar actualización",
    activationDescription: "La nueva versión está lista. Las pestañas abiertas conservan su trabajo. Recarga después de guardar cualquier borrador y terminar el giro.",
    activated: "Nueva versión activada. Recarga cuando hayas guardado tu trabajo.",
    offlineReady: "Listo para usar sin conexión con las tendencias guardadas y tu biblioteca.",
    offline: "Sin conexión. Los juegos y las tendencias guardados siguen disponibles. Las acciones de red requieren conexión.",
    offlineManual: "Sin conexión. Los juegos manuales guardados siguen disponibles. Las tendencias y las acciones de red requieren conexión.",
    notificationDescription: "Las notificaciones son opcionales. Los recordatorios necesitan que esta página permanezca abierta en segundo plano; el navegador puede retrasarlos. Al cerrar la aplicación se detienen.",
    trendDescription: "Las notificaciones de tendencias pueden aparecer al consultar clasificaciones que hayan cambiado mientras la aplicación está abierta.",
    reminderDescription: "El intervalo es el periodo de silencio entre avisos de tus pestañas abiertas en segundo plano.",
  },
};

export const runtimeCopy = (language?: string) => copy[language?.toLowerCase().startsWith("es") ? "es" : "en"];
