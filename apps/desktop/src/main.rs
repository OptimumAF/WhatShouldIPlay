#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use dioxus::prelude::*;
use std::collections::HashSet;

mod categories;
mod collections;
mod contracts;
mod couch;
mod data;
mod engine;
mod filters;
mod group;
mod identity;
mod journal;
mod library_edit;
mod localization;
mod manual_store;
mod metadata_details;
mod portable;
mod profiles;
mod provenance;
mod public_exchange;
mod scan;
mod shortlist;
mod source_health;
mod steam_covers;
mod steam_import;
mod steam_launch;
mod steam_libraries;
mod ui;
use contracts::TopGamesPayloadContract;
#[cfg(test)]
use engine::build_weighted_pool;
use engine::{
    build_weighted_pool_with_itchio, build_weighted_pool_with_links,
    derive_selection_data_with_learning, SpinOperation,
};
use ui::settings::render_settings_sidebar;
use ui::{render_spin_history_panel, render_task_header, render_wheel_panel, NativeCatalog};

const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const TOP_N: usize = 30;
const SHARED_TOP_GAMES_URL: &str =
    "https://optimumaf.github.io/WhatShouldIPlay/data/top-games.json";

#[derive(Clone, Debug, Default)]
struct OnlineData {
    steamcharts: Vec<GameItem>,
    steamdb: Vec<GameItem>,
    twitchmetrics: Vec<GameItem>,
    // Shared-feed metadata is retained here; desktop source selection is M06.05.
    #[allow(dead_code)]
    itchio: Vec<GameItem>,
    health: Vec<source_health::SourceHealth>,
}

#[derive(Clone, Debug, Default)]
struct GameItem {
    name: String,
    rank: Option<usize>,
    score: Option<u64>,
    app_id: Option<u64>,
    metadata: GameMetadata,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct GameMetadata {
    provider_id: Option<String>,
    url: Option<String>,
    platforms: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    genres: Option<Vec<String>>,
    play_modes: Option<Vec<String>>,
    features: Option<Vec<String>>,
    content_type: Option<contracts::GameContentTypeContract>,
    artwork_url: Option<String>,
    release_date: Option<String>,
    price_usd: Option<f64>,
    price: Option<contracts::PriceContract>,
    is_free: Option<bool>,
    estimated_length: Option<String>,
    length_estimate: Option<contracts::LengthEstimateContract>,
    metadata_observed_at: Option<String>,
    source_fetched_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
struct SourceMetadataObservation {
    source: provenance::SourceId,
    metadata: GameMetadata,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct ManualGameRecord {
    id: String,
    name: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct WeightedPoolGame {
    id: String,
    name: String,
    display_name: String,
    sources: Vec<String>,
    source_ids: Vec<provenance::SourceId>,
    scan_evidence: Vec<provenance::ScanEvidence>,
    metadata_observations: Vec<SourceMetadataObservation>,
    weight: f64,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SpinHistoryItem {
    id: Option<String>,
    name: String,
    display_name: String,
    sources: String,
    source_ids: Vec<provenance::SourceId>,
    odds: f64,
    #[serde(default)]
    spun_at: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    choice_method: Option<String>,
}

impl SpinHistoryItem {
    // Imported and historical entries can have stale, translated or arbitrary
    // labels. Keep that snapshot intact and prefer the receipt's exact IDs.
    fn source_chain(&self) -> String {
        if self.source_ids.is_empty() {
            return self.sources.clone();
        }
        self.source_ids
            .iter()
            .map(|id| id.display_label())
            .collect::<Vec<_>>()
            .join(" + ")
    }
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DesktopLocalState {
    manual_records: Vec<ManualGameRecord>,
    history: Vec<SpinHistoryItem>,
    played_ids: Vec<String>,
    completed_ids: Vec<String>,
    #[serde(default)]
    settings: LocalSettings,
    #[serde(default)]
    steam_import_records: Vec<SteamImportRecord>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    steam_scan_records: Vec<SteamScanRecord>,
    #[serde(default)]
    profiles: Vec<profiles::LocalProfile>,
    #[serde(default)]
    active_profile_id: Option<String>,
    #[serde(default)]
    category_overrides: std::collections::BTreeMap<String, categories::GameAttributes>,
    #[serde(default)]
    journal: Vec<journal::JournalEvent>,
    #[serde(default)]
    collections: Vec<collections::Collection>,
    #[serde(default)]
    learning_reset_at: Option<String>,
    #[serde(default)]
    result_dismissed: bool,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields, default)]
struct LocalSettings {
    ui_lang: UiLang,
    approved_scan_roots: String,
    theme: String,
    filters: filters::LocalFilters,
    include_steamcharts: bool,
    include_steamdb: bool,
    include_twitch: bool,
    include_itchio: bool,
    include_steam_import: bool,
    include_manual: bool,
    include_scanned: bool,
    weighted_mode: bool,
    adaptive_recommendations: bool,
    cooldown_spins: usize,
    steamcharts_weight: f64,
    steamdb_weight: f64,
    twitch_weight: f64,
    itchio_weight: f64,
    steam_import_weight: f64,
    manual_weight: f64,
    scanned_weight: f64,
    spin_speed_profile: String,
    reduced_spin_animation: bool,
}

impl Default for LocalSettings {
    fn default() -> Self {
        Self {
            ui_lang: UiLang::En,
            approved_scan_roots: String::new(),
            theme: "system".into(),
            filters: filters::LocalFilters::default(),
            include_steamcharts: true,
            include_steamdb: true,
            include_twitch: true,
            include_itchio: true,
            include_steam_import: true,
            include_manual: true,
            include_scanned: true,
            weighted_mode: true,
            adaptive_recommendations: false,
            cooldown_spins: 2,
            steamcharts_weight: 1.2,
            steamdb_weight: 1.15,
            twitch_weight: 1.0,
            itchio_weight: 1.0,
            steam_import_weight: 1.35,
            manual_weight: 0.9,
            scanned_weight: 1.0,
            spin_speed_profile: "balanced".into(),
            reduced_spin_animation: false,
        }
    }
}

/// Only the reviewed Steam identity and title survive a restart or backup.
/// A fresh, approved scan supplies any installation and launch evidence.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SteamScanRecord {
    app_id: u32,
    name: String,
}

impl SteamScanRecord {
    fn from_candidate(game: &provenance::ScanCandidate) -> Option<Self> {
        let app_id = game
            .stable_id
            .as_deref()?
            .strip_prefix("steam:")?
            .parse::<u32>()
            .ok()?;
        (app_id > 0 && portable::valid_name(&game.name)).then(|| Self {
            app_id,
            name: game.name.clone(),
        })
    }

    fn to_candidate(&self) -> provenance::ScanCandidate {
        provenance::ScanCandidate {
            stable_id: Some(format!("steam:{}", self.app_id)),
            name: self.name.clone(),
            evidence: Vec::new(),
        }
    }
}

/// Allowlisted local import observations. The imported account and API key are session-only.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SteamImportRecord {
    app_id: u64,
    name: String,
    rank: Option<usize>,
    score: Option<u64>,
}

impl SteamImportRecord {
    fn from_game(game: &GameItem) -> Option<Self> {
        Some(Self {
            app_id: game.app_id?,
            name: game.name.clone(),
            rank: game.rank,
            score: game.score,
        })
    }

    fn to_game(&self) -> GameItem {
        GameItem {
            app_id: Some(self.app_id),
            name: self.name.clone(),
            rank: self.rank,
            score: self.score,
            metadata: GameMetadata {
                provider_id: Some(self.app_id.to_string()),
                url: Some(format!(
                    "https://store.steampowered.com/app/{}/",
                    self.app_id
                )),
                ..Default::default()
            },
        }
    }
}

#[derive(Clone, Debug)]
struct WeightLabels {
    steamcharts: String,
    steamdb: String,
    twitch: String,
    steam_import: String,
    manual: String,
    scanned: String,
}

#[derive(Clone, Debug)]
struct UiCopy {
    profile_label: &'static str,
    spin_button_label: &'static str,
    weighted_mode_label: &'static str,
    adaptive_recommendations_label: &'static str,
    reduced_spin_animation_label: &'static str,
    behavior_signal_status_label: &'static str,
    you_should_play_label: &'static str,
    spin_duration_label: String,
}

#[derive(Clone, Copy)]
struct DesktopDataState {
    ui_lang: Signal<UiLang>,
    steamcharts_games: Signal<Vec<GameItem>>,
    steamdb_games: Signal<Vec<GameItem>>,
    twitch_games: Signal<Vec<GameItem>>,
    itchio_games: Signal<Vec<GameItem>>,
    steam_import_games: Signal<Vec<GameItem>>,
    scanned_games: Signal<Vec<provenance::ScanCandidate>>,
    manual_games: Signal<Vec<ManualGameRecord>>,
    manual_text: Signal<String>,
    manual_edit_id: Signal<String>,
    manual_edit_text: Signal<String>,
    played_ids: Signal<Vec<String>>,
    completed_ids: Signal<Vec<String>>,
    manual_storage_error: Signal<Option<String>>,
    manual_storage_blocked: Signal<bool>,
    steam_api_key: Signal<String>,
    steam_id: Signal<String>,
    steam_import_status: Signal<String>,
    steam_controls: steam_import::SteamImportControls,
    status: Signal<String>,
    source_health: Signal<Vec<source_health::SourceHealth>>,
    scan: scan::ScanState,
    profiles: profiles::ProfileState,
    category_overrides: Signal<std::collections::BTreeMap<String, categories::GameAttributes>>,
    journal: journal::JournalState,
    collections: collections::CollectionState,
}

#[derive(Clone, Copy)]
struct DesktopSettingsState {
    include_steamcharts: Signal<bool>,
    include_steamdb: Signal<bool>,
    include_twitch: Signal<bool>,
    include_itchio: Signal<bool>,
    include_steam_import: Signal<bool>,
    include_manual: Signal<bool>,
    include_scanned: Signal<bool>,
    weighted_mode: Signal<bool>,
    adaptive_recommendations: Signal<bool>,
    cooldown_spins: Signal<usize>,
    steamcharts_weight: Signal<f64>,
    steamdb_weight: Signal<f64>,
    twitch_weight: Signal<f64>,
    itchio_weight: Signal<f64>,
    steam_import_weight: Signal<f64>,
    manual_weight: Signal<f64>,
    scanned_weight: Signal<f64>,
    spin_speed_profile: Signal<String>,
    theme: Signal<String>,
    filters: Signal<filters::LocalFilters>,
    reduced_spin_animation: Signal<bool>,
}

#[derive(Clone, Copy)]
struct DesktopSpinState {
    spinning: Signal<bool>,
    wheel_rotation: Signal<f64>,
    winner: Signal<String>,
    winner_sources: Signal<String>,
    winner_odds: Signal<f64>,
    display_spin: Signal<Option<SpinOperation>>,
    pending_spin: Signal<Option<SpinOperation>>,
    next_spin_id: Signal<u64>,
    spin_history: Signal<Vec<SpinHistoryItem>>,
    result_dismissed: Signal<bool>,
}

#[derive(Clone, Copy)]
struct DesktopLayoutState {
    active_task: Signal<String>,
    library_query: Signal<String>,
    library_page: Signal<usize>,
    history_undo: Signal<Option<Vec<SpinHistoryItem>>>,
    library_filters: Signal<filters::LocalFilters>,
    editing_categories: Signal<Option<String>>,
    active_settings_section: Signal<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum UiLang {
    En,
    Es,
}

fn tr(lang: UiLang, en: &'static str, es: &'static str) -> &'static str {
    match lang {
        UiLang::En => en,
        UiLang::Es => es,
    }
}

fn on_off_label(lang: UiLang, enabled: bool) -> &'static str {
    if enabled {
        tr(lang, "ON", "Activado")
    } else {
        tr(lang, "OFF", "Desactivado")
    }
}

fn parse_ui_lang(value: &str) -> UiLang {
    if value.eq_ignore_ascii_case("es") {
        UiLang::Es
    } else {
        UiLang::En
    }
}

fn main() {
    dioxus::LaunchBuilder::desktop()
        .with_cfg(
            dioxus::desktop::Config::new()
                .with_window(dioxus::desktop::WindowBuilder::new().with_title("WhatShouldIPlay")),
        )
        .launch(App);
}

fn host_platform_class() -> &'static str {
    if cfg!(target_os = "windows") {
        "os-windows"
    } else if cfg!(target_os = "macos") {
        "os-macos"
    } else if cfg!(target_os = "linux") {
        "os-linux"
    } else {
        "os-generic"
    }
}

fn host_platform_label(lang: UiLang) -> &'static str {
    if cfg!(target_os = "windows") {
        tr(lang, "Windows", "Windows")
    } else if cfg!(target_os = "macos") {
        tr(lang, "macOS", "macOS")
    } else if cfg!(target_os = "linux") {
        tr(lang, "Linux", "Linux")
    } else {
        tr(lang, "Desktop", "Desktop")
    }
}

#[component]
fn App() -> Element {
    let write_access = manual_store::storage_write_access();
    let session_only = write_access != manual_store::WriteAccess::Writable;
    let initial_local = use_signal(|| match manual_store::load_desktop_state() {
        Ok(outcome) => (outcome.state, outcome.warning, outcome.recovery_required),
        Err(error) => (
            DesktopLocalState::default(),
            Some(format!(
                "Desktop state could not be loaded ({error}). Its file was left untouched."
            )),
            true,
        ),
    });
    let (initial_state, initial_local_error, initial_local_blocked) = initial_local();
    let initial_manual_records = initial_state.manual_records.clone();
    let initial_played_ids = initial_state.played_ids.clone();
    let initial_completed_ids = initial_state.completed_ids.clone();
    let initial_history = initial_state.history.clone();
    let initial_settings = &initial_state.settings;
    let scan = scan::use_scan_state(initial_settings.approved_scan_roots.clone());
    let profile_state = profiles::use_profile_state(
        initial_state.profiles.clone(),
        initial_state.active_profile_id.clone(),
    );
    let steam_controls = steam_import::use_steam_import_controls();
    let journal_state = journal::use_journal_state(
        initial_state.journal.clone(),
        initial_state.learning_reset_at.clone(),
    );
    let collection_state = collections::use_collection_state(initial_state.collections.clone());
    let data = DesktopDataState {
        ui_lang: use_signal(|| initial_settings.ui_lang),
        steamcharts_games: use_signal(Vec::<GameItem>::new),
        steamdb_games: use_signal(Vec::<GameItem>::new),
        twitch_games: use_signal(Vec::<GameItem>::new),
        itchio_games: use_signal(Vec::<GameItem>::new),
        steam_import_games: use_signal(|| {
            initial_state
                .steam_import_records
                .iter()
                .map(SteamImportRecord::to_game)
                .collect()
        }),
        scanned_games: use_signal(|| {
            initial_state
                .steam_scan_records
                .iter()
                .map(SteamScanRecord::to_candidate)
                .collect()
        }),
        manual_games: use_signal(|| initial_manual_records),
        manual_text: use_signal(String::new),
        manual_edit_id: use_signal(String::new),
        manual_edit_text: use_signal(String::new),
        played_ids: use_signal(|| initial_played_ids),
        completed_ids: use_signal(|| initial_completed_ids),
        manual_storage_error: use_signal(|| initial_local_error),
        manual_storage_blocked: use_signal(|| initial_local_blocked || session_only),
        steam_api_key: use_signal(String::new),
        steam_id: use_signal(String::new),
        steam_import_status: use_signal(String::new),
        steam_controls,
        status: use_signal(|| "idle".to_string()),
        source_health: use_signal(Vec::new),
        scan,
        profiles: profile_state,
        category_overrides: use_signal(|| initial_state.category_overrides.clone()),
        journal: journal_state,
        collections: collection_state,
    };

    let settings = DesktopSettingsState {
        include_steamcharts: use_signal(|| initial_settings.include_steamcharts),
        include_steamdb: use_signal(|| initial_settings.include_steamdb),
        include_twitch: use_signal(|| initial_settings.include_twitch),
        include_itchio: use_signal(|| initial_settings.include_itchio),
        include_steam_import: use_signal(|| initial_settings.include_steam_import),
        include_manual: use_signal(|| initial_settings.include_manual),
        include_scanned: use_signal(|| initial_settings.include_scanned),
        weighted_mode: use_signal(|| initial_settings.weighted_mode),
        adaptive_recommendations: use_signal(|| initial_settings.adaptive_recommendations),
        cooldown_spins: use_signal(|| initial_settings.cooldown_spins),
        steamcharts_weight: use_signal(|| initial_settings.steamcharts_weight),
        steamdb_weight: use_signal(|| initial_settings.steamdb_weight),
        twitch_weight: use_signal(|| initial_settings.twitch_weight),
        itchio_weight: use_signal(|| initial_settings.itchio_weight),
        steam_import_weight: use_signal(|| initial_settings.steam_import_weight),
        manual_weight: use_signal(|| initial_settings.manual_weight),
        scanned_weight: use_signal(|| initial_settings.scanned_weight),
        spin_speed_profile: use_signal(|| initial_settings.spin_speed_profile.clone()),
        theme: use_signal(|| initial_settings.theme.clone()),
        filters: use_signal(|| initial_settings.filters.clone()),
        reduced_spin_animation: use_signal(|| initial_settings.reduced_spin_animation),
    };

    let spin = DesktopSpinState {
        spinning: use_signal(|| false),
        wheel_rotation: use_signal(|| 0.0_f64),
        winner: use_signal(|| {
            initial_history
                .first()
                .map(|item| item.display_name.clone())
                .unwrap_or_default()
        }),
        winner_sources: use_signal(|| {
            initial_history
                .first()
                .map(SpinHistoryItem::source_chain)
                .unwrap_or_default()
        }),
        winner_odds: use_signal(|| {
            initial_history
                .first()
                .map(|item| item.odds)
                .unwrap_or_default()
        }),
        display_spin: use_signal(|| None::<SpinOperation>),
        pending_spin: use_signal(|| None::<SpinOperation>),
        next_spin_id: use_signal(|| 0_u64),
        spin_history: use_signal(|| initial_history),
        result_dismissed: use_signal(|| initial_state.result_dismissed),
    };

    let layout = DesktopLayoutState {
        active_task: use_signal(|| "tonight".into()),
        library_query: use_signal(String::new),
        library_page: use_signal(|| 0),
        history_undo: use_signal(|| None),
        library_filters: use_signal(filters::LocalFilters::default),
        editing_categories: use_signal(|| None),
        active_settings_section: use_signal(|| "sources".to_string()),
    };

    // One state record is written for all supported durable fields. Credentials,
    // transient scan results, and in-flight spins are deliberately excluded.
    let mut last_saved = use_signal(|| initial_state.clone());
    let mut storage_error = data.manual_storage_error;
    let mut storage_blocked = data.manual_storage_blocked;
    let mut retry_save = use_signal(|| 0_u64);
    let backup = portable::use_backup_state();
    let couch_mode = couch::use_couch_mode();
    let shortlist_state = shortlist::use_shortlist_state();
    let mut session_draft = use_signal(|| None::<filters::SessionDraft>);
    use_effect(move || {
        let _ = (data.profiles.active)();
        session_draft.set(None);
    });
    let mut launch_session = use_signal(steam_launch::LaunchSession::default);
    use_effect(move || {
        if ((layout.active_task)() != "tonight" || (spin.spinning)() || (spin.result_dismissed)())
            && launch_session.peek().has_request()
        {
            launch_session.write().cancel();
        }
    });
    let group_session = use_signal(|| None::<group::Group>);
    let manual_controls =
        library_edit::use_manual_controls(settings, spin, last_saved, storage_blocked);
    let link_target = use_signal(String::new);
    let metadata_editor = metadata_details::use_metadata_editor();
    use_effect(move || {
        let _ = retry_save();
        let snapshot = capture_local_state(data, settings, spin);
        if storage_blocked() {
            return;
        }
        if snapshot == *last_saved.peek() {
            return;
        }
        match manual_store::save_desktop_state(&snapshot) {
            Ok(()) => {
                last_saved.set(snapshot);
                storage_error.set(None);
            }
            Err(error) => storage_error.set(Some(format!(
                "Desktop state could not be saved ({error}). Edits remain available in this session."
            ))),
        }
    });

    let raw_overrides = (data.category_overrides)();
    let full_pool = build_weighted_pool_with_links(
        (settings.include_steamcharts)(),
        (settings.include_steamdb)(),
        (settings.include_twitch)(),
        (settings.include_steam_import)(),
        (settings.include_manual)(),
        (settings.include_scanned)(),
        (settings.weighted_mode)(),
        (settings.steamcharts_weight)(),
        (settings.steamdb_weight)(),
        (settings.twitch_weight)(),
        (settings.steam_import_weight)(),
        (settings.manual_weight)(),
        (settings.scanned_weight)(),
        &(data.steamcharts_games)(),
        &(data.steamdb_games)(),
        &(data.twitch_games)(),
        &(data.steam_import_games)(),
        &(data.manual_games)(),
        &(data.scanned_games)(),
        (settings.include_itchio)(),
        (settings.itchio_weight)(),
        &(data.itchio_games)(),
        &raw_overrides,
    );

    let current_filters = (settings.filters)();
    let catalog = if matches!((layout.active_task)().as_str(), "library" | "journal")
        || group_session.read().is_some()
        || session_draft.read().is_some()
        || (shortlist_state.showing)()
        || (settings.adaptive_recommendations)()
        || !(data.played_ids)().is_empty()
        || !(data.completed_ids)().is_empty()
        || raw_overrides
            .values()
            .any(|value| value.favorite == Some(true) || value.enjoyed == Some(true))
        || current_filters != filters::LocalFilters::default()
    {
        build_weighted_pool_with_itchio(
            true,
            true,
            true,
            true,
            true,
            true,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &(data.steamcharts_games)(),
            &(data.steamdb_games)(),
            &(data.twitch_games)(),
            &(data.steam_import_games)(),
            &(data.manual_games)(),
            &(data.scanned_games)(),
            true,
            1.0,
            &(data.itchio_games)(),
        )
    } else {
        Vec::new()
    };
    let observed_catalog = identity::canonical_observations(&catalog, &raw_overrides);
    let mut now = use_signal(time::OffsetDateTime::now_utc);
    use_future(move || async move {
        loop {
            tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;
            let current = time::OffsetDateTime::now_utc();
            let previous = *now.peek();
            // Tick only when a snooze crosses an absolute-time boundary,
            // including a clock rollback. Large idle catalogs need no repaint.
            if (data.category_overrides)().values().any(|value| {
                journal::snoozed(Some(value), previous) != journal::snoozed(Some(value), current)
            }) {
                now.set(current);
            }
        }
    });
    let current_time = now();
    let collection_items = (data.collections.items)();
    let overrides = identity::canonical_attributes(&raw_overrides);
    let tonight_members = identity::collection_members(
        &collection_items,
        current_filters.collection_id.as_deref(),
        &raw_overrides,
    );
    let staged = filters::stage_pool(
        &full_pool,
        &observed_catalog,
        &current_filters,
        &overrides,
        tonight_members.as_ref(),
        current_time,
    );
    let filter_excluded = staged.excluded();
    let snoozed_count = staged.snoozed;
    let filter_unknown = staged.category_unknown;
    let browsing = (layout.library_filters)();
    let browsing_members: Option<std::collections::HashSet<String>> =
        browsing.collection_id.as_ref().map(|id| {
            collection_items
                .iter()
                .find(|item| &item.id == id)
                .map(|item| item.game_ids.iter().cloned().collect())
                .unwrap_or_default()
        });
    let browsed_catalog: Vec<_> = catalog
        .iter()
        .filter(|_| (layout.active_task)() == "library")
        .filter(|game| {
            browsing_members
                .as_ref()
                .is_none_or(|members| members.contains(&game.id))
                && browsing.matches(game, Some(game), raw_overrides.get(&game.id))
        })
        .cloned()
        .collect();
    let library_unknown = catalog
        .iter()
        .filter(|_| (layout.active_task)() == "library")
        .filter(|game| {
            categories::Categories::for_game(game, raw_overrides.get(&game.id))
                .unknown_for(&browsing.selected_genres(), &browsing.selected_modes())
        })
        .count();
    let raw_played = (data.played_ids)();
    let raw_completed = (data.completed_ids)();
    let played = identity::canonical_ids(&raw_played, &raw_overrides);
    let completed = identity::canonical_ids(&raw_completed, &raw_overrides);
    let history: Vec<_> = (spin.spin_history)()
        .into_iter()
        .map(|mut entry| {
            entry.id = entry
                .id
                .as_deref()
                .map(|id| identity::canonical_identity(id, &raw_overrides));
            entry
        })
        .collect();
    let (learning_played, learning_completed) =
        journal::learning_signals(data.journal, &raw_overrides, &raw_played, &raw_completed);
    let derived_wheel = derive_selection_data_with_learning(
        &staged.eligible,
        &history,
        (settings.cooldown_spins)(),
        (settings.weighted_mode)(),
        (settings.adaptive_recommendations)(),
        &played,
        &completed,
        if observed_catalog.is_empty() {
            &full_pool
        } else {
            &observed_catalog
        },
        &identity::canonical_ids(&learning_played, &raw_overrides),
        &identity::canonical_ids(&learning_completed, &raw_overrides),
    );
    let session_preview_count = session_draft()
        .and_then(|draft| draft.preview(&current_filters))
        .map(|preview| {
            let members = identity::collection_members(
                &collection_items,
                preview.collection_id.as_deref(),
                &raw_overrides,
            );
            let stage = filters::stage_pool(
                &full_pool,
                &observed_catalog,
                &preview,
                &overrides,
                members.as_ref(),
                current_time,
            );
            engine::derive_selection_data(
                &stage.eligible,
                &history,
                (settings.cooldown_spins)(),
                false,
                false,
                &played,
                &completed,
            )
            .spin_pool
            .len()
        });
    let lang = (data.ui_lang)();
    use_effect(move || {
        let locale = (data.ui_lang)();
        document::eval(if matches!(locale, UiLang::Es) {
            "document.documentElement.lang='es';"
        } else {
            "document.documentElement.lang='en';"
        });
    });
    let weight_labels = make_weight_labels(
        lang,
        (settings.steamcharts_weight)(),
        (settings.steamdb_weight)(),
        (settings.twitch_weight)(),
        (settings.steam_import_weight)(),
        (settings.manual_weight)(),
        (settings.scanned_weight)(),
    );
    let behavior_signal_count = derived_wheel.behavior_signal_count;
    let suggested_weights = derived_wheel.suggested_weights.clone();
    let suggested_weight_labels = make_weight_labels(
        lang,
        suggested_weights.steamcharts,
        suggested_weights.steamdb,
        suggested_weights.twitch,
        suggested_weights.steam_import,
        suggested_weights.manual,
        suggested_weights.scanned,
    );
    let (profile_label, profile_duration_ms, profile_revolutions, profile_jitter_ratio) =
        match (settings.spin_speed_profile)().as_str() {
            "cinematic" => (tr(lang, "Cinematic", "Cinemático"), 6200.0, 10.5, 0.28),
            "rapid" => (tr(lang, "Rapid", "Rápido"), 3200.0, 6.4, 0.20),
            _ => (tr(lang, "Balanced", "Equilibrado"), 4800.0, 8.0, 0.24),
        };
    let (spin_duration_ms, spin_revolutions, spin_jitter_ratio) =
        if (settings.reduced_spin_animation)() {
            (760.0, 2.2, 0.10)
        } else {
            (
                profile_duration_ms,
                profile_revolutions,
                profile_jitter_ratio,
            )
        };
    let spin_transition = format!(
        "transform {:.0}ms cubic-bezier(.17,.67,.11,.99)",
        spin_duration_ms
    );
    let platform_class = host_platform_class();
    let platform_label = host_platform_label(lang);
    let ui_copy = make_ui_copy(
        lang,
        (spin.spinning)(),
        (settings.weighted_mode)(),
        (settings.adaptive_recommendations)(),
        (settings.reduced_spin_animation)(),
        behavior_signal_count,
        profile_label,
        spin_duration_ms,
    );

    rsx! {
        style { "{SHARED_GAME_ROOM_CSS}" }
        style { "{desktop_font_css()}" }
        style { "{DESKTOP_CSS}" }
        main { class: format!("layout {}", platform_class), lang:if matches!(lang,UiLang::Es){"es"}else{"en"}, "data-theme": (settings.theme)(), "data-couch": if couch_mode() {"true"}else{"false"},
            {render_task_header(lang, platform_label, localization::source_status(lang,&(data.status)()), data.ui_lang, settings.theme, layout.active_task, layout.active_settings_section)}
            {couch::render_control(lang,couch_mode)}

            if session_only {
                section { class:"panel", role:"alert",
                    p { {
                        if write_access == manual_store::WriteAccess::OtherInstance {
                            tr(lang,"Another WhatShouldIPlay window has write access to this workspace. Your changes here are session-only. Export a backup if needed and reopen after the other window closes.","Otra ventana de WhatShouldIPlay tiene acceso de escritura a este espacio. Tus cambios aquí solo duran esta sesión. Exporta una copia si lo necesitas y vuelve a abrir la aplicación cuando se cierre la otra ventana.")
                        } else {
                            tr(lang,"Write access to this workspace is unavailable. Your changes are session-only. Export a backup if needed and reopen when storage is available.","El acceso de escritura a este espacio no está disponible. Tus cambios solo duran esta sesión. Exporta una copia si lo necesitas y vuelve a abrir la aplicación cuando el almacenamiento esté disponible.")
                        }
                    } }
                }
            }
            if let Some(error) = storage_error() {
                section { class: "panel", role: "alert",
                    p { {if session_only && error.contains("prior saved copy") {
                        tr(lang,"The prior saved copy is open in memory. Reopen with write access to review recovery.","La copia anterior está abierta en memoria. Vuelve a abrir la aplicación con acceso de escritura para revisar la recuperación.").to_string()
                    } else { localization::storage_notice(lang,&error) }} }
                    if !session_only && storage_blocked() {
                        button {
                            onclick: move |_| {
                                let snapshot = capture_local_state(data, settings, spin);
                                match manual_store::recover_desktop_state(&snapshot) {
                                    Ok(()) => {
                                        last_saved.set(snapshot);
                                        storage_blocked.set(false);
                                        storage_error.set(None);
                                    }
                                    Err(error) => storage_error.set(Some(format!("Recovery failed ({error}). Original data is preserved."))),
                                }
                            },
                            {tr(lang, "Save recovered state (preserve original)", "Guardar estado recuperado (conservar original)")}
                        }
                    } else if !session_only {
                        button {
                            onclick: move |_| retry_save += 1,
                            {tr(lang, "Retry save", "Reintentar guardado")}
                        }
                    }
                }
            }

            div { class: "workspace task-workspace",
                if (layout.active_task)() == "library" {
                    NativeCatalog {lang,games:browsed_catalog.clone(),query:layout.library_query,page:layout.library_page,
                        played:data.played_ids,completed:data.completed_ids,overrides:data.category_overrides,editing:layout.editing_categories,
                        controls:manual_controls,data,all_catalog:catalog.clone(),link_target,metadata_editor,library_filters:layout.library_filters,category_unknown:library_unknown}
                    details {class:"tonight-filters native-library-filters",
                        summary {{tr(lang,"More library filters","Más filtros de biblioteca")}}
                        {filters::render_filters(lang, layout.library_filters,&collection_items,catalog.len()-browsed_catalog.len(),library_unknown,true,None,None,browsed_catalog.len(),None)}
                        button { class:"ghost", onclick:move |_| {
                            let mut destination=settings.filters;
                            destination.set((layout.library_filters)());
                        }, {tr(lang,"Use these filters for Tonight","Usar estos filtros esta noche")} }
                    }
                    details {class:"tonight-filters native-library-collections",
                        summary {{tr(lang,"Collections","Colecciones")}}
                        {collections::render_tools(lang,data.collections,layout.library_filters,settings.filters)}
                    }
                }
                if (layout.active_task)() == "settings" {
                    {portable::render_backup(lang,backup,data,settings,spin,last_saved,storage_blocked)}
                    {profiles::render_profiles(lang, data.profiles, data, settings)}
                }
                if matches!((layout.active_task)().as_str(), "library" | "settings") {
                    {render_settings_sidebar(
                        lang,
                        layout.active_settings_section,
                        settings.include_steamcharts,
                        settings.include_steamdb,
                        settings.include_twitch,
                        settings.include_itchio,
                        settings.include_steam_import,
                        settings.include_manual,
                        settings.include_scanned,
                        settings.weighted_mode,
                        settings.adaptive_recommendations,
                        settings.reduced_spin_animation,
                        settings.cooldown_spins,
                        settings.spin_speed_profile,
                        settings.steamcharts_weight,
                        settings.steamdb_weight,
                        settings.twitch_weight,
                        settings.itchio_weight,
                        settings.steam_import_weight,
                        settings.manual_weight,
                        settings.scanned_weight,
                        data.steamcharts_games,
                        data.steamdb_games,
                        data.twitch_games,
                        data.itchio_games,
                        data.steam_import_games,
                        data.scanned_games,
                        data.scan,
                        data.manual_games,
                        data.manual_text,
                        data.manual_edit_id,
                        data.manual_edit_text,
                        spin.spin_history,
                        data.played_ids,
                        data.completed_ids,
                        data.journal,
                        data.manual_storage_error,
                        data.manual_storage_blocked,
                        data.steam_api_key,
                        data.steam_id,
                        data.steam_import_status,
                        data.steam_controls,
                        data.status,
                        data.source_health,
                        (layout.active_task)()=="library",
                        data.ui_lang,
                        ui_copy.weighted_mode_label,
                        ui_copy.adaptive_recommendations_label,
                        ui_copy.reduced_spin_animation_label,
                        ui_copy.profile_label,
                        behavior_signal_count,
                        ui_copy.behavior_signal_status_label,
                        ui_copy.spin_duration_label.clone(),
                        weight_labels.steamcharts.clone(),
                        weight_labels.steamdb.clone(),
                        weight_labels.twitch.clone(),
                        weight_labels.steam_import.clone(),
                        weight_labels.manual.clone(),
                        weight_labels.scanned.clone(),
                        suggested_weights.steamcharts,
                        suggested_weights.steamdb,
                        suggested_weights.twitch,
                        suggested_weights.steam_import,
                        suggested_weights.manual,
                        suggested_weights.scanned,
                        suggested_weight_labels.steamcharts.clone(),
                        suggested_weight_labels.steamdb.clone(),
                        suggested_weight_labels.twitch.clone(),
                        suggested_weight_labels.steam_import.clone(),
                        suggested_weight_labels.manual.clone(),
                        suggested_weight_labels.scanned.clone(),
                    )}
                }

                if (layout.active_task)() == "tonight" {
                    div { class: "content-stack tonight-workspace",
                    details {class:"tonight-filters",
                        summary { {format!("{} · {}",tr(lang,"Filters and session","Filtros y sesión"),localization::count_label(lang,filter_excluded,"excluded","excluded","excluido","excluidos"))} }
                        {filters::render_filters(lang, settings.filters,&collection_items, filter_excluded, filter_unknown,false,Some(session_draft),session_preview_count,derived_wheel.spin_pool.len(),Some(&staged.reasons))}
                    }
                    if snoozed_count>0 { p {class:"muted",{localization::count_label(lang,snoozed_count,"game snoozed until its chosen time.","games snoozed until their chosen time.","juego pospuesto hasta la fecha elegida.","juegos pospuestos hasta la fecha elegida.")}} }
                    {render_wheel_panel(
                        lang,
                        derived_wheel.spin_pool.clone(),
                        derived_wheel.cooldown_exhausted,
                        derived_wheel.base_count + filter_excluded + snoozed_count,
                        filter_excluded,
                        snoozed_count,
                        derived_wheel.status_excluded_count,
                        derived_wheel.cooldown_excluded_count,
                        settings.cooldown_spins,
                        derived_wheel.wheel_labels.clone(),
                        spin.wheel_rotation,
                        spin.spinning,
                        &spin_transition,
                        spin_duration_ms,
                        &derived_wheel.wheel_background,
                        settings.weighted_mode,
                        settings.adaptive_recommendations,
                        derived_wheel.adaptive_spin_weights.clone(),
                        spin_jitter_ratio,
                        spin_revolutions,
                        spin.display_spin,
                        spin.pending_spin,
                        spin.next_spin_id,
                        spin.winner,
                        spin.winner_sources,
                        spin.winner_odds,
                        spin.spin_history,
                        data.manual_storage_error,
                        data.played_ids,
                        data.completed_ids,
                        data.journal,
                        data.category_overrides,
                        data.manual_games,
                        spin.result_dismissed,
                        shortlist_state,
                        &observed_catalog,
                        data.scan,
                        launch_session,
                        layout.active_task,
                        layout.active_settings_section,
                        ui_copy.spin_button_label,
                        ui_copy.you_should_play_label,
                    )}
                    {group::render_group(lang, group_session, &observed_catalog, &overrides)}
                    public_exchange::PublicExchange {
                        lang,
                        receipt: (spin.spin_history)().first().cloned(),
                    }

                    }
                }
                if (layout.active_task)() == "journal" {
                    {journal::render_journal(lang,data.journal,data.category_overrides,&catalog)}
                    {render_spin_history_panel(lang, spin.spin_history,layout.history_undo)}
                }
            }
        }
    }
}

fn capture_local_state(
    data: DesktopDataState,
    settings: DesktopSettingsState,
    spin: DesktopSpinState,
) -> DesktopLocalState {
    DesktopLocalState {
        manual_records: (data.manual_games)(),
        history: (spin.spin_history)(),
        played_ids: (data.played_ids)(),
        completed_ids: (data.completed_ids)(),
        steam_import_records: (data.steam_import_games)()
            .iter()
            .filter_map(SteamImportRecord::from_game)
            .collect(),
        steam_scan_records: (data.scanned_games)()
            .iter()
            .filter_map(SteamScanRecord::from_candidate)
            .collect(),
        settings: capture_local_settings(data, settings),
        profiles: (data.profiles.items)(),
        active_profile_id: (data.profiles.active)(),
        category_overrides: (data.category_overrides)(),
        journal: (data.journal.events)(),
        collections: (data.collections.items)(),
        learning_reset_at: (data.journal.learning_reset_at)(),
        result_dismissed: (spin.result_dismissed)(),
    }
}

fn restore_local_state(
    mut data: DesktopDataState,
    settings: DesktopSettingsState,
    mut spin: DesktopSpinState,
    value: DesktopLocalState,
) {
    apply_local_settings(data, settings, value.settings);
    data.manual_games.set(value.manual_records);
    data.played_ids.set(value.played_ids);
    data.completed_ids.set(value.completed_ids);
    data.steam_import_games.set(
        value
            .steam_import_records
            .iter()
            .map(SteamImportRecord::to_game)
            .collect(),
    );
    // Applying a backup must never transfer launch approval. Keep unrelated
    // session-only launchers even when replacing the portable Steam list.
    if (data.scanned_games)()
        .iter()
        .filter_map(SteamScanRecord::from_candidate)
        .ne(value.steam_scan_records.iter().cloned())
    {
        let mut candidates = data.scanned_games.write();
        candidates.retain(|game| {
            !game
                .stable_id
                .as_deref()
                .is_some_and(|id| id.starts_with("steam:"))
        });
        candidates.extend(
            value
                .steam_scan_records
                .iter()
                .map(SteamScanRecord::to_candidate),
        );
        data.scan.launch_evidence.set(Vec::new());
    }
    data.profiles.items.set(value.profiles);
    data.profiles.active.set(value.active_profile_id);
    data.category_overrides.set(value.category_overrides);
    data.journal.events.set(value.journal);
    data.collections.items.set(value.collections);
    data.journal.learning_reset_at.set(value.learning_reset_at);
    spin.result_dismissed.set(value.result_dismissed);
    spin.winner.set(
        value
            .history
            .first()
            .map(|entry| entry.display_name.clone())
            .unwrap_or_default(),
    );
    spin.winner_sources.set(
        value
            .history
            .first()
            .map(SpinHistoryItem::source_chain)
            .unwrap_or_default(),
    );
    spin.winner_odds.set(
        value
            .history
            .first()
            .map(|entry| entry.odds)
            .unwrap_or_default(),
    );
    spin.spin_history.set(value.history);
    spin.pending_spin.set(None);
    spin.display_spin.set(None);
    spin.spinning.set(false);
    spin.wheel_rotation.set(0.0);
}

fn safe_game_page(value: &str) -> Option<String> {
    let url = reqwest::Url::parse(value).ok()?;
    let has_secret = url.query_pairs().any(|(name, _)| {
        matches!(
            name.to_ascii_lowercase().as_str(),
            "token"
                | "key"
                | "api_key"
                | "apikey"
                | "password"
                | "auth"
                | "access_token"
                | "signature"
        )
    });
    (url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && !has_secret)
        .then(|| url.to_string())
}

fn current_timestamp() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

fn capture_local_settings(data: DesktopDataState, settings: DesktopSettingsState) -> LocalSettings {
    LocalSettings {
        ui_lang: (data.ui_lang)(),
        approved_scan_roots: (data.scan.roots)(),
        theme: (settings.theme)(),
        filters: (settings.filters)(),
        include_steamcharts: (settings.include_steamcharts)(),
        include_steamdb: (settings.include_steamdb)(),
        include_twitch: (settings.include_twitch)(),
        include_itchio: (settings.include_itchio)(),
        include_steam_import: (settings.include_steam_import)(),
        include_manual: (settings.include_manual)(),
        include_scanned: (settings.include_scanned)(),
        weighted_mode: (settings.weighted_mode)(),
        adaptive_recommendations: (settings.adaptive_recommendations)(),
        cooldown_spins: (settings.cooldown_spins)(),
        steamcharts_weight: (settings.steamcharts_weight)(),
        steamdb_weight: (settings.steamdb_weight)(),
        twitch_weight: (settings.twitch_weight)(),
        itchio_weight: (settings.itchio_weight)(),
        steam_import_weight: (settings.steam_import_weight)(),
        manual_weight: (settings.manual_weight)(),
        scanned_weight: (settings.scanned_weight)(),
        spin_speed_profile: (settings.spin_speed_profile)(),
        reduced_spin_animation: (settings.reduced_spin_animation)(),
    }
}

fn apply_local_settings(
    mut data: DesktopDataState,
    mut settings: DesktopSettingsState,
    value: LocalSettings,
) {
    data.ui_lang.set(value.ui_lang);
    data.scan.roots.set(value.approved_scan_roots);
    settings.theme.set(value.theme);
    settings.filters.set(value.filters);
    settings.include_steamcharts.set(value.include_steamcharts);
    settings.include_steamdb.set(value.include_steamdb);
    settings.include_twitch.set(value.include_twitch);
    settings.include_itchio.set(value.include_itchio);
    settings
        .include_steam_import
        .set(value.include_steam_import);
    settings.include_manual.set(value.include_manual);
    settings.include_scanned.set(value.include_scanned);
    settings.weighted_mode.set(value.weighted_mode);
    settings
        .adaptive_recommendations
        .set(value.adaptive_recommendations);
    settings.cooldown_spins.set(value.cooldown_spins);
    settings.steamcharts_weight.set(value.steamcharts_weight);
    settings.steamdb_weight.set(value.steamdb_weight);
    settings.twitch_weight.set(value.twitch_weight);
    settings.itchio_weight.set(value.itchio_weight);
    settings.steam_import_weight.set(value.steam_import_weight);
    settings.manual_weight.set(value.manual_weight);
    settings.scanned_weight.set(value.scanned_weight);
    settings.spin_speed_profile.set(value.spin_speed_profile);
    settings
        .reduced_spin_animation
        .set(value.reduced_spin_animation);
}

fn make_weight_labels(
    lang: UiLang,
    steamcharts_weight: f64,
    steamdb_weight: f64,
    twitch_weight: f64,
    steam_import_weight: f64,
    manual_weight: f64,
    scanned_weight: f64,
) -> WeightLabels {
    let label = |value| localization::decimal(lang, value, 1) + "×";
    WeightLabels {
        steamcharts: label(steamcharts_weight),
        steamdb: label(steamdb_weight),
        twitch: label(twitch_weight),
        steam_import: label(steam_import_weight),
        manual: label(manual_weight),
        scanned: label(scanned_weight),
    }
}

fn make_ui_copy(
    lang: UiLang,
    spinning: bool,
    weighted_mode: bool,
    adaptive_recommendations: bool,
    reduced_spin_animation: bool,
    behavior_signal_count: usize,
    profile_label: &'static str,
    spin_duration_ms: f64,
) -> UiCopy {
    UiCopy {
        profile_label,
        spin_button_label: if spinning {
            tr(lang, "Spinning...", "Girando...")
        } else {
            tr(lang, "Spin Wheel", "Girar ruleta")
        },
        weighted_mode_label: on_off_label(lang, weighted_mode),
        adaptive_recommendations_label: on_off_label(lang, adaptive_recommendations),
        reduced_spin_animation_label: on_off_label(lang, reduced_spin_animation),
        behavior_signal_status_label: if behavior_signal_count < 3 {
            tr(lang, "Need 3+", "Necesita 3+")
        } else {
            tr(lang, "Ready", "Listo")
        },
        you_should_play_label: tr(lang, "You should play:", "Deberías jugar:"),
        spin_duration_label: localization::decimal(lang, spin_duration_ms / 1000.0, 1) + " s",
    }
}

fn format_odds(lang: UiLang, odds: f64) -> String {
    if odds > 0.0 && odds < 0.0001 {
        return format!("<{}%", localization::decimal(lang, 0.01, 2));
    }
    localization::decimal(lang, odds * 100.0, if odds < 0.01 { 2 } else { 1 }) + "%"
}

fn source_label_for_lang(lang: UiLang, label: &str) -> &'static str {
    match label.trim() {
        "SteamCharts" => tr(lang, "SteamCharts", "SteamCharts"),
        "SteamDB" => tr(lang, "SteamDB", "SteamDB"),
        "TwitchMetrics" => tr(lang, "TwitchMetrics", "TwitchMetrics"),
        "itch.io" => "itch.io",
        "Steam Import" => tr(lang, "Steam Import", "Importación de Steam"),
        "Manual" => tr(lang, "Manual", "Manual"),
        "Scanned" => tr(lang, "Scanned", "Escaneado"),
        _ => tr(lang, "Unknown source", "Fuente desconocida"),
    }
}

fn localize_source_chain(lang: UiLang, sources: &str) -> String {
    let localized = sources
        .split('+')
        .map(|part| source_label_for_lang(lang, part))
        .collect::<Vec<_>>();
    localized.join(" + ")
}

fn map_contract_games(items: Vec<contracts::GameContract>, fetched_at: &str) -> Vec<GameItem> {
    let mut mapped = Vec::new();
    for (index, entry) in items.into_iter().enumerate() {
        let name = normalize_name(&entry.name);
        if name.is_empty() {
            continue;
        }
        mapped.push(GameItem {
            name,
            rank: entry.rank.or(Some(index + 1)),
            score: entry.score,
            app_id: entry.app_id,
            metadata: GameMetadata {
                provider_id: entry.provider_id,
                url: entry.url,
                platforms: entry.platforms,
                tags: entry.tags,
                genres: entry.genres,
                play_modes: entry.play_modes,
                features: entry.features,
                content_type: entry.content_type,
                artwork_url: entry.artwork_url,
                release_date: entry.release_date,
                price_usd: entry.price_usd,
                price: entry.price,
                is_free: entry.is_free,
                estimated_length: entry.estimated_length,
                length_estimate: entry.length_estimate,
                metadata_observed_at: entry.metadata_observed_at,
                source_fetched_at: Some(fetched_at.to_string()),
            },
        });
    }
    dedupe_game_items(mapped)
}

fn online_data_from_contract(payload: TopGamesPayloadContract) -> OnlineData {
    let charts = payload.sources.steamcharts;
    let db = payload.sources.steamdb;
    let twitch = payload.sources.twitchmetrics;
    let itch = payload.sources.itchio;
    let health = vec![
        source_health::SourceHealth::from_contract(provenance::SourceId::Steamcharts, &charts),
        source_health::SourceHealth::from_contract(provenance::SourceId::Steamdb, &db),
        source_health::SourceHealth::from_contract(provenance::SourceId::Twitchmetrics, &twitch),
        source_health::SourceHealth::from_contract(provenance::SourceId::Itchio, &itch),
    ];

    OnlineData {
        steamcharts: map_contract_games(charts.games, &charts.fetched_at),
        steamdb: map_contract_games(db.games, &db.fetched_at),
        twitchmetrics: map_contract_games(twitch.games, &twitch.fetched_at),
        itchio: map_contract_games(itch.games, &itch.fetched_at),
        health,
    }
}

#[cfg(test)]
mod metadata_adapter_tests {
    use super::{build_weighted_pool, online_data_from_contract, TopGamesPayloadContract};
    use crate::provenance::SourceId;

    #[test]
    fn receipt_labels_follow_known_ids_without_rewriting_the_snapshot() {
        let mut receipt = super::SpinHistoryItem {
            sources: "Manual".into(),
            source_ids: vec![SourceId::SteamImport, SourceId::Steamcharts],
            ..Default::default()
        };
        let before = receipt.clone();
        assert_eq!(receipt.source_chain(), "Steam Import + SteamCharts");
        assert_eq!(
            super::localize_source_chain(super::UiLang::Es, &receipt.source_chain()),
            "Importación de Steam + SteamCharts"
        );
        assert_eq!(receipt, before);
        receipt.source_ids.clear();
        assert_eq!(receipt.source_chain(), "Manual");
        receipt.sources = "Unrecognized".into();
        assert_eq!(
            super::localize_source_chain(super::UiLang::En, &receipt.source_chain()),
            "Unknown source"
        );
    }

    #[test]
    fn result_links_accept_https_without_embedded_credentials_only() {
        assert!(super::safe_game_page("https://store.steampowered.com/app/101/").is_some());
        for invalid in [
            "steam://rungameid/101",
            "file:///D:/Games/a.exe",
            "javascript:alert(1)",
            "https://user:pass@example.invalid",
            "https://example.invalid/?token=canary",
        ] {
            assert!(super::safe_game_page(invalid).is_none(), "{invalid}");
        }
    }
    #[test]
    fn desktop_feed_adapter_keeps_metadata_through_weighted_pool() {
        let feed: TopGamesPayloadContract = serde_json::from_str(include_str!(
            "../../../tests/fixtures/top-games-metadata-v1.json"
        ))
        .unwrap();
        let online = online_data_from_contract(feed);
        let game = &online.steamcharts[0];
        assert_eq!(game.app_id, Some(10101));
        assert_eq!(game.metadata.provider_id.as_deref(), Some("10101"));
        assert_eq!(
            game.metadata
                .price
                .as_ref()
                .map(|price| price.currency.as_str()),
            Some("EUR")
        );
        assert_eq!(
            game.metadata.source_fetched_at.as_deref(),
            Some("2026-01-01T12:00:00.000Z")
        );
        let pool = build_weighted_pool(
            true,
            true,
            false,
            false,
            false,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &online.steamcharts,
            &online.steamdb,
            &[],
            &[],
            &[],
            &[],
        );
        assert_eq!(pool.len(), 1);
        assert_eq!(pool[0].id, "steam:10101");
        let observation = &pool[0].metadata_observations[0];
        assert_eq!(observation.source, SourceId::Steamcharts);
        assert_eq!(observation.metadata.provider_id.as_deref(), Some("10101"));
        assert_eq!(
            observation.metadata.url.as_deref(),
            Some("https://example.invalid/games/echo-harbor")
        );
        assert_eq!(
            observation.metadata.platforms.as_deref(),
            Some(&["windows".into(), "linux".into()][..])
        );
        assert_eq!(
            observation.metadata.tags.as_deref(),
            Some(&["Puzzle".into()][..])
        );
        assert_eq!(
            observation.metadata.release_date.as_deref(),
            Some("2025-12-01")
        );
        assert_eq!(observation.metadata.is_free, Some(false));
        assert_eq!(
            observation
                .metadata
                .price
                .as_ref()
                .map(|price| price.amount),
            Some(19.99)
        );
        assert!(observation.metadata.length_estimate.is_some());
        assert_eq!(
            observation.metadata.metadata_observed_at.as_deref(),
            Some("2026-01-01T11:30:00.000Z")
        );
        assert_eq!(
            observation.metadata.source_fetched_at.as_deref(),
            Some("2026-01-01T12:00:00.000Z")
        );
        assert_eq!(pool[0].metadata_observations.len(), 2);
        assert_eq!(pool[0].metadata_observations[1].source, SourceId::Steamdb);
        assert_eq!(
            pool[0].metadata_observations[1]
                .metadata
                .provider_id
                .as_deref(),
            Some("steamdb-10101")
        );
        assert_eq!(
            pool[0].metadata_observations[1]
                .metadata
                .source_fetched_at
                .as_deref(),
            Some("2026-01-01T13:00:00.000Z")
        );
    }

    #[test]
    fn offline_producer_fixture_keeps_supported_desktop_source_metadata() {
        let feed: TopGamesPayloadContract = serde_json::from_str(include_str!(
            "../../../tests/fixtures/top-games-producer-v1.json"
        ))
        .unwrap();
        assert_eq!(feed.schema_version, Some(1));
        assert!(feed.sources.itchio.games[2].price.is_none());
        assert!(feed.sources.itchio.games[2].is_free.is_none());
        let online = online_data_from_contract(feed);
        assert_eq!(online.itchio.len(), 5);
        assert_eq!(
            online.itchio[1]
                .metadata
                .price
                .as_ref()
                .map(|price| price.currency.as_str()),
            Some("EUR")
        );
        assert!(online.itchio[2].metadata.price.is_none());
        assert!(online.itchio[2].metadata.is_free.is_none());
        assert_eq!(
            online.itchio[2].metadata.source_fetched_at.as_deref(),
            Some("2026-01-02T03:00:00.000Z")
        );
        let pool = build_weighted_pool(
            true,
            true,
            false,
            false,
            false,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &online.steamcharts,
            &online.steamdb,
            &[],
            &[],
            &[],
            &[],
        );
        let usd = pool.iter().find(|game| game.id == "steam:10101").unwrap();
        let usd_metadata = &usd.metadata_observations[0].metadata;
        assert_eq!(usd_metadata.provider_id.as_deref(), Some("10101"));
        assert_eq!(
            usd_metadata.url.as_deref(),
            Some("https://steamcharts.com/app/10101")
        );
        assert_eq!(
            usd_metadata.price.as_ref().map(|price| price.amount),
            Some(12.99)
        );
        assert_eq!(
            usd_metadata
                .price
                .as_ref()
                .map(|price| price.currency.as_str()),
            Some("USD")
        );
        assert_eq!(
            usd_metadata.source_fetched_at.as_deref(),
            Some("2026-01-02T01:00:00.000Z")
        );
        assert_eq!(
            usd_metadata.metadata_observed_at.as_deref(),
            Some("2026-01-02T03:00:00.000Z")
        );
        assert!(usd_metadata.length_estimate.is_some());
        let eur = pool.iter().find(|game| game.id == "steam:20202").unwrap();
        assert_eq!(
            eur.metadata_observations[0]
                .metadata
                .price
                .as_ref()
                .map(|price| price.currency.as_str()),
            Some("EUR")
        );
        assert!(eur.metadata_observations[0]
            .metadata
            .length_estimate
            .is_none());
    }
}

fn normalize_name(input: &str) -> String {
    input
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_string()
}

fn dedupe_game_items(items: Vec<GameItem>) -> Vec<GameItem> {
    let mut seen = HashSet::<String>::new();
    let mut out = Vec::new();
    for item in items {
        let key = item
            .app_id
            .filter(|id| *id > 0)
            .map(|id| format!("steam:{id}"))
            .unwrap_or_else(|| format!("name:{}", item.name.to_lowercase()));
        if item.name.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.insert(key);
        out.push(item);
    }
    out
}

const DESKTOP_CSS: &str = include_str!("desktop.css");
const SHARED_GAME_ROOM_CSS: &str = include_str!("../../../shared/game-room.css");

fn desktop_font_css() -> &'static str {
    use base64::{engine::general_purpose::STANDARD, Engine};
    static FONT_CSS: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    FONT_CSS.get_or_init(|| {
        [("Source Sans 3", "normal", include_bytes!("../../../src/fonts/source-sans-3.woff2").as_slice()),
         ("Source Serif 4", "normal", include_bytes!("../../../src/fonts/source-serif-4.woff2").as_slice()),
         ("Source Serif 4", "italic", include_bytes!("../../../src/fonts/source-serif-4-italic.woff2").as_slice())]
            .iter().map(|(family, style, bytes)| format!("@font-face {{font-family:'{family}';font-style:{style};font-weight:200 900;src:url(data:font/woff2;base64,{}) format('woff2');font-display:swap;}}", STANDARD.encode(bytes))).collect()
    })
}
