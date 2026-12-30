import { useEffect, useRef, useState } from "react";
import { Files, FolderOpen } from "lucide-react";
import { FolderLimitError, scanSteamManifests, type PickFolder } from "../../lib/steamManifests";
import { ManifestReview } from "./ManifestReview";
import "./steamScan.css";
import { useTranslation } from "react-i18next";
import type { GameEntry } from "../../types";
import { MAX_BACKUP_BYTES } from "../../lib/portableSnapshot";
import { formatCountLabel } from "../../lib/appUtils";
import {
  parseSteamFile, previewSteamImport, SteamFileImportError, type ParsedSteamImport, type SteamImportFailure,
} from "../../lib/steamFileImport";

interface SteamFileImportPanelProps {
  games: readonly GameEntry[];
  onApply: (games: GameEntry[]) => void | boolean;
  onClear?: () => void;
}

const errors: Record<SteamImportFailure, [string, string]> = {
  oversize: ["The file is larger than 10 MB.", "El archivo supera 10 MB."],
  invalid: ["The file is malformed, incomplete or unsupported. Check the JSON version, App IDs and CSV columns.", "El archivo no es válido, está incompleto o no es compatible. Comprueba la versión JSON, los App ID y las columnas CSV."],
  missingGames: ["The expected Steam game list is missing.", "Falta la lista de juegos de Steam."],
  missingNames: ["Steam did not return application names. Export with application information included, or use the CSV format.", "Steam no devolvió los nombres. Exporta con información de aplicaciones o utiliza el formato CSV."],
  privateOrHidden: ["No visible owned-game list was returned. A private profile or hidden game details can cause this. Your current import is preserved.", "No se devolvió una lista visible de juegos. Un perfil privado o detalles ocultos pueden ser la causa. Se conserva la importación actual."],
  authentication: ["Steam rejected authentication. Check credentials in the native import before saving a response.", "Steam rechazó la autenticación. Comprueba las credenciales en la importación nativa antes de guardar una respuesta."],
  rateLimit: ["Steam rate-limited the request. Wait and retry the native import.", "Steam limitó las solicitudes. Espera e inténtalo de nuevo en la importación nativa."],
  network: ["The native request did not complete. Retry when connected or use a local file.", "La solicitud nativa no se completó. Reintenta con conexión o usa un archivo local."],
};

export const SteamFileImportPanel = ({ games, onApply, onClear }: SteamFileImportPanelProps) => {
  const { i18n } = useTranslation();
  const l = (english: string, translated: string) => i18n.resolvedLanguage?.startsWith("es") ? translated : english;
  const countLabel = (value: number, enOne: string, enMany: string, esOne: string, esMany: string) =>
    formatCountLabel(value, i18n.resolvedLanguage, enOne, enMany, esOne, esMany);
  const [incoming, setIncoming] = useState<ParsedSteamImport | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef(0);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (incoming) reviewTitle.current?.focus();
    else if (message) status.current?.focus();
  }, [incoming, message]);
  const manifests = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [excluded, setExcluded] = useState(new Set<number>());
  const local = incoming?.format === "manifest";
  const preview = incoming ? previewSteamImport(games, local
    ? { ...incoming, games: incoming.games.filter(game => !excluded.has(game.appId!)) } : incoming) : null;
  const pickFolder = (window as Window & { showDirectoryPicker?: PickFolder }).showDirectoryPicker;
  useEffect(() => () => { requestId.current++; }, []);

  const scan = async (files?: File[]) => {
    const id = ++requestId.current;
    const canceled = () => id !== requestId.current;
    setIncoming(null);
    setReading(true);
    setMessage("");
    setExcluded(new Set());
    try {
      const input = files ?? await pickFolder!.call(window, { mode: "read" });
      if (canceled()) return;
      const parsed = await scanSteamManifests(input, canceled);
      if (!parsed || canceled()) return;
      if (!parsed.games.length) {
        setMessage(l("No readable manifests found. Choose appmanifest_*.acf files directly inside steamapps.", "No hay manifiestos legibles. Elige archivos appmanifest_*.acf dentro de steamapps."));
        return;
      }
      setIncoming(parsed);
    } catch (error) {
      if (canceled()) return;
      if (error instanceof DOMException && error.name === "AbortError") {
        setMessage(l("No folder selected. If your browser blocks Program Files, choose the appmanifest_*.acf files instead.", "No se eligió ninguna carpeta. Si el navegador bloquea Archivos de programa, elige los archivos appmanifest_*.acf."));
      }
      else setMessage(error instanceof FolderLimitError
        ? l("Selection too large. Choose smaller batches of manifests.", "Selección demasiado grande. Elige menos manifiestos a la vez.")
        : l("Couldn’t read the folder. Choose manifest files instead.", "No se pudo leer la carpeta. Elige archivos de manifiesto."));
    } finally {
      if (!canceled()) setReading(false);
    }
  };

  const cancel = () => {
    requestId.current++;
    setIncoming(null);
    setReading(false);
    setMessage(l("Import canceled. Existing records are preserved.", "Importación cancelada. Se conservan los registros existentes."));
  };
  const read = async (file: File) => {
    const id = ++requestId.current;
    setIncoming(null); setReading(true); setMessage("");
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new SteamFileImportError("oversize");
      const parsed = parseSteamFile(await file.text(), file.name);
      if (id !== requestId.current) return;
      setIncoming(parsed);
      if (parsed.explicitEmpty) setMessage(l("The file explicitly contains an empty library. Merge keeps existing records; replacing removes the imported list.", "El archivo contiene una biblioteca explícitamente vacía. Combinar conserva los registros; reemplazar elimina la lista importada."));
    } catch (error) {
      if (id !== requestId.current) return;
      setMessage(error instanceof SteamFileImportError ? l(...errors[error.code]) : l("Could not read the file. Retry with a valid backup.", "No se pudo leer el archivo. Reintenta con una copia válida."));
    } finally {
      if (id === requestId.current) setReading(false);
    }
  };
  const apply = (replace: boolean) => {
    if (!preview || (local && !preview.replacement.length)) return;
    if (replace && preview.removals.length && !window.confirm(
      l("Replace the Steam import and remove", "¿Reemplazar la importación y quitar") + " " +
      countLabel(preview.removals.length, "previously imported entry", "previously imported entries", "entrada anterior", "entradas anteriores") +
      l("? Shared game history remains.", "? Se conserva el historial.")
    )) return;
    const result = replace ? preview.replacement : preview.merged;
    try {
      if (onApply(result) === false) {
        setMessage(l("The workspace is busy or unsaved. Save it, then retry.", "El espacio está ocupado o sin guardar. Guárdalo y reintenta."));
        return;
      }
      setIncoming(null);
      setMessage(l("Applied", result.length === 1 ? "Se aplicó" : "Se aplicaron") + " " +
        countLabel(result.length, "Steam entry", "Steam entries", "entrada de Steam", "entradas de Steam") +
        l(". Check the workspace save status.", ". Comprueba el estado de guardado."));
    } catch { setMessage(l("The import could not be applied; retry.", "No se pudo aplicar la importación. Reintenta.")); }
  };
  return (
    <section className="panel steam-import" aria-labelledby="steam-file-import-heading">
      <h2 id="steam-file-import-heading">{l("Steam library import", "Importar biblioteca de Steam")}</h2>
      <div hidden={local}>
        <p>{l("Open your Steam library’s steamapps folder and choose one or more appmanifest_*.acf files. Review games before adding them.", "Abre la carpeta steamapps de tu biblioteca de Steam y elige uno o más archivos appmanifest_*.acf. Revisa los juegos antes de añadirlos.")}</p>
        <div className="button-row steam-scan-actions">
          {pickFolder && <button type="button" disabled={reading} onClick={() => void scan()}>
            <FolderOpen aria-hidden="true" size={19} />{l("Choose steamapps folder", "Elegir carpeta steamapps")}
          </button>}
          <button type="button" className={pickFolder ? "ghost" : undefined} disabled={reading} onClick={() => manifests.current?.click()}>
            <Files aria-hidden="true" size={19} />{l("Choose manifest files", "Elegir manifiestos")}
          </button>
          <input hidden ref={manifests} aria-label={l("Steam manifests", "Manifiestos de Steam")} type="file" accept=".acf" multiple onChange={event => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length) void scan(files);
          }} />
        </div>
        <p className="muted">{l("Only your selection is read on this device. No sign-in or uploads. The browser can’t verify ownership or installation.", "Solo se lee tu selección en este dispositivo. Sin iniciar sesión ni subir archivos. El navegador no verifica la propiedad ni la instalación.")}</p>
        <div className="steam-file-option">
          <button type="button" className="ghost" disabled={reading} onClick={() => library.current?.click()}>
            {l("Import CSV or JSON", "Importar CSV o JSON")}
          </button>
          <input hidden ref={library} aria-label={l("Choose Steam library file", "Elegir archivo de biblioteca Steam")} type="file" accept=".json,.csv,application/json,text/csv" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void read(file);
            event.target.value = "";
          }} />
          <details><summary>{l("Other ways to import", "Otras formas de importar")}</summary>
            <p>{l("Use a CSV with appid,name and optional playtimeMinutes, a WhatShouldIPlay JSON backup or Steam GetOwnedGames JSON with names. The desktop app can find multiple libraries and optionally use the Steam Web API for uninstalled games.", "Usa un CSV con appid,name y playtimeMinutes opcional, una copia JSON de WhatShouldIPlay o JSON GetOwnedGames con nombres. La aplicación de escritorio busca varias bibliotecas y ofrece la API de Steam para juegos sin instalar.")}</p>
          </details>
        </div>
      </div>
      {message && <p role="status" ref={status} tabIndex={-1}>{message}</p>}
      {reading && <p role="status">{l("Reading and validating file…", "Leyendo y validando archivo…")}</p>}
      {(reading || incoming) && <div className="steam-review-heading">
        {preview && <h3 ref={reviewTitle} tabIndex={-1}>{l("Import preview", "Vista previa de importación")}</h3>}
        <button type="button" className="ghost" onClick={cancel}>{l("Cancel import", "Cancelar importación")}</button>
      </div>}
      {preview && <div>
        {local && incoming && <ManifestReview incoming={incoming} existing={games} excluded={excluded}
          setExcluded={setExcluded} pickFolder={pickFolder} />}
        <ul className="steam-counts" aria-live="polite">
          <li>{countLabel(preview.additions.length, "new App ID", "new App IDs", "ID de aplicación nuevo", "ID de aplicación nuevos")}</li>
          <li>{countLabel(preview.matches.length, "existing App ID updated", "existing App IDs updated", "ID de aplicación existente actualizado", "ID de aplicación existentes actualizados")}</li>
          {(!local || preview.removals.length > 0) && <li>{countLabel(preview.removals.length, "removed only on replace", "removed only on replace", "se elimina solo al reemplazar", "se eliminan solo al reemplazar")}</li>}
          {(!local || preview.duplicateRows > 0) && <li>{countLabel(preview.duplicateRows, "duplicate input row collapsed", "duplicate input rows collapsed", "fila duplicada consolidada", "filas duplicadas consolidadas")}</li>}
        </ul>
        {!local && preview.additions.length > 0 && <details><summary>{l("New games", "Juegos nuevos")}</summary><ul>{preview.additions.slice(0, 50).map((game) => <li key={game.appId}>{game.name}</li>)}</ul></details>}
        {preview.removals.length > 0 && <details><summary>{l("Games removed on replace", "Juegos eliminados al reemplazar")}</summary><ul>{preview.removals.slice(0, 50).map((game) => <li key={game.appId ?? game.name}>{game.name}</li>)}</ul></details>}
        <div className="button-row">
          <button type="button" disabled={local && !preview.replacement.length} onClick={() => apply(false)}>{l("Merge Steam library", "Combinar biblioteca Steam")}</button>
          {(!local || preview.removals.length > 0 || !!incoming?.skipped) && <button type="button" className="ghost" disabled={local && (!preview.replacement.length || !!incoming?.skipped)} onClick={() => apply(true)}>{l("Replace Steam library", "Reemplazar biblioteca Steam")}</button>}
        </div>
      </div>}
      <p>{countLabel(games.length, "currently imported game", "currently imported games", "juego importado actualmente", "juegos importados actualmente")}</p>
      {onClear && !reading && !incoming && games.length > 0 && <button type="button" className="ghost" onClick={() => {
        if (window.confirm(l("Clear the imported Steam list? Shared history remains.", "¿Borrar la lista importada de Steam? Se conserva el historial."))) onClear();
      }}>{l("Clear Steam import", "Borrar importación Steam")}</button>}
    </section>
  );
};
