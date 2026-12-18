import { useTranslation } from "react-i18next";
import { defaultFilters, type AdvancedFilters } from "../../lib/appConfig";
import { tagLabel } from "../../lib/categories";
import { invalidRangeReason, type FilterReasonCounts } from "../../lib/selection";
import { formatCount } from "../../lib/appUtils";

export interface PoolRecoveryProps {
  basePoolCount: number;
  filterReasonCounts: FilterReasonCounts;
  invalidFilterRange: boolean;
  filterTagUnavailable: boolean;
  unknownExcludedCount: number;
  snoozedCount: number;
  statusExcludedCount: number;
  cooldownExcludedCount: number;
  filters: AdvancedFilters;
  loading: boolean;
  unavailable: boolean;
  retry: () => void;
  change: (patch: Partial<AdvancedFilters>) => void;
  shorten: () => void;
}

export function PoolRecovery(props: PoolRecoveryProps) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const number = (value: number) => formatCount(value, i18n.resolvedLanguage);
  const { filters, change, basePoolCount, statusExcludedCount, cooldownExcludedCount } = props;
  const reasons: Record<keyof FilterReasonCounts, [string, Partial<AdvancedFilters>]> = {
    collection: [es ? "Colección" : "Collection", { collectionId: undefined }],
    scope: [es ? "Lista" : "Library scope", { selectionScope: "any" }],
    party: [es ? "Grupo" : "Party", { sessionParty: "any", minPlayers: undefined }],
    contentType: [es ? "Solo juegos" : "Games only", { gamesOnly: false }],
    genre: [es ? "Género" : "Genre", { genres: [] }],
    playMode: [es ? "Modo de juego" : "Play mode", { playModes: [] }],
    availability: [es ? "Disponibilidad" : "Availability", { availability: "any" }],
    platform: [es ? "Plataforma" : "Platform", { platform: "any" }],
    tag: [tagLabel(filters.tag, es), { tag: "any" }],
    length: [es ? "Duración total" : "Completion time", { length: "any" }],
    releaseDate: [es ? "Fecha de lanzamiento" : "Release date", { releaseFrom: "", releaseTo: "" }],
    price: [es ? "Precio" : "Price", { freeOnly: false, maxPriceUsd: defaultFilters.maxPriceUsd }],
    sessionMinutes: [es ? "Tiempo" : "Session time", { sessionMinutes: undefined }],
    players: [es ? "Jugadores" : "Players", { minPlayers: undefined, sessionParty: "any" }],
  };
  const excluded = Object.values(props.filterReasonCounts).reduce((sum, n) => sum + n, 0);
  const invalid = invalidRangeReason(filters);
  return <div className="pool-recovery">
    {props.loading && <p role="status">{es ? "Buscando tendencias…" : "Checking trends…"}</p>}
    {props.unavailable && <p role="status">{es ? "Tendencias no disponibles." : "Trends unavailable."}{" "}
      <button className="ghost" onClick={props.retry}>{es ? "Reintentar" : "Retry"}</button></p>}
    {props.invalidFilterRange && invalid && <p role="alert">{es ? "Intervalo inválido" : "Invalid range"} · {reasons[invalid][0]}.{" "}
      <button className="ghost" onClick={() => change(reasons[invalid][1])}>{es ? "Quitar restricción inválida" : "Remove invalid constraint"}</button></p>}
    {props.filterTagUnavailable && <p>{es ? "Etiqueta no disponible" : "Unavailable tag"} · {tagLabel(filters.tag, es)}
      <button className="ghost" onClick={() => change({tag:"any"})}>{es ? "Quitar etiqueta" : "Clear tag"}</button></p>}
    {excluded + statusExcludedCount + cooldownExcludedCount > 0 && <details open={excluded + statusExcludedCount + cooldownExcludedCount === basePoolCount}>
      <summary>{es ? "Exclusiones" : "Exclusions"} · {number(excluded + statusExcludedCount + cooldownExcludedCount)} / {number(basePoolCount)}</summary>
      <p>{es ? "Estado" : "Status"} {number(statusExcludedCount - props.snoozedCount)} · {es ? "Pospuestos" : "Snoozed"} {number(props.snoozedCount)} · {es ? "Pausa" : "Cooldown"} {number(cooldownExcludedCount)}</p>
      <div className="button-row">
        {(Object.keys(reasons) as (keyof FilterReasonCounts)[]).map((reason) =>
          props.filterReasonCounts[reason] > 0 && <button key={reason} className="ghost" onClick={() => change(reasons[reason][1])}>
            {es ? "Quitar" : "Remove"} · {reasons[reason][0]} ({number(props.filterReasonCounts[reason])})
          </button>)}
        {props.unknownExcludedCount > 0 && !filters.includeUnknownSession && (filters.sessionMinutes || filters.minPlayers || filters.sessionParty === "solo") &&
          <button className="ghost" onClick={() => change({includeUnknownSession:true})}>
            {es ? "Permitir datos de sesión desconocidos" : "Allow unknown session information"}
          </button>}
        {props.unknownExcludedCount > 0 && !filters.includeUnknowns && <button className="ghost" onClick={() => change({includeUnknowns:true})}>
          {es ? "Aceptar duración total, precio, fecha y etiquetas desconocidos" : "Allow unknown completion time, price, date and tags"}
        </button>}
        {cooldownExcludedCount > 0 && <button className="ghost" onClick={props.shorten}>{es ? "Desactivar pausa" : "Turn off cooldown"}</button>}
      </div>
    </details>}
  </div>;
}
