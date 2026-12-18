import { MAX_BACKUP_BYTES, parsePortableBackup, serializePortableSnapshot } from "./portableSnapshot";
import type { CloudSyncSnapshot } from "./appSchemas";

interface CloudSyncFileEntry {
  content?: string;
  truncated?: boolean;
  size?: number;
}

export class CloudSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudSyncError";
  }
}

const statusError = (action: string, status: number) => {
  const hint = status === 401 || status === 403 ? " Check token access or rate limits." :
    status === 404 ? " Check the Gist ID and access." :
    status === 409 || status === 412 ? " Remote changed; pull or resolve the conflict and retry." :
    status === 429 ? " Rate limit reached; retry later." : "";
  return new CloudSyncError(`${action} (${status}).${hint}`);
};

const request = async (url: string, options: RequestInit = {}) => {
  try { return await fetch(url, { ...options, redirect: "error", cache: "no-store" }); }
  catch { throw new CloudSyncError("GitHub could not be reached. Check your connection and retry."); }
};

const headers = (token: string) => ({
  "content-type": "application/json",
  authorization: `Bearer ${token}`,
  accept: "application/vnd.github+json",
});

const expectedFile = "whatshouldiplay-sync.json";
const snapshotBody = (snapshot: unknown) => {
  const content = JSON.stringify(serializePortableSnapshot(snapshot), null, 2);
  if (new TextEncoder().encode(content).length > MAX_BACKUP_BYTES) throw new CloudSyncError("Sync snapshot exceeds the 10 MB limit.");
  return { files: { [expectedFile]: { content } } };
};

export const updateSyncGist = async (params: {
  gistId: string;
  token: string;
  snapshot: unknown;
  expectedEtag?: string;
}) => {
  const response = await request(`https://api.github.com/gists/${encodeURIComponent(params.gistId)}`, {
    method: "PATCH",
    headers: { ...headers(params.token), ...(params.expectedEtag ? { "If-Match": params.expectedEtag } : {}) },
    body: JSON.stringify(snapshotBody(params.snapshot)),
  });
  if (!response.ok) throw statusError("Cloud sync upload failed", response.status);
};

export const createSyncGist = async (params: { token: string; snapshot: unknown }) => {
  const response = await request("https://api.github.com/gists", {
    method: "POST",
    headers: headers(params.token),
    body: JSON.stringify({ description: "WhatShouldIPlay cloud sync", public: false, ...snapshotBody(params.snapshot) }),
  });
  if (!response.ok) throw statusError("Could not create gist", response.status);
  const json = (await response.json()) as { id?: string };
  if (!json.id) throw new CloudSyncError("GitHub API did not return gist id.");
  return json.id;
};

export interface RemoteSyncSnapshot {
  snapshot: CloudSyncSnapshot;
  etag: string | null;
  revision: string | null;
}
export const readSyncSnapshot = async (params: {
  gistId: string;
  token: string;
  noFileError: string;
  emptyFileError: string;
}): Promise<RemoteSyncSnapshot> => {
  const response = await request(`https://api.github.com/gists/${encodeURIComponent(params.gistId)}`, {
    headers: headers(params.token),
  });
  if (!response.ok) throw statusError("Cloud sync download failed", response.status);
  const contentLength = Number(response.headers.get("content-length"));
  if (contentLength > MAX_BACKUP_BYTES * 2) throw new CloudSyncError("Gist response is too large.");
  let json: { files?: Record<string, CloudSyncFileEntry>; history?: Array<{ version?: string }> };
  try {
    const body = await response.text();
    if (new TextEncoder().encode(body).length > MAX_BACKUP_BYTES * 2) throw new CloudSyncError("Gist response is too large.");
    json = JSON.parse(body);
  } catch (error) {
    if (error instanceof CloudSyncError) throw error;
    throw new CloudSyncError("GitHub returned an invalid sync response.");
  }
  const file = json.files?.[expectedFile];
  if (!file) throw new CloudSyncError(params.noFileError);
  if (file.truncated) throw new CloudSyncError("GitHub returned a truncated sync file. Export a smaller backup and retry.");
  if (typeof file.size === "number" && file.size > MAX_BACKUP_BYTES) throw new CloudSyncError("Sync file exceeds the 10 MB limit.");
  if (typeof file.content !== "string" || !file.content) throw new CloudSyncError(params.emptyFileError);
  let snapshot: CloudSyncSnapshot;
  try { snapshot = parsePortableBackup(file.content); }
  catch { throw new CloudSyncError("Sync file is not a supported backup."); }
  return { snapshot, etag: response.headers.get("etag"), revision: json.history?.[0]?.version ?? null };
};

export const remoteRevisionReference = (remote: RemoteSyncSnapshot): string =>
  remote.revision ? `revision:${remote.revision}` : remote.etag ? `etag:${remote.etag}` : remote.snapshot.exportedAt ?? "";

export const pullSyncSnapshot = async (params: Parameters<typeof readSyncSnapshot>[0]): Promise<CloudSyncSnapshot> =>
  (await readSyncSnapshot(params)).snapshot;

export const snapshotsEqual = (left: CloudSyncSnapshot, right: CloudSyncSnapshot) => {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(
      Object.entries(value).filter(([key, entry]) => key !== "exportedAt" && entry !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]),
    );
    return value;
  };
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
};
