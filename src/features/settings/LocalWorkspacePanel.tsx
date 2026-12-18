import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { compareTimestampsNewestFirst } from "../../lib/journal";
import { useTranslation } from "react-i18next";
import type { AccountProfilePreset, CloudRestorePoint, PoolGame, StoredSettings } from "../../lib/appConfig";
import type { CloudSyncSnapshot, Collection, JournalEvent } from "../../lib/appSchemas";
import { MAX_PORTABLE_PROFILES } from "../../lib/appSchemas";
import { backupSummary, MAX_BACKUP_BYTES, mergePortableBackups, parseManualCsv, parsePortableBackup, serializePortableSnapshot } from "../../lib/portableSnapshot";
import { snapshotsEqual } from "../../lib/cloudSyncClient";
import { profileDisplayName } from "../../lib/profileLabels";
import type { WorkspacePersistence } from "../../hooks/useAppPersistence";
import { formatDateTime, formatList, formatNumber } from "../../lib/appUtils";
import { buildCollectionRows, paginateCollectionRows } from "../../lib/collectionView";

export interface LocalWorkspacePanelProps {
  area?: "library" | "journal" | "settings";
  buildSnapshot: () => CloudSyncSnapshot;
  applySnapshot: (raw: unknown, options?: { updateReference?: boolean }) => void;
  pushRestorePoint: (reason: string) => void;
  restorePoints: CloudRestorePoint[];
  profiles: AccountProfilePreset[];
  activeProfileId: string;
  setProfiles: Dispatch<SetStateAction<AccountProfilePreset[]>>;
  setActiveProfileId: (id: string) => void;
  currentSettings: () => StoredSettings;
  applySettings: (settings: StoredSettings) => void;
  useCollection: (id: string) => void;
  collections: Collection[];
  setCollections: Dispatch<SetStateAction<Collection[]>>;
  journal: JournalEvent[];
  setJournal: Dispatch<SetStateAction<JournalEvent[]>>;
  catalog: PoolGame[];
  persistence: WorkspacePersistence;
}

const download = (filename: string, data: unknown) => {
  const content = JSON.stringify(data, null, 2);
  const blob = new Blob([content], { type: "application/json" });
  if (blob.size > MAX_BACKUP_BYTES) throw new Error("Backup exceeds the 10 MB limit.");
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};

export const LocalWorkspacePanel = ({
  area, buildSnapshot, applySnapshot, pushRestorePoint, restorePoints,
  profiles, activeProfileId, setProfiles, setActiveProfileId, currentSettings, applySettings,
  useCollection, collections, setCollections, journal, setJournal, catalog, persistence,
}: LocalWorkspacePanelProps) => {
  const { i18n, t } = useTranslation();
  const l = (english: string, spanish: string) => i18n.resolvedLanguage?.startsWith("es") ? spanish : english;
  const dateLabel = (value: string) => formatDateTime(value, t("unknown"), i18n.resolvedLanguage);
  const numberLabel = (value: number) => formatNumber(value, undefined, i18n.resolvedLanguage);
  const [preview, setPreview] = useState<{ incoming: CloudSyncSnapshot; before: CloudSyncSnapshot; csv: boolean } | null>(null);
  const previewRequest = useRef(0);
  const incoming = preview?.incoming;
  const [message, setMessage] = useState("");
  const [profileName, setProfileName] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [removedCollection, setRemovedCollection] = useState<Collection | null>(null);
  const [selectedCollection, setSelectedCollection] = useState("");
  const [query, setQuery] = useState("");
  const [collectionPage, setCollectionPage] = useState(0);
  const [journalQuery, setJournalQuery] = useState("");
  const [removedEvent, setRemovedEvent] = useState<JournalEvent | null>(null);
  const active = profiles.find((profile) => profile.id === activeProfileId);
  const collection = collections.find((item) => item.id === selectedCollection);
  const catalogById = useMemo(() => new Map(catalog.map((game) => [game.id, game])), [catalog]);
  const collectionMembership = useMemo(() => new Set(collection?.gameIds ?? []), [collection?.gameIds]);
  const collectionRows = useMemo(() => collection
    ? buildCollectionRows(catalogById, collectionMembership, query)
    : [], [catalogById, collection, collectionMembership, query]);
  const { page: currentCollectionPage, pageCount: collectionPageCount, start: pageStart, visible: visibleCollectionRows } =
    paginateCollectionRows(collectionRows, collectionPage);
  const exportEvents = (filename: string, events: JournalEvent[]) => {
    try {
      download(filename, serializePortableSnapshot({ version: 2, journal: events }));
      setMessage("");
    } catch {
      setMessage(l("Could not export these events. Check names and notes for local paths.", "No se pudieron exportar estos eventos. Revisa si los nombres o las notas contienen rutas locales."));
    }
  };
  const journalRows = useMemo(() => {
    if (area && area !== "journal") return [];
    const search = journalQuery.trim().toLowerCase();
    return journal.map((event) => ({
      event,
      name: catalogById.get(event.gameId)?.name ?? event.name ?? event.gameId,
      kindLabel: t(`journalKinds.${event.kind}`),
    })).filter(({ event, name, kindLabel }) =>
      `${name} ${kindLabel} ${event.kind} ${event.reason ?? ""}`.toLowerCase().includes(search));
  }, [area, catalogById, journal, journalQuery, t]);
  const dirty = Boolean(active && JSON.stringify(active.settings) !== JSON.stringify(currentSettings()));
  const status = persistence.status;
  const backupStats = incoming ? backupSummary(incoming) : null;
  const saveProfile = (id: string) => setProfiles((current) => current.map((profile) =>
    profile.id === id ? { ...profile, settings: currentSettings(), updatedAt: new Date().toISOString() } : profile));
  const openBackup = async (file: File) => {
    const request = ++previewRequest.current;
    setPreview(null);
    setMessage("");
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error("File exceeds the 10 MB limit.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const csv = file.name.toLowerCase().endsWith(".csv");
      let snapshot: CloudSyncSnapshot;
      if (csv) {
        const manualRecords = parseManualCsv(text);
        snapshot = { version: 2, manualRecords, manualGames: manualRecords.map((entry) => entry.name) };
      } else snapshot = parsePortableBackup(text);
      if (request === previewRequest.current) setPreview({ incoming: snapshot, before: buildSnapshot(), csv });
    } catch {
      if (request === previewRequest.current) setMessage(l("Could not read the backup. Check its size (10 MB maximum), format and version.", "No se pudo leer el archivo. Comprueba su tamaño (máximo 10 MB), formato y versión."));
    }
  };
  const applyIncoming = (replace: boolean) => {
    if (!preview || (replace && preview.csv)) return;
    try {
      const before = buildSnapshot();
      if (!snapshotsEqual(before, preview.before)) {
        setPreview(null);
        setMessage(l("The workspace changed after the preview. Choose the file again to review the current state.", "El espacio cambió después de la vista previa. Vuelve a elegir el archivo para revisar el estado actual."));
        return;
      }
      // CSV is an additive, manual-only import; JSON replacement applies
      // supplied sections and keeps unsupported or absent sections intact.
      const snapshot = replace ? preview.incoming : mergePortableBackups(before, preview.incoming);
      if (!persistence.beginTransaction(() => applySnapshot(before, { updateReference: false }))) {
        setMessage(l("Wait for the workspace to save before importing.", "Espera a que se guarde el espacio de trabajo antes de importar.")); return;
      }
      pushRestorePoint(l("Before local backup import", "Antes de importar la copia local"));
      applySnapshot(snapshot, { updateReference: false });
      setPreview(null);
      setMessage(l("Backup applied in this workspace. Check the save status before closing.", "Copia aplicada. Comprueba el estado de guardado antes de cerrar."));
    } catch { setMessage(l("The backup could not be applied. The existing workspace is available.", "No se pudo aplicar la copia. El espacio existente sigue disponible.")); }
  };
  const createProfile = (duplicate = false) => {
    const name = profileName.trim();
    if (!name || profiles.length >= MAX_PORTABLE_PROFILES || profiles.some((profile) => profile.name.trim().toLowerCase() === name.toLowerCase())) {
      setMessage(l("Choose a unique profile name. Up to 100 profiles are supported.", "Elige un nombre de perfil único. Se admiten hasta 100 perfiles."));
      return;
    }
    const id = crypto.randomUUID();
    const settings = duplicate && active && !dirty ? active.settings : currentSettings();
    setMessage("");
    if (active && dirty) saveProfile(active.id);
    setProfiles((current) => [{ id, name, updatedAt: new Date().toISOString(), settings }, ...current]);
    setActiveProfileId(id);
    applySettings(settings);
    setProfileName("");
  };
  const switchProfile = (id: string) => {
    if (!id || id === activeProfileId) return;
    const target = profiles.find((profile) => profile.id === id);
    if (!target) return;
    setMessage("");
    if (active && dirty) saveProfile(active.id);
    setActiveProfileId(id);
    applySettings(target.settings);
  };
  const createCollection = () => {
    const name = collectionName.trim();
    if (!name || collections.length >= 1000 || collections.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      setMessage(l("Use a unique collection name. Up to 1,000 collections are supported.", "Elige un nombre único. Puedes guardar hasta 1000 colecciones."));
      return;
    }
    setMessage("");
    const id = crypto.randomUUID();
    setCollections((current) => [...current, { id, name, gameIds: [] }]);
    setSelectedCollection(id);
    setCollectionPage(0);
    setCollectionName("");
  };
  const toggleGame = (id: string) => {
    setCollections((current) => current.map((item) => item.id !== selectedCollection ? item : {
      ...item, gameIds: item.gameIds.includes(id) ? item.gameIds.filter((gameId) => gameId !== id) : [...item.gameIds, id],
    }));
  };
  return (
    <div className="panel-content local-workspace">
      {message && <p role="status">{message}</p>}
      {(!area || area === "settings") && <section className="settings-section">
        <h2>{l("Local workspace", "Espacio de trabajo local")}</h2>
        <p role="status">{status === "saved" ? l("Saved on this device.", "Guardado en este dispositivo.") : status === "saving" ? l("Saving changes…", "Guardando cambios…") :
          status === "conflict" ? l("Another tab saved a newer workspace. This tab has unsaved changes.", "Otra pestaña guardó una versión más reciente. Esta pestaña tiene cambios sin guardar.") :
          status === "recovery" ? l("Stored data is damaged. Recovered data is shown where available.", "Los datos guardados están dañados. Se muestran los datos recuperados disponibles.") : l("Changes are unsaved. Browser storage is unavailable or full.", "Cambios sin guardar. El almacenamiento del navegador no está disponible o está lleno.")}</p>
        {!navigator.locks && <p className="muted">{l("This browser lacks cross-tab storage locks. Edit in one tab. Revision checks still detect changes to saved data.", "Este navegador no admite bloqueos de almacenamiento entre pestañas. Edita en una sola pestaña. Se siguen comprobando los cambios guardados.")}</p>}
        {status === "conflict" && <div className="button-row">
          <button type="button" onClick={persistence.reload}>{l("Load saved workspace", "Cargar espacio guardado")}</button>
          <button type="button" onClick={() => { if (window.confirm(l("Replace the other tab's saved workspace with these local changes?", "¿Reemplazar el espacio guardado de la otra pestaña con estos cambios locales?"))) persistence.keepLocal(); }}>{l("Keep this workspace", "Conservar este espacio")}</button>
        </div>}
        {(status === "error" || status === "recovery") && <button type="button" onClick={persistence.retry}>{l("Retry save", "Reintentar guardado")}</button>}
        <div className="button-row">
          <button type="button" onClick={() => {
            try { download("whatshouldiplay-backup.json", buildSnapshot()); }
            catch { setMessage(l("Unable to create the backup.", "No se pudo crear la copia de seguridad.")); }
          }}>{l("Export JSON backup", "Exportar copia JSON")}</button>
          <label>{l("Preview JSON or name-column CSV", "Vista previa JSON o CSV con columna name")}
            <input type="file" accept=".json,.csv,application/json,text/csv" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void openBackup(file);
              event.target.value = "";
            }} />
          </label>
        </div>
        {incoming && backupStats && <div aria-live="polite">
          <p>{t("backupPreview.summary", { details: formatList([
            t("backupPreview.games", { count: backupStats.games }),
            t("backupPreview.history", { count: backupStats.history }),
            t("backupPreview.profiles", { count: backupStats.profiles }),
            t("backupPreview.collections", { count: backupStats.collections }),
            t("backupPreview.journal", { count: backupStats.journal }),
          ], i18n.resolvedLanguage) })}</p>
          <p>{preview?.csv ? l("CSV adds manual titles with new IDs; existing games are preserved.", "CSV añade títulos manuales con ID nuevos; se conservan los juegos existentes.") : l("Merge keeps existing records when the same ID or Steam account conflicts. Replace updates only sections present in the file. Credentials and unsupported fields are excluded.", "Combinar conserva los registros existentes si hay conflicto de ID o cuenta de Steam. Reemplazar actualiza las secciones incluidas. Se excluyen credenciales y campos no compatibles.")}</p>
          <div className="button-row">
            <button type="button" onClick={() => applyIncoming(false)}>{l("Merge backup", "Combinar copia")}</button>
            {!preview?.csv && <button type="button" onClick={() => applyIncoming(true)}>{l("Replace included sections", "Reemplazar secciones incluidas")}</button>}
            <button type="button" onClick={() => setPreview(null)}>{l("Cancel import", "Cancelar importación")}</button>
          </div>
        </div>}
        <p>{l("The last 50 picks, 1,000 journal events, five restore points and one previous saved workspace are retained. Export a backup before clearing.", "Se conservan las últimas 50 elecciones, 1000 eventos del diario, cinco puntos de restauración y un espacio anterior. Exporta una copia antes de borrar.")}</p>
        <details><summary>{l("Clear local workspace", "Borrar espacio local")}</summary>
          <p>{l("Remove this app's library, journal, settings, profiles, and local recovery copies from this browser. Offline shell and public feed caches are kept.", "Elimina la biblioteca, diario, ajustes, perfiles y copias de recuperación de esta aplicación en este navegador. Se conservan los archivos sin conexión y las tendencias públicas.")}</p>
          <button type="button" className="ghost" disabled={status === "saving" || status === "conflict"} onClick={() => {
            if (window.confirm(l("Permanently clear this local workspace and its recovery copies?", "¿Borrar permanentemente este espacio local y sus copias de recuperación?"))) void persistence.clear();
          }}>{l("Clear local data", "Borrar datos locales")}</button>
        </details>
        {restorePoints.length > 0 && <details><summary>{l("Restore points", "Puntos de restauración")} ({numberLabel(restorePoints.length)})</summary>
          {restorePoints.map((point) => <div key={point.id} className="button-row">
            <span>{point.reason} · {dateLabel(point.createdAt)}</span>
            <button type="button" onClick={() => {
              const before = buildSnapshot();
              if (!persistence.beginTransaction(() => applySnapshot(before, { updateReference: false }))) return;
              pushRestorePoint(l("Before local restore", "Antes de la restauración local")); applySnapshot(point.snapshot, { updateReference: false });
            }}>{l("Restore", "Restaurar")}</button>
          </div>)}
        </details>}
              </section>}
      {(!area || area === "library") && <section className="settings-section">
        <h2>{l("Settings profiles", "Perfiles de configuración")}</h2>
        <p>{l("Profiles save selection settings. Your library and journal are shared. Switching saves pending settings first.", "Los perfiles guardan las reglas de selección. La biblioteca y el diario son compartidos. Al cambiar se guardan los cambios pendientes.")}</p>
        <label>{l("Active profile", "Perfil activo")} <select value={activeProfileId} onChange={(event) => switchProfile(event.target.value)}>
          {!activeProfileId && <option value="">{l("Current settings", "Configuración actual")}</option>}
          {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profileDisplayName(profile, profiles)}</option>)}
        </select></label>
        {dirty && <p>{l("Settings have pending changes.", "Hay cambios de configuración pendientes.")}</p>}
        <label>{l("Profile name", "Nombre del perfil")} <input maxLength={100} value={profileName} onChange={(event) => setProfileName(event.target.value)} /></label>
        <div className="button-row">
          <button type="button" onClick={() => createProfile()}>{l("Create profile", "Crear perfil")}</button>
          {active && <>
            <button type="button" onClick={() => saveProfile(active.id)}>{l("Save edits", "Guardar cambios")}</button>
            <button type="button" onClick={() => createProfile(true)}>{l("Duplicate", "Duplicar")}</button>
            <button type="button" onClick={() => {
              const name = profileName.trim();
              if (!name || profiles.some((profile) => profile.id !== active.id && profile.name.trim().toLowerCase() === name.toLowerCase())) {
                setMessage(l("Choose a unique profile name.", "Elige un nombre de perfil único.")); return;
              }
              setMessage("");
              setProfiles((current) => current.map((profile) => profile.id === active.id ? { ...profile, name, updatedAt: new Date().toISOString() } : profile));
            }}>{l("Rename", "Renombrar")}</button>
            <button type="button" onClick={() => {
              if (!window.confirm(l("Delete this settings profile? The library and journal will be preserved.", "¿Eliminar este perfil de configuración? Se conservarán la biblioteca y el diario."))) return;
              setProfiles((current) => current.filter((profile) => profile.id !== active.id));
              const next = profiles.find((profile) => profile.id !== active.id);
              setActiveProfileId(next?.id ?? "");
              if (next) applySettings(next.settings);
            }}>{l("Delete profile", "Eliminar perfil")}</button>
          </>}
        </div>
      </section>}
      {(!area || area === "library") && <section className="settings-section">
        <h2>{l("Collections", "Colecciones")}</h2>
        <label>{l("Collection name", "Nombre de la colección")} <input value={collectionName} onChange={(event) => setCollectionName(event.target.value)} /></label>
        <button type="button" onClick={createCollection}>{l("Add collection", "Añadir colección")}</button>
        <label>{l("Collection", "Colección")} <select id="collection-select" value={selectedCollection} onChange={(event) => {
          setSelectedCollection(event.target.value);
          setCollectionPage(0);
        }}>
          <option value="">{l("Choose a collection", "Seleccionar una colección")}</option>
          {collections.map((item) => <option value={item.id} key={item.id}>{item.name} ({numberLabel(item.gameIds.length)})</option>)}
        </select></label>
        {removedCollection && <button type="button" className="ghost" onClick={() => {
          if (collections.length >= 1000 || collections.some(item => item.id === removedCollection.id || item.name.toLowerCase() === removedCollection.name.toLowerCase())) {
            setMessage(l("Make room for the original collection and name first.", "Primero deja espacio para el nombre y la colección original."));
            return;
          }
          setCollections(current => [...current, removedCollection]); setSelectedCollection(removedCollection.id); setRemovedCollection(null);
        }}>{l("Undo collection removal", "Deshacer eliminación de colección")}</button>}
        {collection && <>
          <div className="button-row">
            <button type="button" onClick={() => useCollection(collection.id)}>{l("Use collection for Tonight", "Usar colección esta noche")}</button>
            <button type="button" className="ghost" onClick={() => {
              const name = collectionName.trim();
              if (!name || collections.some(item => item.id !== collection.id && item.name.toLowerCase() === name.toLowerCase())) {
                setMessage(l("Enter a unique collection name above.", "Escribe un nombre único arriba.")); return;
              }
              setCollections(current => current.map(item => item.id === collection.id ? {...item, name} : item));
              setCollectionName(""); setMessage("");
            }}>{l("Rename collection", "Renombrar colección")}</button>
            <button type="button" className="ghost" onClick={() => {
              setRemovedCollection(collection); setCollections(current => current.filter(item => item.id !== collection.id));
              setSelectedCollection("");
            }}>{l("Remove collection", "Eliminar colección")}</button>
          </div>
          <label>{l("Find games", "Buscar juegos")} <input id="collection-search" type="search" value={query} onChange={(event) => {
            setQuery(event.target.value);
            setCollectionPage(0);
          }} /></label>
          <p role="status" data-testid="collection-result-count">
            {t("collectionPager.results", {
              count: collectionRows.length,
              start: collectionRows.length ? pageStart + 1 : 0,
              end: pageStart + visibleCollectionRows.length,
              total: collectionRows.length,
            })}
          </p>
          <div className="collection-members">
            {visibleCollectionRows.map((row) =>
              <label key={row.id} data-testid="collection-member-row">
                <input type="checkbox" checked={collectionMembership.has(row.id)} onChange={() => toggleGame(row.id)} />
                {row.available ? row.name : `${t("collectionPager.unavailable")}: ${row.name}`}
              </label>)}
          </div>
          {collectionPageCount > 1 && <nav className="button-row" aria-label={t("collectionPager.navigation")}>
            <button type="button" className="ghost compact" disabled={currentCollectionPage === 0}
              onClick={() => setCollectionPage(currentCollectionPage - 1)}>{t("collectionPager.previous")}</button>
            <span>{t("collectionPager.page", { current: currentCollectionPage + 1, total: collectionPageCount })}</span>
            <button type="button" className="ghost compact" disabled={currentCollectionPage + 1 === collectionPageCount}
              onClick={() => setCollectionPage(currentCollectionPage + 1)}>{t("collectionPager.next")}</button>
          </nav>}
        </>}
      </section>}
      {(!area || area === "journal") && <section className="settings-section">
        <h2>{l("Play journal", "Diario de juego")}</h2>
        <p>{l("The latest 1,000 journal events and 50 spin results are retained here. Export a backup to keep a longer record.", "Se conservan los últimos 1.000 eventos del diario y 50 resultados de giros. Exporta una copia para guardar un registro más amplio.")}</p>
        <label>{l("Search events", "Buscar eventos")} <input type="search" value={journalQuery} onChange={(event) => setJournalQuery(event.target.value)} /></label>
        <div className="button-row">
          <button type="button" onClick={() => exportEvents("whatshouldiplay-journal.json", journal)}>{l("Export journal", "Exportar diario")}</button>
          {journalQuery.trim() && <button type="button" className="ghost" disabled={!journalRows.length} onClick={() => exportEvents("whatshouldiplay-journal-matches.json", journalRows.map(row => row.event))}>
            {l("Export matching journal events", "Exportar eventos coincidentes")} ({numberLabel(journalRows.length)})
          </button>}
        </div>
        {removedEvent && <button type="button" onClick={() => {
          setJournal((current) => [removedEvent, ...current.filter(item => item.id !== removedEvent.id)].sort((a, b) => compareTimestampsNewestFirst(a.at,b.at)).slice(0,1000)); setRemovedEvent(null);
        }}>{l("Undo removed event", "Deshacer eliminación")}</button>}
        {journalRows.map(({ event, name, kindLabel }) => <div key={event.id} className="button-row">
          <span>{name} · {kindLabel} · {dateLabel(event.at)} {event.reason}</span>
          <button type="button" aria-label={l("Remove journal event", "Eliminar evento del diario")} onClick={() => {
            setRemovedEvent(event); setJournal((current) => current.filter((item) => item.id !== event.id));
          }}>{l("Remove", "Eliminar")}</button>
        </div>)}
      </section>}
    </div>
  );
};
