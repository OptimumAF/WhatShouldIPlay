import { pathFreeString } from "./appSchemas";
import { MAX_BACKUP_BYTES, parseCsvRows } from "./portableSnapshot";
import type { ManualGameRecord } from "./manualIdentity";

export type ManualImportIssue = {
  kind: "too-large" | "malformed-csv" | "missing-column" | "invalid-row" | "invalid-name" | "no-titles" | "too-many";
  row?: number;
};

export interface ManualImportPreview {
  names: string[];
  issues: ManualImportIssue[];
  library: string;
}

export const manualLibrarySignature = (records: ManualGameRecord[]) => JSON.stringify(records);

export function validManualTitle(name: string) {
  return Boolean(name.trim()) && new TextEncoder().encode(name).length <= 1024 &&
    pathFreeString.safeParse(name).success && !/[\u0000-\u001f\u007f]|[a-z]:[\\/]|\\\\|file:\/\//i.test(name);
}

export function previewManualTitles(text: string, csv: boolean, records: ManualGameRecord[]): ManualImportPreview {
  const result: ManualImportPreview = { names: [], issues: [], library: manualLibrarySignature(records) };
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    result.issues.push({ kind: "too-large" });
    return result;
  }
  const candidates: { title: string; row: number }[] = [];
  if (csv) {
    try {
      const rows = parseCsvRows(text);
      const header = rows.shift()?.map(field => field.replace(/^\uFEFF/, "").trim().toLowerCase()) ?? [];
      const nameIndex = header.indexOf("name");
      if (nameIndex < 0) {
        result.issues.push({ kind: "missing-column" });
        return result;
      }
      rows.forEach((fields, index) => {
        if (!fields.some(field => field.trim())) return;
        if (fields.length !== header.length || !fields[nameIndex]?.trim()) {
          result.issues.push({ kind: "invalid-row", row: index + 2 });
        } else candidates.push({ title: fields[nameIndex], row: index + 2 });
      });
    } catch {
      result.issues.push({ kind: "malformed-csv" });
      return result;
    }
  } else {
    text.split(/\r?\n|,/).forEach((title, index) => {
      if (title.trim()) candidates.push({ title, row: index + 1 });
    });
  }
  for (const { title, row } of candidates) {
    const name = title.trim();
    if (!validManualTitle(name)) result.issues.push({ kind: "invalid-name", row });
    else if (result.names.length < 10_000) result.names.push(name);
    else {
      result.issues.push({ kind: "too-many" });
      break;
    }
  }
  if (!result.names.length && !result.issues.length) result.issues.push({ kind: "no-titles" });
  return result;
}
