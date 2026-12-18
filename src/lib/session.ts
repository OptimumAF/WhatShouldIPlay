import type { AdvancedFilters } from "./appConfig";

export type SessionSettings = Pick<AdvancedFilters, "sessionMinutes" | "sessionParty" | "minPlayers" | "preferenceTag" | "selectionScope" | "availability" | "includeUnknownSession" | "gamesOnly">;
const sessionDefaults: SessionSettings = {
  sessionMinutes: undefined, sessionParty: "any", minPlayers: undefined, preferenceTag: undefined,
  selectionScope: "any", availability: "any", includeUnknownSession: false, gamesOnly: false,
};

export const resetSessionFilters = (value: AdvancedFilters): AdvancedFilters => ({ ...value, ...sessionDefaults });
