use dioxus::prelude::*;
use rand::RngExt;
use tokio::time::{sleep, Duration};

pub(crate) mod settings;

use crate::{
    engine::{
        pick_weighted_index, spin_target_rotation, take_spin_result, SelectionMode, SpinOperation,
    },
    format_odds, localize_source_chain, parse_ui_lang,
    provenance::{
        observe_sources, InstallationStatus, LauncherId, OwnershipStatus, ScanEvidence,
        ScanEvidenceKind, SourceId,
    },
    tr, SpinHistoryItem, UiLang, WeightedPoolGame,
};

fn evidence_label(lang: UiLang, evidence: ScanEvidence) -> String {
    let kind = match evidence.kind {
        ScanEvidenceKind::Manifest => tr(lang, "manifest and directory", "manifiesto y carpeta"),
        ScanEvidenceKind::ManifestMissingInstall => tr(
            lang,
            "manifest; install unverified",
            "manifiesto; instalación sin comprobar",
        ),
        ScanEvidenceKind::DirectoryName => tr(lang, "directory name", "nombre de carpeta"),
        #[cfg(feature = "deep-shortcut-scan")]
        ScanEvidenceKind::ShortcutName => tr(lang, "shortcut name", "nombre de acceso directo"),
    };
    let launcher = match evidence.launcher {
        LauncherId::Steam => Some("Steam"),
        LauncherId::Epic => Some("Epic"),
        LauncherId::Gog => Some("GOG"),
        LauncherId::Ubisoft => Some("Ubisoft"),
        LauncherId::Xbox => Some("Xbox"),
        LauncherId::Generic => None,
    };
    match (launcher, lang) {
        (Some(launcher), UiLang::En) => format!("{launcher} {kind}"),
        (Some(launcher), UiLang::Es) => format!("{kind} ({launcher})"),
        (None, _) => kind.to_string(),
    }
}

pub(crate) fn availability_summary(
    lang: UiLang,
    source_ids: &[SourceId],
    scan_evidence: &[ScanEvidence],
) -> String {
    let observations = observe_sources(source_ids, scan_evidence);
    let ownership = match observations.ownership {
        OwnershipStatus::Unknown => tr(lang, "Ownership unknown", "Propiedad desconocida"),
        OwnershipStatus::ObservedSteamImport => tr(
            lang,
            "Steam ownership reported by import",
            "Propiedad en Steam indicada por la importacion",
        ),
    };
    let installation = match observations.installation {
        InstallationStatus::Unknown => {
            tr(lang, "Installation unknown", "Instalacion desconocida").to_string()
        }
        InstallationStatus::Candidate if observations.scan_evidence.is_empty() => tr(
            lang,
            "Local installation candidate (unverified)",
            "Posible instalacion local (sin verificar)",
        )
        .to_string(),
        InstallationStatus::Candidate => format!(
            "{}: {} ({})",
            tr(
                lang,
                "Local installation candidate",
                "Posible instalacion local"
            ),
            observations
                .scan_evidence
                .into_iter()
                .map(|evidence| evidence_label(lang, evidence))
                .collect::<Vec<_>>()
                .join(", "),
            tr(lang, "unverified", "sin verificar"),
        ),
    };
    if observations.trend_sources.is_empty() {
        format!("{ownership} · {installation}")
    } else {
        format!(
            "{} · {ownership} · {installation}",
            tr(lang, "Trend listing", "En lista de tendencias")
        )
    }
}

fn personal_availability(
    lang: UiLang,
    attributes: &crate::categories::GameAttributes,
    reported_by_steam: bool,
) -> Option<String> {
    if attributes.owned.is_none() && attributes.installed.is_none() {
        return None;
    }
    let ownership = match attributes.owned {
        Some(true) => tr(lang, "You own this", "Lo tienes"),
        Some(false) => tr(lang, "You don’t own this", "No lo tienes"),
        None if reported_by_steam => tr(lang, "Steam import", "Importado de Steam"),
        None => tr(lang, "Ownership unknown", "Propiedad desconocida"),
    };
    let installation = match attributes.installed {
        Some(true) => tr(lang, "Installed", "Instalado"),
        Some(false) => tr(lang, "Not installed", "Sin instalar"),
        None => tr(lang, "Installation unknown", "Instalación desconocida"),
    };
    Some(format!(
        "{} · {ownership} · {installation}",
        tr(lang, "Your library now", "Tu biblioteca actual")
    ))
}

fn winner_availability(lang: UiLang, winner: &str, display: Option<&SpinOperation>) -> String {
    display
        .filter(|operation| operation.winner.display_name == winner)
        .map(|operation| {
            let evidence = operation
                .eligible
                .get(operation.winner_index)
                .map_or(&[][..], |game| game.scan_evidence.as_slice());
            availability_summary(lang, &operation.winner.source_ids, evidence)
        })
        .unwrap_or_else(|| availability_summary(lang, &[], &[]))
}

#[cfg(test)]
mod availability_tests {
    use super::{availability_summary, winner_availability};
    use crate::{
        engine::SpinOperation,
        provenance::{LauncherId, ScanEvidence, ScanEvidenceKind, SourceId},
        UiLang, WeightedPoolGame,
    };

    #[test]
    fn personal_observations_take_precedence_without_inventing_an_install() {
        let mut authored = crate::categories::GameAttributes::default();
        assert_eq!(
            super::personal_availability(UiLang::En, &authored, true),
            None
        );
        authored.owned = Some(false);
        assert_eq!(
            super::personal_availability(UiLang::En, &authored, true).as_deref(),
            Some("Your library now · You don’t own this · Installation unknown")
        );
        authored.owned = None;
        authored.installed = Some(true);
        assert_eq!(
            super::personal_availability(UiLang::Es, &authored, false).as_deref(),
            Some("Tu biblioteca actual · Propiedad desconocida · Instalado")
        );
    }

    #[test]
    fn copy_keeps_trends_imports_and_uncertain_scan_results_distinct() {
        assert_eq!(
            availability_summary(UiLang::En, &[SourceId::Steamcharts], &[]),
            "Trend listing · Ownership unknown · Installation unknown"
        );
        assert_eq!(
            availability_summary(UiLang::En, &[SourceId::SteamImport], &[]),
            "Steam ownership reported by import · Installation unknown"
        );
        assert_eq!(
            availability_summary(
                UiLang::En,
                &[SourceId::Steamcharts, SourceId::SteamImport],
                &[]
            ),
            "Trend listing · Steam ownership reported by import · Installation unknown"
        );
        let evidence = ScanEvidence {
            launcher: LauncherId::Generic,
            kind: ScanEvidenceKind::DirectoryName,
        };
        assert_eq!(
            availability_summary(UiLang::En, &[SourceId::Scan], &[evidence]),
            "Ownership unknown · Local installation candidate: directory name (unverified)"
        );
        assert_eq!(
            availability_summary(UiLang::En, &[SourceId::Scan], &[]),
            "Ownership unknown · Local installation candidate (unverified)"
        );
        assert_eq!(
            availability_summary(UiLang::Es, &[SourceId::Scan], &[evidence]),
            "Propiedad desconocida · Posible instalacion local: nombre de carpeta (sin verificar)"
        );
        assert_eq!(
            availability_summary(UiLang::En, &[], &[]),
            "Ownership unknown · Installation unknown"
        );
    }

    #[test]
    fn winner_copy_uses_frozen_spin_evidence_only_for_that_winner() {
        let pool = [WeightedPoolGame {
            id: "source:scan:echo harbor".into(),
            name: "Echo Harbor".into(),
            display_name: "Echo Harbor".into(),
            sources: vec!["Scanned".into()],
            source_ids: vec![SourceId::Scan],
            scan_evidence: vec![ScanEvidence {
                launcher: LauncherId::Steam,
                kind: ScanEvidenceKind::Manifest,
            }],
            metadata_observations: vec![],
            weight: 1.0,
        }];
        let spin = SpinOperation::new(1, &pool, &[1.0], 0, &[], "", "");
        assert!(winner_availability(UiLang::En, "Echo Harbor", Some(&spin))
            .contains("Steam manifest and directory (unverified)"));
        assert_eq!(
            winner_availability(UiLang::En, "Other Game", Some(&spin)),
            "Ownership unknown · Installation unknown"
        );
    }
}

pub(crate) fn render_task_header(
    lang: UiLang,
    platform_label: &'static str,
    status: &str,
    mut ui_lang: Signal<UiLang>,
    mut theme: Signal<String>,
    mut task: Signal<String>,
    mut settings_section: Signal<String>,
) -> Element {
    let tabs = [
        ("tonight", tr(lang, "Tonight", "Esta noche")),
        ("library", tr(lang, "Library", "Biblioteca")),
        ("journal", tr(lang, "Journal", "Diario")),
        ("settings", tr(lang, "Settings", "Ajustes")),
    ];
    rsx! {
        header { class: "room-header",
            div { class: "room-brand",
                strong { "WhatShouldIPlay" }
                span { {tr(lang, "The Game Room", "Sala de juegos")} }
            }
            nav { "aria-label": tr(lang, "Workspace", "Espacio de trabajo"),
                for (id, label) in tabs {
                    button {
                        class: if task() == id { "nav-tab active" } else { "nav-tab" },
                        "aria-current": if task() == id { "page" } else { "false" },
                        onclick: move |_| {
                            task.set(id.into());
                            if id == "library" { settings_section.set("library".into()); }
                            else if id == "settings" { settings_section.set("sources".into()); }
                        },
                        "{label}"
                    }
                }
            }
            div { class: "room-preferences",
                select {
                    "aria-label": tr(lang, "Language", "Idioma"),
                    value: if matches!(lang, UiLang::Es) { "es" } else { "en" },
                    oninput: move |event| ui_lang.set(parse_ui_lang(&event.value())),
                    option { value: "en", "English" }
                    option { value: "es", "Español" }
                }
                select {
                    "aria-label": tr(lang, "Theme", "Tema"),
                    value: "{theme}",
                    oninput: move |event| theme.set(event.value()),
                    option { value: "system", {tr(lang, "System", "Sistema")} }
                    option { value: "light", {tr(lang, "Light", "Claro")} }
                    option { value: "dark", {tr(lang, "Dark", "Oscuro")} }
                    option { value: "high-contrast", {tr(lang, "High contrast", "Alto contraste")} }
                }
            }
        }
        p { class: "room-status", role: "status", "{platform_label} · {status}" }
    }
}

fn set_status(
    id: &str,
    status: &str,
    mut played: Signal<Vec<String>>,
    mut completed: Signal<Vec<String>>,
) {
    let mut next_played = played();
    let mut next_completed = completed();
    next_played.retain(|value| value != id);
    next_completed.retain(|value| value != id);
    match status {
        "played" => next_played.push(id.to_string()),
        "completed" => next_completed.push(id.to_string()),
        _ => {}
    }
    played.set(next_played);
    completed.set(next_completed);
}

fn game_status_actions(
    lang: UiLang,
    id: &str,
    name: &str,
    journal: crate::journal::JournalState,
    mut attributes: Signal<std::collections::BTreeMap<String, crate::categories::GameAttributes>>,
    played: Signal<Vec<String>>,
    completed: Signal<Vec<String>>,
) -> Element {
    let current = if completed().iter().any(|value| value == id) {
        "completed"
    } else if played().iter().any(|value| value == id) {
        "played"
    } else {
        "eligible"
    };
    let choices = [
        ("eligible", tr(lang, "Eligible", "Disponible")),
        ("played", tr(lang, "Played", "Jugado")),
        ("completed", tr(lang, "Completed", "Completado")),
    ];
    let id = id.to_string();
    let name = name.to_string();
    rsx! {
        label { class: "status-choice",
            span { {tr(lang, "Status", "Estado")} }
            select {
                value: "{current}",
                onchange: move |event| {
                    let value=event.value();
                    set_status(&id,&value,played,completed);
                    let kind=match value.as_str(){"played"=>Some(crate::journal::JournalKind::Played),"completed"=>Some(crate::journal::JournalKind::Completed),_=>None};
                    if let Some(kind)=kind{
                        crate::journal::append_event(journal,&id,&name,kind,None,None);
                        if kind==crate::journal::JournalKind::Completed{if let Some(item)=attributes.write().get_mut(&id){item.status=None;}}
                    }
                },
                for (value, name) in choices {
                    option { value: "{value}", "{name}" }
                }
            }
        }
    }
}

pub(crate) fn render_library_catalog(
    lang: UiLang,
    games: &[WeightedPoolGame],
    mut query: Signal<String>,
    mut page: Signal<usize>,
    played: Signal<Vec<String>>,
    completed: Signal<Vec<String>>,
    mut overrides: Signal<std::collections::BTreeMap<String, crate::categories::GameAttributes>>,
    mut editing: Signal<Option<String>>,
    journal: crate::journal::JournalState,
    collections: crate::collections::CollectionState,
    manual_controls: crate::library_edit::ManualControls,
    data: crate::DesktopDataState,
    all_catalog: &[WeightedPoolGame],
    mut link_target: Signal<String>,
    metadata_editor: crate::metadata_details::MetadataEditor,
) -> Element {
    let search = query().to_lowercase();
    let matching: Vec<_> = games
        .iter()
        .filter(|game| {
            game.name.to_lowercase().contains(&search)
                || game
                    .sources
                    .iter()
                    .any(|source| source.to_lowercase().contains(&search))
        })
        .collect();
    const PAGE_SIZE: usize = 100;
    let page_count = matching.len().div_ceil(PAGE_SIZE).max(1);
    let current_page = page().min(page_count - 1);
    rsx! {
        section { class: "panel catalog",
            h1 { {tr(lang, "Your library", "Tu biblioteca")} }
            label { class: "catalog-search",
                span { {tr(lang, "Search games or sources", "Buscar juegos o fuentes")} }
                input { r#type: "search", value: "{query}", oninput: move |event| {query.set(event.value());page.set(0);} }
            }
            p { class: "muted", {format!("{} / {}", matching.len(), games.len())} }
            {crate::library_edit::render_bulk(lang,manual_controls,data,&matching)}
            if matching.is_empty() {
                p { class: "muted", {tr(lang, "No games match. Add titles or import a source below.", "No hay coincidencias. Añade títulos o importa una fuente.")} }
            }
            ul { class: "catalog-list",
                for game in matching.iter().skip(current_page*PAGE_SIZE).take(PAGE_SIZE) {
                    li { key: "{game.id}", class: "catalog-row",
                        div {
                            strong { "{game.display_name}" }
                            p { class: "muted", {localize_source_chain(lang, &game.sources.join(" + "))} }
                            small { "{availability_summary(lang, &game.source_ids, &game.scan_evidence)}" }
                            small {{crate::metadata_details::category_summary(lang,game,overrides().get(&game.id))}}
                            if overrides().get(&game.id).and_then(|value|value.linked_to.as_ref()).is_some(){p {class:"muted",{tr(lang,"Explicitly linked identity (one candidate in Tonight)","Identidad vinculada explícitamente (un candidato esta noche)")}}}
                        }
                        div {
                            {game_status_actions(lang, &game.id,&game.name,journal,overrides,played,completed)}
                            {crate::collections::render_membership(lang,collections,&game.id)}
                            {crate::library_edit::render_manual_row(lang,manual_controls,data,game)}
                            {
                                let id=game.id.clone();
                                rsx!{button{class:"ghost",onclick:move |_|{link_target.set(String::new());metadata_editor.reset();editing.set(Some(id.clone()));},{tr(lang,"Game details / edit","Detalles / editar")}}}
                            }
                        }
                        if editing().as_deref()==Some(&game.id) {
                            div {class:"category-editor",
                                {
                                    let id=game.id.clone();
                                    let observed=(overrides)();
                                    let current=observed.get(&id).cloned().unwrap_or_default();
                                    let inferred=crate::categories::Categories::for_game(game,Some(&current));
                                    let genre_id=id.clone();
                                    let mode_id=id.clone();
                                    rsx!{
                                        {crate::metadata_details::render_details(lang,game,overrides,metadata_editor)}
                                        p {class:"muted", {tr(lang,"Explicit user categories override provider classifications for that dimension.","Las categorías indicadas por ti sustituyen los datos del proveedor en esa dimensión.")}}
                                        {crate::categories::render_category_group(lang,tr(lang,"Genre","Género"),&crate::categories::taxonomy().genres,inferred.genres.into_iter().collect(),move |values|{let mut all=overrides.write();let item=all.entry(genre_id.clone()).or_default();item.genres=Some(values);item.updated_at=Some(crate::current_timestamp());})}
                                        {crate::categories::render_category_group(lang,tr(lang,"Play mode","Modo de juego"),&crate::categories::taxonomy().play_modes,inferred.play_modes.into_iter().collect(),move |values|{let mut all=overrides.write();let item=all.entry(mode_id.clone()).or_default();item.play_modes=Some(values);item.updated_at=Some(crate::current_timestamp());})}
                                        {crate::filters::render_game_context(lang,&id,overrides)}
                                        {crate::identity::render_link_editor(lang,game,all_catalog,overrides,link_target)}
                                        button {class:"ghost",onclick:move |_|{if let Some(value)=overrides.write().get_mut(&id){value.genres=None;value.play_modes=None;}},{tr(lang,"Restore provider categories","Restaurar categorías del proveedor")}}
                                        button {class:"ghost",onclick:move |_|editing.set(None),{tr(lang,"Done","Listo")}}
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if page_count>1 {
                div {class:"button-row",
                    button {class:"ghost",disabled:current_page==0,onclick:move |_|page.set(current_page-1),{tr(lang,"Previous page","Página anterior")}}
                    span { {format!("{} / {}",current_page+1,page_count)} }
                    button {class:"ghost",disabled:current_page+1>=page_count,onclick:move |_|page.set(current_page+1),{tr(lang,"Next page","Página siguiente")}}
                }
            }
        }
    }
}

pub(crate) fn render_wheel_panel(
    lang: UiLang,
    spin_pool: Vec<WeightedPoolGame>,
    cooldown_exhausted: bool,
    base_count: usize,
    filter_excluded_count: usize,
    snoozed_count: usize,
    status_excluded_count: usize,
    cooldown_excluded_count: usize,
    mut cooldown_spins: Signal<usize>,
    wheel_labels: Vec<(f64, f64, String)>,
    wheel_rotation: Signal<f64>,
    spinning: Signal<bool>,
    spin_transition: &str,
    spin_duration_ms: f64,
    wheel_background: &str,
    weighted_mode: Signal<bool>,
    adaptive_recommendations: Signal<bool>,
    adaptive_spin_weights: Vec<f64>,
    spin_jitter_ratio: f64,
    spin_revolutions: f64,
    display_spin: Signal<Option<SpinOperation>>,
    pending_spin: Signal<Option<SpinOperation>>,
    next_spin_id: Signal<u64>,
    winner: Signal<String>,
    winner_sources: Signal<String>,
    winner_odds: Signal<f64>,
    spin_history: Signal<Vec<SpinHistoryItem>>,
    local_storage_error: Signal<Option<String>>,
    played_ids: Signal<Vec<String>>,
    completed_ids: Signal<Vec<String>>,
    journal: crate::journal::JournalState,
    attributes: Signal<std::collections::BTreeMap<String, crate::categories::GameAttributes>>,
    manual_records: Signal<Vec<crate::ManualGameRecord>>,
    mut result_dismissed: Signal<bool>,
    shortlist: crate::shortlist::ShortlistState,
    catalog: &[WeightedPoolGame],
    scan: crate::scan::ScanState,
    mut launch_session: Signal<crate::steam_launch::LaunchSession>,
    mut active_task: Signal<String>,
    mut active_settings_section: Signal<String>,
    spin_button_label: &'static str,
    you_should_play_label: &'static str,
) -> Element {
    let display = display_spin();
    let eligible_count = spin_pool.len();
    let visible_count = display
        .as_ref()
        .map_or(spin_pool.len(), |operation| operation.eligible.len());
    let visible_labels = display.as_ref().map_or_else(
        || wheel_labels.clone(),
        |operation| operation.wheel_labels.clone(),
    );
    let visible_background = display.as_ref().map_or_else(
        || wheel_background.to_string(),
        |operation| operation.wheel_background.clone(),
    );
    let visible_transition = display.as_ref().map_or_else(
        || spin_transition.to_string(),
        |operation| operation.transition.clone(),
    );
    let result_id = display
        .as_ref()
        .and_then(|operation| operation.winner.id.clone())
        .or_else(|| spin_history().first().and_then(|item| item.id.clone()));
    let winner_name = winner();
    let personal_note = result_id.as_ref().and_then(|id| {
        let map = attributes.read();
        if map.is_empty() {
            return None;
        }
        let current = crate::identity::canonical_identity(id, &map);
        let resolved = crate::identity::canonical_attributes(&map);
        let authored = resolved.get(&current)?;
        let imported = catalog
            .iter()
            .any(|game| game.id == current && game.source_ids.contains(&SourceId::SteamImport));
        personal_availability(lang, authored, imported)
    });
    let winner_availability = if let Some(note) = personal_note {
        note
    } else if display.is_some() {
        winner_availability(lang, &winner_name, display.as_ref())
    } else {
        spin_history()
            .first()
            .map(|item| availability_summary(lang, &item.source_ids, &[]))
            .unwrap_or_default()
    };
    let result_url = display
        .as_ref()
        .and_then(|operation| operation.winner.url.clone())
        .or_else(|| spin_history().first().and_then(|item| item.url.clone()))
        .and_then(|value| crate::safe_game_page(&value));
    let start_background = wheel_background.to_string();
    let start_transition = spin_transition.to_string();
    let current_total = adaptive_spin_weights.iter().sum::<f64>();
    let current_candidates = spin_pool
        .iter()
        .zip(&adaptive_spin_weights)
        .take(60)
        .map(|(game, weight)| {
            let total = current_total;
            (
                game.display_name.clone(),
                if total > 0.0 { weight / total } else { 0.0 },
            )
        })
        .collect::<Vec<_>>();
    let empty = spin_pool.is_empty();
    let shortlist_pool = spin_pool.clone();
    let shortlist_weights = adaptive_spin_weights.clone();
    let begin_spin = move |instant: bool, chosen_index: Option<usize>| {
        start_spin(
            &spin_pool,
            weighted_mode(),
            adaptive_recommendations(),
            &adaptive_spin_weights,
            &wheel_labels,
            &start_background,
            &start_transition,
            spin_duration_ms,
            spin_jitter_ratio,
            spin_revolutions,
            wheel_rotation,
            spinning,
            display_spin,
            pending_spin,
            next_spin_id,
            winner,
            winner_sources,
            winner_odds,
            spin_history,
            journal,
            result_dismissed,
            instant,
            chosen_index,
        )
    };
    let begin_instant = begin_spin.clone();
    let begin_shortlist = begin_spin.clone();
    let selected_shortlist = display
        .as_ref()
        .map(|operation| &operation.winner)
        .is_some_and(|entry| entry.choice_method.as_deref() == Some("shortlist"))
        || spin_history()
            .first()
            .is_some_and(|entry| entry.choice_method.as_deref() == Some("shortlist"));
    let receipt_key = spin_history()
        .first()
        .and_then(|entry| entry.spun_at.clone())
        .unwrap_or_default();
    let focus_new_receipt = display.is_some();
    // A shortlist has no spin button. Use the active mode when a receipt
    // closes in that view, or if the draw exhausted the eligible pool.
    const RESTORE_PICKER: &str = "(document.querySelector('[data-couch-pick]:enabled') || document.querySelector('[data-choice-modes] [aria-pressed=true]:enabled') || document.querySelector('.nav-tab.active'))?.focus();";

    rsx! {
        section { class: "panel panel-primary",
            h2 { "{tr(lang, \"Wheel\", \"Ruleta\")}" }
            p { class: "muted", "{tr(lang, \"Current pool\", \"Pool actual\")}: {eligible_count} {tr(lang, \"unique games\", \"juegos unicos\")}" }
            if display.is_some() && !spinning() && visible_count != eligible_count {
                p {class:"muted",{tr(lang,"The wheel shows the last reveal. Your next pick uses the current eligible pool.","La ruleta muestra el último resultado. La próxima elección usa los juegos disponibles actuales.")}}
            }
            if cooldown_exhausted {
                p { class: "muted", "{tr(lang, \"The recent-game cooldown excludes every remaining game.\", \"El enfriamiento excluye todos los juegos restantes.\")}" }
            }
            p { class: "muted", {format!("{} {} · {} {} · {} {} · {} {} · {} {}", base_count, tr(lang, "in selected sources", "en fuentes seleccionadas"),filter_excluded_count,tr(lang,"excluded by filters","excluidos por filtros"),snoozed_count,tr(lang,"snoozed","pospuestos"), status_excluded_count, tr(lang, "excluded by status", "excluidos por estado"), cooldown_excluded_count, tr(lang, "recent","recientes"))} }
            if cooldown_exhausted {
                button { class: "ghost", onclick: move |_| cooldown_spins.set(0), {tr(lang, "Remove cooldown", "Quitar enfriamiento")} }
            }
            {crate::shortlist::render_switch(lang,shortlist,spinning())}
            if (shortlist.showing)(){
                {crate::shortlist::render_shortlist(lang,shortlist,&shortlist_pool,&shortlist_weights,catalog,attributes,spinning,move |index|begin_shortlist(true,Some(index)))}
            }
            if !(shortlist.showing)(){
            div { class: "button-row",
                button {
                    "data-couch-pick":"true",disabled:spinning()||empty,
                    onclick:move |_|begin_spin(false,None),
                    "{spin_button_label}"
                }
                button {class:"ghost",disabled:spinning()||empty,onclick:move |_|begin_instant(true,None),{tr(lang,"Instant pick","Elegir al instante")}}
                if spinning() { button {class:"ghost",onclick:move |_|{
                    if let Some(operation)=pending_spin(){finalize_spin_result(operation.id,spinning,pending_spin,winner,winner_sources,winner_odds,spin_history,journal,result_dismissed);}
                },{tr(lang,"Skip reveal","Saltar animación")}} }
            }
            }
            if empty && base_count>0 {
                p{role:"status",{tr(lang,"No eligible games under your current rules. Review the exclusions, status, snooze and cooldown above before changing a constraint.","No hay juegos elegibles con tus reglas actuales. Revisa las exclusiones, estados, aplazamientos y pausa antes de cambiar una restricción.")}}
            }
            if empty && base_count==0 {
                section { class: "import-empty-state",
                    div { class: "import-empty-state-copy",
                        p { class: "kicker", "{tr(lang, \"Quick Start\", \"Inicio rapido\")}" }
                        h3 { "{tr(lang, \"Start by building a pool\", \"Empieza creando un pool\")}" }
                        p { class: "muted", "{tr(lang, \"No games are ready to spin yet. Add manual picks, import Steam ownership, or scan local libraries from here.\", \"Todavia no hay juegos listos para girar. Agrega picks manuales, importa tu biblioteca de Steam o escanea bibliotecas locales desde aqui.\")}" }
                    }
                    div { class: "import-empty-grid",
                        button {
                            class: "ghost import-empty-card",
                            onclick: move |_| {
                                active_task.set("library".to_string());
                                active_settings_section.set("library".to_string());
                            },
                            strong { "{tr(lang, \"Add manual games\", \"Agregar juegos manuales\")}" }
                            span { "{tr(lang, \"Open Library tools and paste your shortlist.\", \"Abre las herramientas de Biblioteca y pega tu lista corta.\")}" }
                        }
                        button {
                            class: "ghost import-empty-card",
                            onclick: move |_| {
                                active_task.set("settings".to_string());
                                active_settings_section.set("sources".to_string());
                            },
                            strong { "{tr(lang, \"Import Steam account\", \"Importar cuenta de Steam\")}" }
                            span { "{tr(lang, \"Open Sources and pull owned games with your Steam Web API credentials.\", \"Abre Fuentes y trae juegos propios con tus credenciales de Steam Web API.\")}" }
                        }
                        button {
                            class: "ghost import-empty-card",
                            onclick: move |_| {
                                active_task.set("library".to_string());
                                active_settings_section.set("library".to_string());
                            },
                            strong { "{tr(lang, \"Scan local libraries\", \"Escanear bibliotecas locales\")}" }
                            span { "{tr(lang, \"Review approved folders and scan local libraries.\", \"Revisa las carpetas aprobadas y escanea bibliotecas locales.\")}" }
                        }
                    }
                }
            }
            if let Some(error) = local_storage_error() {
                p { role: "alert", "{crate::localization::storage_notice(lang,&error)}" }
            }
            if !winner().is_empty() && result_dismissed(){
                button{class:"ghost",onclick:move |_|result_dismissed.set(false),{tr(lang,"Show last result","Mostrar último resultado")}}
            }
            if !winner().is_empty() && !result_dismissed() {
                div { key:"{receipt_key}", class: "winner winner-rich", role: "region", tabindex:"-1","data-wsip-result":"true","aria-label":tr(lang,"Chosen game result","Resultado de juego elegido"),
                    onmounted:move |event|async move {if focus_new_receipt{let _=event.data().set_focus(true).await;}},
                    onkeydown:move |event|{if event.key()==Key::Escape{launch_session.write().cancel();result_dismissed.set(true);document::eval(RESTORE_PICKER);}},
                    button{class:"ghost",onclick:move |_|{launch_session.write().cancel();result_dismissed.set(true);document::eval(RESTORE_PICKER);},{tr(lang,"Close result","Cerrar resultado")}}
                    p { "{you_should_play_label}" }
                    strong { "{winner}" }
                    p { "{tr(lang, \"Sources\", \"Fuentes\")}" }
                    div { class: "source-chip-row",
                        for source in winner_sources().split('+') {
                            span {
                                class: "source-chip",
                                "data-source": source_chip_attr(source),
                                "{source_label_for_display(lang, source)}"
                            }
                        }
                    }
                    p { class: "muted", "{winner_availability}" }
                    p { {format!("{}: {}", if selected_shortlist{tr(lang,"Wheel odds (your shortlist choice)","Probabilidad de ruleta (tu elección de lista)")}else{tr(lang,"Odds this spin","Probabilidad en este giro")}, format_odds(lang,winner_odds()))} }
                    if let Some(id) = result_id {
                        if id.starts_with("manual:")&&!manual_records().iter().any(|record|record.id==id){p{class:"muted",{tr(lang,"This manual game was removed from your library. Restore it to edit outcomes.","Este juego manual se eliminó de tu biblioteca. Restáuralo para editar resultados.")}}}else{
                        {game_status_actions(lang, &id,&winner_name,journal,attributes,played_ids,completed_ids)}
                        {crate::journal::render_result_actions(lang,journal,attributes,&id,&winner_name)}
                        }
                        {crate::steam_launch::render_steam_launch(lang,scan,launch_session,spin_history,active_task,spinning,result_dismissed)}
                        if let Some(app_id)=id.strip_prefix("steam:").and_then(|value|value.parse::<u32>().ok()).filter(|app_id|*app_id>0&&id==format!("steam:{app_id}")){
                            a {href:"https://store.steampowered.com/app/{app_id}",target:"_blank",rel:"noopener noreferrer",{tr(lang,"Steam game page","Página del juego en Steam")}}
                        }else if let Some(url)=result_url {
                            a {href:"{url}",target:"_blank",rel:"noopener noreferrer",{tr(lang,"Open game page","Abrir página del juego")}}
                        }else{
                            p { class: "muted", {tr(lang, "Open the game in your launcher when ready.", "Abre el juego en tu plataforma cuando quieras.")} }
                        }
                    }
                }
            }
            if !(shortlist.showing)(){
            if visible_count > 50 {
                p {class:"muted", {tr(lang,"Large pool: the compact brass reveal is decorative. The chosen ID and odds come from the full eligible pool.","Grupo grande: la representación compacta es decorativa. El juego elegido y sus probabilidades provienen de todos los candidatos.")}}
            }
            div { class: "wheel-stage",
                div { class: "wheel-stage-glow" }
                div { class: "wheel-stage-ring" }
                div { class: "wheel-shell",
                    div { class: "wheel-pointer" }
                    div {
                        class: "wheel",
                        style: format!(
                            "--rotation:{}deg;--transition:{};--wheel-bg:{};",
                            if visible_count == 0 { 0.0 } else { wheel_rotation() },
                            if spinning() { &visible_transition } else { "none" },
                            if visible_count == 0 { "var(--paper)" } else { &visible_background }
                        ),
                        ontransitionend: move |_| {
                            if let Some(operation) = pending_spin() {
                                finalize_spin_result(
                                    operation.id,
                                    spinning,
                                    pending_spin,
                                    winner,
                                    winner_sources,
                                    winner_odds,
                                    spin_history,
                                    journal,
                                    result_dismissed,
                                );
                            }
                        },
                        if visible_count > 0 { div { class: "wheel-hub", ontransitionend: move |event| event.stop_propagation() } }
                        if visible_count == 0 {
                            div { class: "wheel-empty",
                                {if base_count > 0 {
                                    tr(lang,"No eligible games","Sin juegos elegibles")
                                } else {
                                    tr(lang,"Add games to begin","Agrega juegos para empezar")
                                }}
                            }
                        } else if visible_count <= 50 {
                            for (index, (label_angle, label_flip, game_name)) in visible_labels.iter().enumerate() {
                                div {
                                    class: if index % 2 == 0 { "wheel-label light-label" } else { "wheel-label dark-label" },
                                    ontransitionend: move |event| event.stop_propagation(),
                                    style: format!(
                                        "--label-angle:{}deg;--label-flip:{}deg;",
                                        label_angle,
                                        label_flip
                                    ),
                                    span { "{game_name}" }
                                }
                            }
                        }
                    }
                }
                p { class: "wheel-caption", "{tr(lang, \"Equal-sized slices are a visual reveal. Draw odds follow your selection rules.\", \"Las secciones iguales son una representación visual. Las probabilidades siguen tus reglas.\")}" }
            }
            }
            if !current_candidates.is_empty(){
                details {class:"pool-preview",summary { {format!("{} ({})",tr(lang,"Eligible games and odds","Juegos disponibles y probabilidades"),eligible_count)} }
                    ol {for (name,odds) in current_candidates{li {"{name} · {format_odds(lang,odds)}"}}}
                    if eligible_count>60{p {class:"muted",{tr(lang,"First 60 shown. Every eligible candidate participates in the draw.","Se muestran los primeros 60. Todos los candidatos participan en la elección.")}}}
                }
            }

        }
    }
}

pub(crate) fn render_spin_history_panel(
    lang: UiLang,
    mut entries: Signal<Vec<SpinHistoryItem>>,
    mut undo: Signal<Option<Vec<SpinHistoryItem>>>,
) -> Element {
    let history = entries();
    rsx! {
        section { class: "panel",
            h2 { "{tr(lang, \"Spin History\", \"Historial de giros\")}" }
            if history.is_empty() {
                p { class: "muted", "{tr(lang, \"No spins yet.\", \"Aun no hay giros.\")}" }
            } else {
                ul { class: "history-list",
                    for entry in history.iter() {
                        li {
                            div {
                                strong { "{entry.display_name}" }
                                small { "{localize_source_chain(lang, &entry.sources)}" }
                                small { "{availability_summary(lang, &entry.source_ids, &[])}" }
                            }
                            span { "{format_odds(lang,entry.odds)}" }
                        }
                    }
                }
            }
            div {class:"button-row",
                button {class:"ghost",disabled:history.is_empty(),onclick:move |_|{undo.set(Some(entries()));entries.set(Vec::new());},{tr(lang,"Clear History","Limpiar historial")}}
                if undo().is_some() && history.is_empty(){button {class:"ghost",onclick:move |_|{if let Some(previous)=undo(){entries.set(previous);undo.set(None);}},{tr(lang,"Undo history clear","Deshacer borrado de historial")}}}
            }
        }
    }
}

fn source_chip_attr(source: &str) -> &'static str {
    match source.trim() {
        "SteamCharts" => "steamcharts",
        "SteamDB" => "steamdb",
        "TwitchMetrics" => "twitchmetrics",
        "itch.io" => "itchio",
        "Steam Import" => "steamImport",
        "Manual" => "manual",
        "Scanned" => "scan",
        _ => "unknown",
    }
}

fn source_label_for_display(lang: UiLang, source: &str) -> &'static str {
    match source.trim() {
        "SteamCharts" => tr(lang, "SteamCharts", "SteamCharts"),
        "SteamDB" => tr(lang, "SteamDB", "SteamDB"),
        "TwitchMetrics" => tr(lang, "TwitchMetrics", "TwitchMetrics"),
        "itch.io" => "itch.io",
        "Steam Import" => tr(lang, "Steam Import", "Importacion Steam"),
        "Manual" => tr(lang, "Manual", "Manual"),
        "Scanned" => tr(lang, "Scanned", "Escaneado"),
        _ => tr(lang, "Unknown", "Desconocido"),
    }
}

fn start_spin(
    spin_pool: &[WeightedPoolGame],
    weighted_mode: bool,
    adaptive_recommendations: bool,
    adaptive_spin_weights: &[f64],
    wheel_labels: &[(f64, f64, String)],
    wheel_background: &str,
    spin_transition: &str,
    spin_duration_ms: f64,
    spin_jitter_ratio: f64,
    spin_revolutions: f64,
    mut wheel_rotation: Signal<f64>,
    mut spinning: Signal<bool>,
    mut display_spin: Signal<Option<SpinOperation>>,
    mut pending_spin: Signal<Option<SpinOperation>>,
    mut next_spin_id: Signal<u64>,
    mut winner: Signal<String>,
    mut winner_sources: Signal<String>,
    mut winner_odds: Signal<f64>,
    spin_history: Signal<Vec<SpinHistoryItem>>,
    journal: crate::journal::JournalState,
    result_dismissed: Signal<bool>,
    instant: bool,
    chosen_index: Option<usize>,
) {
    if spinning() || spin_pool.is_empty() {
        return;
    }

    let mut rng = rand::rng();
    let effective_weights = adaptive_spin_weights.to_vec();
    debug_assert_eq!(effective_weights.len(), spin_pool.len());
    let winner_index =
        chosen_index.unwrap_or_else(|| pick_weighted_index(&effective_weights, &mut rng));
    if winner_index >= spin_pool.len() {
        return;
    }
    let next = spin_target_rotation(
        spin_pool.len(),
        winner_index,
        wheel_rotation(),
        spin_revolutions,
        spin_jitter_ratio,
        rng.random_range(0.0..1.0),
    );
    let operation_id = next_spin_id().wrapping_add(1);
    next_spin_id.set(operation_id);
    let mut operation = SpinOperation::new(
        operation_id,
        spin_pool,
        &effective_weights,
        winner_index,
        wheel_labels,
        wheel_background,
        spin_transition,
    )
    .with_mode(SelectionMode::from_toggles(
        weighted_mode,
        adaptive_recommendations,
    ));
    if chosen_index.is_some() {
        operation.winner.choice_method = Some("shortlist".into());
    }
    pending_spin.set(Some(operation.clone()));
    display_spin.set(Some(operation));
    winner.set(String::new());
    winner_sources.set(String::new());
    winner_odds.set(0.0);
    spinning.set(true);
    wheel_rotation.set(next);
    if instant {
        finalize_spin_result(
            operation_id,
            spinning,
            pending_spin,
            winner,
            winner_sources,
            winner_odds,
            spin_history,
            journal,
            result_dismissed,
        );
        return;
    }
    spawn(async move {
        let delay = spin_duration_ms.max(1200.0) as u64 + 450;
        sleep(Duration::from_millis(delay)).await;
        finalize_spin_result(
            operation_id,
            spinning,
            pending_spin,
            winner,
            winner_sources,
            winner_odds,
            spin_history,
            journal,
            result_dismissed,
        );
    });
}

fn finalize_spin_result(
    expected_id: u64,
    mut spinning: Signal<bool>,
    mut pending_spin: Signal<Option<SpinOperation>>,
    mut winner: Signal<String>,
    mut winner_sources: Signal<String>,
    mut winner_odds: Signal<f64>,
    mut spin_history: Signal<Vec<SpinHistoryItem>>,
    journal: crate::journal::JournalState,
    mut result_dismissed: Signal<bool>,
) {
    let operation = {
        let mut pending = pending_spin.write();
        take_spin_result(&mut pending, expected_id)
    };
    let Some(operation) = operation else {
        return;
    };
    debug_assert!(operation.winner_index < operation.eligible.len());
    debug_assert_eq!(operation.effective_weights.len(), operation.eligible.len());
    let selected = operation.winner;

    spinning.set(false);
    winner.set(selected.display_name.clone());
    winner_sources.set(selected.sources.clone());
    winner_odds.set(selected.odds);

    if let Some(id) = selected.id.as_deref() {
        crate::journal::append_event(
            journal,
            id,
            &selected.name,
            crate::journal::JournalKind::Chosen,
            None,
            None,
        );
    }
    result_dismissed.set(false);
    let mut history = spin_history();
    history.insert(0, selected);
    if history.len() > 30 {
        history.truncate(30);
    }
    spin_history.set(history);
}
