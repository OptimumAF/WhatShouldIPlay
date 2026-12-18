import { useCallback, useRef } from "react";
import { CloudSyncError, createSyncGist, readSyncSnapshot, remoteRevisionReference, snapshotsEqual, updateSyncGist } from "../lib/cloudSyncClient";
import type { CloudSyncSnapshot } from "../lib/appSchemas";

type ToastTone = "info" | "success" | "error";

type BaseSnapshot = CloudSyncSnapshot;

interface UseCloudSyncTransportInput<TSnapshot extends BaseSnapshot> {
  gistId: string;
  gistToken: string;
  cloudSyncReferenceAt: string;
  t: (key: string, options?: Record<string, unknown>) => string;
  pushToast: (tone: ToastTone, text: string) => void;
  buildCloudSnapshot: () => TSnapshot;
  parseCloudSnapshot: (raw: unknown) => TSnapshot;
  applyCloudSnapshot: (snapshot: TSnapshot) => void;
  pushCloudRestorePoint: (reason: string) => void;
  setGistId: (value: string) => void;
  setCloudSyncReferenceAt: (value: string) => void;
  setPendingCloudConflictSnapshot: (value: TSnapshot | null) => void;
  setPendingRemoteRevision?: (value: string) => void;
  setCloudSyncStatus: (value: string) => void;
  setCloudSyncLoading: (value: boolean) => void;
}

export const useCloudSyncTransport = <TSnapshot extends BaseSnapshot>({
  gistId,
  gistToken,
  cloudSyncReferenceAt,
  t,
  pushToast,
  buildCloudSnapshot,
  parseCloudSnapshot,
  setGistId,
  setCloudSyncReferenceAt,
  setPendingCloudConflictSnapshot,
  setPendingRemoteRevision,
  setCloudSyncStatus,
  setCloudSyncLoading,
}: UseCloudSyncTransportInput<TSnapshot>) => {
  const latestBuild = useRef(buildCloudSnapshot);
  latestBuild.current = buildCloudSnapshot;
  const latestGistId = useRef(gistId);
  latestGistId.current = gistId;
  const requestInProgress = useRef(false);
  const pushCloudSync = useCallback(async () => {
    const token = gistToken.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedsToken"));
      return;
    }
    if (!gistId.trim()) {
      setCloudSyncStatus(t("messages.cloudNeedGistOrCreate"));
      pushToast("error", t("messages.cloudProvideGistBeforePush"));
      return;
    }

    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setCloudSyncLoading(true);
    setCloudSyncStatus(t("messages.cloudUploading"));
    try {
      const snapshot = buildCloudSnapshot();
      const remote = await readSyncSnapshot({
        gistId: gistId.trim(), token,
        noFileError: t("messages.cloudNoSyncFile"),
        emptyFileError: t("messages.cloudEmptySyncFile"),
      });
      if (!snapshotsEqual(snapshot, latestBuild.current()) || latestGistId.current !== gistId) {
        throw new CloudSyncError("Local workspace changed while checking the remote. Retry the push.");
      }
      if (snapshotsEqual(remote.snapshot, snapshot)) {
        setCloudSyncReferenceAt(remoteRevisionReference(remote));
        setCloudSyncStatus("Local and remote snapshots already agree.");
        return;
      }
      if (!cloudSyncReferenceAt || (remote.snapshot.exportedAt !== cloudSyncReferenceAt && remoteRevisionReference(remote) !== cloudSyncReferenceAt)) {
        setPendingRemoteRevision?.(remoteRevisionReference(remote));
        setPendingCloudConflictSnapshot(parseCloudSnapshot(remote.snapshot));
        setCloudSyncStatus("Remote changes need review before a push.");
        return;
      }
      if (!remote.etag) throw new CloudSyncError("GitHub did not supply a remote revision. Pull and retry.");
      await updateSyncGist({
        expectedEtag: remote.etag,
        gistId: gistId.trim(),
        token,
        snapshot,
      });
      setCloudSyncReferenceAt(snapshot.exportedAt ?? new Date().toISOString());
      setPendingCloudConflictSnapshot(null);
      setCloudSyncStatus(t("messages.cloudUploaded"));
      pushToast("success", t("messages.cloudUploaded"));
    } catch (error) {
      const message = error instanceof CloudSyncError ? error.message : t("messages.cloudSyncUnexpectedError");
      setCloudSyncStatus(message);
      pushToast("error", `${message} Check token permissions and gist access, then retry.`);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    buildCloudSnapshot,
    cloudSyncReferenceAt,
    parseCloudSnapshot,
    gistId,
    gistToken,
    pushToast,
    setCloudSyncLoading,
    setCloudSyncReferenceAt,
    setCloudSyncStatus,
    setPendingCloudConflictSnapshot,
  setPendingRemoteRevision,
    t,
  ]);

  const createCloudSyncGist = useCallback(async () => {
    const token = gistToken.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedTokenCreate"));
      return;
    }

    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setCloudSyncLoading(true);
    setCloudSyncStatus(t("messages.cloudCreatingGist"));
    try {
      const snapshot = buildCloudSnapshot();
      const createdGistId = await createSyncGist({
        token,
        snapshot,
      });
      setGistId(createdGistId);
      setCloudSyncReferenceAt(snapshot.exportedAt ?? new Date().toISOString());
      setPendingCloudConflictSnapshot(null);
      setCloudSyncStatus(`Created sync gist ${createdGistId}.`);
      pushToast("success", `Created sync gist ${createdGistId}.`);
    } catch (error) {
      const message = error instanceof CloudSyncError ? error.message : t("messages.cloudSyncUnexpectedError");
      if (message === "GitHub API did not return gist id.") {
        setCloudSyncStatus(t("messages.cloudMissingGistId"));
        pushToast("error", t("messages.cloudMissingGistId"));
        return;
      }
      setCloudSyncStatus(message);
      pushToast("error", `${message} Verify token scope and GitHub API availability.`);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    buildCloudSnapshot,
    gistToken,
    pushToast,
    setCloudSyncLoading,
    setCloudSyncReferenceAt,
    setCloudSyncStatus,
    setGistId,
    setPendingCloudConflictSnapshot,
  setPendingRemoteRevision,
    t,
  ]);

  const pullCloudSync = useCallback(async () => {
    const token = gistToken.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedTokenPull"));
      return;
    }
    if (!gistId.trim()) {
      setCloudSyncStatus(t("messages.cloudNeedGistPull"));
      pushToast("error", t("messages.cloudProvideGistBeforePull"));
      return;
    }

    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setCloudSyncLoading(true);
    setCloudSyncStatus(t("messages.cloudDownloading"));
    try {
      const remote = await readSyncSnapshot({
        gistId: gistId.trim(), token,
        noFileError: t("messages.cloudNoSyncFile"),
        emptyFileError: t("messages.cloudEmptySyncFile"),
      });
      const remoteSnapshot = parseCloudSnapshot(remote.snapshot);
      if (latestGistId.current !== gistId) throw new CloudSyncError("Gist changed during the download.");
      if (snapshotsEqual(remoteSnapshot, latestBuild.current())) {
        setCloudSyncReferenceAt(remoteRevisionReference(remote));
        setCloudSyncStatus("Local and remote snapshots already agree.");
        setPendingCloudConflictSnapshot(null);
      } else {
        setPendingRemoteRevision?.(remoteRevisionReference(remote));
        setPendingCloudConflictSnapshot(remoteSnapshot);
        setCloudSyncStatus("Remote changes are ready for review. Merge, replace or keep local.");
        pushToast("info", t("messages.cloudConflictChoose"));
      }
    } catch (error) {
      const message = error instanceof CloudSyncError ? error.message : t("messages.cloudSyncUnexpectedError");
      setCloudSyncStatus(message);
      pushToast("error", `${message} ${t("messages.retryHint")}`);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    setCloudSyncReferenceAt,
    gistId,
    gistToken,
    parseCloudSnapshot,
    pushToast,
    setCloudSyncLoading,
    setCloudSyncStatus,
    setPendingCloudConflictSnapshot,
  setPendingRemoteRevision,
    t,
  ]);

  return {
    pushCloudSync,
    createCloudSyncGist,
    pullCloudSync,
  };
};
