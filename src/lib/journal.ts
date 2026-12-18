import type { JournalEvent } from "./appSchemas";
import type { SelectionAttributes } from "./selection";
import type { GameStatusRecord } from "./appConfig";

export type Outcome = Exclude<JournalEvent["kind"], "chosen">;
export type OutcomeDetails = { reason?: string; enjoyed?: boolean; until?: string; favorite?: boolean };
export type GameOutcome = { attributes?: SelectionAttributes; played?: GameStatusRecord; completed?: GameStatusRecord };

export const eventFor = (game: GameStatusRecord, kind: JournalEvent["kind"], at: string, details: OutcomeDetails = {}): JournalEvent => ({
  id: "event:" + crypto.randomUUID(), gameId: game.id, name: game.name, kind, at,
  reason: kind === "abandoned" ? details.reason?.trim().slice(0, 280) || undefined : undefined,
  enjoyed: kind === "feedback" ? details.enjoyed : undefined,
});

export const isSnoozed = (until: string | undefined, now: string | number): boolean => {
  const current = typeof now === "number" ? now : Date.parse(now);
  return until !== undefined && Date.parse(until) > current;
};

export const nextSnoozeCheck = (attributes: readonly SelectionAttributes[], now: number): number | undefined => {
  const expiries = attributes.map(value => Date.parse(value.snoozeUntil ?? "")).filter(Number.isFinite);
  if (!expiries.length) return undefined;
  // Periodic checks also detect a wall-clock rollback after an expiry.
  return expiries.reduce((delay, expiry) => expiry > now ? Math.max(1, Math.min(delay, expiry - now + 1)) : delay, 60_000);
};

export const transitionOutcome = (before: GameOutcome, event: JournalEvent, until?: string, renewedFeedback = false, favorite?: boolean): GameOutcome | null => {
  if (event.kind === "chosen") return null;
  const next = { ...before, attributes: { ...before.attributes } };
  const attrs = next.attributes;
  const record = {id: event.gameId, name: event.name ?? event.gameId};
  switch (event.kind) {
    case "started": case "playing": case "saved":
      if (attrs.status === event.kind) return null;
      attrs.status = event.kind;
      break;
    case "abandoned":
      if (attrs.status === "abandoned" && attrs.reason === event.reason) return null;
      attrs.status = "abandoned";
      attrs.reason = event.reason;
      break;
    case "played": case "completed":
      if (before[event.kind] && !attrs.status) return null;
      next.played = event.kind === "played" ? record : undefined;
      next.completed = event.kind === "completed" ? record : undefined;
      delete attrs.status;
      break;
    case "feedback":
      if (event.enjoyed === undefined || (attrs.enjoyed === event.enjoyed && !renewedFeedback)) return null;
      attrs.enjoyed = event.enjoyed;
      break;
    case "favorite":
      if (favorite !== undefined && attrs.favorite === favorite) return null;
      attrs.favorite = favorite ?? !attrs.favorite;
      break;
    case "snoozed":
      if (!until || !isSnoozed(until, event.at) || Date.parse(attrs.snoozeUntil ?? "") === Date.parse(until)) return null;
      attrs.snoozeUntil = new Date(until).toISOString();
      break;
  }
  attrs.updatedAt = event.at;
  return next;
};

export const changeRecord = (current: GameStatusRecord[], id: string, value?: GameStatusRecord) => {
  const kept = current.filter(item => item.id !== id);
  return value ? [...kept, value] : kept;
};
export const appendEvent = (events: JournalEvent[], event: JournalEvent) => [event, ...events].slice(0, 1000);

export const compareTimestampsNewestFirst = (a: string, b: string): number => {
  const left = Date.parse(a), right = Date.parse(b);
  if (Number.isFinite(left) && Number.isFinite(right)) return right - left;
  if (Number.isFinite(left)) return -1;
  if (Number.isFinite(right)) return 1;
  return b.localeCompare(a);
};
