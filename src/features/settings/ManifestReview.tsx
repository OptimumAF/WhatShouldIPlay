import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { localSteamCover } from "../../lib/steamCovers";
import type { GameEntry } from "../../types";
import type { ParsedSteamImport } from "../../lib/steamFileImport";
import type { PickFolder, SteamFolder } from "../../lib/steamManifests";

function LocalCover({ folder, game }: { folder: SteamFolder | null; game: GameEntry }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    setUrl("");
    if (!folder || !game.appId) return;
    let retired = false;
    let blob: string | undefined;
    // Read only known cover names for the visible page. Never store the
    // handle, a local path or image data in the workspace.
    void localSteamCover(folder, game.appId, () => retired)
      .then(file => {
        if (!retired && file) {
          blob = URL.createObjectURL(file);
          setUrl(blob);
        }
      }).catch(() => { /* Missing artwork keeps the initial. */ });
    return () => { retired = true; if (blob) URL.revokeObjectURL(blob); };
  }, [folder, game.appId]);
  return <span className="steam-initial" aria-hidden="true">
    {url ? <img alt="" src={url} onError={() => setUrl("")} /> : Array.from(game.name)[0]}
  </span>;
}

interface ReviewProps {
  incoming: ParsedSteamImport;
  existing: readonly GameEntry[];
  excluded: Set<number>;
  setExcluded: (value: Set<number>) => void;
  pickFolder?: PickFolder;
}
const pageSize = 12;
export function ManifestReview({ incoming, existing, excluded, setExcluded, pickFolder }: ReviewProps) {
  const { i18n } = useTranslation();
  const l = (en: string, es: string) => i18n.resolvedLanguage?.startsWith("es") ? es : en;
  const [start, setStart] = useState(0);
  const [folder, setFolder] = useState<SteamFolder | null>(null);
  const [failed, setFailed] = useState(false);
  const known = new Set(existing.map(game => game.appId));
  const end = Math.min(start + pageSize, incoming.games.length);
  const covers = async () => {
    if (!pickFolder) return;
    try {
      const selected = await pickFolder.call(window, { mode: "read" });
      if (selected.name.toLowerCase() !== "librarycache") { setFailed(true); return; }
      setFolder(selected);
      setFailed(false);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    }
  };
  return <div className="steam-review">
    <p role="status">{incoming.games.length - excluded.size} / {incoming.games.length} {l("selected", "seleccionados")}
      {!!incoming.skipped && <> · {incoming.skipped} {l("skipped. Use merge to keep previous games.", "omitidos. Combina para conservar los juegos anteriores.")}</>}
    </p>
    {pickFolder && <details><summary>{l("Show local cover art", "Mostrar carátulas locales")}</summary>
      <p>{l("Choose Steam’s appcache/librarycache folder to preview available covers on this device.", "Elige la carpeta appcache/librarycache de Steam para ver las carátulas disponibles en este dispositivo.")}</p>
      <p className="muted">{l("If your browser blocks Program Files, choose a copy of librarycache outside that folder. Keep the game ID subfolders. Covers are previewed here only.", "Si el navegador bloquea Archivos de programa, elige una copia de librarycache fuera de esa carpeta. Conserva las subcarpetas de cada ID. Las carátulas solo se muestran aquí.")}</p>
      <button type="button" className="ghost" onClick={() => void covers()}>{l("Choose librarycache folder", "Elegir carpeta librarycache")}</button>
      <p role="status">{failed ? l("Couldn’t open librarycache. Try again.", "No se pudo abrir librarycache. Reintenta.") :
        folder ? l("Using local covers where available.", "Se muestran las carátulas locales disponibles.") : ""}</p>
    </details>}
    <div className="steam-review-list">
      {incoming.games.slice(start, end).map(game => {
        const id = game.appId!;
        return <label key={id}>
          <input type="checkbox" checked={!excluded.has(id)} onChange={event => {
            const next = new Set(excluded);
            if (event.target.checked) next.delete(id); else next.add(id);
            setExcluded(next);
          }} />
          <LocalCover folder={folder} game={game} />
          <span>{game.name}<small>{known.has(id) ? l("In library", "En biblioteca") : l("New", "Nuevo")} · Steam {id}</small></span>
        </label>;
      })}
    </div>
    {incoming.games.length > pageSize && <div className="button-row">
      <button type="button" className="ghost" disabled={!start} onClick={() => setStart(start - pageSize)}>{l("Previous", "Anterior")}</button>
      <span aria-live="polite">{start + 1}–{end} / {incoming.games.length}</span>
      <button type="button" className="ghost" disabled={end === incoming.games.length} onClick={() => setStart(end)}>{l("Next", "Siguiente")}</button>
    </div>}
  </div>;
}
