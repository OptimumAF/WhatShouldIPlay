import { useTranslation } from "react-i18next";
import type { PoolSourceObservation } from "../../lib/appConfig";
import { formatNumber } from "../../lib/appUtils";

const features = new Map<string, [string, string]>([
  ["controller-full", ["Full controller support", "Compatibilidad total con mando"]],
  ["controller-partial", ["Partial controller support", "Compatibilidad parcial con mando"]],
  ["steam-cloud", ["Steam Cloud", "Steam Cloud"]],
  ["achievements", ["Steam achievements", "Logros de Steam"]],
  ["workshop", ["Steam Workshop", "Steam Workshop"]],
  ["in-app-purchases", ["In-app purchases", "Compras en la aplicación"]],
  ["accessibility-adjustable-text", ["Adjustable text size", "Tamaño de texto ajustable"]],
  ["accessibility-camera-comfort", ["Camera comfort", "Ajustes de comodidad de la cámara"]],
  ["accessibility-color-alternatives", ["Color alternatives", "Colores alternativos"]],
  ["accessibility-custom-volume", ["Custom volume controls", "Controles de volumen personalizados"]],
  ["accessibility-untimed-input", ["No timed input required", "Sin límite de tiempo para las acciones"]],
  ["accessibility-subtitles", ["Subtitles", "Subtítulos"]],
  ["audio-stereo", ["Stereo audio", "Sonido estéreo"]],
  ["audio-surround", ["Surround sound", "Sonido envolvente"]],
]);

export function ObservationTime({value, language}: {value?:string; language:string}) {
  if (!value || !Number.isFinite(Date.parse(value))) return <>{language.startsWith("es") ? "Sin fecha" : "Unknown date"}</>;
  return <time dateTime={value}>{new Intl.DateTimeFormat(language, {dateStyle:"medium", timeStyle:"short"}).format(new Date(value))}</time>;
}

export function contentTypeLabel(type: PoolSourceObservation["contentType"], es: boolean) {
  switch (type) {
    case "game": return es ? "Juego" : "Game";
    case "software": return es ? "Aplicación" : "Software";
    case "dlc": return es ? "Contenido descargable" : "Downloadable content";
    case "demo": return es ? "Demostración" : "Demo";
    default: return es ? "Sin clasificar" : "Unclassified";
  }
}

export function SourceDetails({item}: {item: PoolSourceObservation}) {
  const {t,i18n} = useTranslation();
  const language = i18n.resolvedLanguage || "en";
  const es = language.startsWith("es");
  const l = (en:string, spanish:string) => es ? spanish : en;
  const price = item.price ?? (item.priceUsd !== undefined && item.priceUsd >= 0 ? {amount:item.priceUsd,currency:"USD"} : undefined);
  const amount = price && formatNumber(price.amount, {maximumFractionDigits: 6}, language);
  const estimate = item.lengthEstimate;
  const length = estimate?.value ?? item.estimatedLength;
  const method = {
    genreHeuristic: l("Estimated from genre", "Estimación por género"),
    provider: l("Provider estimate", "Estimación del proveedor"),
    user: l("User estimate", "Estimación personal"),
  };
  const confidence = {
    low: l("Low confidence", "Confianza baja"), medium: l("Medium confidence", "Confianza media"),
    high: l("High confidence", "Confianza alta"),
  };
  const known = [...new Set(item.features)].flatMap(key => features.get(key)?.[es ? 1 : 0] ?? []);
  return <>
    <p>{l("Source fetched", "Fuente consultada")} · <ObservationTime language={language} value={item.fetchedAt}/></p>
    <p>{l("Metadata observed", "Datos observados")} · <ObservationTime language={language} value={item.metadataObservedAt}/></p>
    <p>{price ? `${amount} ${price.currency}` : l("Price unknown", "Precio desconocido")} · {item.isFree === undefined
      ? l("Free status unknown", "Gratuidad desconocida") : item.isFree ? l("Free", "Gratis") : l("Paid", "De pago")}</p>
    <p>{l("Completion time", "Duración total")} · {length ? t(length) : l("Unknown", "Desconocida")}
      {estimate ? ` · ${method[estimate.method]} · ${confidence[estimate.confidence]}` :
        length ? l(" · Legacy estimate, method unknown", " · Estimación anterior, método desconocido") : null}</p>
    {known.length > 0 && <p>{l("Provider features", "Funciones del proveedor")} · {known.join(", ")}</p>}
  </>;
}
