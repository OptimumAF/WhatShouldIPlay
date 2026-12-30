import { useCallback, useRef } from "react";
import {
  CloudSyncError, createSyncGist, formatCloudSyncError, guardedUpdateSyncGist, isAcceptedRemoteRevision,
  makeReviewReference, parseReviewReference, readSyncSnapshot, remoteRevisionReference, snapshotsEqual,
  type RemoteSyncSnapshot, unverifiedReviewReference,
} from "../lib/cloudSyncClient";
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
  const latestConnection = useRef({ gistId, gistToken });
  latestConnection.current = { gistId, gistToken };
  const requestInProgress = useRef(false);

  const approveSnapshot = useCallback((approved?: BaseSnapshot) => {
    const parsed = approved ? parseCloudSnapshot(approved) : null;
    if (!parsed || !snapshotsEqual(parsed, latestBuild.current())) {
      throw new CloudSyncError("The reviewed snapshot changed. Review it again before uploading.", "cloudPreviewChanged");
    }
    return parsed;
  }, [parseCloudSnapshot]);

  const connectionMatches = useCallback((id: string, token: string) =>
    latestConnection.current.gistId.trim() === id && latestConnection.current.gistToken.trim() === token, []);

  const setReview = useCallback((headReference: string, review: RemoteSyncSnapshot, message: string) => {
    setPendingRemoteRevision?.(headReference);
    setPendingCloudConflictSnapshot(parseCloudSnapshot(review.snapshot));
    setCloudSyncStatus(message);
    pushToast("info", message);
  }, [parseCloudSnapshot, pushToast, setCloudSyncStatus, setPendingCloudConflictSnapshot, setPendingRemoteRevision]);

  const reopenPendingReview = useCallback(async (remote: RemoteSyncSnapshot, id: string, token: string) => {
    const marker = parseReviewReference(cloudSyncReferenceAt, id);
    if (!marker) return false;
    // If verification was interrupted and the head already contains our local
    // content, inspect a potentially overwritten predecessor when available.
    const interruptedPredecessor = "baseRevision" in marker && marker.baseRevision &&
      remote.history[1] && remote.history[1] !== marker.baseRevision &&
      remote.revision !== marker.baseRevision && snapshotsEqual(remote.snapshot, latestBuild.current())
      ? remote.history[1] : undefined;
    const revision = marker.reviewRevision ?? interruptedPredecessor;
    const review = revision && revision !== remote.revision
      ? await readSyncSnapshot({
        gistId: id, token, revision,
        noFileError: t("messages.cloudNoSyncFile"), emptyFileError: t("messages.cloudEmptySyncFile"),
      })
      : remote;
    if (connectionMatches(id, token)) {
      const headReference = marker.headRevision
        ? `gist:${encodeURIComponent(id)}:revision:${marker.headRevision}`
        : remoteRevisionReference(remote, id);
      setReview(headReference, review,
        t("messages.cloudWriteReviewRequired"));
    }
    return true;
  }, [cloudSyncReferenceAt, connectionMatches, setReview, t]);

  const pushCloudSync = useCallback(async (approvedSnapshot?: BaseSnapshot) => {
    const token = gistToken.trim();
    const id = gistId.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedsToken"));
      return;
    }
    if (!id) {
      setCloudSyncStatus(t("messages.cloudNeedGistOrCreate"));
      pushToast("error", t("messages.cloudProvideGistBeforePush"));
      return;
    }

    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setCloudSyncLoading(true);
    setCloudSyncStatus(t("messages.cloudUploading"));
    let writeAttempted = false;
    let writeBaseRevision: string | undefined;
    try {
      const snapshot = approveSnapshot(approvedSnapshot);
      const readParams = {
        gistId: id, token,
        noFileError: t("messages.cloudNoSyncFile"),
        emptyFileError: t("messages.cloudEmptySyncFile"),
      };
      const remote = await readSyncSnapshot(readParams);
      if (!connectionMatches(id, token)) return;
      if (await reopenPendingReview(remote, id, token)) return;
      if (!snapshotsEqual(snapshot, latestBuild.current())) {
        throw new CloudSyncError("Local workspace changed while checking the remote. Retry the push.", "cloudLocalChanged");
      }
      if (snapshotsEqual(remote.snapshot, snapshot)) {
        setCloudSyncReferenceAt(remoteRevisionReference(remote, id));
        setCloudSyncStatus(t("messages.cloudAlreadyAgree"));
        return;
      }
      if (!remote.revision) throw new CloudSyncError("GitHub did not supply a remote revision.", "cloudMissingRevision");
      if (!isAcceptedRemoteRevision(cloudSyncReferenceAt, remote, id)) {
        setReview(remoteRevisionReference(remote, id), remote, t("messages.cloudReviewBeforePush"));
        return;
      }
      const result = await guardedUpdateSyncGist({
        ...readParams,
        snapshot,
        expected: remote,
        beforeWrite: () => {
          if (!connectionMatches(id, token) || !snapshotsEqual(snapshot, latestBuild.current())) {
            throw new CloudSyncError("Local workspace changed while checking the remote. Retry the push.", "cloudLocalChanged");
          }
          writeAttempted = true;
          writeBaseRevision = remote.revision ?? undefined;
          setCloudSyncReferenceAt(unverifiedReviewReference(id, writeBaseRevision));
        },
      });
      if (!connectionMatches(id, token)) return;
      if (result.kind === "conflict") {
        if (result.writeOccurred) setCloudSyncReferenceAt(makeReviewReference(id, result.head, result.review));
        else if (writeAttempted) setCloudSyncReferenceAt(cloudSyncReferenceAt);
        setReview(remoteRevisionReference(result.head, id), result.review,
          t(result.writeOccurred ? "messages.cloudWriteReviewRequired" : "messages.cloudReviewBeforePush"));
        return;
      }
      setCloudSyncReferenceAt(remoteRevisionReference(result.remote, id));
      setPendingCloudConflictSnapshot(null);
      const changedLocally = !snapshotsEqual(snapshot, latestBuild.current());
      const message = t(changedLocally ? "messages.cloudEarlierSnapshotUploaded" : result.wrote ? "messages.cloudUploaded" : "messages.cloudAlreadyAgree");
      setCloudSyncStatus(message);
      pushToast(changedLocally || !result.wrote ? "info" : "success", message);
    } catch (error) {
      if (!connectionMatches(id, token)) return;
      if (error instanceof CloudSyncError && error.messageKey === "cloudWriteUnverified") {
        setCloudSyncReferenceAt(unverifiedReviewReference(id, writeBaseRevision));
      } else if (writeAttempted) {
        setCloudSyncReferenceAt(cloudSyncReferenceAt);
      }
      const message = formatCloudSyncError(error, t);
      setCloudSyncStatus(message);
      pushToast("error", message);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    approveSnapshot,
    cloudSyncReferenceAt,
    connectionMatches,
    gistId,
    gistToken,
    pushToast,
    reopenPendingReview,
    setReview,
    setCloudSyncLoading,
    setCloudSyncReferenceAt,
    setCloudSyncStatus,
    setPendingCloudConflictSnapshot,
    t,
  ]);

  const createCloudSyncGist = useCallback(async (approvedSnapshot?: BaseSnapshot) => {
    const token = gistToken.trim();
    const originalId = gistId.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedTokenCreate"));
      return;
    }

    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setCloudSyncLoading(true);
    setCloudSyncStatus(t("messages.cloudCreatingGist"));
    let createdGistId: string | undefined;
    try {
      const snapshot = approveSnapshot(approvedSnapshot);
      createdGistId = await createSyncGist({
        token,
        snapshot,
      });
      if (!connectionMatches(originalId, token)) return;
      const remote = await readSyncSnapshot({
        gistId: createdGistId, token,
        noFileError: t("messages.cloudNoSyncFile"), emptyFileError: t("messages.cloudEmptySyncFile"),
      });
      if (!connectionMatches(originalId, token)) return;
      setGistId(createdGistId);
      if (!remote.revision || !snapshotsEqual(remote.snapshot, snapshot)) {
        setCloudSyncReferenceAt(unverifiedReviewReference(createdGistId));
        setReview(remoteRevisionReference(remote, createdGistId), remote, t("messages.cloudWriteReviewRequired"));
        return;
      }
      setCloudSyncReferenceAt(remoteRevisionReference(remote, createdGistId));
      setPendingCloudConflictSnapshot(null);
      const message = t(snapshotsEqual(snapshot, latestBuild.current()) ? "messages.cloudCreatedGist" : "messages.cloudEarlierSnapshotUploaded",
        { id: createdGistId });
      setCloudSyncStatus(message);
      pushToast("success", message);
    } catch (error) {
      if (!connectionMatches(originalId, token)) return;
      if (createdGistId) {
        // An earlier conflict belongs to the previous Gist, even if the new
        // Gist's verification read failed before we could open a new review.
        setPendingCloudConflictSnapshot(null);
        setPendingRemoteRevision?.("");
        setGistId(createdGistId);
        setCloudSyncReferenceAt(unverifiedReviewReference(createdGistId));
        setCloudSyncStatus(t("messages.cloudCreatedUnverified", { id: createdGistId }));
        pushToast("error", t("messages.cloudCreatedUnverified", { id: createdGistId }));
        return;
      }
      const message = formatCloudSyncError(error, t);
      setCloudSyncStatus(message);
      pushToast("error", message);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    approveSnapshot,
    connectionMatches,
    gistId,
    gistToken,
    pushToast,
    setCloudSyncLoading,
    setCloudSyncReferenceAt,
    setCloudSyncStatus,
    setGistId,
    setPendingCloudConflictSnapshot,
    setPendingRemoteRevision,
    setReview,
    t,
  ]);

  const pullCloudSync = useCallback(async () => {
    const token = gistToken.trim();
    const id = gistId.trim();
    if (!token) {
      setCloudSyncStatus(t("messages.cloudTokenRequired"));
      pushToast("error", t("messages.cloudNeedTokenPull"));
      return;
    }
    if (!id) {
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
        gistId: id, token,
        noFileError: t("messages.cloudNoSyncFile"),
        emptyFileError: t("messages.cloudEmptySyncFile"),
      });
      if (!connectionMatches(id, token)) return;
      if (await reopenPendingReview(remote, id, token)) return;
      const remoteSnapshot = parseCloudSnapshot(remote.snapshot);
      if (snapshotsEqual(remoteSnapshot, latestBuild.current())) {
        setCloudSyncReferenceAt(remoteRevisionReference(remote, id));
        setCloudSyncStatus(t("messages.cloudAlreadyAgree"));
        setPendingCloudConflictSnapshot(null);
      } else {
        setReview(remoteRevisionReference(remote, id), remote, t("messages.cloudReviewRemote"));
      }
    } catch (error) {
      if (!connectionMatches(id, token)) return;
      const message = formatCloudSyncError(error, t);
      setCloudSyncStatus(message);
      pushToast("error", message);
    } finally {
      requestInProgress.current = false;
      setCloudSyncLoading(false);
    }
  }, [
    setCloudSyncReferenceAt,
    connectionMatches,
    gistId,
    gistToken,
    parseCloudSnapshot,
    pushToast,
    reopenPendingReview,
    setCloudSyncLoading,
    setCloudSyncStatus,
    setPendingCloudConflictSnapshot,
    setReview,
    t,
  ]);

  return {
    pushCloudSync,
    createCloudSyncGist,
    pullCloudSync,
  };
};
