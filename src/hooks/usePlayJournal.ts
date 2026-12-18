import { useState, type Dispatch, type SetStateAction } from "react";
import { appendEvent, changeRecord, eventFor, transitionOutcome, type GameOutcome, type Outcome, type OutcomeDetails } from "../lib/journal";
import { canonicalIdentity, type SelectionAttributeMap } from "../lib/selection";
import type { GameStatusRecord } from "../lib/appConfig";
import type { JournalEvent } from "../lib/appSchemas";

type Update<T> = Dispatch<SetStateAction<T>>;
interface JournalInput {
  attributes: SelectionAttributeMap;
  setAttributes: Update<SelectionAttributeMap>;
  playedRecords: GameStatusRecord[];
  setPlayedRecords: Update<GameStatusRecord[]>;
  completedRecords: GameStatusRecord[];
  setCompletedRecords: Update<GameStatusRecord[]>;
  journal: JournalEvent[];
  setJournal: Update<JournalEvent[]>;
}

export function usePlayJournal({
  attributes, setAttributes, playedRecords, setPlayedRecords, completedRecords, setCompletedRecords, journal, setJournal,
}: JournalInput) {
  const [last, setLast] = useState<{event: JournalEvent; before: GameOutcome; after: GameOutcome} | null>(null);
  const current = (id: string): GameOutcome => ({
    attributes: attributes[id],
    played: playedRecords.find(record => record.id === id),
    completed: completedRecords.find(record => record.id === id),
  });
  const apply = (id: string, state: GameOutcome) => {
    setAttributes(previous => {
      const next = {...previous};
      if (state.attributes) next[id] = state.attributes;
      else delete next[id];
      return next;
    });
    setPlayedRecords(records => changeRecord(records, id, state.played));
    setCompletedRecords(records => changeRecord(records, id, state.completed));
  };
  const record = (game: GameStatusRecord, kind: Outcome, details: OutcomeDetails = {}) => {
    const id = canonicalIdentity(game.id, attributes);
    const event = eventFor({ ...game, id }, kind, new Date().toISOString(), details);
    const before = current(id);
    const after = transitionOutcome(before, event, details.until);
    if (!after) return;
    apply(id, after);
    setJournal(events => appendEvent(events, event));
    setLast({event, before, after});
  };
  // Undo only this ID and only while the applied version is still current.
  const valid = last && journal.some(event => event.id === last.event.id) &&
    JSON.stringify(current(last.event.gameId)) === JSON.stringify(last.after);
  return {
    record,
    recent: valid ? last.event : null,
    undo: () => {
      if (!valid) return;
      apply(last.event.gameId, last.before);
      setJournal(events => events.filter(event => event.id !== last.event.id));
      setLast(null);
    },
  };
}
