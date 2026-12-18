import { readWorkspaceValue } from "./workspacePersistence";
import i18n from "i18next";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const readStorage = <T,>(key: string, fallback: T) => {
  if (typeof window === "undefined") return fallback;
  try {
    return readWorkspaceValue(localStorage, key, fallback);
  } catch {
    return fallback;
  }
};

const locale = (language?: string): string =>
  (language ?? i18n.resolvedLanguage ?? i18n.language)?.toLowerCase().startsWith("es") ? "es" : "en";

export const formatNumber = (value: number, options?: Intl.NumberFormatOptions, language?: string) =>
  // The ES2022 type library predates the explicit Intl grouping modes.
  new Intl.NumberFormat(locale(language), { useGrouping: "always", ...options } as Intl.NumberFormatOptions).format(value);

export const formatCount = (value: number, language?: string) =>
  formatNumber(value, { maximumFractionDigits: 0 }, language);

export const formatCountLabel = (
  value: number, language: string | undefined,
  enSingular: string, enPlural: string, esSingular: string, esPlural: string,
) => {
  const label = locale(language) === "es"
    ? (value === 1 ? esSingular : esPlural)
    : (value === 1 ? enSingular : enPlural);
  return `${formatCount(value, language)} ${label}`;
};

export const formatList = (values: string[], language?: string) =>
  new Intl.ListFormat(locale(language), { type: "conjunction", style: "long" }).format(values);

export const formatOdds = (odds: number, language?: string) => {
  const digits = odds < 0.01 ? 2 : 1;
  return formatNumber(odds, { style: "percent", minimumFractionDigits: digits, maximumFractionDigits: digits }, language);
};

export const formatCurrency = (
  amount: number | undefined,
  currency: string | undefined,
  unknownLabel: string,
  language?: string,
) => {
  if (amount === undefined || !Number.isFinite(amount) || amount < 0 || !currency || !/^[A-Z]{3}$/.test(currency)) {
    return unknownLabel;
  }
  return formatNumber(amount, { style: "currency", currency, currencyDisplay: "code" }, language);
};

export const formatDateTime = (value: string | null | undefined, unknownLabel: string, language?: string) => {
  if (!value) return unknownLabel;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return unknownLabel;
  return new Intl.DateTimeFormat(locale(language), { dateStyle: "medium", timeStyle: "short" }).format(date);
};

export const formatSyncTimestamp = (value: string | null | undefined, unknownLabel = "Unknown", language?: string) => {
  if (value?.startsWith("review:")) return locale(language) === "es" ? "Revisión de conflicto pendiente" : "Pending conflict review";
  const reference = value?.match(/^(?:gist:[^:]+:)?(revision|etag):(.*)$/);
  if (reference?.[2]) {
    const label = reference[1] === "revision"
      ? (locale(language) === "es" ? "Revisión" : "Revision")
      : "ETag";
    return `${label} ${reference[2]}`;
  }
  return formatDateTime(value, unknownLabel, language);
};

export const formatRelativeFreshness = (
  value: string | null | undefined,
  unknownLabel: string,
  language?: string,
  now = Date.now(),
) => {
  const observedAt = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(observedAt) || !Number.isFinite(now)) return unknownLabel;
  const delta = observedAt - now;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const magnitude = Math.abs(delta);
  const [divisor, unit]: [number, Intl.RelativeTimeFormatUnit] =
    magnitude >= day ? [day, "day"] : magnitude >= hour ? [hour, "hour"] : [minute, "minute"];
  return new Intl.RelativeTimeFormat(locale(language), { numeric: "auto" }).format(Math.trunc(delta / divisor), unit);
};

export function formatFeedError(error: unknown, t: (key: string, options?: Record<string, unknown>) => string) {
  const status = error instanceof Error ? error.message.match(/^Unable to load game data \((\d{3})\)$/)?.[1] : undefined;
  return status ? t("messages.topGamesHttpError", { status }) : t("messages.topGamesLoadError");
}

export const getFocusableElements = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) => element.getClientRects().length > 0 && !element.closest("[inert]") && !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true",
  );

export const keepFocusInContainer = (event: KeyboardEvent, root: HTMLElement) => {
  if (event.key !== "Tab") return;
  const focusable = getFocusableElements(root);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const activeElement = document.activeElement as HTMLElement | null;
  if (!event.shiftKey && activeElement === last) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && activeElement === first) {
    event.preventDefault();
    last.focus();
  }
};
