import "./categoryFilters.css";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AdvancedFilters } from "../lib/appConfig";
import { invalidRangeReason } from "../lib/selection";
import { resetSessionFilters, type SessionSettings } from "../lib/session";
import { formatCountLabel } from "../lib/appUtils";

interface SessionControlsProps {
  collections: readonly import("../lib/appSchemas").Collection[];
  value: AdvancedFilters;
  onChange: (next: AdvancedFilters) => void;
  eligibleCount?: number;
  previewCount?: (draft: AdvancedFilters) => number;
  availableTags?: readonly string[];
  weightedMode?: boolean;
}
export const SessionControls = ({ collections, value, onChange, eligibleCount, previewCount, availableTags = [], weightedMode = true }: SessionControlsProps) => {
  const { i18n } = useTranslation();
  const l = (english: string, spanish: string) => i18n.resolvedLanguage?.startsWith("es") ? spanish : english;
  const listId = useId();
  const [patch, setPatch] = useState<Partial<SessionSettings>>({});
  const draft = { ...value, ...patch };
  const dirty = Object.keys(patch).some((key) => value[key as keyof SessionSettings] !== draft[key as keyof SessionSettings]);
  const preview = dirty ? previewCount?.(draft) : eligibleCount;
  const invalid = invalidRangeReason(draft);
  const invalidSession = invalid === "sessionMinutes" || invalid === "players";
  const update = (next: Partial<SessionSettings>) => setPatch((current) => ({ ...current, ...next }));
  return (
    <section className="session-controls" aria-label={l("Session choices", "Opciones de sesión")}>
      <h3>{l("This session", "Esta sesión")}</h3>
      <div className="catalog-controls">
        <label>{l("Time budget (minutes)", "Tiempo disponible (minutos)")}
          <input type="number" min={1} max={10080} placeholder={l("Any", "Cualquiera")} value={draft.sessionMinutes ?? ""}
            onChange={(event) => update({ sessionMinutes: event.target.value === "" ? undefined : Number(event.target.value) })} />
        </label>
        <label>{l("Solo / group", "Solo / grupo")}
          <select value={draft.sessionParty ?? "any"} onChange={(event) => {
            const sessionParty = event.target.value as SessionSettings["sessionParty"];
            update({ sessionParty, minPlayers: sessionParty === "group" ? Math.max(2, draft.minPlayers ?? 2) : undefined });
          }}>
            <option value="any">{l("Any", "Cualquiera")}</option><option value="solo">{l("Solo", "Solo")}</option><option value="group">{l("Group", "Grupo")}</option>
          </select>
        </label>
        {draft.sessionParty === "group" && <label>{l("Number of players", "Número de jugadores")}
          <input type="number" min={2} max={64} value={draft.minPlayers ?? 2} onChange={(event) => update({ minPlayers: event.target.value === "" ? undefined : Number(event.target.value) })} />
        </label>}
        <label>{l("Mood / energy tag (optional)", "Etiqueta de ánimo / energía (opcional)")}
          <input list={listId} placeholder={l("Any", "Cualquiera")} value={draft.preferenceTag ?? ""} onChange={(event) => update({ preferenceTag: event.target.value || undefined })} />
          <datalist id={listId}>{availableTags.map((tag) => <option key={tag} value={tag} />)}</datalist>
        </label>
        {(collections.length > 0 || draft.collectionId) && <label>{l("Saved collection", "Colección guardada")}
          <select value={draft.collectionId ?? ""} onChange={event => update({collectionId: event.target.value || undefined})}>
            <option value="">{l("Any", "Cualquiera")}</option>
            {draft.collectionId && !collections.some(c => c.id === draft.collectionId) &&
              <option value={draft.collectionId}>{l("Unavailable", "No disponible")}</option>}
            {collections.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </label>}
        <label>{l("Library scope", "Lista de juegos")}
          <select value={draft.selectionScope ?? "any"} onChange={(event) => update({ selectionScope: event.target.value as SessionSettings["selectionScope"] })}>
            <option value="any">{l("Any", "Cualquiera")}</option><option value="collection">{l("My collection", "Mi colección")}</option><option value="discover">{l("Discover", "Descubrir")}</option>
          </select>
        </label>
        <label>{l("Availability", "Disponibilidad")}
          <select value={draft.availability ?? "any"} onChange={(event) => update({ availability: event.target.value as SessionSettings["availability"] })}>
            <option value="any">{l("Any", "Cualquiera")}</option><option value="owned">{l("Owned only", "Solo propios")}</option><option value="installed">{l("Installed only", "Solo instalados")}</option>
          </select>
        </label>
        <label className="category-option"><input type="checkbox" checked={draft.gamesOnly === true} onChange={(event) => update({ gamesOnly: event.target.checked })} />{l("Exclude known non-game items", "Excluir elementos conocidos que no son juegos")}</label>
        <label className="category-option"><input type="checkbox" checked={draft.includeUnknownSession === true} onChange={(event) => update({ includeUnknownSession: event.target.checked })} />{l("Allow unknown session information", "Permitir datos de sesión desconocidos")}</label>
      </div>
      <p>{l("Time and player estimates come from your game details. Unknown estimates require the explicit option above. Owned and installed constraints require evidence.", "Las estimaciones de duración y jugadores provienen de tus detalles del juego. Los datos desconocidos requieren la opción anterior. Propiedad e instalación necesitan confirmación.")}</p>
      <p>{weightedMode ? l("Mood / energy is a preference that raises the weight of matching tags by 25%.", "Ánimo / energía es una preferencia que aumenta un 25% el peso de etiquetas coincidentes.") : l("Equal mode ignores mood weighting.", "El modo igualitario ignora la ponderación de ánimo.")}</p>
      {invalidSession && <p role="alert">{l("Use a whole-number time budget from 1 to 10,080 minutes and player count from 1 to 64.", "Usa minutos enteros de 1 a 10.080 y un número de jugadores de 1 a 64.")}</p>}
      {preview !== undefined && <p role="status">{dirty && l("Preview: ", "Vista previa: ")}{formatCountLabel(preview, i18n.resolvedLanguage, "eligible game", "eligible games", "juego elegible", "juegos elegibles")}</p>}
      <div className="button-row">
        <button type="button" disabled={!dirty || invalidSession} onClick={() => { onChange({ ...draft, preferenceTag: draft.preferenceTag?.trim() || undefined }); setPatch({}); }}>{l("Apply session choices", "Aplicar opciones de sesión")}</button>
        {dirty && <button type="button" className="ghost" onClick={() => setPatch({})}>{l("Cancel changes", "Cancelar cambios")}</button>}
        <button type="button" className="ghost" onClick={() => { onChange(resetSessionFilters(value)); setPatch({}); }}>{l("Reset session choices", "Restablecer opciones de sesión")}</button>
      </div>
    </section>
  );
};
