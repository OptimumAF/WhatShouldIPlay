import definitions from "../../shared/categories.json";

export type GenreId = "shooter" | "action" | "adventure" | "rpg" | "strategy" | "puzzle" | "racing" |
  "simulation" | "sports" | "platformer" | "survival" | "rhythm" | "interactive-fiction" |
  "arcade" | "casual" | "fighting" | "horror" | "indie" | "visual-novel";
export type PlayModeId = "single-player" | "local-coop" | "online-coop" | "competitive-multiplayer" | "coop" | "multiplayer";
export interface CategoryMetadata {
  tags?: readonly string[];
  genres?: readonly string[];
  playModes?: readonly string[];
}
export interface CategorySelection {
  genres?: GenreId[];
  playModes?: PlayModeId[];
  includeUnknownCategories?: boolean;
}
export interface CategoryOverrides {
  genres?: GenreId[];
  playModes?: PlayModeId[];
}

interface CategoryDefinition<T> { id: T; label: string; es: string; aliases: string[] }
export const genreDefinitions = definitions.genres as CategoryDefinition<GenreId>[];
export const playModeDefinitions = definitions.playModes as CategoryDefinition<PlayModeId>[];
const token = (value: string) => value.normalize("NFKC").trim().toLowerCase();
const aliasIndex = <T extends string>(entries: CategoryDefinition<T>[]) =>
  new Map(entries.flatMap((entry) => [entry.id, ...entry.aliases].map((alias) => [token(alias), entry.id] as const)));
const genreIndex = aliasIndex(genreDefinitions);
const modeIndex = aliasIndex(playModeDefinitions);

export const normalizeGenres = (values: readonly string[] | undefined): GenreId[] =>
  [...new Set((Array.isArray(values) ? values : []).flatMap((value) => typeof value === "string" ? genreIndex.get(token(value)) ?? [] : []))];

export const normalizePlayModes = (values: readonly string[] | undefined): PlayModeId[] =>
  [...new Set((Array.isArray(values) ? values : []).flatMap((value) => typeof value === "string" ? modeIndex.get(token(value)) ?? [] : []))];

export const categoriesOf = (game: CategoryMetadata, override?: CategoryOverrides) => ({
  genres: normalizeGenres(override?.genres ?? game.genres ?? game.tags),
  playModes: normalizePlayModes(override?.playModes ?? game.playModes ?? game.tags),
});

const expandedModes = (modes: PlayModeId[]): PlayModeId[] => {
  const expanded = new Set(modes);
  if (expanded.has("local-coop") || expanded.has("online-coop")) expanded.add("coop");
  if (expanded.has("coop") || expanded.has("competitive-multiplayer")) expanded.add("multiplayer");
  return [...expanded];
};

export const evaluateCategories = (game: CategoryMetadata, selection: CategorySelection, override?: CategoryOverrides) => {
  const categories = categoriesOf(game, override);
  const selectedGenres = normalizeGenres(selection.genres);
  const selectedModes = normalizePlayModes(selection.playModes);
  const modes = expandedModes(categories.playModes);
  const genreUnknown = selectedGenres.length > 0 && categories.genres.length === 0;
  const modeUnknown = selectedModes.length > 0 && modes.length === 0;
  return {
    categories,
    genreUnknown,
    modeUnknown,
    genreMatches: selectedGenres.length === 0 || selectedGenres.some((genre) => categories.genres.includes(genre)) ||
      (genreUnknown && selection.includeUnknownCategories === true),
    modeMatches: selectedModes.length === 0 || selectedModes.some((mode) => modes.includes(mode)) ||
      (modeUnknown && selection.includeUnknownCategories === true),
  };
};

export const matchesCategories = (game: CategoryMetadata, selection: CategorySelection, override?: CategoryOverrides): boolean => {
  const result = evaluateCategories(game, selection, override);
  return result.genreMatches && result.modeMatches;
};

export const sanitizeCategorySelection = (input: { genres?: readonly string[]; playModes?: readonly string[]; includeUnknownCategories?: boolean }): CategorySelection => ({
  genres: normalizeGenres(input.genres),
  playModes: normalizePlayModes(input.playModes),
  includeUnknownCategories: input.includeUnknownCategories === true,
});
