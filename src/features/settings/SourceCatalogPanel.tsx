import { useRoom } from "../RoomContext";
import { Database } from "lucide-react";
import { useTranslation } from "react-i18next";
import { HelpTip } from "../../components/HelpTip";

type SourceToggleKey = "steamcharts" | "steamdb" | "twitchmetrics" | "itchio" | "manual" | "steamImport";

interface SourceCard {
  source: SourceToggleKey;
  label: string;
  enabled: boolean;
  loadedCount: number;
  loading: boolean;
  fetchedAt: string | null;
  note?: string;
}

interface SourceCatalogPanelProps {
  sourceCards: SourceCard[];
  onToggleSource: (source: SourceToggleKey) => void;
}

export function SourceCatalogPanel({ sourceCards, onToggleSource }: SourceCatalogPanelProps) {
  const { t, i18n } = useTranslation();
  const { topGames, trendsFailed, fetchingTrends, retryTrends } = useRoom();
  const es = i18n.language.startsWith("es");
  const l = (en: string, translated: string) => es ? translated : en;
  const time = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(i18n.language) : l("Unknown", "Sin datos");
  const health = (key: SourceToggleKey) => {
    if (key === "manual" || key === "steamImport") return null;
    const data = topGames?.sources[key];
    const age = Date.now() - Date.parse(data?.fetchedAt ?? "");
    const stale = !Number.isFinite(age) || age < -300000 || age > 86400000;
    const status = !data?.games.length ? l("Unavailable", "No disponible")
      : trendsFailed || data.status === "cached" || !navigator.onLine
        ? l("Cached", "En caché") + (stale ? l(" · stale", " · sin actualizar") : "")
        : stale ? l("Stale", "Sin actualizar") : l("Fresh", "Actualizada");
    return <div className="source-health">
      <b>{status}</b>
      <small>{l("Last success", "Último éxito")} · {time(data?.fetchedAt)}</small>
      <small>{l("Last attempt", "Último intento")} · {time(data?.attemptedAt)}</small>
    </div>;
  };

  return (
    <section className="panel" aria-labelledby="sources-heading">
      <h2 id="sources-heading" className="section-heading">
        <span className="heading-label">
          <Database className="ui-icon" aria-hidden="true" />
          {t("sources")}
        </span>
        <HelpTip text={t("helpTips.sources")} />
      </h2>
      <p className="muted">{t("settingsSection.sources.description")}</p>
      <div className="grid-sources">
        {sourceCards.map((source) => (
          <label key={source.source} className={`source-card ${source.enabled ? "is-enabled" : ""}`}>
            <input type="checkbox" checked={source.enabled} onChange={() => onToggleSource(source.source)} />
            <div>
              <strong>{source.label}</strong>
              {source.loading ? (
                <span className="mini-skeleton" aria-hidden="true" />
              ) : (
                <p>{t("gamesLoaded", { count: source.loadedCount })}</p>
              )}
              {!source.loading && health(source.source)}
              {(source.source === "manual" || source.source === "steamImport") && <small>{source.note}</small>}
            </div>
          </label>
        ))}
      </div>
      {trendsFailed && <p role="alert">{l("Couldn’t refresh trends. Saved games remain available.", "No se pudieron actualizar las tendencias. Tus juegos guardados siguen disponibles.")}</p>}
      <div className="button-row">
        <button type="button" disabled={fetchingTrends} onClick={retryTrends}>
          {fetchingTrends ? l("Checking…", "Consultando…") : l("Retry latest feed", "Volver a consultar datos")}
        </button>
      </div>
      <details>
        <summary>{l("Feed details", "Detalles de datos")}</summary>
        <p>{l("Refresh reads the published feed. Observations older than 24 hours are stale.", "Se consulta la última publicación. Los datos de más de 24 horas se consideran desactualizados.")}</p>
        <p>{l("Published data generated", "Datos generados")} · {time(topGames?.generatedAt)}</p>
        {sourceCards.filter(source => source.fetchedAt && source.note).map(source =>
          <p key={source.source}>{source.label} · {source.source === "steamdb" && /steam charts api fallback/i.test(source.note ?? "")
            ? l("Used Steam’s charts API because the direct feed was unavailable.", "Se usó la API de clasificaciones de Steam porque la fuente directa no estaba disponible.")
            : l("The provider reported a refresh problem. Check the last successful observation.", "El proveedor informó de un problema de actualización. Consulta el último registro válido.")}</p>)}
      </details>
    </section>
  );
}
