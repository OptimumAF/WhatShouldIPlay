import "./categoryFilters.css";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { genreDefinitions, playModeDefinitions, type CategorySelection, type GenreId, type PlayModeId } from "../lib/categories";
import { formatCountLabel } from "../lib/appUtils";

export interface CategoryFiltersProps {
  value: CategorySelection;
  onChange: (next: CategorySelection) => void;
  eligibleCount?: number;
  unknownCount?: number;
  editor?: boolean;
  idPrefix?: string;
}

export const CategoryFilters = ({ value, onChange, eligibleCount, unknownCount, editor = false, idPrefix }: CategoryFiltersProps) => {
  const { i18n } = useTranslation();
  const generatedId = useId();
  const id = idPrefix ?? generatedId;
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const selectedCount = (count: number) => formatCountLabel(count, i18n.resolvedLanguage, "selected", "selected", "seleccionado", "seleccionados");
  const genres = value.genres ?? [];
  const modes = value.playModes ?? [];
  const toggleGenre = (genre: GenreId) =>
    onChange({ ...value, genres: genres.includes(genre) ? genres.filter((entry) => entry !== genre) : [...genres, genre] });
  const toggleMode = (mode: PlayModeId) =>
    onChange({ ...value, playModes: modes.includes(mode) ? modes.filter((entry) => entry !== mode) : [...modes, mode] });
  return (
    <div className="category-filters">
      <details className="category-filter-group">
        <summary>{l("Genre", "Género")} · {genres.length ? selectedCount(genres.length) : l(editor ? "Unknown / provider" : "Any", editor ? "Desconocido / proveedor" : "Cualquiera")}</summary>
        <fieldset>
          <legend className="sr-only">{l("Select genres", "Seleccionar géneros")}</legend>
          <div className="category-options">
            {genreDefinitions.map((genre) => (
              <label className="category-option" key={genre.id} htmlFor={`${id}-genre-${genre.id}`}>
                <input id={`${id}-genre-${genre.id}`} type="checkbox" checked={genres.includes(genre.id)} onChange={() => toggleGenre(genre.id)} />
                {spanish ? genre.es : genre.label}
              </label>
            ))}
          </div>
          {editor && <button type="button" onClick={() => onChange({ ...value, genres: undefined })}>{l("Use provider genres", "Usar géneros del proveedor")}</button>}
        </fieldset>
      </details>
      <details className="category-filter-group">
        <summary>{l("Play mode", "Modo de juego")} · {modes.length ? selectedCount(modes.length) : l(editor ? "Unknown / provider" : "Any", editor ? "Desconocido / proveedor" : "Cualquiera")}</summary>
        <fieldset>
          <legend className="sr-only">{l("Select play modes", "Seleccionar modos de juego")}</legend>
          <div className="category-options">
            {playModeDefinitions.map((mode) => (
              <label className="category-option" key={mode.id} htmlFor={`${id}-mode-${mode.id}`}>
                <input id={`${id}-mode-${mode.id}`} type="checkbox" checked={modes.includes(mode.id)} onChange={() => toggleMode(mode.id)} />
                {spanish ? mode.es : mode.label}
              </label>
            ))}
          </div>
          {editor && <button type="button" onClick={() => onChange({ ...value, playModes: undefined })}>{l("Use provider play modes", "Usar modos del proveedor")}</button>}
        </fieldset>
      </details>
      {!editor && <>
        <div className="category-chips" aria-label={l("Active category filters", "Filtros de categorías activos")}>
          {genreDefinitions.filter((genre) => genres.includes(genre.id)).map((genre) => (
            <button className="ghost compact" key={genre.id} type="button" onClick={() => toggleGenre(genre.id)}
              aria-label={l(`Remove ${genre.label} genre filter`, `Quitar filtro ${genre.es}`)}>{spanish ? genre.es : genre.label} <span aria-hidden="true">×</span></button>
          ))}
          {playModeDefinitions.filter((mode) => modes.includes(mode.id)).map((mode) => (
            <button className="ghost compact" key={mode.id} type="button" onClick={() => toggleMode(mode.id)}
              aria-label={l(`Remove ${mode.label} play mode filter`, `Quitar filtro ${mode.es}`)}>{spanish ? mode.es : mode.label} <span aria-hidden="true">×</span></button>
          ))}
          {(genres.length > 0 || modes.length > 0) &&
            <button className="ghost compact" type="button" onClick={() => onChange({ ...value, genres: [], playModes: [], includeUnknownCategories: false })}>{l("Clear category filters", "Borrar filtros de categorías")}</button>}
        </div>
        <label className="category-option"><input type="checkbox" checked={value.includeUnknownCategories === true}
          onChange={(event) => onChange({ ...value, includeUnknownCategories: event.target.checked })} />
          {l("Include unknown categories", "Incluir categorías desconocidas")}</label>
        <div role="status" aria-live="polite" aria-atomic="true">
          {eligibleCount !== undefined && <span className="sr-only">{formatCountLabel(eligibleCount, i18n.resolvedLanguage, "eligible game", "eligible games", "juego elegible", "juegos elegibles")}. </span>}
          {unknownCount !== undefined && unknownCount > 0 && <span>{formatCountLabel(unknownCount, i18n.resolvedLanguage,
            "excluded for unknown category information", "excluded for unknown category information", "excluido por categoría desconocida", "excluidos por categoría desconocida")}</span>}
        </div>
      </>}
      {editor && <p>{l("Your classifications override provider data. Multiple choices can apply.", "Tus clasificaciones sustituyen los datos del proveedor. Puedes elegir varias opciones.")}</p>}
    </div>
  );
};
