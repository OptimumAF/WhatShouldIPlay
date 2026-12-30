import { MAX_BACKUP_BYTES, parsePortableBackup, serializePortableSnapshot } from "./portableSnapshot";
import type { CloudSyncSnapshot } from "./appSchemas";

interface CloudSyncFileEntry {
  content?: string;
  truncated?: boolean;
  size?: number;
}

type CloudSyncMessageKey =
  | "cloudSyncUnexpectedError" | "cloudUploadHttpError" | "cloudCreateHttpError" | "cloudDownloadHttpError"
  | "cloudConnection" | "cloudSnapshotTooLarge" | "cloudMissingGistId" | "cloudResponseTooLarge"
  | "cloudInvalidResponse" | "cloudNoSyncFile" | "cloudTruncatedFile" | "cloudFileTooLarge"
  | "cloudEmptySyncFile" | "cloudUnsupportedBackup" | "cloudLocalChanged" | "cloudMissingRevision" | "cloudGistChanged"
  | "cloudWriteUnverified" | "cloudPreviewChanged" | "cloudCreateUnverified";

export class CloudSyncError extends Error {
  constructor(message: string, readonly messageKey: CloudSyncMessageKey = "cloudSyncUnexpectedError", readonly status?: number) {
    super(message);
    this.name = "CloudSyncError";
  }
}

const statusError = (action: string, messageKey: CloudSyncMessageKey, status: number) => {
  const hint = status === 401 || status === 403 ? " Check token access or rate limits." :
    status === 404 ? " Check the Gist ID and access." :
    status === 409 || status === 412 ? " Remote changed; pull or resolve the conflict and retry." :
    status === 429 ? " Rate limit reached; retry later." : "";
  return new CloudSyncError(`${action} (${status}).${hint}`, messageKey, status);
};

export function formatCloudSyncError(error: unknown, t: (key: string, options?: Record<string, unknown>) => string) {
  if (!(error instanceof CloudSyncError)) return t("messages.cloudSyncUnexpectedError");
  const message = t(`messages.${error.messageKey}`, { status: error.status });
  const hintKey = error.status === 401 || error.status === 403 ? "cloudAuthHint" :
    error.status === 404 ? "cloudMissingGistHint" :
    error.status === 409 || error.status === 412 ? "cloudConflictHint" :
    error.status === 429 ? "cloudRateLimitHint" : undefined;
  return hintKey ? `${message} ${t(`messages.${hintKey}`)}` : message;
}

const request = async (url: string, options: RequestInit = {}) => {
  try { return await fetch(url, { ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000) }); }
  catch { throw new CloudSyncError("GitHub could not be reached. Check your connection and retry.", "cloudConnection"); }
};

const headers = (token: string) => ({
  "content-type": "application/json",
  authorization: `Bearer ${token}`,
  accept: "application/vnd.github+json",
});

const expectedFile = "whatshouldiplay-sync.json";
// GitHub returns only the first megabyte of each Gist file inline. Keep
// every upload readable by the same exact-file path used for verification.
export const MAX_GIST_FILE_BYTES = 1_000_000;
export function prepareSyncUpload(candidate: unknown) {
  const snapshot = serializePortableSnapshot(candidate);
  const body = JSON.stringify(snapshot, null, 2);
  const bytes = new TextEncoder().encode(body).byteLength;
  if (bytes > MAX_GIST_FILE_BYTES) {
    throw new CloudSyncError("Sync snapshot exceeds the 1 MB Gist limit.", "cloudSnapshotTooLarge");
  }
  return { snapshot, body, bytes };
}

const snapshotBody = (snapshot: unknown) => ({
  files: { [expectedFile]: { content: prepareSyncUpload(snapshot).body } },
});

interface UpdateSyncParams {
  gistId: string;
  token: string;
  expectedEtag?: string;
}

export const updateSyncGist = async (params: UpdateSyncParams & { snapshot: unknown }) =>
  patchSyncFile(params, JSON.stringify(snapshotBody(params.snapshot)));

async function patchSyncFile(params: UpdateSyncParams, body: string) {
  const response = await request(`https://api.github.com/gists/${encodeURIComponent(params.gistId)}`, {
    method: "PATCH",
    headers: { ...headers(params.token), ...(params.expectedEtag ? { "If-Match": params.expectedEtag } : {}) },
    body,
  });
  if (!response.ok) throw statusError("Cloud sync upload failed", "cloudUploadHttpError", response.status);
  return response;
}

export const createSyncGist = async (params: { token: string; snapshot: unknown }) => {
  const body = JSON.stringify({ description: "WhatShouldIPlay cloud sync", public: false, ...snapshotBody(params.snapshot) });
  try {
    const response = await request("https://api.github.com/gists", {
      method: "POST", headers: headers(params.token), body,
    });
    if (!response.ok) throw statusError("Could not create gist", "cloudCreateHttpError", response.status);
    const json = await readBoundedJson(response) as { id?: string } | null;
    if (typeof json?.id !== "string" || !/^[\w.-]{1,128}$/.test(json.id)) {
      throw new CloudSyncError("GitHub API did not return gist id.", "cloudMissingGistId");
    }
    return json.id;
  } catch (error) {
    if (error instanceof CloudSyncError && error.status && error.status < 500) throw error;
    throw new CloudSyncError("The Gist may have been created. Check GitHub before attempting another creation.", "cloudCreateUnverified");
  }
};

export interface RemoteSyncSnapshot {
  snapshot: CloudSyncSnapshot;
  etag: string | null;
  revision: string | null;
  history: string[];
}

interface ReadSyncParams {
  gistId: string;
  token: string;
  noFileError: string;
  emptyFileError: string;
  revision?: string;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentLength = Number(response.headers.get("content-length"));
  const byteLimit = MAX_BACKUP_BYTES * 2;
  if (contentLength > byteLimit) throw new CloudSyncError("Gist response is too large.", "cloudResponseTooLarge");
  const reader = response.body?.getReader();
  if (!reader) throw new CloudSyncError("GitHub returned an invalid sync response.", "cloudInvalidResponse");
  let bytes = 0;
  let body = "";
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > byteLimit) {
        void reader.cancel().catch(() => {});
        throw new CloudSyncError("Gist response is too large.", "cloudResponseTooLarge");
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof CloudSyncError) throw error;
    throw new CloudSyncError("GitHub returned an invalid sync response.", "cloudInvalidResponse");
  } finally {
    reader.releaseLock();
  }
}

async function decodeRemoteSnapshot(response: Response, params: ReadSyncParams): Promise<RemoteSyncSnapshot> {
  const raw = await readBoundedJson(response);
  if (!raw || typeof raw !== "object") throw new CloudSyncError("GitHub returned an invalid sync response.", "cloudInvalidResponse");
  const json = raw as { files?: Record<string, CloudSyncFileEntry>; history?: Array<{ version?: string }> };
  const file = json.files?.[expectedFile];
  if (!file) throw new CloudSyncError(params.noFileError, "cloudNoSyncFile");
  if (file.truncated) throw new CloudSyncError("GitHub returned a truncated sync file. Export a smaller backup and retry.", "cloudTruncatedFile");
  if ((typeof file.size === "number" && file.size > MAX_GIST_FILE_BYTES) ||
      (typeof file.content === "string" && new TextEncoder().encode(file.content).byteLength > MAX_GIST_FILE_BYTES)) {
    throw new CloudSyncError("Sync file exceeds the 1 MB Gist limit.", "cloudFileTooLarge");
  }
  if (typeof file.content !== "string" || !file.content) throw new CloudSyncError(params.emptyFileError, "cloudEmptySyncFile");
  let snapshot: CloudSyncSnapshot;
  try { snapshot = parsePortableBackup(file.content); }
  catch { throw new CloudSyncError("Sync file is not a supported backup.", "cloudUnsupportedBackup"); }
  const history = Array.isArray(json.history) && json.history.every((entry) => typeof entry?.version === "string" && /^[\w.-]{1,128}$/.test(entry.version))
    ? json.history.map((entry) => entry.version!) : [];
  return { snapshot, etag: response.headers.get("etag"), revision: params.revision ?? history[0] ?? null, history };
}

export const readSyncSnapshot = async (params: ReadSyncParams): Promise<RemoteSyncSnapshot> => {
  const revisionPath = params.revision ? `/${encodeURIComponent(params.revision)}` : "";
  const response = await request(`https://api.github.com/gists/${encodeURIComponent(params.gistId)}${revisionPath}`, {
    headers: headers(params.token),
  });
  if (!response.ok) throw statusError("Cloud sync download failed", "cloudDownloadHttpError", response.status);
  return decodeRemoteSnapshot(response, params);
};

export const remoteRevisionReference = (remote: RemoteSyncSnapshot, gistId?: string): string => {
  const reference = remote.revision ? `revision:${remote.revision}` : remote.etag ? `etag:${remote.etag}` : "";
  return reference && gistId ? `gist:${encodeURIComponent(gistId)}:${reference}` : reference;
};

export const isAcceptedRemoteRevision = (reference: string, remote: RemoteSyncSnapshot, gistId: string) =>
  Boolean(remote.revision && reference === remoteRevisionReference(remote, gistId));

export const unverifiedReviewReference = (gistId: string, baseRevision?: string) =>
  `review:${encodeURIComponent(gistId)}:unverified${baseRevision ? `:${baseRevision}` : ""}`;

export const makeReviewReference = (gistId: string, head: RemoteSyncSnapshot, review: RemoteSyncSnapshot) =>
  head.revision && review.revision
    ? `review:${encodeURIComponent(gistId)}:${head.revision}:${review.revision}`
    : unverifiedReviewReference(gistId);

export function parseReviewReference(reference: string, gistId: string) {
  const prefix = `review:${encodeURIComponent(gistId)}:`;
  if (!reference.startsWith(prefix)) return null;
  const value = reference.slice(prefix.length);
  const unverified = value.match(/^unverified(?::([\w.-]{1,128}))?$/);
  if (unverified) return { headRevision: null, reviewRevision: null, baseRevision: unverified[1] };
  const match = value.match(/^([\w.-]{1,128}):([\w.-]{1,128})$/);
  return match ? { headRevision: match[1], reviewRevision: match[2] } : null;
}

export type GuardedSyncResult =
  | { kind: "verified"; remote: RemoteSyncSnapshot; wrote: boolean }
  | { kind: "conflict"; head: RemoteSyncSnapshot; review: RemoteSyncSnapshot; writeOccurred: boolean };

const uncertainWrite = () => new CloudSyncError(
  "The upload may have reached GitHub, but its final revision could not be verified. Download and review before retrying.",
  "cloudWriteUnverified",
);

/**
 * GitHub documents conditional GET requests but does not guarantee conditional
 * PATCH for gists. Treat If-Match as advisory. Verify the revision ancestry and
 * the actual file after writing, and make concurrent changes reviewable.
 */
export async function guardedUpdateSyncGist(params: ReadSyncParams & {
  snapshot: CloudSyncSnapshot;
  expected: RemoteSyncSnapshot;
  beforeWrite: () => void;
}): Promise<GuardedSyncResult> {
  const { expected, snapshot } = params;
  if (!expected.revision) throw new CloudSyncError("Remote revision unavailable.", "cloudMissingRevision");
  // Reject local file errors before marking a write as potentially sent.
  const body = JSON.stringify(snapshotBody(snapshot));
  const current = await readSyncSnapshot(params);
  if (!current.revision) throw new CloudSyncError("Remote revision unavailable.", "cloudMissingRevision");
  if (current.revision !== expected.revision || !snapshotsEqual(current.snapshot, expected.snapshot) ||
      (current.etag && expected.etag && current.etag !== expected.etag)) {
    return snapshotsEqual(current.snapshot, snapshot)
      ? { kind: "verified", remote: current, wrote: false }
      : { kind: "conflict", head: current, review: current, writeOccurred: false };
  }
  params.beforeWrite();

  let written: RemoteSyncSnapshot;
  try {
    const response = await patchSyncFile({ ...params, expectedEtag: current.etag ?? undefined }, body);
    written = await decodeRemoteSnapshot(response, params);
  } catch (error) {
    if (error instanceof CloudSyncError && (error.status === 409 || error.status === 412)) {
      const remote = await readSyncSnapshot(params);
      if (remote.revision !== expected.revision) {
        return { kind: "conflict", head: remote, review: remote, writeOccurred: false };
      }
      throw error;
    }
    if (error instanceof CloudSyncError && error.status && error.status < 500) throw error;
    throw uncertainWrite();
  }

  try {
    const head = await readSyncSnapshot(params);
    if (!head.revision || !written.revision || !snapshotsEqual(written.snapshot, snapshot) ||
        written.revision === expected.revision || written.history.length < 2) {
      throw uncertainWrite();
    }
    const predecessor = written.history[1];
    if (head.revision === written.revision && (!snapshotsEqual(head.snapshot, snapshot) || predecessor !== head.history[1])) {
      throw uncertainWrite();
    }
    if (predecessor !== expected.revision) {
      // Another device's earlier write became our direct predecessor. Read the
      // same expected file at that immutable revision for explicit review. If
      // the remote advanced afterward, another review is still required.
      const review = await readSyncSnapshot({ ...params, revision: predecessor });
      return { kind: "conflict", head: written, review, writeOccurred: true };
    }
    if (head.revision !== written.revision) {
      return { kind: "conflict", head, review: head, writeOccurred: true };
    }
    return { kind: "verified", remote: head, wrote: true };
  } catch {
    throw uncertainWrite();
  }
}

export const pullSyncSnapshot = async (params: Parameters<typeof readSyncSnapshot>[0]): Promise<CloudSyncSnapshot> =>
  (await readSyncSnapshot(params)).snapshot;

export const snapshotsEqual = (left: CloudSyncSnapshot, right: CloudSyncSnapshot) => {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(
      Object.entries(value).filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]),
    );
    return value;
  };
  // Compare exactly the data approved for transport, after applying legacy
  // ID migration to both inputs. Only the outer export timestamp is volatile.
  const comparable = (input: CloudSyncSnapshot) => {
    const portable = serializePortableSnapshot(input);
    return JSON.stringify(canonical({ ...portable, exportedAt: undefined }));
  };
  return comparable(left) === comparable(right);
};
