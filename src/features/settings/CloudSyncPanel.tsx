import { Cloud, Download, FilePlus2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { HelpTip } from "../../components/HelpTip";

interface CloudProfileOption {
  id: string;
  name: string;
  updatedAtLabel: string;
}

interface CloudRestorePointOption {
  id: string;
  timestampLabel: string;
  reason: string;
}

interface CloudConflictState {
  remoteLabel: string;
  localLabel: string;
}

interface CloudSyncPanelProps {
  gistToken: string;
  gistId: string;
  cloudSyncLoading: boolean;
  cloudSyncStatus: string;
  onGistTokenChange: (value: string) => void;
  onGistIdChange: (value: string) => void;
  onCreateGistPush: () => void;
  onPushSync: () => void;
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
  conflict: CloudConflictState | null;
  onKeepLocal: () => void;
  onApplyRemote: () => void;
  onMerge?: () => void;
  restorePoints: CloudRestorePointOption[];
  onRestorePoint: (id: string) => void;
  onClearRestorePoints: () => void;
}

export function CloudSyncPanel({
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
  cloudReferenceLabel,
  conflict,
  onKeepLocal,
  onApplyRemote,
  onMerge,
  restorePoints,
  onRestorePoint,
  onClearRestorePoints,
}: CloudSyncPanelProps) {
  const { t, i18n } = useTranslation();
  const l = (english: string, spanish: string) => i18n.resolvedLanguage?.startsWith("es") ? spanish : english;
  const confirmUpload = (action: () => void) => {
    if (window.confirm(l("Upload your manual library, settings, imported games, statuses, history, profiles, collections and journal to an unlisted GitHub Gist? Anyone with its link can read it.", "¿Subir tu biblioteca manual, configuración, juegos importados, estados, historial, perfiles, colecciones y diario a un Gist no listado de GitHub? Quien tenga el enlace puede leerlo."))) action();
  };

  return (
    <section className="panel" aria-labelledby="cloud-sync-heading">
      <h2 id="cloud-sync-heading" className="section-heading">
        <span className="heading-label">
          <Cloud className="ui-icon" aria-hidden="true" />
          {t("cloudSyncTitle")}
        </span>
        <HelpTip text={t("helpTips.cloudSync")} />
      </h2>
      <p className="muted">{t("cloudSyncDescription")}</p>
      <p className="muted" role="note">{t("cloudPrivacyNotice")}</p>
      <p className="muted">{t("cloudPayloadNotice")}</p>
      <p className="muted">{t("cloudTokenNotice")}</p>
      <p className="muted" role="note">{t("cloudLegacyNotice")}</p>
      <div className="steam-grid">
        <label htmlFor="cloud-token" className="sr-only">
          {t("cloudTokenLabel")}
        </label>
        <input
          id="cloud-token"
          type="password"
          placeholder={t("cloudTokenPlaceholder")}
          value={gistToken}
          onChange={(event) => onGistTokenChange(event.target.value)}
          autoComplete="off"
        />
        <label htmlFor="cloud-gist-id" className="sr-only">
          {t("cloudGistIdLabel")}
        </label>
        <input
          id="cloud-gist-id"
          type="text"
          placeholder={t("cloudGistIdPlaceholder")}
          value={gistId}
          onChange={(event) => onGistIdChange(event.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="button-row">
        <button type="button" onClick={() => confirmUpload(onCreateGistPush)} disabled={cloudSyncLoading}>
          <span className="button-label">
            <FilePlus2 className="ui-icon" aria-hidden="true" />
            {cloudSyncLoading ? t("updating") : t("createGistPush")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={() => confirmUpload(onPushSync)} disabled={cloudSyncLoading}>
          <span className="button-label">
            <Upload className="ui-icon" aria-hidden="true" />
            {t("pushSync")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={onPullSync} disabled={cloudSyncLoading}>
          <span className="button-label">
            <Download className="ui-icon" aria-hidden="true" />
            {t("pullSync")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={() => { if (window.confirm(l("Disconnect this device? Local games remain and the remote Gist is retained.", "¿Desconectar este dispositivo? Los juegos locales y el Gist remoto se conservan."))) onDisconnect(); }} disabled={cloudSyncLoading || (!gistToken && !gistId)}>
          {t("disconnectCloudSync")}
        </button>
      </div>

      <p className="muted">{t("cloudReference", { value: cloudReferenceLabel })}</p>
      {conflict ? (
        <div className="cloud-sync-conflict" role="alert">
          <p>
            {l("Remote changes need review.", "Los cambios remotos necesitan revisión.")} {conflict.remoteLabel} / {conflict.localLabel}
          </p>
          <div className="button-row">
            <button type="button" className="ghost" onClick={onKeepLocal} disabled={cloudSyncLoading}>
              {l("Cancel / keep local", "Cancelar / conservar local")}
            </button>
            {onMerge && <button type="button" onClick={onMerge} disabled={cloudSyncLoading}>{l("Merge remote", "Combinar datos remotos")}</button>}
            <button type="button" onClick={onApplyRemote} disabled={cloudSyncLoading}>
              {l("Replace included sections", "Reemplazar secciones incluidas")}
            </button>
          </div>
        </div>
      ) : null}

      {restorePoints.length > 0 ? (
        <div className="cloud-restore-points">
          <strong>{t("restorePointsTitle")}</strong>
          <ul>
            {restorePoints.map((point) => (
              <li key={point.id}>
                <span>
                  {point.timestampLabel} | {point.reason}
                </span>
                <button type="button" className="ghost compact" onClick={() => onRestorePoint(point.id)}>
                  {t("restore")}
                </button>
              </li>
            ))}
          </ul>
          <div className="button-row">
            <button type="button" className="ghost compact" onClick={onClearRestorePoints}>
              {t("clearRestorePoints")}
            </button>
          </div>
        </div>
      ) : null}

      {cloudSyncLoading ? (
        <p className="status progress-status" role="status" aria-live="polite">
          <span className="progress-dot" aria-hidden="true" />
          {t("syncingWithGist")}
        </p>
      ) : null}
      {cloudSyncStatus ? (
        <p className="status" role="status" aria-live="polite">
          {cloudSyncStatus}
        </p>
      ) : null}
    </section>
  );
}
