import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { CategoryFilters } from "../../components/CategoryFilters";
import { CATALOG_PAGE_SIZE, canLinkIdentity, defaultCatalogFilters, filterCatalog, type CatalogViewFilters } from "../../lib/catalog";
import { categoriesOf, evaluateCategories, genreDefinitions, playModeDefinitions, sanitizeCategorySelection, type CategorySelection } from "../../lib/categories";
import { canonicalIdentity, safeArtworkUrl, type SelectionAttributeMap, type SelectionAttributes } from "../../lib/selection";
import { sourceLabels, type GameStatusRecord, type PoolGame, type SourceToggleKey } from "../../lib/appConfig";
import { createManualRecord, type ManualGameRecord } from "../../lib/manualIdentity";
import type { Collection } from "../../lib/appSchemas";
import { MAX_BACKUP_BYTES, parseCsvRows } from "../../lib/portableSnapshot";
import type { WorkspacePersistence } from "../../hooks/useAppPersistence";
import "./catalog.css";

export interface CatalogPanelProps {
  catalog: readonly PoolGame[];
  manualRecords: ManualGameRecord[];
  setManualRecords: Dispatch<SetStateAction<ManualGameRecord[]>>;
  attributes: SelectionAttributeMap;
  setAttributes: Dispatch<SetStateAction<SelectionAttributeMap>>;
  collections: Collection[];
  setCollections: Dispatch<SetStateAction<Collection[]>>;
  playedRecords: GameStatusRecord[];
  setPlayedRecords: Dispatch<SetStateAction<GameStatusRecord[]>>;
  completedRecords: GameStatusRecord[];
  setCompletedRecords: Dispatch<SetStateAction<GameStatusRecord[]>>;
  playedGames?: string[];
  completedGames?: string[];
  onTransferFilters: (filters: CategorySelection) => void;
  persistence?: WorkspacePersistence;
}

const BROWSE_KEY = "pickagame.catalog-view.v1";
const initialFilters = (): CatalogViewFilters => {
  try {
    const value = JSON.parse(sessionStorage.getItem(BROWSE_KEY) ?? "{}");
    if (!value || typeof value !== "object") return defaultCatalogFilters;
    return { ...defaultCatalogFilters, ...value, query: typeof value.query === "string" ? value.query : "", ...sanitizeCategorySelection(value) };
  } catch { return defaultCatalogFilters; }
};
const displaySource = (source: string) => sourceLabels[source as SourceToggleKey] ?? source;
const nameKey = (name: string) => name.trim().toLowerCase();
const labelIdentity = (game: PoolGame) => `${game.name} · ${game.sources.map(displaySource).join(" + ")} · ${game.id}`;
const CatalogCover = ({ game, override, approved }: { game: PoolGame; override?: string; approved: Set<string> }) => {
  const source = safeArtworkUrl(override ?? game.artworkUrl);
  const [failed, setFailed] = useState<string | null>(null);
  return <div className="catalog-cover" aria-hidden="true">{source && approved.has(source) && source !== failed
    ? <img alt="" loading="lazy" referrerPolicy="no-referrer" src={source} onError={() => setFailed(source)} />
    : <span>{game.name.trim().slice(0, 1).toUpperCase() || "?"}</span>}</div>;
};

type UndoEntry =
  | { kind: "restore"; records: { record: ManualGameRecord; index: number }[] }
  | { kind: "rename"; id: string; from: string; to: string }
  | { kind: "remove-added"; ids: string[] };

const restoreRecords = (current: ManualGameRecord[], records: { record: ManualGameRecord; index: number }[]) => {
  const restored = [...current];
  for (const { record, index } of records) if (!restored.some((entry) => entry.id === record.id)) restored.splice(Math.min(index, restored.length), 0, record);
  return restored;
};

export const CatalogPanel = ({
  catalog, manualRecords, setManualRecords, attributes, setAttributes, collections, setCollections,
  playedRecords, setPlayedRecords, completedRecords, setCompletedRecords, playedGames, completedGames,
  onTransferFilters, persistence,
}: CatalogPanelProps) => {
  const { i18n } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const [filters, setFilters] = useState<CatalogViewFilters>(initialFilters);
  const [view, setView] = useState<"list" | "grid">("list");
  const [page, setPage] = useState(0);
  const [detailId, setDetailId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [collectionId, setCollectionId] = useState("");
  const [undo, setUndo] = useState<UndoEntry[]>([]);
  const [message, setMessage] = useState("");
  const [linkQuery, setLinkQuery] = useState("");
  const [linkTarget, setLinkTarget] = useState("");
  const [paste, setPaste] = useState("");
  const [importPreview, setImportPreview] = useState<string[] | null>(null);
  const [keepDuplicates, setKeepDuplicates] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const matches = useMemo(() => filterCatalog(catalog, filters, attributes, { playedRecords, completedRecords, playedGames, completedGames }),
    [catalog, filters, attributes, playedRecords, completedRecords, playedGames, completedGames]);
  const withoutCategories = useMemo(() => filterCatalog(catalog, { ...filters, genres: [], playModes: [] }, attributes, { playedRecords, completedRecords, playedGames, completedGames }),
    [catalog, filters, attributes, playedRecords, completedRecords, playedGames, completedGames]);
  const unknownCount = withoutCategories.filter((game) => {
    const result = evaluateCategories(game, filters, attributes[game.id]);
    return (!result.genreMatches && result.genreUnknown) || (!result.modeMatches && result.modeUnknown);
  }).length;
  const pages = Math.max(1, Math.ceil(matches.length / CATALOG_PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = matches.slice(currentPage * CATALOG_PAGE_SIZE, (currentPage + 1) * CATALOG_PAGE_SIZE);
  const detail = catalog.find((game) => game.id === detailId);
  const detailAttributes = detail ? attributes[detail.id] ?? {} : {};
  const [approved, setApproved] = useState(new Set<string>());
  const cover = safeArtworkUrl(detailAttributes.cover ?? detail?.artworkUrl);
  const manualById = new Map(manualRecords.map((record) => [record.id, record]));
  useEffect(() => { try { sessionStorage.setItem(BROWSE_KEY, JSON.stringify(filters)); } catch { /* local view still works */ } }, [filters]);
  useEffect(() => { if (detailId) drawerRef.current?.focus(); }, [detailId]);
  const changeFilters = (update: Partial<CatalogViewFilters>) => {
    setFilters((current) => ({ ...current, ...update })); setPage(0);
  };
  const updateAttribute = (id: string, update: Partial<SelectionAttributes>) => setAttributes((current) => ({
    ...current, [id]: { ...current[id], ...update, updatedAt: new Date().toISOString() },
  }));
  const applyManual = (next: ManualGameRecord[], action?: UndoEntry): boolean => {
    if (persistence && !persistence.beginTransaction(() => {
      setManualRecords(manualRecords); setUndo(undo);
      setPlayedRecords(playedRecords); setCompletedRecords(completedRecords);
      setMessage(l("Save failed. Original records restored.", "Error al guardar. Se restauraron los registros originales."));
    })) {
      setMessage(l("The workspace is busy or unsaved. Retry after saving.", "El espacio está ocupado o sin guardar. Reintenta después de guardar."));
      return false;
    }
    setManualRecords(next);
    const changedNames = new Map(next.map((record) => [record.id, record.name]));
    setPlayedRecords((current) => current.map((record) => changedNames.has(record.id) && changedNames.get(record.id) !== record.name ? { ...record, name: changedNames.get(record.id)! } : record));
    setCompletedRecords((current) => current.map((record) => changedNames.has(record.id) && changedNames.get(record.id) !== record.name ? { ...record, name: changedNames.get(record.id)! } : record));
    if (action) setUndo((current) => [action, ...current].slice(0, 10));
    return true;
  };
  const removeManual = (ids: string[]) => {
    const idSet = new Set(ids);
    const removed = manualRecords.flatMap((record, index) => idSet.has(record.id) ? [{ record, index }] : []);
    if (removed.length && applyManual(manualRecords.filter((record) => !idSet.has(record.id)), { kind: "restore", records: removed })) {
      setSelected((current) => current.filter((id) => !idSet.has(id)));
      setMessage(l(`Removed ${removed.length} manual titles. History and status are kept.`, `Se eliminaron ${removed.length} títulos manuales. Se conservan historial y estados.`));
      if (ids.includes(detailId)) setDetailId("");
      searchRef.current?.focus();
    }
  };
  const renameManual = (record: ManualGameRecord, input: string) => {
    const name = input.trim();
    if (name && name !== record.name) applyManual(manualRecords.map((entry) => entry.id === record.id ? { ...entry, name } : entry),
      { kind: "rename", id: record.id, from: record.name, to: name });
  };
  const undoLatest = () => {
    const action = undo[0];
    if (!action) return;
    const next = action.kind === "restore" ? restoreRecords(manualRecords, action.records) :
      action.kind === "remove-added" ? manualRecords.filter((entry) => !action.ids.includes(entry.id)) :
      manualRecords.map((entry) => entry.id === action.id && entry.name === action.to ? { ...entry, name: action.from } : entry);
    if (applyManual(next)) { setUndo((current) => current.slice(1)); setMessage(l("Last manual edit undone.", "Última edición manual deshecha.")); }
  };
  const selectedGames = catalog.filter((game) => selected.includes(game.id));
  const markStatus = (games: readonly PoolGame[], kind: "played" | "completed") => {
    const changes = games.map((game) => ({ id: canonicalIdentity(game.id, attributes), name: game.name }));
    if (kind === "completed") {
      setCompletedRecords((current) => [...new Map([...current, ...changes].map((item) => [item.id, item])).values()]);
      setPlayedRecords((current) => current.filter((item) => !changes.some((change) => change.id === item.id)));
    } else setPlayedRecords((current) => [...new Map([...current, ...changes].map((item) => [item.id, item])).values()]
      .filter((item) => !completedRecords.some((completed) => completed.id === item.id)));
  };
  const addToCollection = () => {
    const ids = selectedGames.map((game) => canonicalIdentity(game.id, attributes));
    if (collectionId && ids.length) setCollections((current) => current.map((item) => item.id === collectionId ? { ...item, gameIds: [...new Set([...item.gameIds, ...ids])] } : item));
  };
  const previewManual = (text: string, csv = false) => {
    try {
      let names = text.split(/\r?\n|,/).map((name) => name.trim()).filter(Boolean);
      if (csv) {
        const rows = parseCsvRows(text);
        const header = rows.shift()?.map((value) => value.replace(/^\uFEFF/, "").trim().toLowerCase()) ?? [];
        const nameIndex = header.indexOf("name");
        if (nameIndex < 0) throw new Error("header");
        names = rows.filter((row) => row.some((field) => field.trim())).map((row) => {
          if (row.length !== header.length || !row[nameIndex].trim()) throw new Error("row");
          return row[nameIndex].trim();
        });
      }
      if (!names.length || names.length > 10000 || names.some((name) => name.length > 500)) throw new Error("names");
      setImportPreview(names); setKeepDuplicates(false); setMessage("");
    } catch { setImportPreview(null); setMessage(l("Invalid import rows. Edit the text or use a CSV with a name column and no blank names.", "Filas no válidas. Edita el texto o usa un CSV con columna name sin nombres vacíos.")); }
  };
  const previewNames = importPreview ?? [];
  const seenPreview = new Set(manualRecords.map((record) => nameKey(record.name)));
  const uniquePreview = previewNames.filter((name) => { const key = nameKey(name); if (seenPreview.has(key)) return false; seenPreview.add(key); return true; });
  const applyPreview = () => {
    const records = (keepDuplicates ? previewNames : uniquePreview).map(createManualRecord);
    if (applyManual([...manualRecords, ...records], { kind: "remove-added", ids: records.map((record) => record.id) })) { setImportPreview(null); setPaste(""); }
  };
  return (
    <section className="panel catalog-panel" aria-labelledby="catalog-heading">
      <h2 id="catalog-heading">{l("Game library", "Biblioteca de juegos")}</h2>
      <label htmlFor="catalog-search">{l("Search titles", "Buscar títulos")}</label>
      <input id="catalog-search" ref={searchRef} type="search" value={filters.query} onChange={(event) => changeFilters({ query: event.target.value })} />
      <div className="catalog-controls">
        <label>{l("Collection / discovery", "Colección / descubrimiento")} <select value={filters.availability} onChange={(event) => changeFilters({ availability: event.target.value as CatalogViewFilters["availability"] })}>
          <option value="all">{l("All games", "Todos")}</option><option value="collection">{l("My collection", "Mi colección")}</option><option value="discover">{l("Discover", "Descubrir")}</option>
          <option value="owned">{l("Owned only", "Solo propios")}</option><option value="installed">{l("Installed only", "Solo instalados")}</option>
        </select></label>
        <label>{l("Source", "Fuente")} <select value={filters.source} onChange={(event) => changeFilters({ source: event.target.value })}>
          <option value="all">{l("All sources", "Todas las fuentes")}</option>{Object.entries(sourceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>{l("Status", "Estado")} <select value={filters.status} onChange={(event) => changeFilters({ status: event.target.value as CatalogViewFilters["status"] })}>
          <option value="all">{l("Any", "Cualquiera")}</option><option value="unplayed">{l("Unplayed", "No jugado")}</option><option value="played">{l("Played", "Jugado")}</option>
          <option value="completed">{l("Completed", "Completado")}</option><option value="favorite">{l("Favorites", "Favoritos")}</option>
        </select></label>
        <label>{l("Platform", "Plataforma")} <select value={filters.platform} onChange={(event) => changeFilters({ platform: event.target.value as CatalogViewFilters["platform"] })}>
          <option value="any">{l("Any", "Cualquiera")}</option><option value="windows">Windows</option><option value="mac">Mac</option><option value="linux">Linux</option>
        </select></label>
        <label>{l("Sort", "Orden")} <select value={filters.sort} onChange={(event) => changeFilters({ sort: event.target.value as CatalogViewFilters["sort"] })}>
          <option value="name">A–Z</option><option value="name-desc">Z–A</option>
        </select></label>
        <label className="category-option"><input type="checkbox" checked={filters.missingDetails} onChange={(event) => changeFilters({ missingDetails: event.target.checked })} />{l("Missing details", "Datos incompletos")}</label>
        <label className="category-option"><input type="checkbox" checked={filters.gamesOnly} onChange={(event) => changeFilters({ gamesOnly: event.target.checked })} />{l("Games only", "Solo juegos")}</label>
      </div>
      <CategoryFilters value={filters} onChange={changeFilters} unknownCount={unknownCount} idPrefix="catalog-categories" />
      <div className="button-row">
        <button type="button" onClick={() => onTransferFilters({ genres: filters.genres, playModes: filters.playModes, includeUnknownCategories: filters.includeUnknownCategories })}>{l("Use these filters for Tonight", "Usar estos filtros para esta noche")}</button>
        <button className="ghost" type="button" onClick={() => changeFilters(defaultCatalogFilters)}>{l("Clear browsing filters", "Borrar filtros de búsqueda")}</button>
        <button className="ghost" type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>{l("List", "Lista")}</button>
        <button className="ghost" type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}>{l("Grid", "Cuadrícula")}</button>
      </div>
      <p data-testid="catalog-result-count" role="status">{l(`${matches.length} of ${catalog.length} games`, `${matches.length} de ${catalog.length} juegos`)}</p>
      {selectedGames.length > 0 && <div className="button-row catalog-bulk">
        <span>{l(`${selectedGames.length} selected`, `${selectedGames.length} seleccionados`)}</span>
        <button type="button" onClick={() => markStatus(selectedGames, "played")}>{l("Mark played", "Marcar jugados")}</button>
        <button type="button" onClick={() => markStatus(selectedGames, "completed")}>{l("Mark completed", "Marcar completados")}</button>
        <label>{l("Collection", "Colección")} <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)}>
          <option value="">{l("Choose", "Elegir")}</option>{collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button type="button" disabled={!collectionId} onClick={addToCollection}>{l("Add selected to collection", "Añadir seleccionados a colección")}</button>
        {selectedGames.some((game) => manualById.has(game.id)) && <button type="button" onClick={() => {
          if (window.confirm(l("Remove selected manual titles? History and status are kept.", "¿Quitar títulos manuales seleccionados? Se conserva el historial y estado."))) removeManual(selected);
        }}>{l("Remove selected manual titles", "Eliminar títulos manuales seleccionados")}</button>}
        <button type="button" className="ghost" onClick={() => setSelected([])}>{l("Clear selection", "Borrar selección")}</button>
      </div>}
      {message && <p role="status">{message}</p>}
      {manualRecords.length > 0 && <button className="ghost" type="button" onClick={() => {
        if (window.confirm(l("Clear all manual titles? History, status and collection references are kept.", "¿Borrar todos los títulos manuales? Se conservan historial, estados y referencias de colecciones."))) removeManual(manualRecords.map((record) => record.id));
      }}>{l("Clear Manual", "Limpiar manual")}</button>}
      {undo.length > 0 && <button type="button" onClick={undoLatest}>{l("Undo last manual edit", "Deshacer última edición manual")}</button>}
      {!visible.length && <p>{l("No matching games. Clear filters or add titles.", "No hay juegos que coincidan. Borra filtros o añade títulos.")}</p>}
      <ul className={`catalog-results catalog-${view}`}>
        {visible.map((game) => {
          const attr = attributes[game.id] ?? {};
          const record = manualById.get(game.id);
          const categories = categoriesOf(game, attr);
          return <li className="catalog-row" key={game.id}>
            <label className="catalog-select"><input type="checkbox" aria-label={l(`Select ${game.name}`, `Seleccionar ${game.name}`)} checked={selected.includes(game.id)}
              onChange={() => setSelected((current) => current.includes(game.id) ? current.filter((id) => id !== game.id) : [...current, game.id])} /></label>
            <CatalogCover approved={approved} game={game} override={attr.cover} />
            <div className="catalog-game-info">
              <strong>{game.name}</strong>
              <span>{game.sources.map(displaySource).join(" + ")} · {game.id}</span>
              <span>{attr.owned === true ? l("Owned · confirmed", "Propio · confirmado") : attr.owned === false ? l("Not owned", "No propio") : game.observations.ownership.status === "observed" ? l("Owned · Steam import", "Propio · Steam") : l("Ownership unknown", "Propiedad desconocida")}
                {" · "}{attr.installed === true ? l("Installed · confirmed", "Instalado · confirmado") : attr.installed === false ? l("Not installed", "No instalado") : l("Installation unknown", "Instalación desconocida")}</span>
              <span>{genreDefinitions.filter((entry) => categories.genres.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label).join(", ")} {playModeDefinitions.filter((entry) => categories.playModes.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label).join(", ")}</span>
              {record && <form className="catalog-rename" onSubmit={(event) => { event.preventDefault(); renameManual(record, String(new FormData(event.currentTarget).get("name") ?? "")); }}>
                <input name="name" key={`${record.id}:${record.name}`} defaultValue={record.name} aria-label={l(`Rename ${record.name}`, `Renombrar ${record.name}`)} />
                <button type="submit" className="ghost compact">{l("Save name", "Guardar nombre")}</button>
              </form>}
            </div>
            <div className="catalog-actions">
              <button type="button" className="ghost compact" onClick={(event) => {
                detailTrigger.current = event.currentTarget; setDetailId(game.id); setLinkQuery(""); setLinkTarget("");
              }} aria-label={l(`Details for ${game.name}`, `Detalles de ${game.name}`)}>{l("Details", "Detalles")}</button>
              {record && <button type="button" className="ghost compact" onClick={() => removeManual([record.id])} aria-label={l(`Remove ${record.name}`, `Quitar ${record.name}`)}>{l("Remove", "Quitar")}</button>}
            </div>
          </li>;
        })}
      </ul>
      {pages > 1 && <div className="button-row" aria-label={l("Catalog pages", "Páginas del catálogo")}>
        <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{l("Previous", "Anterior")}</button>
        <span>{l(`Page ${currentPage + 1} of ${pages}`, `Página ${currentPage + 1} de ${pages}`)}</span>
        <button type="button" disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)}>{l("Next", "Siguiente")}</button>
      </div>}
      {detail && <aside className="catalog-detail" ref={drawerRef} tabIndex={-1} aria-label={l(`Details for ${detail.name}`, `Detalles de ${detail.name}`)}>
        <div className="button-row"><h3>{detail.name}</h3><button type="button" onClick={() => { setDetailId(""); detailTrigger.current?.focus(); }}>{l("Close details", "Cerrar detalles")}</button></div>
        <p>{labelIdentity(detail)}</p>
        {cover && <div>
          <p>{detailAttributes.cover ? l("Your artwork", "Tu portada") : l("Provider artwork", "Portada del proveedor")} · {l("Loading reveals your IP address to this site.", "Al cargar, este sitio recibe tu dirección IP.")}</p>
          <button type="button" onClick={() => setApproved(previous => {
            const next = new Set(previous);
            if (next.has(cover)) next.delete(cover); else next.add(cover);
            return next;
          })}>{approved.has(cover) ? l("Hide cover", "Ocultar portada") : l(`Load cover from ${new URL(cover).host}`, `Cargar portada de ${new URL(cover).host}`)}</button>
        </div>}
        <p>{detail.contentType ? l("Content type", "Tipo de contenido") + ": " + detail.contentType : l("Content type unknown", "Tipo de contenido desconocido")}</p>
        <div className="catalog-controls">
          <label>{l("Ownership", "Propiedad")} <select value={detailAttributes.owned === undefined ? "unknown" : String(detailAttributes.owned)}
            onChange={(event) => updateAttribute(detail.id, { owned: event.target.value === "unknown" ? undefined : event.target.value === "true" })}>
            <option value="unknown">{l("Use provider / unknown", "Usar proveedor / desconocido")}</option><option value="true">{l("I own this", "Lo poseo")}</option><option value="false">{l("I do not own this", "No lo poseo")}</option>
          </select></label>
          <label>{l("Installation", "Instalación")} <select value={detailAttributes.installed === undefined ? "unknown" : String(detailAttributes.installed)}
            onChange={(event) => updateAttribute(detail.id, { installed: event.target.value === "unknown" ? undefined : event.target.value === "true" })}>
            <option value="unknown">{l("Unknown", "Desconocida")}</option><option value="true">{l("Installed", "Instalado")}</option><option value="false">{l("Not installed", "No instalado")}</option>
          </select></label>
          <label className="category-option"><input type="checkbox" checked={detailAttributes.favorite === true} onChange={(event) => updateAttribute(detail.id, { favorite: event.target.checked })} />{l("Favorite", "Favorito")}</label>
          <label>{l("Session estimate in minutes", "Duración estimada de sesión en minutos")} <input type="number" min={1} value={detailAttributes.sessionMinutes ?? ""}
            onChange={(event) => updateAttribute(detail.id, { sessionMinutes: Number(event.target.value) > 0 ? Number(event.target.value) : undefined })} /></label>
          <label>{l("Maximum simultaneous players", "Máximo de jugadores simultáneos")} <input type="number" min={1} value={detailAttributes.players ?? ""}
            onChange={(event) => updateAttribute(detail.id, { players: Number(event.target.value) > 0 ? Math.floor(Number(event.target.value)) : undefined })} /></label>
          <label>{l("Your tags (comma-separated)", "Tus etiquetas (separadas por comas)")} <input defaultValue={detailAttributes.tags?.join(", ") ?? ""} key={`tags:${detail.id}:${detailAttributes.tags?.join(",")}`}
            onBlur={(event) => updateAttribute(detail.id, { tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 100) })} /></label>
          <label>{l("Your artwork URL", "URL de tu portada")} <input type="url" defaultValue={detailAttributes.cover ?? ""} key={`art:${detail.id}:${detailAttributes.cover}`} onBlur={(event) => {
            const value = event.target.value.trim();
            if (value && !safeArtworkUrl(value)) { setMessage(l("Use a public HTTPS artwork URL without a query or fragment.", "Usa una URL HTTPS pública sin consulta ni fragmento.")); return; }
            updateAttribute(detail.id, { cover: value || undefined });
          }} /></label>
        </div>
        <fieldset className="category-filter-group"><legend>{l("Your confirmed platforms", "Tus plataformas confirmadas")}</legend>
          {(["windows", "mac", "linux"] as const).map((platform) => <label key={platform} className="category-option">
            <input type="checkbox" checked={detailAttributes.platforms?.includes(platform) ?? false} onChange={() => updateAttribute(detail.id, {
              platforms: detailAttributes.platforms?.includes(platform) ? detailAttributes.platforms.filter((value) => value !== platform) : [...(detailAttributes.platforms ?? []), platform],
            })} />{platform}</label>)}
        </fieldset>
        <CategoryFilters editor value={detailAttributes} onChange={(next) => updateAttribute(detail.id, { genres: next.genres, playModes: next.playModes })} idPrefix="game-edit" />
        <div className="button-row"><button type="button" onClick={() => markStatus([detail], "played")}>{l("Mark played", "Marcar jugado")}</button>
          <button type="button" onClick={() => markStatus([detail], "completed")}>{l("Mark completed", "Marcar completado")}</button>
          <button className="ghost" type="button" onClick={() => {
            const id = canonicalIdentity(detail.id, attributes);
            setPlayedRecords((current) => current.filter((entry) => canonicalIdentity(entry.id, attributes) !== id));
            setCompletedRecords((current) => current.filter((entry) => canonicalIdentity(entry.id, attributes) !== id));
          }}>{l("Clear recorded status", "Borrar estado registrado")}</button>
          <button className="ghost" type="button" onClick={() => updateAttribute(detail.id, { owned: undefined, installed: undefined, genres: undefined, playModes: undefined, platforms: undefined, players: undefined, sessionMinutes: undefined, tags: undefined, cover: undefined })}>{l("Reset details to provider", "Restablecer datos del proveedor")}</button>
        </div>
        <details><summary>{l("Source observations and provenance", "Observaciones y procedencia")}</summary>
          {detail.sourceObservations.map((observation, index) => <div className="catalog-observation" key={`${observation.source}-${index}`}>
            <strong>{displaySource(observation.source)}</strong>
            <p>{observation.fetchedAt ? l("Fetched", "Obtenido") + ": " + observation.fetchedAt : l("Fetch date unknown", "Fecha desconocida")}</p>
            <p>{observation.price ? `${observation.price.amount} ${observation.price.currency}` : observation.priceUsd !== undefined ? `${observation.priceUsd} USD` : l("Price unknown", "Precio desconocido")}</p>
            <p>{observation.lengthEstimate ? `${observation.lengthEstimate.value} · ${observation.lengthEstimate.method} · ${observation.lengthEstimate.confidence}` : l("Length estimate unavailable", "Estimación de duración no disponible")}</p>
            {!!observation.features?.length && <p>{l("Provider features", "Funciones del proveedor")}: {observation.features.join(", ")}</p>}
          </div>)}
          {detailAttributes.updatedAt && <p>{l("User override last edited", "Última edición del usuario")}: {detailAttributes.updatedAt}</p>}
        </details>
        <details><summary>{l("Link a matching identity", "Vincular una identidad coincidente")}</summary>
          {detailAttributes.linkedTo ? <p>{l("Linked to", "Vinculado a")} {detailAttributes.linkedTo} <button type="button" onClick={() => updateAttribute(detail.id, { linkedTo: undefined })}>{l("Unlink", "Desvincular")}</button></p> : <>
            <p>{l("Link only after checking these are the same game and edition. Selection and status use the linked ID; original IDs remain.", "Vincula solo si has comprobado que es el mismo juego y edición. Selección y estados usan el ID vinculado; se conservan los IDs originales.")}</p>
            <label>{l("Find matching identity", "Buscar identidad coincidente")} <input type="search" value={linkQuery} onChange={(event) => setLinkQuery(event.target.value)} /></label>
            <label>{l("Identity to link", "Identidad a vincular")} <select value={linkTarget} onChange={(event) => setLinkTarget(event.target.value)}>
              <option value="">{l("Choose", "Elegir")}</option>{catalog.filter((game) => game.id !== detail.id && game.name.toLowerCase().includes(linkQuery.toLowerCase())).slice(0, 30).map((game) => <option key={game.id} value={game.id}>{labelIdentity(game)}</option>)}
            </select></label>
            <button type="button" disabled={!canLinkIdentity(catalog, attributes, detail.id, linkTarget)} onClick={() => {
              if (canLinkIdentity(catalog, attributes, detail.id, linkTarget) && window.confirm(l("Confirm these records refer to the same game edition?", "¿Confirmas que estos registros son la misma edición?"))) updateAttribute(detail.id, { linkedTo: linkTarget });
            }}>{l("Confirm identity link", "Confirmar vínculo")}</button>
          </>}
        </details>
      </aside>}
      <details><summary>{l("Batch manual import with preview", "Importación manual por lotes con vista previa")}</summary>
        <label>{l("Paste titles", "Pegar títulos")} <textarea value={paste} onChange={(event) => setPaste(event.target.value)} rows={4} /></label>
        <button type="button" onClick={() => previewManual(paste)}>{l("Preview paste", "Vista previa de texto")}</button>
        <label>{l("Choose name-column CSV", "Elegir CSV con columna name")} <input type="file" accept=".csv,text/csv" onChange={async (event) => {
          const file = event.target.files?.[0]; event.target.value = "";
          if (!file || file.size > MAX_BACKUP_BYTES) return;
          try { const text = await file.text(); setPaste(text); previewManual(text, true); }
          catch { setMessage(l("Unable to read the CSV.", "No se pudo leer el CSV.")); }
        }} /></label>
        {importPreview && <div>
          <p>{l(`${previewNames.length} titles, ${previewNames.length - uniquePreview.length} duplicate names`, `${previewNames.length} títulos, ${previewNames.length - uniquePreview.length} nombres duplicados`)}</p>
          <label className="category-option"><input type="checkbox" checked={keepDuplicates} onChange={(event) => setKeepDuplicates(event.target.checked)} />{l("Keep duplicate titles as separate entries", "Conservar títulos duplicados como entradas distintas")}</label>
          <button type="button" onClick={applyPreview}>{l("Add previewed titles", "Añadir títulos de la vista previa")}</button>
          <button type="button" className="ghost" onClick={() => setImportPreview(null)}>{l("Cancel preview", "Cancelar vista previa")}</button>
        </div>}
      </details>
    </section>
  );
};
