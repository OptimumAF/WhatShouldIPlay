import { OutcomeActions } from "./OutcomeActions";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { SourceAccentChips } from "../../components/SourceAccentChips";
import { AvailabilityNote } from "../../components/AvailabilityNote";
import type { SourceId } from "../../types";
import { formatCount } from "../../lib/appUtils";

interface WinnerMeta {
  id?: string;
  eligibleCount?: number;
  mode?: "equal" | "weighted" | "adaptive";
  sources: SourceId[];
  odds: number;
  choiceMethod?: "shortlist";
  appId?: number;
  url?: string;
}

export interface WinnerModalProps {
  show: boolean;
  winner: string;
  winnerMeta: WinnerMeta | null;
  winnerPulse: number;
  winnerPopupRef: RefObject<HTMLDivElement | null>;
  winnerPopupCloseRef: RefObject<HTMLButtonElement | null>;
  formatSourceList: (sources: SourceId[]) => string;
  formatOdds: (odds: number) => string;
  onClose: () => void;
  onMarkPlayed: () => void;
  onMarkCompleted: () => void;
}

export function isSafePage(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const trusted = ["store.steampowered.com", "steamdb.info", "steamcharts.com", "twitchmetrics.net",
      "www.twitchmetrics.net", "www.twitch.tv", "itch.io"].includes(host) || host.endsWith(".itch.io");
    return trusted && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

export function WinnerModal({
  show,
  winner,
  winnerMeta,
  winnerPulse,
  winnerPopupRef,
  winnerPopupCloseRef,
  formatSourceList,
  formatOdds,
  onClose,
  onMarkPlayed,
  onMarkCompleted,
}: WinnerModalProps) {
  const { t, i18n } = useTranslation();

  if (!show || !winner || !winnerMeta) {
    return null;
  }

  return (
    <div className="winner-overlay">
      <div
        ref={winnerPopupRef}
        className="winner-popup"
        key={winnerPulse}
        role="dialog"
        aria-modal="true"
        aria-labelledby="winner-title"
        aria-describedby="winner-odds winner-description"
        onClick={(event) => event.stopPropagation()}
        tabIndex={-1}
      >
        <button type="button" className="ghost receipt-close" onClick={onClose} ref={winnerPopupCloseRef}>{i18n.language.startsWith("es") ? "Cerrar resultado" : "Close result"} <span aria-hidden="true">×</span></button>
        <div className="receipt-art" aria-hidden="true"><span>{winner.trim().slice(0,1)}</span></div>
        <div className="receipt-content">
        <div className="winner-glow" />
        <div className="winner-burst winner-burst-a" aria-hidden="true" />
        <div className="winner-burst winner-burst-b" aria-hidden="true" />
        <p className="winner-tag">{winnerMeta.choiceMethod ? (i18n.language.startsWith("es") ? "Tu elección de la lista" : "Your shortlist choice") : t("winner")}</p>
        <h3 id="winner-title">{winner}</h3>
        <SourceAccentChips sources={winnerMeta.sources} formatSourceLabel={formatSourceList} />
        <AvailabilityNote gameId={winnerMeta.id} sources={winnerMeta.sources} />
        <div className="winner-moment-grid">
          <div id="winner-odds">
            <span>{winnerMeta.choiceMethod ? (i18n.language.startsWith("es") ? "Probabilidad en ruleta" : "Wheel odds") : t("spinOdds")}</span>
            <strong>{formatOdds(winnerMeta.odds)}</strong>
          </div>
          <div>
            <span>{t("sourceLabel")}</span>
            <strong>{formatSourceList(winnerMeta.sources)}</strong>
          </div>
        </div>
        <p id="winner-description">{winnerMeta.eligibleCount && <>
          {i18n.language.startsWith("es") ? (winnerMeta.eligibleCount === 1 ? "Elegible" : "Elegibles") : (winnerMeta.eligibleCount === 1 ? "Eligible game" : "Eligible games")} · {formatCount(winnerMeta.eligibleCount, i18n.resolvedLanguage)} · {
            winnerMeta.mode === "adaptive" ? (i18n.language.startsWith("es") ? "Adaptativo" : "Adaptive") :
            winnerMeta.mode === "weighted" ? t("weightedWheel") : t("equalOdds")
          }. </>}
          {i18n.language.startsWith("es") ? "Confirmar que vas a jugar registra tu intención." : "Choosing to play records your intent. You can mark progress separately."}
        </p>
        {winnerMeta.id && <OutcomeActions game={{id:winnerMeta.id, name:winner}} />}
        <div className="button-row">
          {Number.isSafeInteger(winnerMeta.appId) && (winnerMeta.appId ?? 0) > 0 ? (
            <a className="button-link" href={`https://store.steampowered.com/app/${winnerMeta.appId}/`} target="_blank" rel="noreferrer">
              {t("openSteam")}
            </a>
          ) : null}
          {winnerMeta.url && isSafePage(winnerMeta.url) ? (
            <a className="button-link ghost-link" href={winnerMeta.url} target="_blank" rel="noreferrer">
              {t("viewSource")}
            </a>
          ) : null}
          <button type="button" className="ghost" onClick={onMarkPlayed}>
            {t("winnerActions.played")}
          </button>
          <button type="button" className="ghost" onClick={onMarkCompleted}>
            {t("winnerActions.completed")}
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}
