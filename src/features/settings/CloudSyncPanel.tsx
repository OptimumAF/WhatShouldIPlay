import { Cloud, Download, FilePlus2, Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpTip } from "../../components/HelpTip";
import { useRoom } from "../RoomContext";
import type { CloudSyncSnapshot } from "../../lib/appSchemas";
import { backupSummary, MAX_BACKUP_BYTES, serializePortableSnapshot } from "../../lib/portableSnapshot";
import { formatList, formatNumber } from "../../lib/appUtils";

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
  snapshot?: CloudSyncSnapshot;
}

interface CloudSyncPanelProps {
  gistToken: string;
  gistId: string;
  cloudSyncLoading: boolean;
  cloudSyncStatus: string;
  onGistTokenChange: (value: string) => void;
  onGistIdChange: (value: string) => void;
  onCreateGistPush: (snapshot: CloudSyncSnapshot) => void;
  onPushSync: (snapshot: CloudSyncSnapshot) => void;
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
  const { workspace } = useRoom();
  const l = (english: string, spanish: string) => i18n.resolvedLanguage?.startsWith("es") ? spanish : english;
  const [uploadReview, setUploadReview] = useState<{
    action: "create" | "push";
    snapshot: CloudSyncSnapshot;
    body: string;
    bytes: number;
  } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [showExactPayload, setShowExactPayload] = useState(false);
  const [showRemotePayload, setShowRemotePayload] = useState(false);
  const summary = (snapshot: CloudSyncSnapshot) => {
    const counts = backupSummary(snapshot);
    return formatList([
      t("backupPreview.games", { count: counts.games }),
      t("cloudPreview.importedGames", { count: snapshot.steamImport?.steamImportGames.length ?? 0 }),
      t("backupPreview.history", { count: counts.history }),
      t("backupPreview.profiles", { count: counts.profiles }),
      t("backupPreview.collections", { count: counts.collections }),
      t("backupPreview.journal", { count: counts.journal }),
    ], i18n.resolvedLanguage);
  };
  const reviewUpload = (action: "create" | "push") => {
    setPreviewError("");
    if (!gistToken.trim()) {
      setPreviewError(t("messages.cloudTokenRequired"));
      return;
    }
    if (action === "push" && !gistId.trim()) {
      setPreviewError(t("messages.cloudNeedGistOrCreate"));
      return;
    }
    try {
      const snapshot = serializePortableSnapshot(workspace.buildSnapshot());
      const body = JSON.stringify(snapshot, null, 2);
      const bytes = new TextEncoder().encode(body).length;
      if (bytes > MAX_BACKUP_BYTES) {
        setPreviewError(t("messages.cloudSnapshotTooLarge"));
        return;
      }
      setShowExactPayload(false);
      setUploadReview({ action, snapshot, body, bytes });
    } catch {
      setPreviewError(t("messages.cloudSnapshotInvalid"));
    }
  };
  const uploadReviewed = () => {
    if (!uploadReview) return;
    const { action, snapshot } = uploadReview;
    setUploadReview(null);
    (action === "create" ? onCreateGistPush : onPushSync)(snapshot);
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
      <p className="muted">{t("cloudPreview.concurrencyNotice")}</p>
      <p className="muted">{t("cloudPreview.disconnectNotice")}</p>
      <div className="steam-grid">
        <label htmlFor="cloud-token" className="sr-only">
          {t("cloudTokenLabel")}
        </label>
        <input
          id="cloud-token"
          type="password"
          placeholder={t("cloudTokenPlaceholder")}
          value={gistToken}
          onChange={(event) => { setUploadReview(null); onGistTokenChange(event.target.value); }}
          disabled={cloudSyncLoading}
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
          onChange={(event) => { setUploadReview(null); onGistIdChange(event.target.value); }}
          disabled={cloudSyncLoading}
          autoComplete="off"
        />
      </div>
      <div className="button-row">
        <button type="button" onClick={() => reviewUpload("create")} disabled={cloudSyncLoading}>
          <span className="button-label">
            <FilePlus2 className="ui-icon" aria-hidden="true" />
            {cloudSyncLoading ? t("updating") : t("createGistPush")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={() => reviewUpload("push")} disabled={cloudSyncLoading}>
          <span className="button-label">
            <Upload className="ui-icon" aria-hidden="true" />
            {t("pushSync")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={() => { setUploadReview(null); onPullSync(); }} disabled={cloudSyncLoading}>
          <span className="button-label">
            <Download className="ui-icon" aria-hidden="true" />
            {t("pullSync")}
          </span>
        </button>
        <button type="button" className="ghost" onClick={() => { if (window.confirm(t("cloudPreview.disconnectConfirmation"))) { setUploadReview(null); onDisconnect(); } }} disabled={cloudSyncLoading || (!gistToken && !gistId)}>
          {t("disconnectCloudSync")}
        </button>
      </div>

      {previewError && <p role="alert" className="status error">{previewError}</p>}
      {uploadReview && <section className="cloud-sync-review" aria-labelledby="cloud-upload-review-heading">
        <h3 id="cloud-upload-review-heading">{t("cloudPreview.title")}</h3>
        <p>{uploadReview.action === "create"
          ? t("cloudPreview.newGist")
          : t("cloudPreview.existingGist", { id: gistId.trim() })}</p>
        <p>{summary(uploadReview.snapshot)}</p>
        <p>{t("cloudPreview.fileSize", { size: formatNumber(uploadReview.bytes / 1024, { maximumFractionDigits: 1 }, i18n.resolvedLanguage) })}</p>
        <p>{t("cloudPreview.uploadDisclosure")}</p>
        <details onToggle={(event) => setShowExactPayload(event.currentTarget.open)}>
          <summary>{t("cloudPreview.exactPayload")}</summary>
          {showExactPayload && <pre style={{ maxHeight: "20rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{uploadReview.body}</pre>}
        </details>
        <div className="button-row">
          <button type="button" onClick={uploadReviewed} disabled={cloudSyncLoading}>{t("cloudPreview.uploadReviewed")}</button>
          <button type="button" className="ghost" onClick={() => setUploadReview(null)}>{t("cloudPreview.cancel")}</button>
        </div>
      </section>}

      <p className="muted">{t("cloudReference", { value: cloudReferenceLabel })}</p>
      {conflict ? (
        <div className="cloud-sync-conflict" role="alert">
          <p>
            {l("Remote changes need review.", "Los cambios remotos necesitan revisión.")} {conflict.remoteLabel} / {conflict.localLabel}
          </p>
          {conflict.snapshot && <>
            <p>{t("cloudPreview.remoteSummary", { details: summary(conflict.snapshot) })}</p>
            <details onToggle={(event) => setShowRemotePayload(event.currentTarget.open)}>
              <summary>{t("cloudPreview.remotePayload")}</summary>
              {showRemotePayload && <pre style={{ maxHeight: "20rem", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(conflict.snapshot, null, 2)}</pre>}
            </details>
          </>}
          {gistId.trim() && <p><a href={`https://gist.github.com/${encodeURIComponent(gistId.trim())}/revisions`} target="_blank" rel="noreferrer">{t("cloudPreview.revisionHistory")}</a></p>}
          <p>{t("cloudPreview.conflictActions")}</p>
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
