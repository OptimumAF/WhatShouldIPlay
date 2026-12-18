import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { SW_GET_OFFLINE_STATUS_MESSAGE, SW_OFFLINE_STATUS_MESSAGE } from "../../lib/pwa";
import { runtimeCopy } from "../../lib/runtimeCopy";

interface UpdateBannersProps {
  swUpdateReady: boolean;
  dismissedUpdate: boolean;
  updateInProgress: boolean;
  freshTrendsNotice: boolean;
  onApplyServiceWorkerUpdate: () => void;
  onDismissUpdate: () => void;
  onDismissFreshTrends: () => void;
}

export function UpdateBanners({
  swUpdateReady,
  dismissedUpdate,
  updateInProgress,
  freshTrendsNotice,
  onApplyServiceWorkerUpdate,
  onDismissUpdate,
  onDismissFreshTrends,
}: UpdateBannersProps) {
  const { t, i18n } = useTranslation();
  const copy = runtimeCopy(i18n.language);
  const [online, setOnline] = useState(navigator.onLine);
  const [status, setStatus] = useState({ shellReady: false, dataReady: false });
  const [activated, setActivated] = useState(false);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const serviceWorker = navigator.serviceWorker;
    let controller = serviceWorker.controller;
    const requestStatus = () => serviceWorker.controller?.postMessage?.({ type: SW_GET_OFFLINE_STATUS_MESSAGE });
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === SW_OFFLINE_STATUS_MESSAGE) {
        setStatus({ shellReady: event.data.shellReady === true, dataReady: event.data.dataReady === true });
      }
    };
    const onControllerChange = () => {
      const next = serviceWorker.controller;
      if (controller && next && controller !== next) setActivated(true);
      controller = next;
      requestStatus();
    };
    serviceWorker.addEventListener("message", onMessage);
    serviceWorker.addEventListener("controllerchange", onControllerChange);
    requestStatus();
    return () => {
      serviceWorker.removeEventListener("message", onMessage);
      serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  return (
    <>
      {!online ? (
        <p role="status" className="update-banner">{status.dataReady ? copy.offline : copy.offlineManual}</p>
      ) : status.shellReady && status.dataReady ? (
        <p role="status" className="muted">{copy.offlineReady}</p>
      ) : null}
      {activated ? (
        <section className="update-banner" aria-live="polite">
          <p>{copy.activated}</p>
        </section>
      ) : null}
      {swUpdateReady && !dismissedUpdate ? (
        <section className="update-banner" aria-live="polite">
          <div>
            <strong>{t("updateReadyTitle")}</strong>
            <p>{copy.activationDescription}</p>
          </div>
          <div className="button-row">
            <button type="button" onClick={onApplyServiceWorkerUpdate} disabled={updateInProgress}>
              {updateInProgress ? t("updating") : copy.activateUpdate}
            </button>
            <button type="button" className="ghost" onClick={onDismissUpdate} disabled={updateInProgress}>
              {t("later")}
            </button>
          </div>
        </section>
      ) : null}

      {freshTrendsNotice ? (
        <section className="update-banner" aria-live="polite">
          <div>
            <strong>{t("trendsReadyTitle")}</strong>
            <p>{t("trendsReadyDescription")}</p>
          </div>
          <div className="button-row">
            <button type="button" className="ghost" onClick={onDismissFreshTrends}>
              {t("dismiss")}
            </button>
          </div>
        </section>
      ) : null}
    </>
  );
}
