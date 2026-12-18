import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { CategoryFilters } from "../../components/CategoryFilters";
import { CATALOG_PAGE_SIZE, canLinkIdentity, catalogGameStatus, catalogStatusIndex, defaultCatalogFilters, filterCatalog, type CatalogViewFilters } from "../../lib/catalog";
import { categoriesOf, evaluateCategories, genreDefinitions, playModeDefinitions, sanitizeCategorySelection, type CategorySelection } from "../../lib/categories";
import { canonicalIdentity, safeArtworkUrl, type SelectionAttributeMap, type SelectionAttributes } from "../../lib/selection";
import { nextSnoozeCheck } from "../../lib/journal";
import { formatCount, formatCountLabel } from "../../lib/appUtils";
import { sourceLabels, type GameStatusRecord, type PoolGame, type SourceToggleKey } from "../../lib/appConfig";
import { createManualRecord, type ManualGameRecord } from "../../lib/manualIdentity";
import type { Collection, JournalEvent } from "../../lib/appSchemas";
import { MAX_BACKUP_BYTES } from "../../lib/portableSnapshot";
import { changeCatalogCollection, changeCatalogStatus, removeManualEntries, renameManualEntry, restoreCatalogUndo, sameCatalogEdit, type CatalogEditState, type CatalogUndo } from "../../lib/catalogEdits";
import { manualLibrarySignature, previewManualTitles, validManualTitle, type ManualImportIssue, type ManualImportPreview } from "../../lib/manualImportPreview";
import type { WorkspacePersistence } from "../../hooks/useAppPersistence";
import { SourceDetails, ObservationTime, contentTypeLabel } from "./SourceDetails";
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
  playedGames: string[];
  setPlayedGames: Dispatch<SetStateAction<string[]>>;
  completedGames: string[];
  setCompletedGames: Dispatch<SetStateAction<string[]>>;
  journal: JournalEvent[];
  setJournal: Dispatch<SetStateAction<JournalEvent[]>>;
  undo: CatalogUndo | null;
  setUndo: Dispatch<SetStateAction<CatalogUndo | null>>;
  onTransferFilters: (filters: CategorySelection) => void;
  persistence?: WorkspacePersistence;
  onFavorite?: (game: GameStatusRecord, favorite: boolean) => void;
}

const BROWSE_KEY = "pickagame.catalog-view.v1";
const initialFilters = (): CatalogViewFilters => {
  try {
    const value = JSON.parse(sessionStorage.getItem(BROWSE_KEY) ?? "{}");
    if (!value || typeof value !== "object") return defaultCatalogFilters;
    return { ...defaultCatalogFilters, ...value, query: typeof value.query === "string" ? value.query : "", ...sanitizeCategorySelection(value) };
  } catch { return defaultCatalogFilters; }
};
const nameKey = (name: string) => name.trim().toLowerCase();
// Match the Library filter's merge of the original record and its linked target.
const browsingAttributes = (attributes: SelectionAttributeMap, id: string) =>
  ({ ...attributes[id], ...attributes[canonicalIdentity(id, attributes)] });
const CatalogCover = ({ game, override, approved }: { game: PoolGame; override?: string; approved: Set<string> }) => {
  const source = safeArtworkUrl(override ?? game.artworkUrl);
  const [failed, setFailed] = useState<string | null>(null);
  return <div className="catalog-cover" aria-hidden="true">{source && approved.has(source) && source !== failed
    ? <img alt="" loading="lazy" referrerPolicy="no-referrer" src={source} onError={() => setFailed(source)} />
    : <span>{game.name.trim().slice(0, 1).toUpperCase() || "?"}</span>}</div>;
};

export const CatalogPanel = ({
  catalog, manualRecords, setManualRecords, attributes, setAttributes, collections, setCollections,
  playedRecords, setPlayedRecords, completedRecords, setCompletedRecords, playedGames, setPlayedGames, completedGames, setCompletedGames, journal, setJournal, undo, setUndo,
  onTransferFilters, persistence, onFavorite,
}: CatalogPanelProps) => {
  const { i18n } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const number = (value: number) => formatCount(value, i18n.resolvedLanguage);
  const countLabel = (value: number, enOne: string, enMany: string, esOne: string, esMany: string) =>
    formatCountLabel(value, i18n.resolvedLanguage, enOne, enMany, esOne, esMany);
  const displaySource = (source: string) => source === "steamImport"
    ? l("Steam Library", "Biblioteca de Steam") : sourceLabels[source as SourceToggleKey] ?? source;
  const labelIdentity = (game: PoolGame) => `${game.name} · ${game.sources.map(displaySource).join(" + ")} · ${game.id}`;
  const [filters, setFilters] = useState<CatalogViewFilters>(initialFilters);
  const [view, setView] = useState<"list" | "grid">(() => { try { return sessionStorage.getItem(BROWSE_KEY + ".layout") === "grid" ? "grid" : "list"; } catch { return "list"; } });
  const [page, setPage] = useState(0);
  const [detailId, setDetailId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [collectionId, setCollectionId] = useState("");
  const [message, setMessage] = useState<{en:string; es:string} | null>(null);
  const say = (en:string, es:string) => setMessage({en,es});
  const [linkQuery, setLinkQuery] = useState("");
  const [linkTarget, setLinkTarget] = useState("");
  const [paste, setPaste] = useState("");
  const [importPreview, setImportPreview] = useState<ManualImportPreview | null>(null);
  const [keepDuplicates, setKeepDuplicates] = useState(false);
  const [inputFormat, setInputFormat] = useState<"paste" | "csv">("paste");
  const searchRef = useRef<HTMLInputElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const [statusNow, setStatusNow] = useState(Date.now);
  useEffect(() => { setStatusNow(Date.now()); }, [attributes]);
  useEffect(() => {
    const delay = nextSnoozeCheck(Object.values(attributes), Date.now());
    if (delay === undefined) return;
    const sync = () => setStatusNow(Date.now());
    const timer = window.setTimeout(sync, delay);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [attributes, statusNow]);
  const catalogStatus = useMemo(() => ({playedRecords, completedRecords, playedGames, completedGames, collections, now: statusNow}),
    [playedRecords, completedRecords, playedGames, completedGames, collections, statusNow]);
  const statusIndex = useMemo(() => catalogStatusIndex(attributes, catalogStatus), [attributes, catalogStatus]);
  const matches = useMemo(() => filterCatalog(catalog, filters, attributes, catalogStatus, statusIndex), [catalog, filters, attributes, catalogStatus, statusIndex]);
  const withoutCategories = useMemo(() => filterCatalog(catalog, { ...filters, genres: [], playModes: [] }, attributes, catalogStatus, statusIndex),
    [catalog, filters, attributes, catalogStatus, statusIndex]);
  const unknownCount = useMemo(() => withoutCategories.filter((game) => {
    const result = evaluateCategories(game, filters, browsingAttributes(attributes, game.id));
    return (!result.genreMatches && result.genreUnknown) || (!result.modeMatches && result.modeUnknown);
  }).length, [withoutCategories, filters, attributes]);
  const pages = Math.max(1, Math.ceil(matches.length / CATALOG_PAGE_SIZE));
  const extraFilterCount = Number(filters.source !== "all") + Number(filters.status !== "all") + Number(filters.platform !== "any") + Number(Boolean(filters.shelfId)) + Number(filters.gamesOnly) + Number(filters.sort !== "name");
  const currentPage = Math.min(page, pages - 1);
  const visible = matches.slice(currentPage * CATALOG_PAGE_SIZE, (currentPage + 1) * CATALOG_PAGE_SIZE);
  const detail = catalog.find((game) => game.id === detailId);
  const detailAttributes = detail ? attributes[detail.id] ?? {} : {};
  const [approved, setApproved] = useState(new Set<string>());
  const cover = safeArtworkUrl(detailAttributes.cover ?? detail?.artworkUrl);
  const manualById = new Map(manualRecords.map((record) => [record.id, record]));
  useEffect(() => { try { sessionStorage.setItem(BROWSE_KEY, JSON.stringify(filters)); } catch { /* local view still works */ } }, [filters]);
  useEffect(() => { try { sessionStorage.setItem(BROWSE_KEY + ".layout", view); } catch { /* local view still works */ } }, [view]);
  useEffect(() => { if (detailId && drawerRef.current && !drawerRef.current.open) drawerRef.current.showModal(); }, [detailId]);
  const closeDetails = () => { drawerRef.current?.close(); setDetailId(""); if (detailTrigger.current?.isConnected) detailTrigger.current.focus(); else searchRef.current?.focus(); };
  const changeFilters = (update: Partial<CatalogViewFilters>) => {
    setFilters((current) => ({ ...current, ...update })); setPage(0);
  };
  const updateAttribute = (id: string, update: Partial<SelectionAttributes>) => setAttributes(current => {
    const before = current[id] ?? {};
    const next = { ...before, ...update };
    if (JSON.stringify(before) === JSON.stringify(next)) return current;
    return { ...current, [id]: { ...next, updatedAt: new Date().toISOString() } };
  });
  const editState: CatalogEditState = { manualRecords, attributes, collections, playedRecords, completedRecords, playedGames, completedGames, journal };
  const install = (before: CatalogEditState, next: CatalogEditState) => {
    const changed = (a: unknown, b: unknown) => a !== b && JSON.stringify(a) !== JSON.stringify(b);
    if (changed(before.manualRecords, next.manualRecords)) setManualRecords(next.manualRecords);
    if (changed(before.attributes, next.attributes)) setAttributes(next.attributes);
    if (changed(before.collections, next.collections)) setCollections(next.collections);
    if (changed(before.playedRecords, next.playedRecords)) setPlayedRecords(next.playedRecords);
    if (changed(before.completedRecords, next.completedRecords)) setCompletedRecords(next.completedRecords);
    if (changed(before.playedGames, next.playedGames)) setPlayedGames(next.playedGames);
    if (changed(before.completedGames, next.completedGames)) setCompletedGames(next.completedGames);
    if (changed(before.journal, next.journal)) setJournal(next.journal);
  };
  const applyEdit = (next: CatalogEditState, manual: boolean, rollbackUi?: () => void, restoring = false): boolean => {
    if (sameCatalogEdit(editState, next)) return false;
    if (persistence && !persistence.beginTransaction(() => {
      install(next, editState);
      setUndo(undo);
      rollbackUi?.();
      say("Save failed. Original records restored.", "Error al guardar. Se restauraron los registros originales.");
    })) {
      say("The workspace is busy or unsaved. Retry after saving.", "El espacio está ocupado o sin guardar. Reintenta después de guardar.");
      return false;
    }
    install(editState, next);
    setUndo(restoring ? null : {before:editState, after:next, manual});
    return true;
  };
  const focusAfterRemoval = (idSet: Set<string>) => {
    const firstRemoved = visible.findIndex(game => idSet.has(game.id));
    const remaining = firstRemoved < 0 ? undefined : visible.slice(firstRemoved + 1).find(game => !idSet.has(game.id)) ??
      visible.slice(0, firstRemoved).reverse().find(game => !idSet.has(game.id));
    requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-catalog-game-id]")].find(item => item.dataset.catalogGameId === remaining?.id);
      (row?.querySelector<HTMLButtonElement>(".catalog-details-button") ?? searchRef.current)?.focus();
    });
  };
  const removeManual = (ids: string[]) => {
    const next = removeManualEntries(editState, ids, catalog);
    const requested = new Set(ids);
    const idSet = new Set(manualRecords.filter(record => requested.has(record.id)).map(record => record.id));
    if (idSet.size && applyEdit(next, true, () => {
      setSelected(selected);
      if (idSet.has(detailId)) setDetailId(detailId);
    })) {
      setSelected(current => current.filter(id => !idSet.has(id)));
      const removedNames = new Set(manualRecords.filter(record => idSet.has(record.id)).map(record => nameKey(record.name)));
      const legacyRetained = [...next.playedGames, ...next.completedGames].some(name => removedNames.has(nameKey(name)));
      const count = idSet.size;
      const removed = `Removed ${formatCountLabel(count, "en", "manual title", "manual titles", "título manual", "títulos manuales")}.`;
      const eliminado = `${count === 1 ? "Se eliminó" : "Se eliminaron"} ${formatCountLabel(count, "es", "manual title", "manual titles", "título manual", "títulos manuales")}.`;
      say(`${removed} Status, details and collection memberships can be restored with Undo; history stays.${legacyRetained ? " Legacy title-wide exclusions remain in Settings." : ""}`,
        `${eliminado} Sus estados, datos y pertenencias se pueden restaurar al deshacer; se conserva el historial.${legacyRetained ? " Las exclusiones antiguas por título se conservan en Ajustes." : ""}`);
      if (idSet.has(detailId)) { drawerRef.current?.close(); setDetailId(""); }
      focusAfterRemoval(idSet);
    }
  };
  const renameManual = (record: ManualGameRecord, input: string) => {
    const name = input.trim();
    if (!validManualTitle(name)) {
      say("Enter a valid nonempty game title.", "Introduce un título de juego válido y no vacío.");
      return;
    }
    if (applyEdit(renameManualEntry(editState, record.id, name, catalog), true))
      say("Name saved.", "Nombre guardado.");
  };
  const undoLatest = () => {
    if (!undo) return;
    const next = restoreCatalogUndo(editState, undo);
    if (!next) {
      say("Library has changed since this edit. Undo is unavailable to protect newer edits.", "La biblioteca cambió desde esta edición. Deshacer no está disponible para proteger cambios recientes.");
      return;
    }
    if (applyEdit(next, undo.manual, undefined, true)) {
      say("Last library edit undone.", "Última edición de biblioteca deshecha.");
      searchRef.current?.focus();
    }
  };
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const selectedGames = catalog.filter(game => selectedIds.has(game.id));
  const duplicateTitles = useMemo(() => {
    const titles = new Map<string, string[]>();
    for (const game of catalog) {
      const key = nameKey(game.name);
      const ids = titles.get(key);
      if (ids) ids.push(game.id);
      else titles.set(key, [game.id]);
    }
    return titles;
  }, [catalog]);
  const markStatus = (games: readonly PoolGame[], kind: "played" | "completed" | "clear") => {
    const {next, legacyRetained} = changeCatalogStatus(editState, games, catalog, kind, new Date().toISOString());
    const changed = applyEdit(next, false);
    if (legacyRetained && (changed || sameCatalogEdit(editState, next))) {
      say("Legacy title-wide status still applies to ambiguous titles. Review exclusions in Settings.", "El estado antiguo por título sigue aplicándose a los títulos ambiguos. Revisa las exclusiones en Ajustes.");
    } else if (changed) say("Status updated.", "Estado actualizado.");
  };
  const changeCollection = (remove: boolean, games: readonly PoolGame[] = selectedGames) => {
    if (!collections.some(collection => collection.id === collectionId) || !games.length) return;
    if (applyEdit(changeCatalogCollection(editState, collectionId, games.map(game => game.id), remove), false))
      say("Collection updated.", "Colección actualizada.");
  };
  const changeLink = (id: string, linkedTo?: string) => {
    const next = {...attributes,[id]:{...attributes[id],linkedTo,updatedAt:new Date().toISOString()}};
    if (applyEdit({...editState,attributes:next},false)) say("Identity link updated.", "Vínculo de identidad actualizado.");
  };
  const describeIssue = ({kind,row}: ManualImportIssue) => {
    switch (kind) {
      case "too-large": return l("Input exceeds 10 MB.", "La entrada supera 10 MB.");
      case "malformed-csv": return l("CSV quotes are malformed. Correct the quoted fields.", "Las comillas CSV son incorrectas. Corrige las comillas.");
      case "missing-column": return l("CSV needs a name column.", "El CSV necesita una columna name.");
      case "invalid-row": return l(`CSV row ${row === undefined ? "" : number(row)}: missing name or incorrect number of fields.`, `Fila CSV ${row === undefined ? "" : number(row)}: falta el nombre o hay campos incorrectos.`);
      case "invalid-name": return l(`Row ${row === undefined ? "" : number(row)}: invalid game title.`, `Fila ${row === undefined ? "" : number(row)}: título de juego no válido.`);
      case "too-many": return l("Too many titles (maximum 10,000 per preview).", "Demasiados títulos (máximo 10.000 por vista previa).");
      case "no-titles": return l("Enter at least one game title.", "Introduce al menos un título de juego.");
    }
  };
  const previewManual = (text: string, csv = false) => {
    const preview = previewManualTitles(text, csv, manualRecords);
    setImportPreview(preview); setKeepDuplicates(false); setMessage(null);
    if (preview.issues.length) pasteRef.current?.focus();
  };
  const previewNames = importPreview?.names ?? [];
  const seenPreview = new Set(manualRecords.map(record => nameKey(record.name)));
  const uniquePreview = previewNames.filter(name => { const key = nameKey(name); if (seenPreview.has(key)) return false; seenPreview.add(key); return true; });
  const applyPreview = () => {
    if (!importPreview || importPreview.issues.length) return;
    if (importPreview.library !== manualLibrarySignature(manualRecords)) {
      previewManual(paste, inputFormat === "csv");
      say("Library changed. Review the refreshed preview before adding.", "La biblioteca cambió. Revisa la vista previa actualizada antes de añadir.");
      return;
    }
    const records = (keepDuplicates ? previewNames : uniquePreview).map(createManualRecord);
    if (records.length && applyEdit({...editState,manualRecords:[...manualRecords,...records]},true,() => {
      setImportPreview(importPreview); setPaste(paste); setKeepDuplicates(keepDuplicates);
      pasteRef.current?.focus();
    })) {
      setImportPreview(null); setPaste("");
      say("Manual titles added.", "Títulos manuales añadidos.");
    }
  };
  return (
    <section className="panel catalog-panel" aria-labelledby="catalog-heading">
      <header className="catalog-heading">
        <h2 id="catalog-heading">{l("Game library", "Biblioteca de juegos")}</h2>
        <span data-testid="catalog-result-count" role="status">{number(matches.length)} {l("of", "de")} {countLabel(catalog.length, "game", "games", "juego", "juegos")}</span>
      </header>
      <div className="catalog-toolbar">
        <label htmlFor="catalog-search" className="sr-only">{l("Search titles or tags", "Buscar títulos o etiquetas")}</label>
        <input id="catalog-search" ref={searchRef} type="search" placeholder={l("Search titles or tags", "Buscar títulos o etiquetas")} value={filters.query} onChange={(event) => changeFilters({ query: event.target.value })} />
        <div className="catalog-view-switch">
          <button className="ghost" type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>{l("List", "Lista")}</button>
          <button className="ghost" type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}>{l("Grid", "Cuadrícula")}</button>
        </div>
      </div>
      <div className="catalog-quick-filters">
        <label>
          <span className="sr-only">{l("Collection / discovery", "Colección / descubrimiento")}</span>
          <select value={filters.availability} onChange={(event) => changeFilters({ availability: event.target.value as CatalogViewFilters["availability"] })}>
            <option value="all">{l("All games", "Todos los juegos")}</option>
            <option value="collection">{l("My collection", "Mi colección")}</option>
            <option value="discover">{l("Discover", "Descubrir")}</option>
            <option value="owned">{l("Owned only", "Solo propios")}</option>
            <option value="installed">{l("Installed only", "Solo instalados")}</option>
          </select>
        </label>
        <button className="ghost" type="button" aria-pressed={filters.missingDetails} onClick={() => changeFilters({ missingDetails: !filters.missingDetails })}>
          {l("Needs details", "Faltan datos")}
        </button>
        <details className="catalog-more-filters">
          <summary>{l("Filters", "Filtros")}{extraFilterCount > 0 ? ` · ${number(extraFilterCount)}` : ""}</summary>
          <div className="catalog-controls">
            <label>{l("Source", "Fuente")} <select value={filters.source} onChange={(event) => changeFilters({ source: event.target.value })}>
              <option value="all">{l("All sources", "Todas las fuentes")}</option>{Object.keys(sourceLabels).map(id => <option key={id} value={id}>{displaySource(id)}</option>)}
            </select></label>
            <label>{l("Status", "Estado")} <select value={filters.status} onChange={(event) => changeFilters({ status: event.target.value as CatalogViewFilters["status"] })}>
              <option value="all">{l("Any", "Cualquiera")}</option><option value="unplayed">{l("Unplayed", "No jugado")}</option>
              <option value="playing">{l("Playing", "Jugando")}</option><option value="resting">{l("Resting", "En pausa")}</option>
              <option value="played">{l("Played", "Jugado")}</option><option value="completed">{l("Completed", "Completado")}</option><option value="favorite">{l("Favorites", "Favoritos")}</option>
            </select></label>
            <label>{l("Platform", "Plataforma")} <select value={filters.platform} onChange={(event) => changeFilters({ platform: event.target.value as CatalogViewFilters["platform"] })}>
              <option value="any">{l("Any", "Cualquiera")}</option><option value="windows">Windows</option><option value="mac">Mac</option><option value="linux">Linux</option>
            </select></label>
            <label>{l("Saved shelf", "Colección guardada")} <select value={filters.shelfId ?? ""} onChange={(event) => changeFilters({ shelfId: event.target.value || undefined })}>
              <option value="">{l("Any", "Cualquiera")}</option>{filters.shelfId && !collections.some((item) => item.id === filters.shelfId) && <option value={filters.shelfId}>{l("Unavailable shelf", "Colección no disponible")}</option>}{collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label>{l("Sort", "Orden")} <select value={filters.sort} onChange={(event) => changeFilters({ sort: event.target.value as CatalogViewFilters["sort"] })}>
              <option value="name">A–Z</option><option value="name-desc">Z–A</option>
            </select></label>
            <label className="category-option"><input type="checkbox" checked={filters.gamesOnly} onChange={(event) => changeFilters({ gamesOnly: event.target.checked })} />{l("Games only", "Solo juegos")}</label>
          </div>
          <div className="button-row"><button className="ghost" type="button" onClick={() => changeFilters({ ...defaultCatalogFilters, shelfId: undefined })}>{l("Clear browsing filters", "Borrar filtros de búsqueda")}</button>
            {!(filters.genres?.length || filters.playModes?.length || filters.includeUnknownCategories) && <button className="ghost" type="button" onClick={() => onTransferFilters({ genres: [], playModes: [], includeUnknownCategories: false })}>{l("Use these filters for Tonight", "Usar estos filtros para esta noche")}</button>}
          </div>
        </details>
      </div>
      <CategoryFilters value={filters} onChange={changeFilters} unknownCount={unknownCount} idPrefix="catalog-categories" />
      {(filters.genres?.length || filters.playModes?.length || filters.includeUnknownCategories) ? <div className="catalog-transfer">
        <button className="ghost" type="button" onClick={() => onTransferFilters({ genres: filters.genres, playModes: filters.playModes, includeUnknownCategories: filters.includeUnknownCategories })}>{l("Use these filters for Tonight", "Usar estos filtros para esta noche")}</button>
      </div> : null}
      {selectedGames.length > 0 && <div className="button-row catalog-bulk">
        <span>{countLabel(selectedGames.length, "selected", "selected", "seleccionado", "seleccionados")}</span>
        <button type="button" onClick={() => markStatus(selectedGames, "played")}>{l("Mark played", "Marcar jugados")}</button>
        <button type="button" onClick={() => markStatus(selectedGames, "completed")}>{l("Mark completed", "Marcar completados")}</button>
        <button type="button" className="ghost" onClick={() => markStatus(selectedGames, "clear")}>{l("Clear recorded status", "Borrar estado registrado")}</button>
        <button type="button" className="ghost" onClick={() => setSelected(matches.map(game => game.id))}>{l("Select all matches", "Seleccionar coincidencias")}</button>
        <label>{l("Collection", "Colección")} <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)}>
          <option value="">{l("Choose", "Elegir")}</option>{collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button type="button" disabled={!collectionId} onClick={() => changeCollection(false)}>{l("Add selected to collection", "Añadir seleccionados a colección")}</button>
        <button type="button" disabled={!collectionId} onClick={() => changeCollection(true)}>{l("Remove selected from collection", "Quitar seleccionados de colección")}</button>
        {selectedGames.some((game) => manualById.has(game.id)) && <button type="button" onClick={() => {
          if (window.confirm(l("Remove selected manual titles and their status, details and collection memberships? History stays.", "¿Eliminar los títulos manuales seleccionados, estados, datos y pertenencias? Se conserva el historial."))) removeManual(selected);
        }}>{l("Remove selected manual titles", "Eliminar títulos manuales seleccionados")}</button>}
        <button type="button" className="ghost" onClick={() => setSelected([])}>{l("Clear selection", "Borrar selección")}</button>
      </div>}
      {message && !detail && <p role="status">{l(message.en,message.es)}</p>}
      {undo && <button type="button" onClick={undoLatest}>{undo.manual ? l("Undo last manual edit", "Deshacer última edición manual") : l("Undo last library edit", "Deshacer última edición de biblioteca")}</button>}
      {!visible.length && <div><p>{l("No matching games. Clear filters or add titles.", "No hay juegos que coincidan. Borra filtros o añade títulos.")}</p><button className="ghost" type="button" onClick={() => changeFilters({ ...defaultCatalogFilters, shelfId: undefined })}>{l("Clear browsing filters", "Borrar filtros de búsqueda")}</button></div>}
      {visible.length > 0 && view === "list" && <div className="catalog-table-head" aria-hidden="true">
        <span></span><span></span><span>{l("Game", "Juego")}</span><span>{l("Availability evidence", "Disponibilidad")}</span><span>{l("Status", "Estado")}</span><span>{l("Session", "Sesión")}</span><span></span>
      </div>}
      <ul className={`catalog-results catalog-${view}`}>
        {visible.map((game) => {
          const attr = browsingAttributes(attributes, game.id);
          const canonical = canonicalIdentity(game.id, attributes);
          const categories = categoriesOf(game, attr);
          const duplicates = duplicateTitles.get(nameKey(game.name)) ?? [];
          const {stage,favorite} = catalogGameStatus(game, canonical, statusIndex, statusNow);
          const statusLabels = {
            completed: l("Completed", "Completado"), resting: l("Resting", "En pausa"), playing: l("Playing", "Jugando"),
            played: l("Played", "Jugado"), saved: l("Saved", "Guardado"), abandoned: l("Not tonight", "Esta noche no"), unplayed: l("Unplayed", "No jugado"),
          };
          const genreLabels = genreDefinitions.filter((entry) => categories.genres.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label);
          const modeLabels = playModeDefinitions.filter((entry) => categories.playModes.includes(entry.id)).map((entry) => spanish ? entry.es : entry.label);
          const sourceLabel = game.sources.map(displaySource).join(" + ");
          const disambiguation = duplicates.length > 1 ? game.appId ? ` · ${l("App ID", "ID de aplicación")} ${game.appId}` : ` · ${number(duplicates.indexOf(game.id) + 1)}/${number(duplicates.length)}` : "";
          const ownership = attr.owned === true ? l("Owned · confirmed", "Propio · confirmado") : attr.owned === false ? l("Not owned", "No propio") :
            game.observations.ownership.status === "observed" ? l("Owned · Steam import", "Propio · Steam") : l("Ownership unknown", "Propiedad desconocida");
          const installation = attr.installed === true ? l("Installed · confirmed", "Instalado · confirmado") :
            attr.installed === false ? l("Not installed", "No instalado") : l("Installation unknown", "Instalación desconocida");
          return <li className="catalog-row" key={game.id} data-catalog-game-id={game.id}>
            <label className="catalog-select"><input type="checkbox" aria-label={l(`Select ${game.name}${disambiguation}`, `Seleccionar ${game.name}${disambiguation}`)} checked={selectedIds.has(game.id)}
              onChange={() => setSelected((current) => current.includes(game.id) ? current.filter((id) => id !== game.id) : [...current, game.id])} /></label>
            <CatalogCover approved={approved} game={game} override={attr.cover} />
            <div className="catalog-game-info">
              <strong>{game.name}</strong>
              <span className="catalog-source">{sourceLabel}{disambiguation}</span>
              {(genreLabels.length > 0 || modeLabels.length > 0) && <span className="catalog-category-text">{[...genreLabels, ...modeLabels].join(" · ")}</span>}
            </div>
            <div className="catalog-evidence">
              <div className="catalog-availability"><span>{ownership}</span><small>{installation}</small></div>
              <div className="catalog-status"><span data-status={stage}>{statusLabels[stage]}{favorite ? " ★" : ""}</span></div>
              <div className="catalog-session">{attr.sessionMinutes ? <>{number(attr.sessionMinutes)} min <small>{l("Your estimate", "Tu estimación")}</small></> : <>{l("Unknown", "Desconocida")}</>}</div>
            </div>
            <div className="catalog-actions">
              <button type="button" className="ghost catalog-details-button" onClick={(event) => {
                detailTrigger.current = event.currentTarget; setDetailId(game.id); setLinkQuery(""); setLinkTarget("");
              }} aria-label={l(`Details for ${game.name}${disambiguation}`, `Detalles de ${game.name}${disambiguation}`)} title={l("Details", "Detalles")}>…</button>
            </div>
          </li>;
        })}
      </ul>
      {pages > 1 && <div className="button-row" aria-label={l("Catalog pages", "Páginas del catálogo")}>
        <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{l("Previous", "Anterior")}</button>
        <span>{l(`Page ${number(currentPage + 1)} of ${number(pages)}`, `Página ${number(currentPage + 1)} de ${number(pages)}`)}</span>
        <button type="button" disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)}>{l("Next", "Siguiente")}</button>
      </div>}
      {detail && <dialog className="catalog-detail" ref={drawerRef} onCancel={(event) => { event.preventDefault(); closeDetails(); }} aria-label={l(`Details for ${detail.name}`, `Detalles de ${detail.name}`)}>
        <header className="catalog-detail-header"><h3>{detail.name}</h3><button type="button" className="ghost" onClick={closeDetails}>{l("Close details", "Cerrar detalles")}</button></header>
        {message && <p role="status">{l(message.en,message.es)}</p>}
        <p className="catalog-detail-identity">{detail.sources.map(displaySource).join(" + ")} · {detail.id}</p>
        {manualById.has(detail.id) && <form className="catalog-rename" onSubmit={(event) => { event.preventDefault(); renameManual(manualById.get(detail.id)!, String(new FormData(event.currentTarget).get("name") ?? "")); }}>
          <label>{l("Title", "Título")}<input name="name" key={`${detail.id}:${detail.name}`} defaultValue={detail.name} aria-label={l(`Rename ${detail.name}`, `Renombrar ${detail.name}`)} /></label>
          <button type="submit" className="ghost">{l("Save name", "Guardar nombre")}</button>
        </form>}
        {cover && <div>
          <p>{detailAttributes.cover ? l("Your artwork", "Tu portada") : l("Provider artwork", "Portada del proveedor")} · {l("Loading reveals your IP address to this site.", "Al cargar, este sitio recibe tu dirección IP.")}</p>
          <button type="button" onClick={() => setApproved(previous => {
            const next = new Set(previous);
            if (next.has(cover)) next.delete(cover); else next.add(cover);
            return next;
          })}>{approved.has(cover) ? l("Hide cover", "Ocultar portada") : l(`Load cover from ${new URL(cover).host}`, `Cargar portada de ${new URL(cover).host}`)}</button>
        </div>}
        <p>{l("Content type", "Tipo de contenido")} · {contentTypeLabel(detail.contentType, !!spanish)}</p>
        <div className="catalog-controls">
          <label>{l("Ownership", "Propiedad")} <select value={detailAttributes.owned === undefined ? "unknown" : String(detailAttributes.owned)}
            onChange={(event) => updateAttribute(detail.id, { owned: event.target.value === "unknown" ? undefined : event.target.value === "true" })}>
            <option value="unknown">{l("Use provider / unknown", "Usar proveedor / desconocido")}</option><option value="true">{l("I own this", "Lo poseo")}</option><option value="false">{l("I do not own this", "No lo poseo")}</option>
          </select></label>
          <label>{l("Installation", "Instalación")} <select value={detailAttributes.installed === undefined ? "unknown" : String(detailAttributes.installed)}
            onChange={(event) => updateAttribute(detail.id, { installed: event.target.value === "unknown" ? undefined : event.target.value === "true" })}>
            <option value="unknown">{l("Unknown", "Desconocida")}</option><option value="true">{l("Installed", "Instalado")}</option><option value="false">{l("Not installed", "No instalado")}</option>
          </select></label>
          <label className="category-option"><input type="checkbox" checked={statusIndex.canonicalAttributes[canonicalIdentity(detail.id, attributes)]?.favorite === true} onChange={(event) => onFavorite ? onFavorite({ id: detail.id, name: detail.name }, event.target.checked) : updateAttribute(detail.id, { favorite: event.target.checked })} />{l("Favorite", "Favorito")}</label>
          <label>{l("Session estimate in minutes", "Duración estimada de sesión en minutos")} <input type="number" min={1} value={detailAttributes.sessionMinutes ?? ""}
            onChange={(event) => updateAttribute(detail.id, { sessionMinutes: Number(event.target.value) > 0 ? Number(event.target.value) : undefined })} /></label>
          <label>{l("Maximum simultaneous players", "Máximo de jugadores simultáneos")} <input type="number" min={1} value={detailAttributes.players ?? ""}
            onChange={(event) => updateAttribute(detail.id, { players: Number(event.target.value) > 0 ? Math.floor(Number(event.target.value)) : undefined })} /></label>
          <label>{l("Your tags (comma-separated)", "Tus etiquetas (separadas por comas)")} <input defaultValue={detailAttributes.tags?.join(", ") ?? ""} key={`tags:${detail.id}:${detailAttributes.tags?.join(",")}`}
            onBlur={(event) => {
              const tags = event.target.value.split(",").map(tag => tag.trim()).filter(Boolean).slice(0, 100);
              if (JSON.stringify(tags) !== JSON.stringify(detailAttributes.tags ?? [])) updateAttribute(detail.id, { tags });
            }} /></label>
          <label>{l("Your artwork URL", "URL de tu portada")} <input type="url" defaultValue={detailAttributes.cover ?? ""} key={`art:${detail.id}:${detailAttributes.cover}`} onBlur={(event) => {
            const value = event.target.value.trim();
            if (value && !safeArtworkUrl(value)) { say("Use a public HTTPS artwork URL without a query or fragment.", "Usa una URL HTTPS pública sin consulta ni fragmento."); return; }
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
          <button className="ghost" type="button" onClick={() => markStatus([detail], "clear")}>{l("Clear recorded status", "Borrar estado registrado")}</button>
          <button className="ghost" type="button" onClick={() => updateAttribute(detail.id, { owned: undefined, installed: undefined, genres: undefined, playModes: undefined, platforms: undefined, players: undefined, sessionMinutes: undefined, tags: undefined, cover: undefined })}>{l("Reset details to provider", "Restablecer datos del proveedor")}</button>
        </div>
        <details><summary>{l("Source observations and provenance", "Observaciones y procedencia")}</summary>
          {detail.sourceObservations.map((observation, index) => <div className="catalog-observation" key={`${observation.source}-${index}`}>
            <strong>{displaySource(observation.source)}</strong>
            <SourceDetails item={observation} />
          </div>)}
          {detailAttributes.updatedAt && <p>{l("User override last edited", "Última edición del usuario")} · <ObservationTime value={detailAttributes.updatedAt} language={i18n.resolvedLanguage || "en"}/></p>}
        </details>
        {collections.length > 0 && <details>
          <summary>{l("Collection membership", "Pertenencia a colecciones")}</summary>
          <label>{l("Collection", "Colección")} <select aria-label={l("Collection", "Colección")} value={collectionId} onChange={event => setCollectionId(event.target.value)}>
            <option value="">{l("Choose", "Elegir")}</option>{collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          {collections.some(item => item.id === collectionId) && (
            collections.find(item => item.id === collectionId)?.gameIds.includes(detail.id)
              ? <button type="button" onClick={() => changeCollection(true, [detail])}>{l("Remove from collection", "Quitar de colección")}</button>
              : <button type="button" onClick={() => changeCollection(false, [detail])}>{l("Add to collection", "Añadir a colección")}</button>
          )}
        </details>}
        <details><summary>{l("Link a matching identity", "Vincular una identidad coincidente")}</summary>
          {detailAttributes.linkedTo ? <p>{l("Linked to", "Vinculado a")} {detailAttributes.linkedTo} <button type="button" onClick={() => changeLink(detail.id)}>{l("Unlink", "Desvincular")}</button></p> : <>
            <p>{l("Link only after checking these are the same game and edition. Selection and status use the linked ID; original IDs remain.", "Vincula solo si has comprobado que es el mismo juego y edición. Selección y estados usan el ID vinculado; se conservan los IDs originales.")}</p>
            <label>{l("Find matching identity", "Buscar identidad coincidente")} <input type="search" value={linkQuery} onChange={(event) => setLinkQuery(event.target.value)} /></label>
            <label>{l("Identity to link", "Identidad a vincular")} <select value={linkTarget} onChange={(event) => setLinkTarget(event.target.value)}>
              <option value="">{l("Choose", "Elegir")}</option>{catalog.filter((game) => game.id !== detail.id && game.name.toLowerCase().includes(linkQuery.toLowerCase())).slice(0, 30).map((game) => <option key={game.id} value={game.id}>{labelIdentity(game)}</option>)}
            </select></label>
            <button type="button" disabled={!canLinkIdentity(catalog, attributes, detail.id, linkTarget)} onClick={() => {
              if (canLinkIdentity(catalog, attributes, detail.id, linkTarget) && window.confirm(l("Confirm these records refer to the same game edition?", "¿Confirmas que estos registros son la misma edición?"))) changeLink(detail.id, linkTarget);
            }}>{l("Confirm identity link", "Confirmar vínculo")}</button>
          </>}
        </details>
        {manualById.has(detail.id) && <button type="button" className="ghost catalog-danger" onClick={() => {
          if (window.confirm(l("Remove this manual title and its status, details and collection memberships? History stays.", "¿Eliminar este título manual, sus estados, datos y pertenencias? Se conserva el historial."))) removeManual([detail.id]);
        }}>{l("Remove manual title", "Eliminar título manual")}</button>}
      </dialog>}
      <details className="catalog-management"><summary>{l("Manual library tools", "Herramientas de biblioteca manual")}</summary>
        <h3>{l("Batch manual import with preview", "Importación manual por lotes con vista previa")}</h3>

        <label>{l("Import text format", "Formato del texto")} <select value={inputFormat} onChange={(event) => { setInputFormat(event.target.value as "paste" | "csv"); setImportPreview(null); }}>
          <option value="paste">{l("One title per line or comma", "Un título por línea o coma")}</option><option value="csv">{l("CSV with name column", "CSV con columna name")}</option>
        </select></label>
        <label>{l("Paste titles", "Pegar títulos")} <textarea ref={pasteRef} aria-label={l("Paste titles", "Pegar títulos")} value={paste} onChange={(event) => { setPaste(event.target.value); setImportPreview(null); }} rows={4} /></label>
        <button type="button" onClick={() => previewManual(paste, inputFormat === "csv")}>{l("Preview paste", "Vista previa de texto")}</button>
        <label>{l("Choose name-column CSV", "Elegir CSV con columna name")} <input type="file" accept=".csv,text/csv" onChange={async (event) => {
          const file = event.target.files?.[0]; event.target.value = "";
          if (!file) return; if (file.size > MAX_BACKUP_BYTES) { say("CSV exceeds 10 MB.", "El CSV supera 10 MB."); return; }
          try { const text = await file.text(); setInputFormat("csv"); setPaste(text); previewManual(text, true); }
          catch { say("Unable to read the CSV.", "No se pudo leer el CSV."); }
        }} /></label>
        {importPreview && <div>
          <p>{countLabel(previewNames.length, "title", "titles", "título", "títulos")}, {countLabel(previewNames.length - uniquePreview.length, "duplicate name", "duplicate names", "nombre duplicado", "nombres duplicados")}</p>
          {importPreview.issues.length > 0 && <div role="alert">
            <p>{l("Correct these input rows before applying.", "Corrige estas filas antes de aplicar.")}</p>
            <ul>{importPreview.issues.slice(0,20).map((issue,index) => <li key={index}>{describeIssue(issue)}</li>)}</ul>
            {importPreview.issues.length > 20 && <p>{countLabel(importPreview.issues.length - 20, "more invalid row", "more invalid rows", "fila incorrecta más", "filas incorrectas más")}</p>}
          </div>}
          <label className="category-option"><input type="checkbox" checked={keepDuplicates} onChange={(event) => setKeepDuplicates(event.target.checked)} />{l("Keep duplicate titles as separate entries", "Conservar títulos duplicados como entradas distintas")}</label>
          <button type="button" disabled={!!importPreview.issues.length || !(keepDuplicates ? previewNames.length : uniquePreview.length)} onClick={applyPreview}>{l("Add previewed titles", "Añadir títulos de la vista previa")}</button>
          <button type="button" className="ghost" onClick={() => {setImportPreview(null);pasteRef.current?.focus();}}>{l("Cancel preview", "Cancelar vista previa")}</button>
        </div>}
      {manualRecords.length > 0 && <button className="ghost" type="button" onClick={() => {
        if (window.confirm(l("Clear all manual titles and their status, details and collection memberships? History stays.", "¿Borrar todos los títulos manuales, sus estados, datos y pertenencias? Se conserva el historial."))) removeManual(manualRecords.map((record) => record.id));
      }}>{l("Clear Manual", "Limpiar manual")}</button>}
      </details>
    </section>
  );
};
