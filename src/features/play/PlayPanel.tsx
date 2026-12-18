import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useRoom } from "../RoomContext";
import { SessionControls } from "../../components/SessionControls";
import { ResultSharePanel, ReceivedShareView, useIncomingShare } from "../../components/ResultSharePanel";
import { GroupPickPanel } from "../../components/GroupPickPanel";
import { ShortlistPanel } from "../../components/ShortlistPanel";
import { CategoryFilters } from "../../components/CategoryFilters";
import { calculateEffectiveWeights, selectionModeFor, type SelectionMode } from "../../lib/selectionWeights";
import { Download, RotateCw, Settings2, SquareLibrary } from "lucide-react";
import { PoolRecovery, type PoolRecoveryProps } from "./PoolRecovery";
import { Wheel } from "../../components/Wheel";
import { ContinueShelf, OutcomeNotice } from "./OutcomeActions";
import { WinnerSummaryCard } from "../../components/WinnerSummaryCard";
import type { SourceId } from "../../types";
import { formatCount, formatCountLabel } from "../../lib/appUtils";

const DESKTOP_RELEASES_URL = "https://github.com/OptimumAF/WhatShouldIPlay/releases/latest";

interface PlayWinnerMeta {
  id?: string;
  sources: SourceId[];
  odds: number;
  appId?: number;
  choiceMethod?: "shortlist";
}

interface PlayPanelProps {
  recovery: PoolRecoveryProps;
  activePoolCount: number;
  activePresetLabel: string;
  enabledSourceLabels: string[];
  weightedMode: boolean;
  cooldownSpins: number;
  exclusionSummarySuffix: string;
  cooldownExcludedSuffix: string;
  advancedFilterExhausted: boolean;
  statusExhausted: boolean;
  cooldownSaturated: boolean;
  games: string[];
  rotation: number;
  spinning: boolean;
  spinDurationMs: number;
  onSpinEnd: () => void;
  onSpin: () => void;
  onClearHistory: () => void;
  winner: string;
  winnerMeta: PlayWinnerMeta | null;
  formatSourceList: (sources: SourceId[]) => string;
  formatOdds: (odds: number) => string;
  onMarkPlayed: () => void;
  onMarkCompleted: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
}

export function PlayPanel({
  recovery,
  activePoolCount,
  activePresetLabel,
  enabledSourceLabels,
  weightedMode,
  cooldownSpins,
  exclusionSummarySuffix,
  cooldownExcludedSuffix,
  advancedFilterExhausted,
  statusExhausted,
  cooldownSaturated,
  games,
  rotation,
  spinning,
  spinDurationMs,
  onSpinEnd,
  onSpin,
  winner,
  winnerMeta,
  formatSourceList,
  formatOdds,
  onMarkPlayed,
  onMarkCompleted,
  onOpenLibrary,
  onOpenSettings,
}: PlayPanelProps) {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const l = (en: string, translated: string) => es ? translated : en;
  const number = (value: number) => formatCount(value, i18n.resolvedLanguage);
  const { showReceipt, workspace, attributes, availableTags, previewCount, commitChoice, activePool, adaptivePoolWeights, adaptiveRecommendations, decisionTrace, wheelIndex, instantPick, categoryUnknownExcludedCount } = useRoom();
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(40);
  const [query, setQuery] = useState("");
  const [reviewDraw, setReviewDraw] = useState(false);
  const incomingShare = useIncomingShare();
  const nextMode = selectionModeFor(weightedMode, adaptiveRecommendations);
  const odds = calculateEffectiveWeights(nextMode === "equal" ? undefined : adaptivePoolWeights, activePoolCount).odds;
  const drawn = decisionTrace && reviewDraw;
  const items = drawn
    ? decisionTrace.candidates.map((c, index) => ({ id: c.id, name: games[index], sources: c.sources as SourceId[], odds: c.odds }))
    : activePool.map((g, index) => ({ id: g.id, name: g.name, sources: g.sources, odds: odds[index] }));
  const matches = items.map((game, index) => ({ ...game, index })).filter(g => !query || g.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const modeLabel = (mode: SelectionMode) => mode === "adaptive" ? l("Adaptive odds", "Probabilidades adaptativas")
    : mode === "weighted" ? t("weightedWheel") : t("equalOdds");
  const drawLabel = spinning ? l("This draw", "Sorteo actual") : l("Last draw", "Último sorteo");
  const nextLabel = l("Next pick", "Próxima elección");
  const nextSummary = nextMode === "equal" && odds.length ? modeLabel(nextMode) + " · " + formatOdds(odds[0]) : modeLabel(nextMode);
  const caption = !decisionTrace ? nextSummary
    : spinning ? drawLabel + " · " + modeLabel(decisionTrace.mode)
    : nextLabel + " · " + (activePoolCount ? nextSummary : l("No eligible games", "Sin juegos elegibles"));
  if (incomingShare.active) return <ReceivedShareView payload={incomingShare.payload} onContinue={incomingShare.clear} />;
  return (
    <section className="play-stage" aria-labelledby="wheel-heading">
      <div className="evening-intro">
        <p className="kicker">{l("Tonight", "Esta noche")} / {activePresetLabel}</p>
        <h2 id="wheel-heading">{l("Your evening.", "Tu noche.")}<br/><em>{l("One good game.", "Un buen juego.")}</em></h2>
        <p className="muted">{t("poolSummary", { count: activePoolCount, statusExcluded: exclusionSummarySuffix, cooldownExcluded: cooldownExcludedSuffix })}</p>
      </div>
      <div className="evening-controls">
        <CategoryFilters value={recovery.filters} onChange={next => recovery.change(next)}
          eligibleCount={activePoolCount} unknownCount={categoryUnknownExcludedCount} idPrefix="tonight"/>
        {recovery.filters.collectionId && <button className="ghost" type="button" onClick={() => recovery.change({ collectionId: undefined })}>
          {l("Remove collection", "Quitar colección")} · {workspace.collections.find(item => item.id === recovery.filters.collectionId)?.name ?? l("Unavailable", "No disponible")} ×
        </button>}
        <details className="session-prompt"><summary>{l("Time, mood & players", "Tiempo, ánimo y jugadores")}
          {recovery.filters.sessionMinutes ? " · " + recovery.filters.sessionMinutes + " min" : ""}</summary>
          <SessionControls key={workspace.activeProfileId} collections={workspace.collections} value={recovery.filters} onChange={recovery.change} weightedMode={weightedMode}
            availableTags={availableTags} eligibleCount={activePoolCount} previewCount={previewCount} />
        </details>
      {advancedFilterExhausted ? <p className="status">{t("advancedFilterExhausted")}</p> : null}
      {statusExhausted ? <p className="status">{t("statusExhausted")}</p> : null}
      {cooldownSaturated ? <p className="status">{t("cooldownExhausted")}</p> : null}
      <PoolRecovery {...recovery} />
      {recovery.basePoolCount === 0 && !recovery.loading ? (
        <section className="import-empty-state" aria-label={t("importFirst.title")}>
          <div className="import-empty-state-copy">
            <p className="kicker">{t("quickStart")}</p>
            <h3>{t("importFirst.title")}</h3>
            <p className="muted">{t("importFirst.description")}</p>
          </div>
          <div className="import-empty-grid">
            <button type="button" className="ghost import-empty-card" onClick={onOpenLibrary}>
              <SquareLibrary className="ui-icon" aria-hidden="true" />
              <strong>{t("importFirst.manualTitle")}</strong>
              <span>{t("importFirst.manualDescription")}</span>
            </button>
            <button type="button" className="ghost import-empty-card" onClick={onOpenSettings}>
              <Settings2 className="ui-icon" aria-hidden="true" />
              <strong>{t("importFirst.steamTitle")}</strong>
              <span>{t("importFirst.steamDescription")}</span>
            </button>
            <a className="ghost import-empty-card import-empty-link" href={DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">
              <Download className="ui-icon" aria-hidden="true" />
              <strong>{t("importFirst.desktopTitle")}</strong>
              <span>{t("importFirst.desktopDescription")}</span>
            </a>
          </div>
        </section>
      ) : null}
        <div className="pool-heading">
          <h3>{drawn ? drawLabel + " · " + modeLabel(decisionTrace.mode) : decisionTrace ? nextLabel : l("Tonight’s pool", "Opciones para hoy")}</h3>
          {items.length > 2 && <button type="button" className="text-action ghost" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setQuery(""); setLimit(40); }}>
            {expanded ? l("Show less", "Ver menos") : l("Review all", "Ver todos") + " " + number(items.length)}
          </button>}
        </div>
        {expanded && <input type="search" aria-label={l("Search pool", "Buscar opciones")} placeholder={l("Find a game", "Buscar un juego")}
          value={query} onChange={event => setQuery(event.target.value)} />}
        <ol className="pool-list">
          {matches.slice(0, expanded ? limit : 2).map(g => <li key={g.id}>
            <span className="spine">{number(g.index + 1)}</span>
            <div><b>{g.name}</b><small>{formatSourceList(g.sources)}</small></div>
            <span>{formatOdds(g.odds)}</span>
          </li>)}
        </ol>
        {expanded && matches.length > limit && <button type="button" className="ghost" onClick={() => setLimit(limit + 40)}>{l("More games", "Más juegos")}</button>}
        {expanded && !matches.length && <p>{l("No matches", "Sin resultados")}</p>}
        {decisionTrace && <button type="button" className="text-action ghost" onClick={() => { setReviewDraw(!drawn); setExpanded(true); setQuery(""); }}>
          {drawn ? l("View the next pool", "Ver próximas opciones") : l("Review the wheel’s draw", "Ver el último sorteo")}
        </button>}
        <details><summary>{decisionTrace ? l("Next pick settings", "Opciones de la próxima elección") : l("Draw settings", "Opciones de sorteo")}</summary>
          <p>{modeLabel(nextMode)} · {t("setupCooldown")} {number(cooldownSpins)}</p>
          <p>{enabledSourceLabels.join(" · ") || t("none")}</p>
          <button className="ghost" onClick={onOpenSettings}>{t("showSettings")}</button>
        </details>
      </div>
      <div className="draw-well">
        <div className="well-title"><span>{decisionTrace ? drawLabel : l("The evening draw", "Sorteo de hoy")}</span>
          <span>{formatCountLabel(games.length, i18n.resolvedLanguage, "game", "games", "juego", "juegos")}</span></div>
        <Wheel games={games} rotation={rotation} spinning={spinning} spinDurationMs={spinDurationMs}
          onSpinEnd={onSpinEnd} winnerIndex={wheelIndex}/>
        <div className="play-stage-actions">
          <button type="button" onClick={onSpin} disabled={spinning || !activePoolCount}>
            <span className="button-label"><RotateCw className="ui-icon" aria-hidden="true"/>{spinning ? t("spinning") : t("spinTheWheel")}</span>
          </button>
        </div>
        <div className="draw-meta"><span>{caption}</span>
          <button className="text-action ghost" disabled={!spinning && !activePoolCount} onClick={spinning ? onSpinEnd : instantPick}>
            {spinning ? l("Skip animation", "Saltar animación") : l("Instant pick", "Elegir al instante")}
          </button>
        </div>
        <p>{l("The wheel reveals the pick. See the pool for actual odds.", "La ruleta revela la elección. Consulta las probabilidades en la lista.")}
        {games.length > 12 && l(" Eight numbers are shown at a time.", " Se muestran ocho números a la vez.")}</p>
      </div>
      <ShortlistPanel pool={activePool} catalog={workspace.catalog} weights={adaptivePoolWeights} attributes={attributes}
        onCommit={commitChoice} onPickForMe={onSpin} disabled={spinning} />
      <ContinueShelf />
      {winner && winnerMeta ? (<div className="last-result">
        <WinnerSummaryCard
          gameId={winnerMeta.id}
          prompt={t("youShouldPlay")}
          winner={winner}
          sourceLabel={t("sourceLabel")}
          sources={winnerMeta.sources}
          formatSourceLabel={formatSourceList}
          oddsLabel={winnerMeta.choiceMethod ? l("Shortlist · wheel odds", "Lista breve · probabilidad en ruleta") : t("spinOdds")}
          oddsValue={formatOdds(winnerMeta.odds)}
          playedLabel={t("winnerActions.played")}
          completedLabel={t("winnerActions.completed")}
          onMarkPlayed={onMarkPlayed}
          onMarkCompleted={onMarkCompleted}
        />
        <button type="button" onClick={() => showReceipt()}>{l("Reopen result", "Volver a ver resultado")}</button>
        <OutcomeNotice />
        </div>
      ) : null}
      <div className="social-tools">
        <ResultSharePanel winner={winner && winnerMeta ? { name: winner, appId: winnerMeta.appId } : null} catalog={workspace.catalog} />
        <GroupPickPanel catalog={workspace.catalog} attributes={attributes} />
      </div>
    </section>
  );
}
