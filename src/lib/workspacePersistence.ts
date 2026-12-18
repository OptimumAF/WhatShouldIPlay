import { z } from "zod";
import {
  ACCOUNT_PROFILES_STORAGE_KEY, ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY, ATTRIBUTES_STORAGE_KEY,
  CLOUD_SYNC_REFERENCE_STORAGE_KEY, CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY, CLOUD_SYNC_STORAGE_KEY,
  COLLECTIONS_STORAGE_KEY, EXCLUSION_STORAGE_KEY, HISTORY_STORAGE_KEY, JOURNAL_STORAGE_KEY,
  MANUAL_GAMES_STORAGE_KEY, MANUAL_RECORDS_STORAGE_KEY, NOTIFICATION_STORAGE_KEY, SETTINGS_STORAGE_KEY,
  STEAM_IMPORT_STORAGE_KEY, THEME_STORAGE_KEY, WORKSPACE_RECOVERY_KEY, WORKSPACE_STORAGE_KEY, WORKSPACE_DAMAGED_KEY, ONBOARDING_STORAGE_KEY,
} from "./storageKeys";
import {
  accountProfilesSchema, attributesSchema, cloudRestorePointsSchema, cloudSettingsSchema, collectionsSchema,
  journalSchema, manualRecordListSchema, pathFreeString, portableSteamImportSchema, spinHistorySchema, storedExclusionsSchema, storedNotificationSettingsSchema,
} from "./appSchemas";

const valuesSchema = z.object({
  [SETTINGS_STORAGE_KEY]: cloudSettingsSchema,
  [HISTORY_STORAGE_KEY]: spinHistorySchema.max(50),
  [MANUAL_GAMES_STORAGE_KEY]: z.array(pathFreeString),
  [MANUAL_RECORDS_STORAGE_KEY]: manualRecordListSchema,
  [STEAM_IMPORT_STORAGE_KEY]: portableSteamImportSchema,
  [EXCLUSION_STORAGE_KEY]: storedExclusionsSchema,
  [NOTIFICATION_STORAGE_KEY]: storedNotificationSettingsSchema,
  [CLOUD_SYNC_STORAGE_KEY]: z.object({ provider: z.literal("githubGist"), gistId: z.string() }),
  [ACCOUNT_PROFILES_STORAGE_KEY]: accountProfilesSchema,
  [ACTIVE_ACCOUNT_PROFILE_STORAGE_KEY]: z.string(),
  [CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY]: cloudRestorePointsSchema.max(5),
  [CLOUD_SYNC_REFERENCE_STORAGE_KEY]: z.string(),
  [THEME_STORAGE_KEY]: z.enum(["system", "light", "dark", "high-contrast"]),
  [ATTRIBUTES_STORAGE_KEY]: attributesSchema.default({}),
  [COLLECTIONS_STORAGE_KEY]: collectionsSchema.default([]),
  [JOURNAL_STORAGE_KEY]: journalSchema.default([]),
});
const envelopeSchema = z.object({ version: z.literal(2), revision: z.string().min(1), values: valuesSchema });
type Envelope = z.infer<typeof envelopeSchema>;
type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "getItem" | "setItem">;
export interface WorkspaceStartup { raw: string | null; hasCurrent: boolean; status: PersistenceStatus; }
export const unavailableWorkspaceStartup: WorkspaceStartup = { raw: null, hasCurrent: false, status: "error" };
export const WORKSPACE_COMMITTED_EVENT = "pickagame:workspace-committed";

const parse = (raw: string | null): Envelope | null => {
  if (!raw) return null;
  try { return envelopeSchema.parse(JSON.parse(raw)); }
  catch { return null; }
};

export const isWorkspaceKey = (key: string) => Object.hasOwn(valuesSchema.shape, key);
export const legacyWorkspaceHasCorruption = (storage: StorageReader) => Object.keys(valuesSchema.shape).some((key) => {
  const raw = storage.getItem(key);
  if (raw === null) return false;
  try {
    const parsed = JSON.parse(raw);
    // Legacy settings and restore points have dedicated migration rules.
    if (key === SETTINGS_STORAGE_KEY || key === CLOUD_SYNC_RESTORE_POINTS_STORAGE_KEY) return parsed === null || typeof parsed !== "object" || (key === SETTINGS_STORAGE_KEY ? Array.isArray(parsed) : !Array.isArray(parsed));
    return !(valuesSchema.shape[key as keyof typeof valuesSchema.shape]).safeParse(parsed).success;
  } catch { return true; }
});

export const loadWorkspace = (storage: StorageReader) => {
  const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
  const current = parse(raw);
  const recovery = current ? null : parse(storage.getItem(WORKSPACE_RECOVERY_KEY));
  return { current, recovery, corrupted: raw !== null && current === null, raw };
};

const readValue = <T>(storage: StorageReader, values: Record<string, unknown> | undefined, key: string, fallback: T): T => {
  if (isWorkspaceKey(key) && values && Object.hasOwn(values, key)) return values[key] as T;
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  const parsed = JSON.parse(raw) as unknown;
  if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback;
  if (typeof fallback !== "object" && typeof parsed !== typeof fallback) return fallback;
  return parsed as T;
};

// A hydration reader captures one consistent canonical revision and parses it
// only once, even when a large library has many separately managed fields.
export const createWorkspaceReader = (storage: StorageReader) => {
  const { current, recovery, corrupted, raw } = loadWorkspace(storage);
  const startup: WorkspaceStartup = { raw, hasCurrent: Boolean(current), status: corrupted || (raw === null && legacyWorkspaceHasCorruption(storage)) ? "recovery" : "saved" };
  const values = (current ?? recovery)?.values as Record<string, unknown> | undefined;
  const read = <T>(key: string, fallback: T): T => {
    try { return readValue(storage, values, key, fallback); }
    catch { return fallback; }
  };
  return Object.assign(read, { startup });
};

export const readWorkspaceValue = <T>(storage: StorageReader, key: string, fallback: T): T => {
  if (!isWorkspaceKey(key)) return readValue(storage, undefined, key, fallback);
  return createWorkspaceReader(storage)(key, fallback);
};
export const workspaceValuesEqual = (a: unknown, b: unknown): boolean => {
  const left = valuesSchema.safeParse(a);
  const right = valuesSchema.safeParse(b);
  if (!left.success || !right.success) return false;
  return JSON.stringify(left.data) === JSON.stringify(right.data);
};

export type PersistenceStatus = "saved" | "saving" | "error" | "conflict" | "recovery";

export class WorkspaceConflict extends Error {
  constructor() { super("A different tab edited this workspace."); this.name = "WorkspaceConflict"; }
}

export const scrubLegacyCredentials = (storage: StorageWriter) => {
  for (const [key, field] of [[STEAM_IMPORT_STORAGE_KEY, "steamApiKey"], [CLOUD_SYNC_STORAGE_KEY, "gistToken"]]) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { continue; }
    if (value && typeof value === "object" && Object.hasOwn(value, field)) {
      delete (value as Record<string, unknown>)[field];
      storage.setItem(key, JSON.stringify(value));
    }
  }
};

const hasCredentialFields = (raw: string) => /steamApiKey|gistToken|authorization|password/i.test(raw);
const preserveDamaged = (storage: StorageWriter, raw: string) => {
  if (storage.getItem(WORKSPACE_DAMAGED_KEY) === null) storage.setItem(WORKSPACE_DAMAGED_KEY, raw);
};

// Remove the canonical revision last so accepted data can still hydrate if a
// preceding removal fails. Only explicitly owned app keys are addressed.
export const clearWorkspace = (storage: Pick<Storage, "getItem" | "removeItem">, expectedRaw: string | null) => {
  if (storage.getItem(WORKSPACE_STORAGE_KEY) !== expectedRaw) throw new WorkspaceConflict();
  for (const key of [...Object.keys(valuesSchema.shape), ONBOARDING_STORAGE_KEY, WORKSPACE_RECOVERY_KEY, WORKSPACE_DAMAGED_KEY]) {
    storage.removeItem(key);
  }
  storage.removeItem(WORKSPACE_STORAGE_KEY);
};

export const commitWorkspace = (
  storage: StorageWriter,
  expectedRaw: string | null,
  revision: string,
  values: unknown,
  allowRecovery = false,
): string => {
  const loaded = loadWorkspace(storage);
  if (loaded.raw !== expectedRaw) throw new WorkspaceConflict();
  if (loaded.corrupted && !allowRecovery) throw new Error("Workspace needs recovery.");
  if (loaded.corrupted && loaded.raw) {
    // Preserve damaged canonical data before an explicitly requested repair.
    // Refuse to duplicate credential-like content from a malformed record.
    if (/steamApiKey|gistToken|authorization|password/i.test(loaded.raw)) throw new Error("Damaged data contains credential-like fields.");
    preserveDamaged(storage, loaded.raw);
  }
  if (!loaded.current && !loaded.corrupted && allowRecovery && legacyWorkspaceHasCorruption(storage)) {
    const legacy = Object.fromEntries(Object.keys(valuesSchema.shape).map((key) => [key, storage.getItem(key)]));
    // Keep a bounded credential-free copy of the legacy inputs before replacing mirrors.
    const safeLegacy = Object.fromEntries(Object.entries(legacy).filter(([, value]) => value !== null && !hasCredentialFields(value)));
    preserveDamaged(storage, JSON.stringify(safeLegacy));
  }
  const envelope = envelopeSchema.parse({ version: 2, revision, values });
  const raw = JSON.stringify(envelope);
  // The previous valid envelope is retained before the canonical single-key write.
  // If either write fails, the existing canonical value is untouched.
  if (loaded.current && loaded.raw) storage.setItem(WORKSPACE_RECOVERY_KEY, JSON.stringify(loaded.current));
  storage.setItem(WORKSPACE_STORAGE_KEY, raw);
  // Legacy keys are compatibility mirrors for older clients. The envelope wins
  // on reload, even if an individual mirror cannot be written.
  for (const [key, value] of Object.entries(envelope.values)) {
    try { storage.setItem(key, JSON.stringify(value)); } catch { /* canonical envelope is committed */ }
  }
  return raw;
};
