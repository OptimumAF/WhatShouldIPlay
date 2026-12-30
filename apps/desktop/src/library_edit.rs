use crate::{
    categories::{Categories, GameAttributes},
    collections::Collection,
    localization::{count, count_label},
    provenance::{ScanEvidenceKind, SourceId},
    tr, DesktopDataState, DesktopLocalState, DesktopSettingsState, DesktopSpinState,
    ManualGameRecord, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;
use rand::RngExt;
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct CatalogBrowse {
    pub(crate) view: String,
    pub(crate) source: String,
    pub(crate) status: String,
    pub(crate) scope: String,
    pub(crate) sort: String,
    pub(crate) missing: bool,
}
impl Default for CatalogBrowse {
    fn default() -> Self {
        Self {
            view: "list".into(),
            source: "any".into(),
            status: "any".into(),
            scope: "any".into(),
            sort: "title".into(),
            missing: false,
        }
    }
}
pub(crate) const PAGE_SIZE: usize = 40;
fn source_token(source: SourceId) -> &'static str {
    match source {
        SourceId::Steamcharts => "steamcharts",
        SourceId::Steamdb => "steamdb",
        SourceId::Twitchmetrics => "twitchmetrics",
        SourceId::Itchio => "itchio",
        SourceId::Manual => "manual",
        SourceId::Scan => "scan",
        SourceId::SteamImport => "steamImport",
    }
}
pub(crate) fn availability(
    game: &WeightedPoolGame,
    attr: Option<&GameAttributes>,
) -> (Option<bool>, Option<bool>) {
    let owned = attr.and_then(|value| value.owned).or_else(|| {
        game.source_ids
            .contains(&SourceId::SteamImport)
            .then_some(true)
    });
    let installed = attr.and_then(|value| value.installed).or_else(|| {
        game.scan_evidence
            .iter()
            .any(|evidence| evidence.kind == ScanEvidenceKind::Manifest)
            .then_some(true)
    });
    (owned, installed)
}
pub(crate) fn status_for(
    game: &WeightedPoolGame,
    attrs: &BTreeMap<String, GameAttributes>,
    canonical: &BTreeMap<String, GameAttributes>,
    played: &HashSet<String>,
    completed: &HashSet<String>,
) -> String {
    let id = crate::identity::canonical_identity(&game.id, attrs);
    let attr = canonical.get(&id);
    if completed.contains(&id) {
        "completed".into()
    } else if played.contains(&id) {
        "played".into()
    } else if crate::journal::snoozed(attr, time::OffsetDateTime::now_utc()) {
        "snoozed".into()
    } else if let Some(status) = attr.and_then(|value| value.status.clone()) {
        status
    } else {
        "eligible".into()
    }
}
pub(crate) fn catalog_matches<'a>(
    games: &'a [WeightedPoolGame],
    query: &str,
    browse: &CatalogBrowse,
    attrs: &BTreeMap<String, GameAttributes>,
    played: &[String],
    completed: &[String],
) -> Vec<&'a WeightedPoolGame> {
    let search = query.trim().to_lowercase();
    let played: HashSet<_> = crate::identity::canonical_ids(played, attrs)
        .into_iter()
        .collect();
    let completed: HashSet<_> = crate::identity::canonical_ids(completed, attrs)
        .into_iter()
        .collect();
    let canonical = crate::identity::canonical_attributes(attrs);
    let mut rows: Vec<_> = games
        .iter()
        .filter(|game| {
            let attr = attrs.get(&game.id);
            let (owned, installed) = availability(game, attr);
            let collection = owned == Some(true)
                || installed == Some(true)
                || game.source_ids.iter().any(|source| {
                    matches!(
                        source,
                        SourceId::Manual | SourceId::SteamImport | SourceId::Scan
                    )
                });
            if browse.scope == "collection" && !collection
                || browse.scope == "discover" && collection
            {
                return false;
            }
            if browse.source != "any"
                && !game
                    .source_ids
                    .iter()
                    .any(|source| source_token(*source) == browse.source)
            {
                return false;
            }
            if browse.status == "favorite"
                && canonical
                    .get(&crate::identity::canonical_identity(&game.id, attrs))
                    .and_then(|value| value.favorite)
                    != Some(true)
                || browse.status != "favorite"
                    && browse.status != "any"
                    && status_for(game, attrs, &canonical, &played, &completed) != browse.status
            {
                return false;
            }
            if browse.missing {
                let categories = Categories::for_game(game, attr);
                let platforms = attr
                    .and_then(|value| value.platforms.as_ref())
                    .is_some_and(|values| !values.is_empty())
                    || game.metadata_observations.iter().any(|item| {
                        item.metadata
                            .platforms
                            .as_ref()
                            .is_some_and(|values| !values.is_empty())
                    });
                if !categories.genres.is_empty()
                    && !categories.play_modes.is_empty()
                    && platforms
                    && owned.is_some()
                    && installed.is_some()
                    && attr.is_some_and(|value| {
                        value.session_minutes.is_some() && value.players.is_some()
                    })
                {
                    return false;
                }
            }
            search.is_empty()
                || game.display_name.to_lowercase().contains(&search)
                || game.name.to_lowercase().contains(&search)
                || game
                    .sources
                    .iter()
                    .any(|source| source.to_lowercase().contains(&search))
                || attr
                    .and_then(|value| value.tags.as_ref())
                    .is_some_and(|tags| tags.iter().any(|tag| tag.to_lowercase().contains(&search)))
        })
        .collect();
    rows.sort_by_cached_key(|game| {
        let title = game.display_name.to_lowercase();
        let primary = match browse.sort.as_str() {
            "status" => status_for(game, attrs, &canonical, &played, &completed),
            "source" => game.sources.join(" ").to_lowercase(),
            _ => title.clone(),
        };
        (primary, title, game.id.clone())
    });
    if browse.sort == "title-desc" {
        rows.reverse();
    }
    rows
}

#[derive(Clone, Debug, PartialEq)]
struct LibrarySnapshot {
    manual: Vec<ManualGameRecord>,
    played: Vec<String>,
    completed: Vec<String>,
    attributes: BTreeMap<String, GameAttributes>,
    collections: Vec<Collection>,
    journal: Vec<crate::journal::JournalEvent>,
}
impl LibrarySnapshot {
    fn from_state(value: &DesktopLocalState) -> Self {
        Self {
            manual: value.manual_records.clone(),
            played: value.played_ids.clone(),
            completed: value.completed_ids.clone(),
            attributes: value.category_overrides.clone(),
            collections: value.collections.clone(),
            journal: value.journal.clone(),
        }
    }
    fn install(self, state: &mut DesktopLocalState) {
        state.manual_records = self.manual;
        state.played_ids = self.played;
        state.completed_ids = self.completed;
        state.category_overrides = self.attributes;
        state.collections = self.collections;
        state.journal = self.journal;
    }
    fn apply(self, mut data: DesktopDataState) {
        data.manual_games.set(self.manual);
        data.played_ids.set(self.played);
        data.completed_ids.set(self.completed);
        data.category_overrides.set(self.attributes);
        data.collections.items.set(self.collections);
        data.journal.events.set(self.journal);
    }
}
#[derive(Clone)]
struct LibraryUndo {
    before: LibrarySnapshot,
    after: LibrarySnapshot,
}
#[derive(Clone, Copy)]
struct LibraryPersistence {
    settings: DesktopSettingsState,
    spin: DesktopSpinState,
    last_saved: Signal<DesktopLocalState>,
    blocked: Signal<bool>,
}
#[derive(Clone, Debug, PartialEq)]
struct PreviewRow {
    name: String,
    duplicate: bool,
}
#[derive(Clone, Debug, PartialEq)]
enum PreviewError {
    InputTooLarge,
    InvalidQuotes,
    InvalidCsvRow(usize),
    MissingNameColumn,
    InvalidTitle(usize),
    TooManyRows,
}
impl PreviewError {
    fn label(&self, lang: UiLang) -> String {
        match self {
            Self::InputTooLarge => {
                tr(lang, "Input exceeds 10 MiB", "La entrada supera 10 MiB").into()
            }
            Self::InvalidQuotes => {
                tr(lang, "CSV quotes are malformed", "Comillas CSV incorrectas").into()
            }
            Self::InvalidCsvRow(row) => format!(
                "{} {}",
                tr(lang, "Malformed CSV row", "Fila CSV incorrecta"),
                count(lang, *row)
            ),
            Self::MissingNameColumn => tr(
                lang,
                "CSV needs a name column",
                "El CSV necesita una columna name",
            )
            .into(),
            Self::InvalidTitle(row) => format!(
                "{} {}",
                tr(
                    lang,
                    "Invalid or empty game name in row",
                    "Nombre de juego vacío o incorrecto en la fila"
                ),
                count(lang, *row)
            ),
            Self::TooManyRows => tr(lang, "Too many rows", "Demasiadas filas").into(),
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
struct ManualPreview {
    input: String,
    rows: Vec<PreviewRow>,
    errors: Vec<PreviewError>,
    csv: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum LibraryMessage {
    #[default]
    Idle,
    ReadOnly,
    Saved,
    NoChanges,
    SaveFailed,
    UndoBlocked,
    StaleUndo,
    Restored,
    UndoSaveFailed,
    CsvTooLarge,
    CsvReadFailed,
    CollectionUnavailable,
    CollectionLimit,
    InvalidRows,
    StalePreview,
    ManualLimit,
    EmptyName,
    ManualUnavailable,
    IdentityCycle,
    EditFailed,
}

impl LibraryMessage {
    fn from_edit_error(error: &str) -> Self {
        match error {
            "Collection is unavailable." => Self::CollectionUnavailable,
            "Collection size limit reached." => Self::CollectionLimit,
            "Correct invalid rows before importing." => Self::InvalidRows,
            "Library changed. Preview again." => Self::StalePreview,
            "Manual library limit reached." => Self::ManualLimit,
            "empty manual game name" => Self::EmptyName,
            "manual game ID not found" | "Manual identity unavailable." => Self::ManualUnavailable,
            "This link would create a cycle." => Self::IdentityCycle,
            _ => Self::EditFailed,
        }
    }

    pub(crate) fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Idle => "",
            Self::ReadOnly => tr(lang,"Workspace is read-only or needs recovery. Save a backup or resolve storage before library changes.","El espacio es de solo lectura o requiere recuperación. Guarda una copia o resuelve el almacenamiento antes de cambiar la biblioteca."),
            Self::Saved => tr(lang,"Library changes saved.","Cambios guardados."),
            Self::NoChanges => tr(lang,"No library changes needed.","No hay cambios necesarios."),
            Self::SaveFailed => tr(lang,"Unable to save. Library is unchanged. Retry after resolving storage.","No se pudo guardar. La biblioteca sigue igual. Reintenta tras resolver el almacenamiento."),
            Self::UndoBlocked => tr(lang,"Workspace needs writable storage before Undo.","El espacio necesita almacenamiento disponible para deshacer."),
            Self::StaleUndo => tr(lang,"Library has changed since this action. Undo is unavailable to protect newer edits.","La biblioteca cambió desde esta acción. Deshacer no está disponible para proteger cambios recientes."),
            Self::Restored => tr(lang,"Previous library restored.","Biblioteca anterior restaurada."),
            Self::UndoSaveFailed => tr(lang,"Unable to save the undo. Library is unchanged.","No se pudo guardar el cambio. La biblioteca sigue igual."),
            Self::CsvTooLarge => tr(lang,"CSV exceeds 10 MiB.","El CSV supera 10 MiB."),
            Self::CsvReadFailed => tr(lang,"Unable to read CSV. Library is unchanged.","No se pudo leer el CSV. La biblioteca sigue igual."),
            Self::CollectionUnavailable => tr(lang,"Collection is unavailable.","La colección no está disponible."),
            Self::CollectionLimit => tr(lang,"Collection size limit reached.","Se alcanzó el límite de tamaño de la colección."),
            Self::InvalidRows => tr(lang,"Correct invalid rows before importing.","Corrige las filas inválidas antes de importar."),
            Self::StalePreview => tr(lang,"Library changed. Preview again.","La biblioteca cambió. Vuelve a revisar la vista previa."),
            Self::ManualLimit => tr(lang,"Manual library limit reached.","Se alcanzó el límite de juegos manuales."),
            Self::EmptyName => tr(lang,"A manual game name is empty.","Falta el nombre de un juego manual."),
            Self::ManualUnavailable => tr(lang,"Manual identity unavailable.","Identidad manual no disponible."),
            Self::IdentityCycle => tr(lang,"This link would create a cycle.","Este vínculo crearía un ciclo."),
            Self::EditFailed => tr(lang,"Unable to apply the library change. The library is unchanged.","No se pudo aplicar el cambio. La biblioteca sigue igual."),
        }
    }
}

#[cfg(test)]
#[test]
fn library_notice_tracks_render_language_and_masks_unknown_details() {
    let saved = LibraryMessage::Saved;
    assert_eq!(saved.label(UiLang::En), "Library changes saved.");
    assert_eq!(saved.label(UiLang::Es), "Cambios guardados.");
    let empty = LibraryMessage::from_edit_error("empty manual game name");
    assert_eq!(empty, LibraryMessage::EmptyName);
    assert_eq!(
        empty.label(UiLang::Es),
        "Falta el nombre de un juego manual."
    );
    let invalid = LibraryMessage::from_edit_error("synthetic private path");
    assert_eq!(invalid, LibraryMessage::EditFailed);
    assert!(!invalid.label(UiLang::En).contains("private"));
    assert!(!invalid.label(UiLang::Es).contains("private"));
}

#[derive(Clone, Copy)]
pub(crate) struct ManualControls {
    pub(crate) selected: Signal<Vec<String>>,
    pub(crate) browse: Signal<CatalogBrowse>,
    undo: Signal<Option<LibraryUndo>>,
    pending_remove: Signal<Option<Vec<String>>>,
    preview: Signal<Option<ManualPreview>>,
    bulk_collection: Signal<String>,
    pub(crate) message: Signal<LibraryMessage>,
    persistence: LibraryPersistence,
}
pub(crate) fn use_manual_controls(
    settings: DesktopSettingsState,
    spin: DesktopSpinState,
    last_saved: Signal<DesktopLocalState>,
    blocked: Signal<bool>,
) -> ManualControls {
    ManualControls {
        selected: use_signal(Vec::new),
        browse: use_signal(CatalogBrowse::default),
        undo: use_signal(|| None),
        pending_remove: use_signal(|| None),
        preview: use_signal(|| None),
        bulk_collection: use_signal(String::new),
        message: use_signal(LibraryMessage::default),
        persistence: LibraryPersistence {
            settings,
            spin,
            last_saved,
            blocked,
        },
    }
}
fn commit_candidate(
    before: &DesktopLocalState,
    next: &DesktopLocalState,
    save: impl FnOnce(&DesktopLocalState) -> std::io::Result<()>,
) -> std::io::Result<bool> {
    if before == next {
        return Ok(false);
    }
    save(next)?;
    Ok(true)
}
fn commit(
    mut controls: ManualControls,
    mut data: DesktopDataState,
    _lang: UiLang,
    edit: impl FnOnce(&mut DesktopLocalState) -> Result<(), String>,
) -> bool {
    let p = controls.persistence;
    if (p.blocked)() {
        controls.message.set(LibraryMessage::ReadOnly);
        return false;
    }
    let before = crate::capture_local_state(data, p.settings, p.spin);
    let mut next = before.clone();
    if let Err(error) = edit(&mut next) {
        controls
            .message
            .set(LibraryMessage::from_edit_error(&error));
        return false;
    }
    match commit_candidate(&before, &next, crate::manual_store::save_desktop_state) {
        Ok(true) => {
            let after = LibrarySnapshot::from_state(&next);
            controls.undo.set(Some(LibraryUndo {
                before: LibrarySnapshot::from_state(&before),
                after: after.clone(),
            }));
            after.apply(data);
            let mut last = p.last_saved;
            last.set(next);
            data.manual_storage_error.set(None);
            controls.message.set(LibraryMessage::Saved);
            true
        }
        Ok(false) => {
            controls.message.set(LibraryMessage::NoChanges);
            true
        }
        Err(error) => {
            data.manual_storage_error.set(Some(format!(
                "Library save failed ({error}). The previous state is preserved."
            )));
            controls.message.set(LibraryMessage::SaveFailed);
            false
        }
    }
}
// Save the exact game's metadata edit before changing the visible Library, just
// as for rename and bulk actions. Do not create an empty record for a no-op.
pub(crate) fn edit_attributes(
    controls: ManualControls,
    data: DesktopDataState,
    lang: UiLang,
    id: &str,
    edit: impl FnOnce(&mut GameAttributes),
) -> bool {
    commit(controls, data, lang, |state| {
        let before = state
            .category_overrides
            .get(id)
            .cloned()
            .unwrap_or_default();
        let mut after = before.clone();
        edit(&mut after);
        if after != before {
            after.updated_at = Some(crate::current_timestamp());
            state.category_overrides.insert(id.into(), after);
        }
        Ok(())
    })
}
pub(crate) fn clear_metadata_overrides(value: &mut GameAttributes) {
    value.genres = None;
    value.play_modes = None;
    value.platforms = None;
    value.owned = None;
    value.installed = None;
    value.session_minutes = None;
    value.players = None;
    value.tags = None;
    value.cover = None;
}
fn restore_undo(current: LibrarySnapshot, entry: &LibraryUndo) -> Option<LibrarySnapshot> {
    let mut comparable = current.clone();
    comparable.journal = entry.after.journal.clone();
    if comparable != entry.after {
        return None;
    }
    let before_ids: HashSet<_> = entry
        .before
        .journal
        .iter()
        .map(|event| event.id.as_str())
        .collect();
    let after_ids: HashSet<_> = entry
        .after
        .journal
        .iter()
        .map(|event| event.id.as_str())
        .collect();
    let mut restored = current
        .journal
        .into_iter()
        .filter(|event| {
            !after_ids.contains(event.id.as_str()) || before_ids.contains(event.id.as_str())
        })
        .collect::<Vec<_>>();
    let mut ids: HashSet<_> = restored.iter().map(|event| event.id.clone()).collect();
    for event in &entry.before.journal {
        if !after_ids.contains(event.id.as_str()) && ids.insert(event.id.clone()) {
            restored.push(event.clone());
        }
    }
    restored.truncate(1000);
    let mut result = entry.before.clone();
    result.journal = restored;
    Some(result)
}
fn undo(mut controls: ManualControls, mut data: DesktopDataState, _lang: UiLang) {
    let Some(entry) = (controls.undo)() else {
        return;
    };
    let p = controls.persistence;
    if (p.blocked)() {
        controls.message.set(LibraryMessage::UndoBlocked);
        return;
    }
    let before = crate::capture_local_state(data, p.settings, p.spin);
    let Some(restored) = restore_undo(LibrarySnapshot::from_state(&before), &entry) else {
        controls.message.set(LibraryMessage::StaleUndo);
        return;
    };
    let mut candidate = before.clone();
    restored.clone().install(&mut candidate);
    match commit_candidate(&before, &candidate, crate::manual_store::save_desktop_state) {
        Ok(true) => {
            restored.apply(data);
            let mut last = p.last_saved;
            last.set(candidate);
            controls.undo.set(None);
            controls.message.set(LibraryMessage::Restored);
            data.manual_storage_error.set(None);
        }
        Ok(false) => controls.undo.set(None),
        Err(error) => {
            data.manual_storage_error.set(Some(format!(
                "Library undo failed ({error}). The previous state is preserved."
            )));
            controls.message.set(LibraryMessage::UndoSaveFailed);
        }
    }
}
fn remove_manual(value: &mut DesktopLocalState, ids: &[String]) {
    let ids: HashSet<_> = ids.iter().filter(|id| id.starts_with("manual:")).collect();
    value.manual_records.retain(|item| !ids.contains(&item.id));
    value.played_ids.retain(|id| !ids.contains(id));
    value.completed_ids.retain(|id| !ids.contains(id));
    value.category_overrides.retain(|id, _| !ids.contains(id));
    for attr in value.category_overrides.values_mut() {
        if attr.linked_to.as_ref().is_some_and(|id| ids.contains(id)) {
            attr.linked_to = None;
        }
    }
    for collection in &mut value.collections {
        collection.game_ids.retain(|id| !ids.contains(id));
    }
}
fn apply_status(value: &mut DesktopLocalState, selected: &[(String, String)], status: &str) {
    let mut names = BTreeMap::new();
    for (raw, name) in selected {
        let id = crate::identity::canonical_identity(raw, &value.category_overrides);
        names.entry(id).or_insert_with(|| name.clone());
    }
    let ids: Vec<_> = names.keys().cloned().collect();
    let id_set: HashSet<_> = ids.iter().cloned().collect();
    let played: HashSet<_> =
        crate::identity::canonical_ids(&value.played_ids, &value.category_overrides)
            .into_iter()
            .collect();
    let completed: HashSet<_> =
        crate::identity::canonical_ids(&value.completed_ids, &value.category_overrides)
            .into_iter()
            .collect();
    let attrs = &value.category_overrides;
    value
        .played_ids
        .retain(|id| !id_set.contains(&crate::identity::canonical_identity(id, attrs)));
    value
        .completed_ids
        .retain(|id| !id_set.contains(&crate::identity::canonical_identity(id, attrs)));
    let aliases: Vec<_> = attrs
        .keys()
        .filter(|id| id_set.contains(&crate::identity::canonical_identity(id, attrs)))
        .cloned()
        .collect();
    if matches!(status, "played" | "completed") {
        for alias in aliases {
            if let Some(attr) = value.category_overrides.get_mut(&alias) {
                attr.status = None;
            }
        }
    }
    let mut new_events = Vec::new();
    for id in &ids {
        let previous = if completed.contains(id) {
            "completed"
        } else if played.contains(id) {
            "played"
        } else {
            "eligible"
        };
        match status {
            "played" => value.played_ids.push(id.clone()),
            "completed" => value.completed_ids.push(id.clone()),
            _ => {}
        }
        if previous != status && matches!(status, "played" | "completed") {
            let name = names.get(id).cloned().unwrap_or_default();
            new_events.push(crate::journal::JournalEvent {
                id: format!("event:{:032x}", rand::rng().random::<u128>()),
                game_id: id.clone(),
                name,
                kind: if status == "played" {
                    crate::journal::JournalKind::Played
                } else {
                    crate::journal::JournalKind::Completed
                },
                at: crate::current_timestamp(),
                reason: None,
                enjoyed: None,
            });
        }
    }
    new_events.reverse();
    new_events.append(&mut value.journal);
    new_events.truncate(1000);
    value.journal = new_events;
}
fn change_collection(
    value: &mut DesktopLocalState,
    collection: &str,
    ids: &[String],
    remove: bool,
) -> Result<(), String> {
    let Some(item) = value
        .collections
        .iter_mut()
        .find(|item| item.id == collection)
    else {
        return Err("Collection is unavailable.".into());
    };
    let selected: HashSet<_> = ids.iter().collect();
    if remove {
        item.game_ids.retain(|id| !selected.contains(id));
    } else {
        let mut existing: HashSet<_> = item.game_ids.iter().cloned().collect();
        for id in ids {
            if existing.insert(id.clone()) {
                if item.game_ids.len() >= 100000 {
                    return Err("Collection size limit reached.".into());
                }
                item.game_ids.push(id.clone());
            }
        }
    }
    Ok(())
}
fn valid_csv_quotes(input: &str) -> bool {
    #[derive(Clone, Copy)]
    enum State {
        Start,
        Unquoted,
        Quoted,
        AfterQuote,
    }
    let mut state = State::Start;
    for ch in input.trim_start_matches('\u{feff}').chars() {
        state = match (state, ch) {
            (State::Start, '"') => State::Quoted,
            (State::Start, ',' | '\r' | '\n') => State::Start,
            (State::Start, _) => State::Unquoted,
            (State::Unquoted, '"') => return false,
            (State::Unquoted, ',' | '\r' | '\n') => State::Start,
            (State::Unquoted, _) => State::Unquoted,
            (State::Quoted, '"') => State::AfterQuote,
            (State::Quoted, _) => State::Quoted,
            (State::AfterQuote, '"') => State::Quoted,
            (State::AfterQuote, ',' | '\r' | '\n') => State::Start,
            (State::AfterQuote, _) => return false,
        };
    }
    !matches!(state, State::Quoted)
}
fn preview_input(input: &str, existing: &[ManualGameRecord], csv: bool) -> ManualPreview {
    let mut errors = Vec::new();
    let mut names = Vec::new();
    if input.len() > 10 * 1024 * 1024 {
        errors.push(PreviewError::InputTooLarge);
    } else if csv && !valid_csv_quotes(input) {
        errors.push(PreviewError::InvalidQuotes);
    } else if csv {
        let mut reader = csv::ReaderBuilder::new()
            .flexible(true)
            .from_reader(input.as_bytes());
        let index = reader.headers().ok().and_then(|header| {
            header.iter().position(|value| {
                value
                    .trim()
                    .trim_start_matches('\u{feff}')
                    .eq_ignore_ascii_case("name")
            })
        });
        if let Some(index) = index {
            for (row, record) in reader.records().enumerate() {
                match record {
                    Ok(record) => {
                        names.push((row + 2, record.get(index).unwrap_or("").to_string()))
                    }
                    Err(_) => errors.push(PreviewError::InvalidCsvRow(row + 2)),
                }
            }
        } else {
            errors.push(PreviewError::MissingNameColumn);
        }
    } else {
        names = input
            .split(['\n', ','])
            .enumerate()
            .filter(|(_, value)| !value.trim().is_empty())
            .map(|(index, value)| (index + 1, value.to_string()))
            .collect();
    }
    let mut seen: HashSet<_> = existing
        .iter()
        .map(|item| item.name.to_lowercase())
        .collect();
    let mut rows = Vec::new();
    for (row, name) in names {
        let cleaned = crate::normalize_name(&name);
        if cleaned.is_empty()
            || cleaned.len() > 1024
            || cleaned.chars().any(char::is_control)
            || cleaned.contains(":\\")
            || cleaned.contains(":/")
            || cleaned.starts_with('/')
            || cleaned.starts_with("\\\\")
        {
            errors.push(PreviewError::InvalidTitle(row));
            continue;
        }
        rows.push(PreviewRow {
            duplicate: !seen.insert(cleaned.to_lowercase()),
            name: cleaned,
        });
    }
    if rows.len() > 100000 {
        errors.push(PreviewError::TooManyRows);
        rows.truncate(100000);
    }
    ManualPreview {
        input: input.into(),
        rows,
        errors,
        csv,
    }
}
fn add_preview(
    value: &mut DesktopLocalState,
    preview: &ManualPreview,
    distinct: bool,
) -> Result<(), String> {
    if !preview.errors.is_empty() {
        return Err("Correct invalid rows before importing.".into());
    }
    let current = preview_input(&preview.input, &value.manual_records, preview.csv);
    if current.rows != preview.rows || !current.errors.is_empty() {
        return Err("Library changed. Preview again.".into());
    }
    let mut used: HashSet<_> = value
        .manual_records
        .iter()
        .map(|record| record.id.clone())
        .collect();
    for row in &preview.rows {
        if row.duplicate && !distinct {
            continue;
        }
        if value.manual_records.len() >= 100000 {
            return Err("Manual library limit reached.".into());
        }
        let id = loop {
            let id = format!("manual:{:032x}", rand::rng().random::<u128>());
            if used.insert(id.clone()) {
                break id;
            }
        };
        value.manual_records.push(ManualGameRecord {
            id,
            name: row.name.clone(),
        });
    }
    Ok(())
}

pub(crate) fn set_link(
    controls: ManualControls,
    data: DesktopDataState,
    lang: UiLang,
    id: &str,
    target: Option<String>,
) -> bool {
    commit(controls, data, lang, |state| {
        if !state.manual_records.iter().any(|record| record.id == id) {
            return Err("Manual identity unavailable.".into());
        }
        if let Some(target) = target.as_deref() {
            let mut cursor = target;
            let mut visited = HashSet::new();
            loop {
                if cursor == id || !visited.insert(cursor) {
                    return Err("This link would create a cycle.".into());
                }
                let Some(next) = state
                    .category_overrides
                    .get(cursor)
                    .and_then(|attr| attr.linked_to.as_deref())
                else {
                    break;
                };
                cursor = next;
            }
        }
        let value = state.category_overrides.entry(id.into()).or_default();
        value.linked_to = target;
        value.updated_at = Some(crate::current_timestamp());
        Ok(())
    })
}
pub(crate) fn render_favorite(
    lang: UiLang,
    controls: ManualControls,
    data: DesktopDataState,
    game: &WeightedPoolGame,
) -> Element {
    let attrs = (data.category_overrides)();
    let id = crate::identity::canonical_identity(&game.id, &attrs);
    let name = game.name.clone();
    let checked = crate::identity::canonical_attributes(&attrs)
        .get(&id)
        .and_then(|attr| attr.favorite)
        == Some(true);
    rsx! {label{class:"native-catalog-check",input{r#type:"checkbox",checked,onchange:move |event|{
        let desired=event.checked();commit(controls,data,lang,|state|{
            let value=state.category_overrides.entry(id.clone()).or_default();
            if value.favorite==Some(desired){return Ok(());}
            value.favorite=Some(desired);value.updated_at=Some(crate::current_timestamp());
            state.journal.insert(0,crate::journal::JournalEvent{id:format!("event:{:032x}",rand::rng().random::<u128>()),game_id:id.clone(),name:name.clone(),kind:crate::journal::JournalKind::Favorite,at:crate::current_timestamp(),reason:None,enjoyed:None});
            state.journal.truncate(1000);Ok(())
        });
    }}{tr(lang,"Favorite","Favorito")}}}
}
pub(crate) fn render_select(
    lang: UiLang,
    mut controls: ManualControls,
    game: &WeightedPoolGame,
) -> Element {
    let id = game.id.clone();
    let checked = (controls.selected)().contains(&id);
    let name = game.display_name.clone();
    rsx! {
        label{class:"native-catalog-select",
            input{r#type:"checkbox","aria-label":format!("{} {name}",tr(lang,"Select","Seleccionar")),checked,onchange:move |event|{
                let mut selected=controls.selected.write();selected.retain(|other|other!=&id);if event.checked(){selected.push(id.clone());}
            }}
        }
    }
}
pub(crate) fn render_bulk(
    lang: UiLang,
    mut controls: ManualControls,
    data: DesktopDataState,
    games: &[&WeightedPoolGame],
    catalog: &[WeightedPoolGame],
) -> Element {
    let matching = games.iter().map(|game| game.id.clone()).collect::<Vec<_>>();
    let selected: HashSet<_> = (controls.selected)().into_iter().collect();
    let picked = catalog
        .iter()
        .filter(|game| selected.contains(&game.id))
        .map(|game| (game.id.clone(), game.name.clone()))
        .collect::<Vec<_>>();
    let ids = picked.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>();
    let selected_count = ids.len();
    let manual_ids = ids
        .iter()
        .filter(|id| id.starts_with("manual:"))
        .cloned()
        .collect::<Vec<_>>();
    let all_manual = (data.manual_games)()
        .iter()
        .map(|record| record.id.clone())
        .collect::<Vec<_>>();
    let collection = (controls.bulk_collection)();
    let collections = (data.collections.items)();
    let has_collection = collections.iter().any(|item| item.id == collection);
    let collection_add = collection.clone();
    let collection_remove = collection.clone();
    let ids_add = ids.clone();
    let ids_remove = ids.clone();
    let has_undo = (controls.undo)().is_some();
    let pending = (controls.pending_remove)();
    rsx! {
        details{class:"native-catalog-bulk",
            summary{{format!("{} · {}",tr(lang,"Manage selection","Gestionar selección"),count(lang,selected_count))}}
            p{role:"status",{count_label(lang,selected_count,"selected across the catalog","selected across the catalog","seleccionado en el catálogo","seleccionados en el catálogo")}}
            div{class:"button-row",
                button{class:"ghost",disabled:matching.is_empty(),onclick:move |_|controls.selected.set(matching.clone()),{tr(lang,"Select all matches","Seleccionar coincidencias")}}
                button{class:"ghost",disabled:selected_count==0,onclick:move |_|controls.selected.set(Vec::new()),{tr(lang,"Clear selection","Borrar selección")}}
                for (status,label) in [("played",tr(lang,"Mark played","Marcar jugados")),("completed",tr(lang,"Mark completed","Marcar completados")),("eligible",tr(lang,"Clear played/completed status","Borrar estado jugado/completado"))]{
                    {
                        let picked=picked.clone();
                        rsx!{button{class:"ghost",disabled:selected_count==0,onclick:move |_|{commit(controls,data,lang,|state|{apply_status(state,&picked,status);Ok(())});},"{label}"}}
                    }
                }
            }
            label{span{{tr(lang,"Collection action","Acción de colección")}}select{value:"{collection}",onchange:move |event|controls.bulk_collection.set(event.value()),
                option{value:"",{tr(lang,"Choose collection","Elegir colección")}}
                for item in collections{option{value:"{item.id}","{item.name}"}}
            }}
            div{class:"button-row",
                button{class:"ghost",disabled:selected_count==0||!has_collection,onclick:move |_|{commit(controls,data,lang,|state|change_collection(state,&collection_add,&ids_add,false));},{tr(lang,"Add selected to collection","Añadir seleccionados a colección")}}
                button{class:"ghost",disabled:selected_count==0||!has_collection,onclick:move |_|{commit(controls,data,lang,|state|change_collection(state,&collection_remove,&ids_remove,true));},{tr(lang,"Remove selected from collection","Quitar seleccionados de colección")}}
                button{class:"ghost",disabled:manual_ids.is_empty(),onclick:move |_|controls.pending_remove.set(Some(manual_ids.clone())),{tr(lang,"Remove selected manual games","Eliminar manuales seleccionados")}}
                button{class:"ghost",disabled:all_manual.is_empty(),onclick:move |_|controls.pending_remove.set(Some(all_manual.clone())),{tr(lang,"Clear all manual games","Borrar todos los juegos manuales")}}
            }
        }
        if let Some(ids)=pending{
            div{role:"alert",class:"native-catalog-confirm",
                p{{format!("{} {}?",tr(lang,"Remove","¿Eliminar"),count_label(lang,ids.len(),"manual entry","manual entries","entrada manual","entradas manuales"))}}
                p{class:"muted",{tr(lang,"History stays. Their status, attributes and collection memberships are removed and can be restored by Undo.","Se conserva el historial. Se eliminan sus estados, atributos y pertenencias, que se pueden restaurar al deshacer.")}}
                div{class:"button-row",
                    button{id:"native-confirm-remove",onclick:move |_|{if commit(controls,data,lang,|state|{remove_manual(state,&ids);Ok(())}){controls.selected.write().retain(|id|!ids.contains(id));controls.pending_remove.set(None);document::eval("requestAnimationFrame(()=>document.querySelector('#native-catalog-search')?.focus());");}},{tr(lang,"Confirm manual removal","Confirmar eliminación manual")}}
                    button{class:"ghost",onclick:move |_|controls.pending_remove.set(None),{tr(lang,"Cancel removal","Cancelar eliminación")}}
                }
            }
        }
        if has_undo{button{class:"ghost",onclick:move |_|undo(controls,data,lang),{tr(lang,"Undo last library change","Deshacer último cambio de biblioteca")}}}
        if (controls.message)()!=LibraryMessage::Idle{p{role:"status",{(controls.message)().label(lang)}}}
    }
}

pub(crate) fn render_manual_input(
    lang: UiLang,
    mut controls: ManualControls,
    mut data: DesktopDataState,
) -> Element {
    let current = (data.manual_text)();
    let preview = (controls.preview)();
    let count = preview.as_ref().map_or(0, |value| value.rows.len());
    let duplicates = preview.as_ref().map_or(0, |value| {
        value.rows.iter().filter(|row| row.duplicate).count()
    });
    let apply = preview.clone();
    let skip = preview.clone();
    rsx! {
        div{class:"native-manual-input",
            label{span{{tr(lang,"Add manual games","Añadir juegos manuales")}}
                textarea{rows:"3",id:"native-manual-games",
                    onmounted:move |_|{document::eval(include_str!("bulk_paste.js"));},
                    "aria-label":tr(lang,"Manual games","Juegos manuales"),value:"{current}",placeholder:tr(lang,"One title per line or comma separated","Un título por línea o separado por comas"),oninput:move |event|{data.manual_text.set(event.value());controls.preview.set(None);}}
            }
            div{class:"button-row",
                button{disabled:current.trim().is_empty(),onclick:move |_|{
                    let input=(data.manual_text)();
                    let preview=preview_input(&input,&(data.manual_games)(),false);
                    if preview.rows.is_empty()||!preview.errors.is_empty()||preview.rows.iter().any(|row|row.duplicate){controls.preview.set(Some(preview));}
                    else if commit(controls,data,lang,|state|add_preview(state,&preview,true)){data.manual_text.set(String::new());controls.preview.set(None);}
                },{tr(lang,"Add Manual Games","Agregar juegos manuales")}}
                button{class:"ghost",disabled:current.trim().is_empty(),onclick:move |_|controls.preview.set(Some(preview_input(&(data.manual_text)(),&(data.manual_games)(),false))),{tr(lang,"Preview titles","Vista previa de títulos")}}
                button{class:"ghost",disabled:current.trim().is_empty(),onclick:move |_|controls.preview.set(Some(preview_input(&(data.manual_text)(),&(data.manual_games)(),true))),{tr(lang,"Preview CSV text","Vista previa CSV")}}
                button{class:"ghost",onclick:move |_|{
                    if let Some(path)=rfd::FileDialog::new().add_filter("CSV",&["csv"]).pick_file(){
                        use std::io::Read;
                        let result=(||->std::io::Result<String>{let mut content=String::new();std::fs::File::open(&path)?.take(10*1024*1024+1).read_to_string(&mut content)?;Ok(content)})();
                        match result{Ok(input)=>{if input.len()>10*1024*1024{controls.message.set(LibraryMessage::CsvTooLarge);}else{data.manual_text.set(input.clone());controls.preview.set(Some(preview_input(&input,&(data.manual_games)(),true)));}},
                            Err(_)=>controls.message.set(LibraryMessage::CsvReadFailed)}
                    }
                },{tr(lang,"Preview CSV file","Vista previa de archivo CSV")}}
            }
            if let Some(preview)=preview{
                section{class:"native-catalog-confirm","aria-label":tr(lang,"Import preview","Vista previa de importación"),
                    h3{{tr(lang,"Review manual import","Revisar importación manual")}}
                    p{role:"status",{format!("{} · {}",count_label(lang,count,"valid title","valid titles","título válido","títulos válidos"),count_label(lang,duplicates,"possible duplicate","possible duplicates","posible duplicado","posibles duplicados"))}}
                    ul{class:"native-preview-list",for row in preview.rows.iter().take(20){li{"{row.name}" if row.duplicate{small{" · " {tr(lang,"Duplicate title","Título duplicado")}}}}}}
                    if count>20{p{class:"muted",{count_label(lang,count-20,"more title in input","more titles in input","título más en la entrada","títulos más en la entrada")}}}
                    if !preview.errors.is_empty(){p{role:"alert",{tr(lang,"Correct these input rows before applying.","Corrige estas filas antes de aplicar.")}}ul{for error in preview.errors.iter().take(20){li{{error.label(lang)}}}}}
                    div{class:"button-row",
                        button{disabled:count==0||!preview.errors.is_empty(),onclick:move |_|{
                            if let Some(preview)=apply.clone(){if commit(controls,data,lang,|state|add_preview(state,&preview,true)){data.manual_text.set(String::new());controls.preview.set(None);}}
                        },{tr(lang,"Add distinct manual IDs","Agregar IDs manuales distintos")}}
                        button{class:"ghost",disabled:count==0||duplicates==count||!preview.errors.is_empty(),onclick:move |_|{
                            if let Some(preview)=skip.clone(){if commit(controls,data,lang,|state|add_preview(state,&preview,false)){data.manual_text.set(String::new());controls.preview.set(None);}}
                        },{tr(lang,"Skip duplicate titles","Omitir títulos duplicados")}}
                        button{class:"ghost",onclick:move |_|controls.preview.set(None),{tr(lang,"Cancel import","Cancelar importación")}}
                    }
                }
            }
            if (controls.message)()!=LibraryMessage::Idle{p{role:"status",{(controls.message)().label(lang)}}}
        }
    }
}
pub(crate) fn render_manual_details(
    lang: UiLang,
    mut controls: ManualControls,
    mut data: DesktopDataState,
    game: &WeightedPoolGame,
    mut editing: Signal<Option<String>>,
) -> Element {
    if !game.id.starts_with("manual:") {
        return rsx! {};
    }
    let id = game.id.clone();
    let remove = id.clone();
    let original = game.name.clone();
    rsx! {
        div{class:"native-manual-edit",
            label{span{{tr(lang,"Rename manual game","Renombrar juego manual")}}
                input{"data-manual-rename":"true","aria-label":format!("{} {}",tr(lang,"Rename","Renombrar"),game.display_name),value:"{data.manual_edit_text}",oninput:move |event|data.manual_edit_text.set(event.value())}
            }
            div{class:"button-row",
                button{onclick:move |_|{let name=(data.manual_edit_text)();commit(controls,data,lang,|state|{
                    state.manual_records=crate::manual_store::rename_manual_record(&state.manual_records,&id,&name).map_err(|error|error.to_string())?;Ok(())
                });},{tr(lang,"Save Name","Guardar nombre")}}
                button{class:"ghost",onclick:move |_|data.manual_edit_text.set(original.clone()),{tr(lang,"Cancel rename","Cancelar nombre")}}
                button{class:"ghost",onclick:move |_|{controls.pending_remove.set(Some(vec![remove.clone()]));editing.set(None);document::eval("requestAnimationFrame(()=>document.querySelector('#native-confirm-remove')?.focus());");},{tr(lang,"Remove manual game","Eliminar juego manual")}}
            }
        }
    }
}
pub(crate) fn render_detail_status(
    lang: UiLang,
    controls: ManualControls,
    data: DesktopDataState,
    game: &WeightedPoolGame,
    current: &str,
) -> Element {
    let id = game.id.clone();
    let name = game.name.clone();
    let value = if matches!(current, "played" | "completed") {
        current
    } else {
        "eligible"
    };
    rsx! {label{span{{tr(lang,"Status","Estado")}}select{value:"{value}",onchange:move |event|{
        commit(controls,data,lang,|state|{apply_status(state,&[(id.clone(),name.clone())],&event.value());Ok(())});
    },option{value:"eligible",{tr(lang,"Eligible","Disponible")}}option{value:"played",{tr(lang,"Played","Jugado")}}option{value:"completed",{tr(lang,"Completed","Completado")}}}}}
}
pub(crate) fn render_detail_collection(
    lang: UiLang,
    mut controls: ManualControls,
    data: DesktopDataState,
    id: &str,
) -> Element {
    let selected = (controls.bulk_collection)();
    let items = (data.collections.items)();
    let id = id.to_string();
    let member = items
        .iter()
        .find(|item| item.id == selected)
        .is_some_and(|item| item.game_ids.contains(&id));
    let available = items.iter().any(|item| item.id == selected);
    rsx! {label{span{{tr(lang,"Collection","Colección")}}select{value:"{selected}",onchange:move |event|controls.bulk_collection.set(event.value()),
        option{value:"",{tr(lang,"Choose collection","Elegir colección")}}
        for item in items{option{value:"{item.id}","{item.name}"}}
    }}
    button{class:"ghost",disabled:!available,onclick:move |_|{commit(controls,data,lang,|state|change_collection(state,&selected,std::slice::from_ref(&id),member));}, {if member{tr(lang,"Remove from collection","Quitar de colección")}else{tr(lang,"Add to collection","Añadir a colección")}}}}
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record(id: &str, name: &str) -> ManualGameRecord {
        ManualGameRecord {
            id: id.into(),
            name: name.into(),
        }
    }
    fn game(id: String, title: &str, source: SourceId) -> WeightedPoolGame {
        WeightedPoolGame {
            id,
            name: title.into(),
            display_name: title.into(),
            source_ids: vec![source],
            sources: vec![source.display_label().into()],
            weight: 1.0,
            ..Default::default()
        }
    }
    #[test]
    fn duplicate_preview_retains_exact_ids_and_csv_errors_require_correction() {
        let original = DesktopLocalState {
            manual_records: vec![record("manual:original", "Echo")],
            ..Default::default()
        };
        let preview = preview_input("Echo, Second, Echo", &original.manual_records, false);
        assert_eq!(preview.rows.iter().filter(|row| row.duplicate).count(), 2);
        let mut skip = original.clone();
        add_preview(&mut skip, &preview, false).unwrap();
        assert_eq!(skip.manual_records.len(), 2);
        assert_eq!(skip.manual_records[0], original.manual_records[0]);
        let mut distinct = original.clone();
        add_preview(&mut distinct, &preview, true).unwrap();
        assert_eq!(distinct.manual_records.len(), 4);
        assert_eq!(
            distinct
                .manual_records
                .iter()
                .map(|item| &item.id)
                .collect::<HashSet<_>>()
                .len(),
            4
        );
        let csv = preview_input("name,notes\r\n\"A, B\",ok\r\n,\"bad\"", &[], true);
        assert_eq!(csv.rows[0].name, "A, B");
        assert!(!csv.errors.is_empty());
        assert!(add_preview(&mut distinct, &csv, true).is_err());
        assert_eq!(distinct.manual_records.len(), 4);
        assert!(!preview_input("name\n\"broken", &[], true).errors.is_empty());
        assert!(preview_input("name\n\"A, B\"", &[], true).errors.is_empty());
    }
    #[test]
    fn removed_manual_relationships_and_undo_preserve_history_and_new_journal_events() {
        let mut before = DesktopLocalState {
            manual_records: vec![record("manual:a", "Echo"), record("manual:b", "Echo")],
            played_ids: vec!["manual:a".into()],
            category_overrides: BTreeMap::from([
                (
                    "manual:a".into(),
                    GameAttributes {
                        favorite: Some(true),
                        linked_to: Some("steam:1".into()),
                        ..Default::default()
                    },
                ),
                (
                    "manual:b".into(),
                    GameAttributes {
                        linked_to: Some("manual:a".into()),
                        ..Default::default()
                    },
                ),
            ]),
            collections: vec![Collection {
                id: "shelf".into(),
                name: "Shelf".into(),
                game_ids: vec!["manual:a".into(), "manual:b".into()],
            }],
            history: vec![crate::SpinHistoryItem {
                id: Some("manual:a".into()),
                ..Default::default()
            }],
            ..Default::default()
        };
        let previous = before.clone();
        remove_manual(&mut before, &["manual:a".into()]);
        assert_eq!(before.manual_records, vec![record("manual:b", "Echo")]);
        assert!(before.played_ids.is_empty());
        assert!(!before.category_overrides.contains_key("manual:a"));
        assert_eq!(before.category_overrides["manual:b"].linked_to, None);
        assert_eq!(before.collections[0].game_ids, vec!["manual:b"]);
        assert_eq!(before.history, previous.history);
        let undo = LibraryUndo {
            before: LibrarySnapshot::from_state(&previous),
            after: LibrarySnapshot::from_state(&before),
        };
        before.journal.push(crate::journal::JournalEvent {
            id: "event:new".into(),
            game_id: "manual:b".into(),
            name: "Echo".into(),
            kind: crate::journal::JournalKind::Chosen,
            at: "2026-12-01T01:00:00Z".into(),
            reason: None,
            enjoyed: None,
        });
        let restored = restore_undo(LibrarySnapshot::from_state(&before), &undo).unwrap();
        restored.install(&mut before);
        assert_eq!(before.manual_records, previous.manual_records);
        assert_eq!(before.category_overrides, previous.category_overrides);
        assert_eq!(before.played_ids, previous.played_ids);
        assert_eq!(before.collections, previous.collections);
        assert_eq!(before.history, previous.history);
        assert_eq!(before.journal[0].id, "event:new");
    }
    #[test]
    fn bulk_actions_are_bounded_and_failed_save_never_mutates_accepted_state() {
        let mut before = DesktopLocalState {
            collections: vec![Collection {
                id: "shelf".into(),
                name: "Shelf".into(),
                game_ids: Vec::new(),
            }],
            ..Default::default()
        };
        before.manual_records = (0..1000)
            .map(|i| record(&format!("manual:{i}"), "Same title"))
            .collect();
        let selected = before
            .manual_records
            .iter()
            .map(|record| (record.id.clone(), record.name.clone()))
            .collect::<Vec<_>>();
        let ids = selected
            .iter()
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        let mut next = before.clone();
        apply_status(&mut next, &selected, "played");
        assert_eq!(next.played_ids.len(), 1000);
        assert_eq!(next.journal.len(), 1000);
        apply_status(&mut next, &selected, "played");
        assert_eq!(next.journal.len(), 1000);
        change_collection(&mut next, "shelf", &ids, false).unwrap();
        change_collection(&mut next, "shelf", &ids, false).unwrap();
        assert_eq!(next.collections[0].game_ids.len(), 1000);
        assert!(
            commit_candidate(&before, &next, |_| Err(std::io::Error::other(
                "injected write failure"
            )))
            .is_err()
        );
        assert!(before.played_ids.is_empty());
        assert!(before.collections[0].game_ids.is_empty());
        assert_eq!(before.manual_records.len(), 1000);
        assert!(commit_candidate(&before, &next, |candidate| {
            assert_eq!(candidate.played_ids.len(), 1000);
            Ok(())
        })
        .unwrap());
    }
    #[test]
    fn catalog_search_distinguishes_duplicates_and_stays_bounded_at_5000() {
        let games = (0..5000)
            .map(|i| {
                game(
                    format!("manual:{i:05}"),
                    if i % 2 == 0 {
                        "Shared title"
                    } else {
                        "Other title"
                    },
                    if i % 2 == 0 {
                        SourceId::Manual
                    } else {
                        SourceId::Steamdb
                    },
                )
            })
            .collect::<Vec<_>>();
        let attrs = BTreeMap::new();
        let started = std::time::Instant::now();
        let result = catalog_matches(
            &games,
            "Shared title",
            &CatalogBrowse::default(),
            &attrs,
            &[],
            &[],
        );
        assert_eq!(result.len(), 2500);
        assert!(result.windows(2).all(|pair| pair[0].id < pair[1].id));
        assert_eq!(result.iter().take(PAGE_SIZE).count(), 40);
        let browse = CatalogBrowse {
            scope: "discover".into(),
            source: "steamdb".into(),
            missing: true,
            ..Default::default()
        };
        assert_eq!(
            catalog_matches(&games, "", &browse, &attrs, &[], &[]).len(),
            2500
        );
        assert_eq!(
            catalog_matches(
                &games,
                "",
                &CatalogBrowse {
                    status: "played".into(),
                    ..Default::default()
                },
                &attrs,
                &["manual:00000".into()],
                &[]
            )
            .len(),
            1
        );
        eprintln!("5000 entries, 3 catalog filters: {:?}", started.elapsed());
    }

    #[test]
    fn favorite_and_status_browsing_follow_explicit_links() {
        let entries = vec![
            game("manual:alias".into(), "Same", SourceId::Manual),
            game("steam:42".into(), "Same", SourceId::Steamdb),
            game("steam:43".into(), "Same", SourceId::Steamdb),
        ];
        let attrs = BTreeMap::from([
            (
                "manual:alias".into(),
                GameAttributes {
                    linked_to: Some("steam:42".into()),
                    ..Default::default()
                },
            ),
            (
                "steam:42".into(),
                GameAttributes {
                    favorite: Some(true),
                    status: Some("saved".into()),
                    ..Default::default()
                },
            ),
        ]);
        for status in ["favorite", "saved"] {
            let browse = CatalogBrowse {
                status: status.into(),
                ..Default::default()
            };
            let rows = catalog_matches(&entries, "", &browse, &attrs, &[], &[]);
            assert_eq!(
                rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
                ["manual:alias", "steam:42"]
            );
        }
    }
    #[test]
    fn reset_details_preserves_status_learning_and_identity_link() {
        let mut attr = GameAttributes {
            genres: Some(vec!["shooter".into()]),
            play_modes: Some(vec!["single-player".into()]),
            platforms: Some(vec!["windows".into()]),
            owned: Some(true),
            installed: Some(false),
            session_minutes: Some(24),
            players: Some(2),
            tags: Some(vec!["calm".into()]),
            cover: Some("https://example.com/cover.jpg".into()),
            favorite: Some(true),
            enjoyed: Some(false),
            status: Some("playing".into()),
            snooze_until: Some("2026-12-31T00:00:00Z".into()),
            linked_to: Some("steam:42".into()),
            updated_at: Some("2026-12-18T00:00:00Z".into()),
        };
        clear_metadata_overrides(&mut attr);
        assert_eq!(
            attr,
            GameAttributes {
                favorite: Some(true),
                enjoyed: Some(false),
                status: Some("playing".into()),
                snooze_until: Some("2026-12-31T00:00:00Z".into()),
                linked_to: Some("steam:42".into()),
                updated_at: Some("2026-12-18T00:00:00Z".into()),
                ..Default::default()
            }
        );
    }
}
