import { useRef, useState } from "react";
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
  const preview = incoming ? previewSteamImport(games, incoming) : null;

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
    if (!preview) return;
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
    <section className="panel" aria-labelledby="steam-file-import-heading">
      <h2 id="steam-file-import-heading">{l("Steam library import", "Importar biblioteca de Steam")}</h2>
      <p>{l("Browser API access to Steam is not verified. Use a saved library file or import with the native desktop app and export a WhatShouldIPlay backup.", "El acceso a Steam desde el navegador no está verificado. Usa un archivo de biblioteca guardado o importa con la aplicación nativa y exporta una copia WhatShouldIPlay.")}</p>
      <p>{l("Supported files: Steam GetOwnedGames JSON with application names, WhatShouldIPlay JSON backup with Steam games, or CSV with appid,name and optional playtimeMinutes. No API key or SteamID is needed here.", "Archivos compatibles: JSON GetOwnedGames de Steam con nombres de aplicaciones, copia JSON WhatShouldIPlay con juegos de Steam, o CSV con appid,name y playtimeMinutes opcional. Aquí no se necesita clave API ni SteamID.")}</p>
      <label>{l("Choose Steam library file", "Elegir archivo de biblioteca Steam")}
        <input type="file" accept=".json,.csv,application/json,text/csv" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void read(file);
          event.target.value = "";
        }} />
      </label>
      {reading && <p role="status">{l("Reading and validating file…", "Leyendo y validando archivo…")}</p>}
      {(reading || incoming) && <button type="button" onClick={cancel}>{l("Cancel import", "Cancelar importación")}</button>}
      {preview && <div>
        <h3>{l("Import preview", "Vista previa de importación")}</h3>
        <ul>
          <li>{countLabel(preview.additions.length, "new App ID", "new App IDs", "ID de aplicación nuevo", "ID de aplicación nuevos")}</li>
          <li>{countLabel(preview.matches.length, "existing App ID updated", "existing App IDs updated", "ID de aplicación existente actualizado", "ID de aplicación existentes actualizados")}</li>
          <li>{countLabel(preview.removals.length, "removed only on replace", "removed only on replace", "se elimina solo al reemplazar", "se eliminan solo al reemplazar")}</li>
          <li>{countLabel(preview.duplicateRows, "duplicate input row collapsed", "duplicate input rows collapsed", "fila duplicada consolidada", "filas duplicadas consolidadas")}</li>
        </ul>
        {preview.additions.length > 0 && <details><summary>{l("New games", "Juegos nuevos")}</summary><ul>{preview.additions.slice(0, 50).map((game) => <li key={game.appId}>{game.name}</li>)}</ul></details>}
        {preview.removals.length > 0 && <details><summary>{l("Games removed on replace", "Juegos eliminados al reemplazar")}</summary><ul>{preview.removals.slice(0, 50).map((game) => <li key={game.appId ?? game.name}>{game.name}</li>)}</ul></details>}
        <div className="button-row">
          <button type="button" onClick={() => apply(false)}>{l("Merge Steam library", "Combinar biblioteca Steam")}</button>
          <button type="button" onClick={() => apply(true)}>{l("Replace Steam library", "Reemplazar biblioteca Steam")}</button>
        </div>
      </div>}
      <p>{countLabel(games.length, "currently imported game", "currently imported games", "juego importado actualmente", "juegos importados actualmente")}</p>
      {onClear && games.length > 0 && <button type="button" onClick={() => {
        if (window.confirm(l("Clear the imported Steam list? Shared history remains.", "¿Borrar la lista importada de Steam? Se conserva el historial."))) onClear();
      }}>{l("Clear Steam import", "Borrar importación Steam")}</button>}
      {message && <p role="status">{message}</p>}
    </section>
  );
};
