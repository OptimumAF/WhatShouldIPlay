import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useRoom } from "../features/RoomContext";
import { observeGameSources } from "../lib/gameObservations";
import { canonicalIdentity, canonicalSelectionAttributes } from "../lib/selection";
import type { SourceId } from "../types";

export function AvailabilityNote({ sources, gameId }: { sources: SourceId[]; gameId?: string }) {
  const { t, i18n } = useTranslation();
  const { attributes, workspace } = useRoom();
  const es = i18n.language.startsWith("es");
  const id = gameId && canonicalIdentity(gameId, attributes);
  const authored = useMemo(() => id ? canonicalSelectionAttributes(attributes)[id] : undefined, [id, attributes]);
  const importEvidence = observeGameSources(sources).ownership.status === "observed" ||
    (id && workspace.catalog.some(game => canonicalIdentity(game.id, attributes) === id &&
      game.observations.ownership.status === "observed"));
  if (authored?.owned !== undefined || authored?.installed !== undefined) {
    // The receipt odds and sources describe the draw. Personal availability
    // is a separate, current note that can change when Library is edited.
    const ownership = authored.owned === undefined
      ? importEvidence ? (es ? "Importado de Steam" : "Steam import") : (es ? "Propiedad desconocida" : "Ownership unknown")
      : authored.owned ? (es ? "Lo tienes" : "You own this") : (es ? "No lo tienes" : "You don’t own this");
    const installed = authored.installed === undefined ? (es ? "Instalación desconocida" : "Installation unknown")
      : authored.installed ? (es ? "Instalado" : "Installed") : (es ? "Sin instalar" : "Not installed");
    return <p className="muted">{es ? "Tu biblioteca actual" : "Your library now"} · {ownership} · {installed}</p>;
  }
  const disclosure = importEvidence ? "availability.steamImported"
    : observeGameSources(sources).trendSources.length > 0 ? "availability.trendOnly" : "availability.unknown";
  return <p className="muted">{t(disclosure)}</p>;
}
