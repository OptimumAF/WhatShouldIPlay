import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_PROFILES_STORAGE_KEY, ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY, ATTRIBUTES_STORAGE_KEY,
  CLOUD_SYNC_REFERENCE_STORAGE_KEY, CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY, CLOUD_SYNC_STORAGE_KEY,
  COLLECTIONS_STORAGE_KEY, EXCLUSION_STORAGE_KEY, HISTORY_STORAGE_KEY, JOURNAL_STORAGE_KEY,
  MANUAL_GAMES_STORAGE_KEY, MANUAL_RECORDS_STORAGE_KEY, NOTIFICATION_STORAGE_KEY, SETTINGS_STORAGE_KEY,
  STEAM_IMPORT_STORAGE_KEY, THEME_STORAGE_KEY, WORKSPACE_STORAGE_KEY,
} from "../lib/storageKeys";
import { clearWorkspace, commitWorkspace, createWorkspaceReader, loadWorkspace, scrubLegacyCredentials, unavailableWorkspaceStartup, workspaceValuesEqual, WORKSPACE_COMMITTED_EVENT, WorkspaceConflict, type PersistenceStatus, type WorkspaceStartup } from "../lib/workspacePersistence";
import { MAX_JOURNAL_EVENTS } from "../lib/portableSnapshot";

interface AppPersistenceInput {
  workspaceStartup?: WorkspaceStartup;
  settings: unknown;
  spinHistory: unknown[];
  manualGames: string[];
  manualRecords: unknown[];
  steamImport: unknown;
  exclusions: unknown;
  notifications: unknown;
  cloudSync: unknown;
  accountProfiles: unknown[];
  activeAccountProfileId: string;
  cloudRestorePoints: unknown[];
  cloudSyncReferenceAt: string;
  themeMode: string;
  attributes?: unknown;
  collections?: unknown[];
  journal?: unknown[];
}

export interface WorkspacePersistence {
  status: PersistenceStatus;
  retry: () => void;
  reload: () => void;
  keepLocal: () => void;
  beginTransaction: (rollback: () => void) => boolean;
  clear: () => Promise<void>;
}

const inspectStartup = () => {
  try { return createWorkspaceReader(localStorage).startup; }
  catch { return unavailableWorkspaceStartup; }
};

export const useAppPersistence = (input: AppPersistenceInput): WorkspacePersistence => {
  const [startup] = useState(() => input.workspaceStartup ?? inspectStartup());
  const expected = useRef(startup.raw);
  const [status, setStatus] = useState<PersistenceStatus>(startup.status);
  const statusRef = useRef(status);
  const lastSaved = useRef<string | null>(null);
  const desired = useRef("");
  const inFlight = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const clearing = useRef(false);
  const startupHydrated = useRef(false);
  const rollback = useRef<(() => void) | null>(null);
  const allowRecovery = useRef(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const values = useMemo(() => JSON.stringify({
    [SETTINGS_STORAGE_KEY]: input.settings,
    [HISTORY_STORAGE_KEY]: input.spinHistory.slice(0, 50),
    [MANUAL_GAMES_STORAGE_KEY]: input.manualGames,
    [MANUAL_RECORDS_STORAGE_KEY]: input.manualRecords,
    [STEAM_IMPORT_STORAGE_KEY]: input.steamImport,
    [EXCLUSION_STORAGE_KEY]: input.exclusions,
    [NOTIFICATION_STORAGE_KEY]: input.notifications,
    [CLOUD_SYNC_STORAGE_KEY]: input.cloudSync,
    [ACCOUNT_PROFILES_STORAGE_KEY]: input.accountProfiles,
    [ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY]: input.activeAccountProfileId,
    [CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY]: input.cloudRestorePoints.slice(0, 5),
    [CLOUD_SYNC_REFERENCE_STORAGE_KEY]: input.cloudSyncReferenceAt,
    [THEME_STORAGE_KEY]: input.themeMode,
    [ATTRIBUTES_STORAGE_KEY]: input.attributes ?? {},
    [COLLECTIONS_STORAGE_KEY]: input.collections ?? [],
    [JOURNAL_STORAGE_KEY]: (input.journal ?? []).slice(0, MAX_JOURNAL_EVENTS),
  }), [input.settings, input.spinHistory, input.manualGames, input.manualRecords, input.steamImport, input.exclusions, input.notifications, input.cloudSync, input.accountProfiles, input.activeAccountProfileId, input.cloudRestorePoints, input.cloudSyncReferenceAt, input.themeMode, input.attributes, input.collections, input.journal]);
  desired.current = values;
  const updateStatus = useCallback((next: PersistenceStatus) => {
    statusRef.current = next;
    if (mounted.current) setStatus(next);
  }, []);

  const flush = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    if (clearing.current) return Promise.resolve();
    if (statusRef.current === "conflict" || statusRef.current === "recovery" || statusRef.current === "error") return Promise.resolve();
    if (desired.current === lastSaved.current) {
      rollback.current = null;
      updateStatus("saved");
      return Promise.resolve();
    }
    updateStatus("saving");
    const write = () => {
      const candidate = desired.current;
      if (statusRef.current === "conflict" || statusRef.current === "error") {
        const undo = rollback.current; rollback.current = null; undo?.();
        return;
      }
      if (candidate === lastSaved.current) {
        rollback.current = null;
        updateStatus("saved");
        return;
      }
      try {
        const latest = loadWorkspace(localStorage);
        // A concurrent first-open migration can be adopted if it saved exactly
        // the state this tab intended to write.
        if (latest.raw !== expected.current) {
          if (!latest.current || !workspaceValuesEqual(latest.current.values, JSON.parse(candidate))) throw new WorkspaceConflict();
          expected.current = latest.raw;
        } else {
          expected.current = commitWorkspace(localStorage, expected.current, crypto.randomUUID(), JSON.parse(candidate), allowRecovery.current);
        }
        allowRecovery.current = false;
        lastSaved.current = candidate;
        window.dispatchEvent(new Event(WORKSPACE_COMMITTED_EVENT));
        rollback.current = null;
        updateStatus("saved");
      } catch (error) {
        const undo = rollback.current; rollback.current = null;
        undo?.();
        updateStatus(error instanceof WorkspaceConflict ? "conflict" : "error");
      }
    };
    const task = navigator.locks
      ? navigator.locks.request(WORKSPACE_STORAGE_KEY, write)
      : Promise.resolve().then(write);
    inFlight.current = task.catch(() => {
      const undo = rollback.current; rollback.current = null; undo?.();
      updateStatus("error");
    }).then(() => {
      inFlight.current = null;
      if (statusRef.current === "saved" && desired.current !== lastSaved.current) void flush();
    });
    return inFlight.current;
  }, [updateStatus]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (!startupHydrated.current) {
      startupHydrated.current = true;
      try { scrubLegacyCredentials(localStorage); } catch { updateStatus("error"); }
      // Hydrated v2 workspaces remain accepted until the user changes
      // something. Mounting a second tab does not create another revision.
      if (startup.hasCurrent) {
        lastSaved.current = values;
        try {
          if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== startup.raw) updateStatus("conflict");
        } catch { updateStatus("error"); }
      }
    }
    void flush();
  }, [values, retryVersion, startup, flush, updateStatus]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if ((event.key !== WORKSPACE_STORAGE_KEY && event.key !== null) || (event.key === WORKSPACE_STORAGE_KEY && event.newValue === expected.current)) return;
      try {
        const latest = loadWorkspace(localStorage);
        if (latest.current && workspaceValuesEqual(latest.current.values, JSON.parse(desired.current))) {
          expected.current = latest.raw;
          lastSaved.current = desired.current;
          rollback.current = null;
          updateStatus("saved");
          return;
        }
      } catch { /* show conflict below */ }
      const undo = rollback.current; rollback.current = null; undo?.();
      updateStatus("conflict");
    };
    // A page may close before a queued Web Lock is granted. At that point
    // synchronous storage is the last opportunity to commit a pending edit.
    // Re-check the expected envelope so a stale tab never replaces a newer edit.
    const onPageHide = () => {
      if (clearing.current || statusRef.current !== "saving" || lastSaved.current === desired.current) return;
      const candidate = desired.current;
      try {
        expected.current = commitWorkspace(localStorage, expected.current, crypto.randomUUID(),
          JSON.parse(candidate), allowRecovery.current);
        lastSaved.current = candidate;
        window.dispatchEvent(new Event(WORKSPACE_COMMITTED_EVENT));
        rollback.current = null;
        allowRecovery.current = false;
        updateStatus("saved");
      } catch (error) {
        updateStatus(error instanceof WorkspaceConflict ? "conflict" : "error");
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [updateStatus]);

  const retry = useCallback(() => {
    if (statusRef.current === "conflict") return;
    if (statusRef.current === "recovery") allowRecovery.current = true;
    updateStatus("saving");
    setRetryVersion((current) => current + 1);
  }, [updateStatus]);
  const keepLocal = useCallback(() => {
    try {
      expected.current = localStorage.getItem(WORKSPACE_STORAGE_KEY);
      allowRecovery.current = true;
      lastSaved.current = null;
      updateStatus("saving");
      setRetryVersion((current) => current + 1);
    } catch { updateStatus("error"); }
  }, [updateStatus]);
  const reload = useCallback(() => {
    void (async () => {
      while (inFlight.current) await inFlight.current;
      window.location.reload();
    })();
  }, []);
  const beginTransaction = useCallback((undo: () => void) => {
    if (statusRef.current !== "saved" || inFlight.current !== null) return false;
    rollback.current = undo;
    return true;
  }, []);
  const clear = useCallback(async () => {
    if (clearing.current) return;
    clearing.current = true;
    try {
      while (inFlight.current) await inFlight.current;
      const remove = () => clearWorkspace(localStorage, expected.current);
      if (navigator.locks) await navigator.locks.request(WORKSPACE_STORAGE_KEY, remove);
      else remove();
      window.dispatchEvent(new Event(WORKSPACE_COMMITTED_EVENT));
      window.location.reload();
    } catch (error) {
      clearing.current = false;
      updateStatus(error instanceof WorkspaceConflict ? "conflict" : "error");
    }
  }, [updateStatus]);
  return { status, retry, keepLocal, reload, beginTransaction, clear };
};