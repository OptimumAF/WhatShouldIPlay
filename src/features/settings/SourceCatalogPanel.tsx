import { useState, useSyncExternalStore } from "react";
import { useRoom } from "../RoomContext";
import { Database, RefreshCw } from "lucide-react";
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

function subscribeToConnection(change: () => void) {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}

export function SourceCatalogPanel({ sourceCards, onToggleSource }: SourceCatalogPanelProps) {
  const { t, i18n } = useTranslation();
  const { topGames, trendsFailed, fetchingTrends, retryTrends } = useRoom();
  const es = i18n.language.startsWith("es");
  const l = (en: string, translated: string) => es ? translated : en;
  const time = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(i18n.language) : l("Unknown", "Sin datos");
  const online = useSyncExternalStore(subscribeToConnection, () => navigator.onLine);
  const [result, setResult] = useState<"new" | "same" | null>(null);
  const check = async () => {
    if (!online || fetchingTrends) return;
    setResult(null);
    const response = await retryTrends();
    if (response.isSuccess) setResult(response.data.generatedAt === topGames?.generatedAt ? "same" : "new");
  };
  const feedback = !online ? l("Offline. Reconnect to check for updates.", "Sin conexión. Vuelve a conectarte para buscar novedades.")
    : fetchingTrends ? l("Checking the published feed…", "Consultando la publicación…")
    : trendsFailed ? l("Couldn’t refresh trends. Saved games remain available.", "No se pudieron actualizar las tendencias. Tus juegos guardados siguen disponibles.")
    : result === "new" ? l("New feed loaded.", "Se cargó una publicación nueva.")
    : result === "same" ? l("No newer feed loaded.", "No se cargaron datos más recientes.")
    : l("Checks for a newer published list.", "Busca una lista publicada más reciente.");
  const health = (key: SourceToggleKey) => {
    if (key === "manual" || key === "steamImport") return null;
    const data = topGames?.sources[key];
    const age = Date.now() - Date.parse(data?.fetchedAt ?? "");
    const stale = !Number.isFinite(age) || age < -300000 || age > 86400000;
    const status = !data?.games.length ? l("Unavailable", "No disponible")
      : trendsFailed || data.status === "cached" || !online
        ? l("Cached", "En caché") + (stale ? l(" · stale", " · sin actualizar") : "")
        : stale ? l("Stale", "Sin actualizar") : l("Fresh", "Actualizada");
    return <div className="source-health" data-fresh={Boolean(data?.games.length && !stale && online && !trendsFailed && data.status !== "cached")}>
      <b>{status}</b>
      <small>{l("Last success", "Último éxito")} · {time(data?.fetchedAt)}</small>
      {data?.status === "cached" && <small>{l("Last attempt", "Último intento")} · {time(data.attemptedAt)}</small>}
      {key === "itchio" && data?.status === "cached" && /Request failed \(429\)/.test(data.note ?? "") &&
        <small>{l("itch.io limited requests. Showing the last saved list.", "itch.io limitó las solicitudes. Se muestra la última lista guardada.")}</small>}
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
      <div className="feed-check">
        {/* A native disabled button loses keyboard focus during a transient request. */}
        <button type="button" disabled={!online} aria-disabled={fetchingTrends || undefined} onClick={check}>
          <RefreshCw className="ui-icon" aria-hidden="true" />
          {fetchingTrends ? l("Checking…", "Consultando…") : l("Retry latest feed", "Volver a consultar datos")}
        </button>
        {online && trendsFailed && !fetchingTrends
          ? <span role="alert">{feedback}</span>
          : <span role="status" aria-atomic="true">{feedback}</span>}
      </div>
      <div className="grid-sources">
        {sourceCards.map((source) => (
          <label key={source.source} className={`source-card ${source.enabled ? "is-enabled" : ""}`}>
            <input type="checkbox" checked={source.enabled} onChange={() => onToggleSource(source.source)} />
            <div>
              <div className="source-heading">
                <strong>{source.label}</strong>
                {source.loading ? (
                  <span className="mini-skeleton" aria-hidden="true" />
                ) : (
                  <span>{t("gamesLoaded", { count: source.loadedCount })}</span>
                )}
              </div>
              {!source.loading && health(source.source)}
              {(source.source === "manual" || source.source === "steamImport") && <small>{source.note}</small>}
            </div>
          </label>
        ))}
      </div>
      <details className="feed-details">
        <summary>{l("Feed details", "Detalles de datos")}</summary>
        <p>{l("Refresh reads the published feed. Observations older than 24 hours are stale.", "Se consulta la última publicación. Los datos de más de 24 horas se consideran desactualizados.")}</p>
        <p>{l("Published data generated", "Datos generados")} · {time(topGames?.generatedAt)}</p>
        {sourceCards.map(source => {
          if (source.source === "manual" || source.source === "steamImport") return null;
          const data = topGames?.sources[source.source];
          return data?.attemptedAt && data.status !== "cached"
            ? <p key={source.source}>{source.label} · {l("Last attempt", "Último intento")} · {time(data.attemptedAt)}</p>
            : null;
        })}
        {sourceCards.filter(source => source.fetchedAt && source.note &&
          !(source.source === "itchio" && /Request failed \(429\)/.test(source.note))).map(source =>
          <p key={source.source}>{source.label} · {source.source === "steamdb" && source.note?.startsWith("SteamDB chart snapshot.")
            ? l("Rankings from a SteamDB chart snapshot.", "Clasificación de una captura de SteamDB.")
            : source.source === "steamdb" && /steam charts api fallback/i.test(source.note ?? "")
            ? l("Used Steam’s charts API for these rankings.", "Se usó la API de Steam para esta clasificación.")
            : l("The provider reported a refresh problem. Check the last successful observation.", "El proveedor informó de un problema de actualización. Consulta el último registro válido.")}</p>)}
      </details>
    </section>
  );
}
