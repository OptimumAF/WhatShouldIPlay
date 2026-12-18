import "./categoryFilters.css";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PoolGame } from "../lib/appConfig";
import { canonicalIdentity, canonicalSelectionAttributes, type SelectionAttributeMap } from "../lib/selection";
import { categoriesOf, genreDefinitions, playModeDefinitions } from "../lib/categories";
import { sampleShortlist, shortlistSignature, MAX_SHORTLIST_REFRESHES, type ShortlistChoice } from "../lib/shortlist";
import { formatCount, formatCountLabel, formatOdds } from "../lib/appUtils";

interface ShortlistPanelProps {
  pool: readonly PoolGame[];
  catalog?: readonly PoolGame[];
  weights: readonly number[];
  attributes?: SelectionAttributeMap;
  onCommit: (gameId: string) => void;
  onPickForMe?: () => void;
  disabled?: boolean;
}


export const ShortlistPanel = ({ pool, catalog = pool, weights, attributes = {}, onCommit, onPickForMe, disabled }: ShortlistPanelProps) => {
  const { i18n, t } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const number = (value: number) => formatCount(value, i18n.resolvedLanguage);
  const signature = shortlistSignature(pool, weights);
  const authored = canonicalSelectionAttributes(attributes);
  const observedOwned = new Set(catalog.filter(game => game.observations.ownership.status === "observed").map(game => canonicalIdentity(game.id, attributes)));
  const [operation, setOperation] = useState<{ signature: string; choices: ShortlistChoice[]; refreshes: number } | null>(null);
  const [budget, setBudget] = useState({ signature: "", draws: 0 });
  const draws = budget.signature === signature ? budget.draws : 0;
  const remainingRefreshes = Math.max(0, MAX_SHORTLIST_REFRESHES + 1 - draws);
  const committed = useRef(false);
  const current = operation?.signature === signature ? operation : null;
  useEffect(() => {
    if (operation && operation.signature !== signature) { setOperation(null); committed.current = false; }
  }, [operation, signature]);
  const open = () => {
    if (draws > MAX_SHORTLIST_REFRESHES) return;
    committed.current = false;
    setBudget({ signature, draws: draws + 1 });
    setOperation({ signature, choices: sampleShortlist(pool, weights), refreshes: draws });
  };
  const refresh = () => {
    if (!current || draws > MAX_SHORTLIST_REFRESHES || disabled) return;
    open();
  };
  return (
    <section className="shortlist-panel" aria-label={l("Selection choice", "Opciones de elección")}>
      <div className="button-row">
        {onPickForMe && <button type="button" aria-pressed={!current} disabled={disabled || !pool.length} onClick={() => { setOperation(null); onPickForMe(); }}>{l("Pick for me", "Elige por mí")}</button>}
        <button type="button" aria-pressed={!!current} disabled={disabled || !pool.length || !!current || draws > MAX_SHORTLIST_REFRESHES} onClick={open}>{l("Show three", "Mostrar tres")}</button>
      </div>
      {draws > MAX_SHORTLIST_REFRESHES && !current && <p>{l("Shortlist refreshes are exhausted until the eligible pool changes.", "Se agotaron las actualizaciones hasta que cambie la lista elegible.")}</p>}
      {!pool.length && <p>{l("No eligible games. Adjust a constraint to see choices.", "No hay juegos elegibles. Ajusta un filtro para ver opciones.")}</p>}
      {current && <>
        <p role="status">{formatCountLabel(current.choices.length, i18n.resolvedLanguage, "choice sampled", "choices sampled", "opción elegida", "opciones elegidas")} {l("without replacement from the current eligible pool. No status or feedback changes until you act.",
          "sin reemplazo de los juegos elegibles. Los estados y preferencias no cambian hasta que actúes.")}</p>
        <div className="shortlist-grid">
          {current.choices.map(({ game: sampled, odds }) => {
            const game = pool.find(candidate => candidate.id === sampled.id) ?? sampled;
            const attr = authored[game.id] ?? {};
            const categories = categoriesOf(game, attr);
            return <article className="shortlist-card" key={game.id}>
              <h3>{game.name}</h3>
              <p>{genreDefinitions.filter((entry) => categories.genres.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label).join(", ") || l("Genre unknown", "Género desconocido")}</p>
              <p>{playModeDefinitions.filter((entry) => categories.playModes.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label).join(", ") || l("Play mode unknown", "Modo desconocido")}</p>
              <p>{attr.sessionMinutes !== undefined ? l(`Your session estimate: ${number(attr.sessionMinutes)} min`, `Tu estimación de sesión: ${number(attr.sessionMinutes)} min`) : l("Session time unknown", "Duración de sesión desconocida")}</p>
              {game.estimatedLength && <p>{l("Provider completion-length estimate", "Estimación del proveedor sobre duración total")} · {t(game.estimatedLength)}</p>}
              <p>{attr.players !== undefined ? l(`Your maximum player estimate: ${number(attr.players)}`, `Tu estimación de jugadores máximos: ${number(attr.players)}`) : l("Player capacity unknown", "Capacidad de jugadores desconocida")}</p>
              <p>{attr.owned === true ? l("Owned · confirmed", "Propio · confirmado") : attr.owned === false ? l("Not owned", "No propio") : observedOwned.has(game.id) ? l("Owned · Steam import", "Propio · Steam") : l("Ownership unknown", "Propiedad desconocida")} · {attr.installed === true ? l("Installed · confirmed", "Instalado · confirmado") : attr.installed === false ? l("Not installed", "No instalado") : l("Installation unknown", "Instalación desconocida")}</p>
              <p>{l("Eligible under current filters", "Elegible según los filtros actuales")} · {l("Wheel odds", "Probabilidad en ruleta")} {formatOdds(odds, i18n.resolvedLanguage)}</p>
              <button type="button" aria-label={l(`Choose ${game.name}`, `Elegir ${game.name}`)} disabled={disabled || committed.current} onClick={() => {
                if (committed.current || disabled || operation?.signature !== signature || !pool.some((candidate) => candidate.id === game.id)) return;
                committed.current = true; setOperation(null); onCommit(game.id);
              }}>{l("Choose this game", "Elegir este juego")}</button>
            </article>;
          })}
        </div>
        <div className="button-row"><button type="button" className="ghost" disabled={disabled || draws > MAX_SHORTLIST_REFRESHES} onClick={refresh}>{l(`Refresh choices (${number(remainingRefreshes)} left)`, `Actualizar opciones (${remainingRefreshes === 1 ? "queda" : "quedan"} ${number(remainingRefreshes)})`)}</button>
          <button type="button" className="ghost" onClick={() => setOperation(null)}>{l("Close shortlist", "Cerrar lista de opciones")}</button>
        </div>
      </>}
    </section>
  );
};
