use std::{
    collections::{BTreeMap, HashSet},
    io::Read,
};

use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};

use crate::{
    capture_local_state,
    categories::{classify_genres, classify_modes, GameAttributes},
    current_timestamp,
    manual_store::{save_desktop_state, validate_desktop_state, write_atomically},
    profiles::LocalProfile,
    provenance::SourceId,
    restore_local_state, tr, DesktopDataState, DesktopLocalState, DesktopSettingsState,
    DesktopSpinState, LocalSettings, ManualGameRecord, SpinHistoryItem, SteamImportRecord,
    SteamScanRecord, UiLang,
};

const MAX_BYTES: usize = 10 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WireSettings {
    enabled_sources: BTreeMap<String, bool>,
    source_weights: BTreeMap<String, f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    weighted_mode: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    adaptive_recommendations: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cooldown_spins: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    spin_speed_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reduced_spin_animation: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    learning_reset_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    filters: Option<WireFilters>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WireFilters {
    #[serde(skip_serializing_if = "Option::is_none")]
    platform: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    length: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    availability: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    free_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    include_unknowns: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    play_modes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    include_unknown_categories: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    min_players: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    preference_tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selection_scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_party: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    include_unknown_session: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    games_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    release_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    release_to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_price_usd: Option<f64>,
}

impl WireSettings {
    fn from_local(s: &LocalSettings) -> Self {
        Self {
            enabled_sources: BTreeMap::from(
                [
                    ("steamcharts", s.include_steamcharts),
                    ("steamdb", s.include_steamdb),
                    ("twitchmetrics", s.include_twitch),
                    ("itchio", s.include_itchio),
                    ("steamImport", s.include_steam_import),
                    ("manual", s.include_manual),
                ]
                .map(|(key, value)| (key.to_string(), value)),
            ),
            source_weights: BTreeMap::from(
                [
                    ("steamcharts", s.steamcharts_weight),
                    ("steamdb", s.steamdb_weight),
                    ("twitchmetrics", s.twitch_weight),
                    ("itchio", s.itchio_weight),
                    ("steamImport", s.steam_import_weight),
                    ("manual", s.manual_weight),
                ]
                .map(|(key, value)| (key.to_string(), value)),
            ),
            weighted_mode: Some(s.weighted_mode),
            adaptive_recommendations: Some(s.adaptive_recommendations),
            cooldown_spins: Some(s.cooldown_spins),
            spin_speed_profile: Some(s.spin_speed_profile.clone()),
            reduced_spin_animation: Some(s.reduced_spin_animation),
            learning_reset_at: None,
            filters: Some(WireFilters {
                platform: Some(s.filters.platform.clone()),
                length: Some(s.filters.length.clone()),
                availability: Some(s.filters.availability.clone()),
                free_only: Some(s.filters.free_only),
                include_unknowns: Some(s.filters.include_unknowns),
                genres: Some(s.filters.selected_genres()),
                play_modes: Some(s.filters.selected_modes()),
                include_unknown_categories: Some(s.filters.include_unknown_categories),
                session_minutes: Some(s.filters.session_minutes.unwrap_or(0)),
                min_players: s.filters.min_players,
                selection_scope: Some(if s.filters.collection_scope == "my-list" {
                    "collection".into()
                } else {
                    s.filters.collection_scope.clone()
                }),
                session_party: Some(s.filters.session_party.clone()),
                include_unknown_session: Some(s.filters.include_unknown_session),
                games_only: Some(s.filters.games_only),
                tag: Some(if s.filters.metadata_tag.is_empty() {
                    "any".into()
                } else {
                    s.filters.metadata_tag.clone()
                }),
                release_from: Some(s.filters.release_from.clone()),
                release_to: Some(s.filters.release_to.clone()),
                max_price_usd: Some(s.filters.max_price_usd),
                collection_id: s
                    .filters
                    .collection_id
                    .clone()
                    .filter(|id| safe_profile_id(id)),
                preference_tag: (!s.filters.preference_tag.is_empty())
                    .then(|| s.filters.preference_tag.clone()),
            }),
        }
    }
    fn apply(&self, s: &mut LocalSettings) {
        for (key, value) in &self.enabled_sources {
            match key.as_str() {
                "steamcharts" => s.include_steamcharts = *value,
                "steamdb" => s.include_steamdb = *value,
                "twitchmetrics" => s.include_twitch = *value,
                "itchio" => s.include_itchio = *value,
                "steamImport" => s.include_steam_import = *value,
                "manual" => s.include_manual = *value,
                _ => {}
            }
        }
        for (key, value) in &self.source_weights {
            match key.as_str() {
                "steamcharts" => s.steamcharts_weight = *value,
                "steamdb" => s.steamdb_weight = *value,
                "twitchmetrics" => s.twitch_weight = *value,
                "itchio" => s.itchio_weight = *value,
                "steamImport" => s.steam_import_weight = *value,
                "manual" => s.manual_weight = *value,
                _ => {}
            }
        }
        if let Some(value) = self.weighted_mode {
            s.weighted_mode = value;
        }
        if let Some(value) = self.adaptive_recommendations {
            s.adaptive_recommendations = value;
        }
        if let Some(value) = self.cooldown_spins {
            s.cooldown_spins = value;
        }
        if let Some(value) = &self.spin_speed_profile {
            s.spin_speed_profile = value.clone();
        }
        if let Some(value) = self.reduced_spin_animation {
            s.reduced_spin_animation = value;
        }
        if let Some(filters) = &self.filters {
            if let Some(value) = &filters.platform {
                s.filters.platform = value.clone();
            }
            if let Some(value) = &filters.length {
                s.filters.length = value.clone();
            }
            if let Some(value) = &filters.availability {
                s.filters.availability = value.clone();
            }
            if let Some(value) = filters.free_only {
                s.filters.free_only = value;
            }
            if let Some(value) = filters.include_unknowns {
                s.filters.include_unknowns = value;
            }
            if let Some(value) = &filters.genres {
                s.filters.genres = normalized_categories(value, classify_genres);
                s.filters.tag = "any".into();
            }
            if let Some(value) = &filters.play_modes {
                s.filters.play_modes = normalized_categories(value, classify_modes);
                s.filters.play_mode = "any".into();
            }
            if let Some(value) = filters.include_unknown_categories {
                s.filters.include_unknown_categories = value;
            }
            s.filters.collection_id = filters
                .collection_id
                .clone()
                .filter(|id| safe_profile_id(id));
            s.filters.session_minutes = filters.session_minutes.filter(|value| *value > 0);
            s.filters.min_players = filters.min_players.filter(|value| *value > 0);
            s.filters.preference_tag = filters
                .preference_tag
                .clone()
                .filter(|value| value != "any")
                .unwrap_or_default();
            if let Some(value) = &filters.selection_scope {
                s.filters.collection_scope = value.clone();
            }
            if let Some(value) = &filters.session_party {
                s.filters.session_party = value.clone();
            }
            if let Some(value) = filters.include_unknown_session.or(filters.include_unknowns) {
                s.filters.include_unknown_session = value;
            }
            if let Some(value) = filters.games_only {
                s.filters.games_only = value;
            }
            if let Some(value) = &filters.tag {
                s.filters.metadata_tag = if value == "any" {
                    String::new()
                } else {
                    value.clone()
                };
            }
            if let Some(value) = &filters.release_from {
                s.filters.release_from = value.clone();
            }
            if let Some(value) = &filters.release_to {
                s.filters.release_to = value.clone();
            }
            if let Some(value) = filters.max_price_usd {
                s.filters.max_price_usd = value;
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireHistory {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    name: String,
    sources: Vec<SourceId>,
    odds: f64,
    #[serde(default)]
    spun_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    choice_method: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireSteamGame {
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    app_id: Option<u64>,
    #[serde(default = "default_steam_source")]
    source: SourceId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    score: Option<u64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    manifest_only: bool,
}
fn default_steam_source() -> SourceId {
    SourceId::SteamImport
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireSteamImport {
    #[serde(default)]
    steam_import_games: Vec<WireSteamGame>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WireExclusions {
    #[serde(skip_serializing_if = "Option::is_none")]
    played_records: Option<Vec<ManualGameRecord>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    completed_records: Option<Vec<ManualGameRecord>>,
    played_games: Vec<String>,
    completed_games: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireProfile {
    id: String,
    name: String,
    #[serde(default)]
    updated_at: String,
    settings: WireSettings,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WireProfiles {
    #[serde(skip_serializing_if = "Option::is_none")]
    active_profile_id: Option<String>,
    items: Vec<WireProfile>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Backup {
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exported_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    settings: Option<WireSettings>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manual_records: Option<Vec<ManualGameRecord>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manual_games: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    spin_history: Option<Vec<WireHistory>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    steam_import: Option<WireSteamImport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exclusions: Option<WireExclusions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    profiles: Option<WireProfiles>,
    #[serde(skip_serializing_if = "Option::is_none")]
    attributes: Option<BTreeMap<String, WireAttributes>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    journal: Option<Vec<crate::journal::JournalEvent>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collections: Option<Vec<crate::collections::Collection>>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct WireAttributes {
    #[serde(skip_serializing_if = "Option::is_none")]
    genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    play_modes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    owned: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    favorite: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    enjoyed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    snooze_until: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    players: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    platforms: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    linked_to: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
}

fn portable_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 1024
        && !id.starts_with("scan:")
        && !id.starts_with("source:scan:")
        && !id.contains('\\')
        && !id.contains("://")
        && !id.chars().any(char::is_control)
        && ["manual:", "steam:", "source:", "itch:", "itchio:", "epic:"]
            .iter()
            .any(|prefix| id.starts_with(prefix))
}
pub(crate) fn valid_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.len() <= 1024
        && !name.chars().any(char::is_control)
        && !name.contains(":\\")
        && !name.contains(":/")
        && !name.contains("\\\\")
        && !name.starts_with('/')
}
fn normalized_categories(
    values: &[String],
    classify: fn(&[String]) -> HashSet<String>,
) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .iter()
        .filter_map(|value| {
            let id = classify(std::slice::from_ref(value)).into_iter().next()?;
            seen.insert(id.clone()).then_some(id)
        })
        .collect()
}

fn unique_manual_id(records: &[ManualGameRecord], name: &str) -> Option<String> {
    let normalized = name.trim().to_lowercase();
    let mut matches = records
        .iter()
        .filter(|record| record.name.trim().to_lowercase() == normalized);
    let first = matches.next()?;
    matches.next().is_none().then(|| first.id.clone())
}
fn safe_profile_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b':' | b'-' | b'_' | b'.'))
}
fn safe_timestamp(value: &str) -> String {
    if time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339).is_ok() {
        value.to_string()
    } else {
        String::new()
    }
}
fn validate_portable_settings(settings: &WireSettings) -> Result<()> {
    if settings
        .source_weights
        .values()
        .any(|weight| !weight.is_finite() || !(0.0..=3.0).contains(weight))
        || settings.cooldown_spins.is_some_and(|count| count > 20)
    {
        return Err("Settings exceed shared portable limits".into());
    }
    if let Some(filters) = &settings.filters {
        let invalid_label =
            |value: &str| !value.is_empty() && (!valid_name(value) || value.len() > 256);
        if filters.tag.as_deref().is_some_and(invalid_label)
            || filters.preference_tag.as_deref().is_some_and(invalid_label)
            || filters
                .collection_id
                .as_deref()
                .is_some_and(|id| !id.is_empty() && !safe_profile_id(id))
            || filters
                .session_minutes
                .is_some_and(|minutes| minutes > 10080)
            || filters.min_players.is_some_and(|players| players > 64)
            || filters
                .max_price_usd
                .is_some_and(|price| !(0.0..=120.0).contains(&price))
        {
            return Err("Invalid portable filter settings".into());
        }
    }
    Ok(())
}

fn portable_journal(events: &[crate::journal::JournalEvent]) -> Vec<crate::journal::JournalEvent> {
    events
        .iter()
        .filter(|event| portable_id(&event.game_id) && safe_profile_id(&event.id))
        .cloned()
        .map(|mut event| {
            if !valid_name(&event.name) {
                event.name.clear();
            }
            event.at = safe_timestamp(&event.at);
            event.reason = event.reason.filter(|reason| valid_name(reason));
            event
        })
        .collect()
}
pub(crate) fn export_journal(events: &[crate::journal::JournalEvent]) -> Result<(String, usize)> {
    let journal = portable_journal(events);
    let count = journal.len();
    let backup = Backup {
        version: Some(2),
        exported_at: Some(current_timestamp()),
        journal: Some(journal),
        ..Default::default()
    };
    let text =
        serde_json::to_string_pretty(&backup).map_err(|_| "Unable to prepare backup JSON.")?;
    if text.len() > MAX_BYTES {
        return Err("Backup exceeds 10 MiB".into());
    }
    Ok((text, count))
}
fn export_backup(state: &DesktopLocalState) -> Result<String> {
    // The shared format permits a single row per App ID. Prefer the richer
    // account observation when both sources identified the same game.
    let imported_ids: HashSet<_> = state
        .steam_import_records
        .iter()
        .map(|item| item.app_id)
        .collect();
    let name_for_id = |id: &str| {
        state
            .manual_records
            .iter()
            .find(|record| record.id == id)
            .map(|record| record.name.clone())
            .or_else(|| {
                state
                    .steam_import_records
                    .iter()
                    .find(|record| format!("steam:{}", record.app_id) == id)
                    .map(|record| record.name.clone())
            })
            .or_else(|| {
                state
                    .steam_scan_records
                    .iter()
                    .find(|record| format!("steam:{}", record.app_id) == id)
                    .map(|record| record.name.clone())
            })
            .or_else(|| {
                state
                    .history
                    .iter()
                    .find(|item| item.id.as_deref() == Some(id))
                    .map(|item| item.name.clone())
            })
            .unwrap_or_else(|| id.to_string())
    };
    let status_records = |ids: &[String]| {
        ids.iter()
            .filter(|id| portable_id(id))
            .filter_map(|id| {
                let name = name_for_id(id);
                valid_name(&name).then_some(ManualGameRecord {
                    id: id.clone(),
                    name,
                })
            })
            .collect()
    };
    let mut settings = WireSettings::from_local(&state.settings);
    settings.learning_reset_at = state
        .learning_reset_at
        .as_deref()
        .map(safe_timestamp)
        .filter(|value| !value.is_empty());
    let backup = Backup {
        version: Some(2),
        exported_at: Some(current_timestamp()),
        settings: Some(settings),
        manual_records: Some(
            state
                .manual_records
                .iter()
                .filter(|record| portable_id(&record.id) && valid_name(&record.name))
                .cloned()
                .collect(),
        ),
        spin_history: Some(
            state
                .history
                .iter()
                .filter(|item| valid_name(&item.name))
                .map(|item| WireHistory {
                    id: item.id.clone().filter(|id| portable_id(id)),
                    name: item.name.clone(),
                    sources: item.source_ids.clone(),
                    odds: item.odds,
                    spun_at: item
                        .spun_at
                        .as_deref()
                        .map(safe_timestamp)
                        .unwrap_or_default(),
                    url: item.url.as_deref().and_then(crate::safe_game_page),
                    choice_method: item
                        .choice_method
                        .clone()
                        .filter(|value| value == "shortlist"),
                })
                .collect(),
        ),
        steam_import: Some(WireSteamImport {
            steam_import_games: state
                .steam_import_records
                .iter()
                .filter(|item| valid_name(&item.name))
                .map(|item| WireSteamGame {
                    name: item.name.clone(),
                    app_id: Some(item.app_id),
                    source: SourceId::SteamImport,
                    score: item.score,
                    manifest_only: false,
                })
                .chain(
                    state
                        .steam_scan_records
                        .iter()
                        .filter(|item| {
                            !imported_ids.contains(&u64::from(item.app_id))
                                && valid_name(&item.name)
                        })
                        .map(|item| WireSteamGame {
                            name: item.name.clone(),
                            app_id: Some(u64::from(item.app_id)),
                            source: SourceId::SteamImport,
                            score: None,
                            manifest_only: true,
                        }),
                )
                .collect(),
        }),
        exclusions: Some(WireExclusions {
            played_records: Some(status_records(&state.played_ids)),
            completed_records: Some(status_records(&state.completed_ids)),
            ..Default::default()
        }),
        profiles: Some(WireProfiles {
            active_profile_id: state
                .active_profile_id
                .clone()
                .filter(|id| safe_profile_id(id)),
            items: state
                .profiles
                .iter()
                .filter(|profile| valid_name(&profile.name) && safe_profile_id(&profile.id))
                .map(|profile| WireProfile {
                    id: profile.id.clone(),
                    name: profile.name.clone(),
                    updated_at: safe_timestamp(&profile.updated_at),
                    settings: WireSettings::from_local(&profile.settings),
                })
                .collect(),
        }),
        attributes: Some(
            state
                .category_overrides
                .iter()
                .filter(|(id, _)| portable_id(id))
                .map(|(id, value)| {
                    (
                        id.clone(),
                        WireAttributes {
                            genres: value.genres.clone(),
                            play_modes: value.play_modes.clone(),
                            owned: value.owned.clone(),
                            installed: value.installed.clone(),
                            favorite: value.favorite.clone(),
                            enjoyed: value.enjoyed.clone(),
                            status: value.status.clone(),
                            snooze_until: value.snooze_until.clone(),
                            session_minutes: value.session_minutes.clone(),
                            players: value.players.clone(),
                            platforms: value.platforms.clone(),
                            updated_at: value.updated_at.as_deref().map(safe_timestamp),
                            linked_to: value.linked_to.clone().filter(|id| portable_id(id)),
                            tags: value.tags.as_ref().map(|tags| {
                                tags.iter()
                                    .filter(|value| valid_name(value))
                                    .cloned()
                                    .collect()
                            }),
                            cover: value.cover.as_deref().and_then(crate::safe_game_page),
                        },
                    )
                })
                .collect(),
        ),
        journal: Some(portable_journal(&state.journal)),
        collections: Some(
            state
                .collections
                .iter()
                .filter(|item| safe_profile_id(&item.id) && valid_name(&item.name))
                .cloned()
                .map(|mut item| {
                    item.game_ids.retain(|id| portable_id(id));
                    item
                })
                .collect(),
        ),
        ..Default::default()
    };
    if let Some(settings) = &backup.settings {
        validate_portable_settings(settings)?;
    }
    if let Some(profiles) = &backup.profiles {
        for profile in &profiles.items {
            validate_portable_settings(&profile.settings)?;
        }
    }
    let text =
        serde_json::to_string_pretty(&backup).map_err(|_| "Unable to prepare backup JSON.")?;
    if text.len() > MAX_BYTES {
        return Err("Backup exceeds 10 MiB".into());
    }
    Ok(text)
}

fn parse_backup(text: &str) -> Result<Backup> {
    if text.len() > MAX_BYTES {
        return Err("Backup exceeds 10 MiB".into());
    }
    let text = text.trim_start_matches('\u{feff}');
    if !text.trim_start().starts_with('{') {
        if text.starts_with(['\r', '\n']) {
            return Err("CSV requires a name column in the first row".into());
        }
        validate_csv_quotes(text)?;
        let mut reader = csv::ReaderBuilder::new()
            .trim(csv::Trim::All)
            .from_reader(text.as_bytes());
        let headers = reader.headers().map_err(|_| "Invalid CSV header")?;
        let name_index = headers
            .iter()
            .position(|value| value.eq_ignore_ascii_case("name"))
            .ok_or("CSV requires a name column")?;
        let mut records = Vec::new();
        for row in reader.records() {
            let row = row.map_err(|_| "Invalid CSV row")?;
            let name = row.get(name_index).ok_or("CSV row has no name")?;
            if !valid_name(name) {
                return Err("CSV contains an invalid game name".into());
            }
            records.push(ManualGameRecord {
                id: format!("manual:{:032x}", rand::rng().random::<u128>()),
                name: name.to_string(),
            });
        }
        if records.is_empty() {
            return Err("CSV has no game rows".into());
        }
        return Ok(Backup {
            version: Some(2),
            manual_records: Some(records),
            ..Default::default()
        });
    }
    let raw: serde_json::Value = serde_json::from_str(text).map_err(|_| "Invalid backup JSON")?;
    if raw.get("version").is_some_and(serde_json::Value::is_null) {
        return Err("Unsupported backup version".into());
    }
    let backup: Backup =
        serde_json::from_value(raw).map_err(|_| "Backup contains invalid field values")?;
    if !matches!(backup.version.unwrap_or(1), 1 | 2) {
        return Err("Unsupported backup version".into());
    }
    if let Some(settings) = &backup.settings {
        validate_portable_settings(settings)?;
    }
    if let Some(profiles) = &backup.profiles {
        for profile in &profiles.items {
            validate_portable_settings(&profile.settings)?;
        }
    }
    if backup.manual_records.is_none()
        && backup.manual_games.is_none()
        && backup.spin_history.is_none()
        && backup.settings.is_none()
        && backup.steam_import.is_none()
        && backup.exclusions.is_none()
        && backup.profiles.is_none()
        && backup.attributes.is_none()
        && backup.journal.is_none()
        && backup.collections.is_none()
    {
        return Err("Backup has no supported fields".into());
    }
    Ok(backup)
}

// The CSV reader handles the fields and line endings. Check quotation syntax
// first because its permissive reader may accept incomplete quoted fields.
fn validate_csv_quotes(text: &str) -> Result<()> {
    let mut bytes = text.as_bytes().iter().copied().peekable();
    let (mut quoted, mut closed, mut empty) = (false, false, true);
    while let Some(byte) = bytes.next() {
        match byte {
            b'"' if quoted && bytes.peek() == Some(&b'"') => {
                bytes.next();
            }
            b'"' if quoted => {
                quoted = false;
                closed = true;
            }
            b'"' if empty && !closed => {
                quoted = true;
                empty = false;
            }
            _ if quoted => {}
            b',' | b'\r' | b'\n' => {
                empty = true;
                closed = false;
            }
            b'"' => return Err("Invalid quoted CSV field".into()),
            _ if closed => return Err("Invalid quoted CSV field".into()),
            _ => {
                empty = false;
            }
        }
    }
    if quoted {
        return Err("Unclosed CSV quote".into());
    }
    Ok(())
}
fn merge_unique<T: Clone>(current: &mut Vec<T>, incoming: Vec<T>, key: impl Fn(&T) -> String) {
    let mut used: HashSet<_> = current.iter().map(&key).collect();
    for value in incoming {
        if used.insert(key(&value)) {
            current.push(value);
        }
    }
}
fn legacy_manual(names: &[String]) -> Vec<ManualGameRecord> {
    names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let hash = name
                .as_bytes()
                .iter()
                .fold(0xcbf29ce484222325_u64, |hash, byte| {
                    (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
                });
            ManualGameRecord {
                id: format!("manual:legacy-{hash:016x}-{index}"),
                name: name.trim().to_string(),
            }
        })
        .collect()
}
fn candidate_state(
    current: &DesktopLocalState,
    backup: &Backup,
    replace: bool,
) -> Result<DesktopLocalState> {
    let mut next = current.clone();
    let incoming_manual = backup.manual_records.clone().or_else(|| {
        backup
            .manual_games
            .as_ref()
            .map(|names| legacy_manual(names))
    });
    if let Some(records) = incoming_manual.clone() {
        if !records.iter().all(|item| {
            item.id.starts_with("manual:") && portable_id(&item.id) && valid_name(&item.name)
        }) {
            return Err("Invalid manual game record".into());
        }
        let unique: HashSet<_> = records.iter().map(|item| &item.id).collect();
        if unique.len() != records.len() {
            return Err("Duplicate manual game ID".into());
        }
        if replace {
            next.manual_records = records;
        } else {
            merge_unique(&mut next.manual_records, records, |item| item.id.clone());
        }
    }
    if let Some(history) = &backup.spin_history {
        let mut entries = Vec::new();
        for item in history {
            if !valid_name(&item.name)
                || !item.odds.is_finite()
                || !(0.0..=1.0).contains(&item.odds)
            {
                return Err("Invalid spin history record".into());
            }
            entries.push(SpinHistoryItem {
                id: item.id.clone().filter(|id| portable_id(id)).or_else(|| {
                    (item.id.is_none() && item.sources.contains(&SourceId::Manual))
                        .then(|| {
                            unique_manual_id(
                                incoming_manual
                                    .as_deref()
                                    .unwrap_or(&current.manual_records),
                                &item.name,
                            )
                        })
                        .flatten()
                }),
                name: item.name.clone(),
                display_name: item.name.clone(),
                sources: item
                    .sources
                    .iter()
                    .map(|source| source.display_label())
                    .collect::<Vec<_>>()
                    .join(" + "),
                source_ids: item.sources.clone(),
                odds: item.odds,
                spun_at: (!safe_timestamp(&item.spun_at).is_empty()).then(|| item.spun_at.clone()),
                url: item.url.as_deref().and_then(crate::safe_game_page),
                choice_method: item
                    .choice_method
                    .clone()
                    .filter(|value| value == "shortlist"),
            });
        }
        if replace {
            next.history = entries;
        } else {
            merge_unique(&mut next.history, entries, |item| {
                format!("{:?}|{}|{:?}", item.id, item.name, item.spun_at)
            });
        }
        next.history.truncate(30);
    }
    if let Some(import) = &backup.steam_import {
        let mut games = Vec::new();
        let mut scans = Vec::new();
        let mut ids = HashSet::new();
        for game in &import.steam_import_games {
            let Some(app_id) = game.app_id else {
                if game.manifest_only {
                    return Err("Invalid Steam import record".into());
                }
                continue;
            };
            if app_id == 0
                || app_id > u64::from(u32::MAX)
                || !valid_name(&game.name)
                || game.source != SourceId::SteamImport
            {
                return Err("Invalid Steam import record".into());
            }
            if !ids.insert(app_id) {
                return Err("Duplicate Steam game ID".into());
            }
            if game.manifest_only {
                scans.push(SteamScanRecord {
                    app_id: app_id as u32,
                    name: game.name.clone(),
                });
            } else {
                games.push(SteamImportRecord {
                    app_id,
                    name: game.name.clone(),
                    rank: None,
                    score: game.score,
                });
            }
        }
        if replace {
            next.steam_import_records = games;
            next.steam_scan_records = scans;
        } else {
            merge_unique(&mut next.steam_import_records, games, |game| {
                game.app_id.to_string()
            });
            merge_unique(&mut next.steam_scan_records, scans, |game| {
                game.app_id.to_string()
            });
        }
    }
    if replace {
        if let Some(settings) = &backup.settings {
            settings.apply(&mut next.settings);
            next.learning_reset_at = settings
                .learning_reset_at
                .as_deref()
                .map(safe_timestamp)
                .filter(|value| !value.is_empty());
        }
    }
    if let Some(profiles) = &backup.profiles {
        let mut incoming = Vec::new();
        for profile in &profiles.items {
            if !safe_profile_id(&profile.id) || !valid_name(&profile.name) {
                return Err("Invalid profile".into());
            }
            let mut settings = current
                .profiles
                .iter()
                .find(|existing| existing.id == profile.id)
                .map(|existing| existing.settings.clone())
                .unwrap_or_else(|| LocalSettings {
                    ui_lang: current.settings.ui_lang,
                    approved_scan_roots: current.settings.approved_scan_roots.clone(),
                    theme: current.settings.theme.clone(),
                    include_scanned: current.settings.include_scanned,
                    scanned_weight: current.settings.scanned_weight,
                    ..Default::default()
                });
            profile.settings.apply(&mut settings);
            incoming.push(LocalProfile {
                id: profile.id.clone(),
                name: profile.name.clone(),
                updated_at: safe_timestamp(&profile.updated_at),
                settings,
            });
        }
        let unique: HashSet<_> = incoming.iter().map(|item| &item.id).collect();
        if unique.len() != incoming.len() {
            return Err("Duplicate profile ID".into());
        }
        if replace {
            next.profiles = incoming;
            next.active_profile_id = profiles.active_profile_id.clone();
        } else {
            merge_unique(&mut next.profiles, incoming, |profile| profile.id.clone());
        }
        if next
            .active_profile_id
            .as_ref()
            .is_some_and(|id| !next.profiles.iter().any(|profile| &profile.id == id))
        {
            next.active_profile_id = None;
        }
    }
    if let Some(exclusions) = &backup.exclusions {
        let ids = |entries: &Option<Vec<ManualGameRecord>>, names: &[String]| {
            let mut output: Vec<_> = match entries {
                Some(records) => records
                    .iter()
                    .filter(|entry| portable_id(&entry.id))
                    .map(|entry| entry.id.clone())
                    .collect(),
                None => names
                    .iter()
                    .filter_map(|name| {
                        unique_manual_id(
                            incoming_manual
                                .as_deref()
                                .unwrap_or(&current.manual_records),
                            name,
                        )
                    })
                    .collect(),
            };
            output.sort();
            output.dedup();
            output
        };
        let played = ids(&exclusions.played_records, &exclusions.played_games);
        let completed = ids(&exclusions.completed_records, &exclusions.completed_games);
        if replace {
            next.played_ids.retain(|id| !portable_id(id));
            next.completed_ids.retain(|id| !portable_id(id));
            merge_unique(&mut next.played_ids, played, Clone::clone);
            merge_unique(&mut next.completed_ids, completed, Clone::clone);
        } else {
            merge_unique(&mut next.played_ids, played, Clone::clone);
            merge_unique(&mut next.completed_ids, completed, Clone::clone);
        }
    }
    if let Some(attributes) = &backup.attributes {
        if replace {
            next.category_overrides.retain(|id, _| !portable_id(id));
        }
        for (id, value) in attributes {
            if portable_id(id) {
                let overrides = GameAttributes {
                    genres: value
                        .genres
                        .as_deref()
                        .map(|values| normalized_categories(values, classify_genres)),
                    play_modes: value
                        .play_modes
                        .as_deref()
                        .map(|values| normalized_categories(values, classify_modes)),
                    owned: value.owned.clone(),
                    installed: value.installed.clone(),
                    favorite: value.favorite.clone(),
                    enjoyed: value.enjoyed.clone(),
                    status: value.status.clone(),
                    snooze_until: value.snooze_until.clone(),
                    session_minutes: value.session_minutes.clone(),
                    players: value.players.clone(),
                    tags: value.tags.as_ref().map(|tags| {
                        tags.iter()
                            .filter(|value| valid_name(value))
                            .cloned()
                            .collect()
                    }),
                    platforms: value.platforms.clone(),
                    updated_at: value.updated_at.as_deref().map(safe_timestamp),
                    linked_to: value.linked_to.clone().filter(|id| portable_id(id)),
                    cover: value.cover.as_deref().and_then(crate::safe_game_page),
                };
                if replace {
                    next.category_overrides.insert(id.clone(), overrides);
                } else {
                    next.category_overrides
                        .entry(id.clone())
                        .or_insert(overrides);
                }
            }
        }
    }
    if let Some(events) = &backup.journal {
        let unique: HashSet<_> = events.iter().map(|event| &event.id).collect();
        if unique.len() != events.len() || events.iter().any(|event| !safe_profile_id(&event.id)) {
            return Err("Invalid or duplicate journal event ID".into());
        }
        let incoming: Vec<_> = events
            .iter()
            .filter(|event| portable_id(&event.game_id))
            .cloned()
            .map(|mut event| {
                if !valid_name(&event.name) {
                    event.name = next
                        .manual_records
                        .iter()
                        .find(|record| record.id == event.game_id)
                        .map(|record| record.name.clone())
                        .or_else(|| {
                            next.history
                                .iter()
                                .find(|item| item.id.as_deref() == Some(&event.game_id))
                                .map(|item| item.name.clone())
                        })
                        .unwrap_or_default();
                }
                event.reason = event.reason.filter(|reason| valid_name(reason));
                event.at = safe_timestamp(&event.at);
                event
            })
            .collect();
        if replace {
            next.journal = incoming;
        } else {
            merge_unique(&mut next.journal, incoming, |event| event.id.clone());
        }
        next.journal.truncate(1000);
    }
    if let Some(collections) = &backup.collections {
        let unique: HashSet<_> = collections.iter().map(|item| &item.id).collect();
        if unique.len() != collections.len()
            || collections.iter().any(|item| {
                !safe_profile_id(&item.id)
                    || !valid_name(&item.name)
                    || item.name.len() > 256
                    || item.game_ids.iter().collect::<HashSet<_>>().len() != item.game_ids.len()
            })
        {
            return Err("Invalid or duplicate collection".into());
        }
        let incoming: Vec<_> = collections
            .iter()
            .filter(|item| safe_profile_id(&item.id) && valid_name(&item.name))
            .cloned()
            .map(|mut item| {
                item.game_ids.retain(|id| portable_id(id));
                item
            })
            .collect();
        if replace {
            let mut replacement = incoming;
            for mut local in next.collections {
                local.game_ids.retain(|id| !portable_id(id));
                if local.game_ids.is_empty() {
                    continue;
                }
                if let Some(existing) = replacement.iter_mut().find(|item| item.id == local.id) {
                    merge_unique(&mut existing.game_ids, local.game_ids, Clone::clone);
                } else {
                    replacement.push(local);
                }
            }
            next.collections = replacement;
        } else {
            merge_unique(&mut next.collections, incoming, |item| item.id.clone());
        }
    }
    // Keep statuses and overrides linked to extant manual IDs. Completed is the
    // stronger status if an older backup contains both.
    let manual: HashSet<_> = next
        .manual_records
        .iter()
        .map(|item| item.id.clone())
        .collect();
    next.completed_ids
        .retain(|id| !id.starts_with("manual:") || manual.contains(id));
    next.played_ids.retain(|id| {
        (!id.starts_with("manual:") || manual.contains(id)) && !next.completed_ids.contains(id)
    });
    next.category_overrides
        .retain(|id, _| !id.starts_with("manual:") || manual.contains(id));
    for value in next.category_overrides.values_mut() {
        if value
            .linked_to
            .as_ref()
            .is_some_and(|id| id.starts_with("manual:") && !manual.contains(id))
        {
            value.linked_to = None;
        }
    }
    validate_desktop_state(&next).map_err(|error| error.to_string())?;
    Ok(next)
}
#[derive(Clone)]
struct Preview {
    before: DesktopLocalState,
    after: DesktopLocalState,
    replace: bool,
}
#[derive(Clone, Copy)]
pub(crate) struct BackupState {
    text: Signal<String>,
    preview: Signal<Option<Preview>>,
    undo: Signal<Option<Preview>>,
    message: Signal<String>,
}
pub(crate) fn use_backup_state() -> BackupState {
    BackupState {
        text: use_signal(String::new),
        preview: use_signal(|| None),
        undo: use_signal(|| None),
        message: use_signal(String::new),
    }
}

fn backup_io_status(error: &std::io::Error, fallback: &'static str) -> String {
    let detail = error.to_string();
    if matches!(
        detail.as_str(),
        "Choose a backup filename distinct from workspace state files."
            | "Choose a backup filename outside the saved workspace state files."
    ) || crate::localization::validation_detail(UiLang::En, &detail).is_some()
    {
        return detail;
    }
    if let Some(code) = error.raw_os_error() {
        format!("{fallback} (os error {code})")
    } else {
        fallback.into()
    }
}

fn backup_status(lang: UiLang, status: &str) -> String {
    let (message, code) =
        status
            .split_once(" (os error ")
            .map_or((status, None), |(message, tail)| {
                (
                    message,
                    tail.strip_suffix(')').filter(|code| {
                        !code.is_empty() && code.bytes().all(|byte| byte.is_ascii_digit())
                    }),
                )
            });
    let label=match message {
        ""=>"",
        "JSON prepared. You can copy or save it."=>tr(lang,"JSON prepared. You can copy or save it.","JSON preparado. Puedes copiarlo o guardarlo."),
        "Backup saved."=>tr(lang,"Backup saved.","Copia guardada."),
        "File loaded. Choose a preview before restoring."=>tr(lang,"File loaded. Choose a preview before restoring.","Archivo cargado. Elige una vista previa antes de restaurar."),
        "Preview ready. Confirm to apply."=>tr(lang,"Preview ready. Confirm to apply.","Vista previa lista. Confirma para aplicar."),
        "Workspace changed. Preview again."=>tr(lang,"Workspace changed. Preview again.","El espacio cambió. Vuelve a previsualizar."),
        "Backup applied."=>tr(lang,"Backup applied.","Copia aplicada."),
        "Workspace changed after import. Export current edits before restoring."=>tr(lang,"Workspace changed after import. Export current edits before restoring.","El espacio cambió después de importar. Exporta tus cambios actuales antes de restaurar."),
        "Previous workspace restored."=>tr(lang,"Previous workspace restored.","Espacio anterior restaurado."),
        "Settings exceed shared portable limits"=>tr(lang,"Settings exceed shared portable limits.","La configuración supera los límites del formato portátil."),
        "Invalid portable filter settings"=>tr(lang,"Invalid portable filter settings.","Filtros portátiles inválidos."),
        "Backup exceeds 10 MiB"=>tr(lang,"Backup exceeds 10 MiB.","La copia supera 10 MiB."),
        "CSV requires a name column in the first row"|"CSV requires a name column"=>tr(lang,"CSV requires a name column in the first row.","El CSV requiere una columna name en la primera fila."),
        "Invalid CSV header"=>tr(lang,"Invalid CSV header.","Encabezado CSV inválido."),
        "Invalid CSV row"=>tr(lang,"Invalid CSV row.","Fila CSV inválida."),
        "CSV row has no name"=>tr(lang,"A CSV row has no game name.","Falta el nombre del juego en una fila CSV."),
        "CSV contains an invalid game name"=>tr(lang,"CSV contains an invalid game name.","El CSV contiene un nombre de juego inválido."),
        "CSV has no game rows"=>tr(lang,"CSV has no game rows.","El CSV no contiene filas de juegos."),
        "Invalid quoted CSV field"=>tr(lang,"Invalid quoted CSV field.","Campo CSV entre comillas inválido."),
        "Unclosed CSV quote"=>tr(lang,"Unclosed CSV quote.","Falta cerrar una comilla del CSV."),
        "Invalid backup JSON"=>tr(lang,"Invalid backup JSON.","JSON de copia inválido."),
        "Backup contains invalid field values"=>tr(lang,"Backup contains invalid field values.","La copia contiene valores inválidos."),
        "Unsupported backup version"=>tr(lang,"Unsupported backup version.","Versión de copia no compatible."),
        "Backup has no supported fields"=>tr(lang,"Backup has no supported fields.","La copia no contiene campos compatibles."),
        "Invalid manual game record"=>tr(lang,"Invalid manual game record.","Registro de juego manual inválido."),
        "Duplicate manual game ID"=>tr(lang,"Duplicate manual game ID.","ID de juego manual duplicado."),
        "Invalid spin history record"=>tr(lang,"Invalid spin history record.","Registro del historial de giros inválido."),
        "Invalid Steam import record"=>tr(lang,"Invalid Steam import record.","Registro de importación Steam inválido."),
        "Duplicate Steam game ID"=>tr(lang,"Duplicate Steam game ID.","ID de juego de Steam duplicado."),
        "Invalid profile"=>tr(lang,"Invalid profile.","Perfil inválido."),
        "Duplicate profile ID"=>tr(lang,"Duplicate profile ID.","ID de perfil duplicado."),
        "Invalid or duplicate journal event ID"=>tr(lang,"Invalid or duplicate journal event ID.","ID de evento del diario inválido o duplicado."),
        "Invalid or duplicate collection"=>tr(lang,"Invalid or duplicate collection.","Colección inválida o duplicada."),
        "Unable to prepare backup JSON."=>tr(lang,"Unable to prepare backup JSON.","No se pudo preparar el JSON de copia."),
        "Unable to read backup file."=>tr(lang,"Unable to read backup file.","No se pudo leer el archivo de copia."),
        "Backup file must be UTF-8."=>tr(lang,"Backup file must be UTF-8.","El archivo de copia debe estar en UTF-8."),
        "Unable to save backup file."=>tr(lang,"Unable to save backup file.","No se pudo guardar el archivo de copia."),
        "Unable to apply backup. Current workspace preserved."=>tr(lang,"Unable to apply backup. Current workspace preserved.","No se pudo aplicar la copia. Se conservó el espacio actual."),
        "Unable to restore the previous workspace."=>tr(lang,"Unable to restore the previous workspace.","No se pudo restaurar el espacio anterior."),
        "Choose a backup filename distinct from workspace state files."|"Choose a backup filename outside the saved workspace state files."=>tr(lang,"Choose a backup destination outside the saved workspace state files.","Elige un destino de copia fuera de los archivos del espacio guardado."),
        _=>crate::localization::validation_detail(lang,message).unwrap_or_else(||tr(lang,"Backup could not be processed. Check its supported fields and file format.","No se pudo procesar la copia. Comprueba los campos compatibles y el formato del archivo.")),
    };
    if let Some(code) = code {
        format!(
            "{label} {} {code}.",
            tr(lang, "System error", "Código del sistema")
        )
    } else {
        label.into()
    }
}
pub(crate) fn render_backup(
    lang: UiLang,
    mut backup: BackupState,
    data: DesktopDataState,
    settings: DesktopSettingsState,
    spin: DesktopSpinState,
    mut last_saved: Signal<DesktopLocalState>,
    blocked: Signal<bool>,
) -> Element {
    let busy = (spin.spinning)() || blocked();
    let text = (backup.text)();
    let message = (backup.message)();
    let preview = (backup.preview)();
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Portable backup","Copia de seguridad portátil")} }
            p {class:"muted", {tr(lang,"Portable v1/v2 JSON shares manual games, Steam game IDs (legacy name-only records are omitted), history, statuses, category overrides, profiles and supported selection settings. Local paths, account identifiers and credentials stay on this device. Collections and supported journal events are portable; machine-specific settings remain local.","JSON portátil v1/v2 comparte juegos manuales, IDs de Steam, historial, estado, categorías, perfiles y reglas compatibles. Las rutas locales, cuentas y credenciales permanecen en este equipo. Las colecciones y eventos compatibles son portátiles; los ajustes locales permanecen en el equipo.")} }
            textarea {rows:"5","aria-label":tr(lang,"Portable backup JSON or CSV","Copia JSON o CSV"),value:"{text}",oninput:move |event|{backup.text.set(event.value());backup.preview.set(None);}}
            div {class:"button-row",
                button {class:"ghost",onclick:move |_|match export_backup(&capture_local_state(data,settings,spin)){
                    Ok(value)=>{backup.text.set(value);backup.preview.set(None);backup.message.set("JSON prepared. You can copy or save it.".into());}
                    Err(error)=>backup.message.set(error)
                },{tr(lang,"Prepare JSON export","Preparar exportación JSON")}}
                button {class:"ghost",onclick:move |_|{
                    match export_backup(&capture_local_state(data,settings,spin)){
                        Ok(value)=>{
                            if let Some(path)=rfd::FileDialog::new().add_filter("JSON",&["json"]).set_file_name("whatshouldiplay-backup.json").save_file(){
                                match write_atomically(&path,value.as_bytes()){Ok(())=>backup.message.set("Backup saved.".into()),Err(error)=>backup.message.set(backup_io_status(&error,"Unable to save backup file."))}
                            }
                        },Err(error)=>backup.message.set(error)
                    }
                },{tr(lang,"Save JSON file","Guardar archivo JSON")}}
                button {class:"ghost",onclick:move |_|{
                    if let Some(path)=rfd::FileDialog::new().add_filter("JSON or CSV",&["json","csv"]).pick_file(){
                        let result=(||->Result<String>{
                            let mut bytes=Vec::new();
                            std::fs::File::open(&path).map_err(|error|backup_io_status(&error,"Unable to read backup file."))?.take((MAX_BYTES+1) as u64).read_to_end(&mut bytes).map_err(|error|backup_io_status(&error,"Unable to read backup file."))?;
                            if bytes.len()>MAX_BYTES{return Err("Backup exceeds 10 MiB".into());}
                            String::from_utf8(bytes).map_err(|_|"Backup file must be UTF-8.".into())
                        })();
                        match result{Ok(value)=>{backup.text.set(value);backup.preview.set(None);backup.message.set("File loaded. Choose a preview before restoring.".into());},Err(error)=>backup.message.set(error)}
                    }
                },{tr(lang,"Open JSON or CSV file","Abrir archivo JSON o CSV")}}
                for (replace,label) in [(false,tr(lang,"Preview merge","Vista previa: combinar")),(true,tr(lang,"Preview replacement","Vista previa: reemplazar"))] {
                    button {disabled:busy || (replace && !text.trim_start_matches('\u{feff}').trim_start().starts_with('{')), class:"ghost",onclick:move |_|{
                        let before=capture_local_state(data,settings,spin);
                        match parse_backup(&(backup.text)()).and_then(|incoming|candidate_state(&before,&incoming,replace)){
                            Ok(after)=>{backup.preview.set(Some(Preview{before,after,replace}));backup.message.set("Preview ready. Confirm to apply.".into());},
                            Err(error)=>{backup.preview.set(None);backup.message.set(error);}
                        }
                    },"{label}"}
                }
            }
            if let Some(preview)=preview {
                p { {format!("{} · {} → {} {} · {} → {} {} · {} → {} {} · {} → {} {}",
                    if preview.replace{tr(lang,"Replace included fields","Reemplazar campos incluidos")}else{tr(lang,"Merge (keep local conflicts)","Combinar (conservar conflictos locales)")},
                    crate::localization::count(lang,preview.before.manual_records.len()),crate::localization::count(lang,preview.after.manual_records.len()),tr(lang,"manual games","juegos manuales"),
                    crate::localization::count(lang,preview.before.history.len()),crate::localization::count(lang,preview.after.history.len()),tr(lang,"history entries","entradas del historial"),
                    crate::localization::count(lang,preview.before.profiles.len()),crate::localization::count(lang,preview.after.profiles.len()),tr(lang,"profiles","perfiles"),
                    crate::localization::count(lang,preview.before.category_overrides.len()),crate::localization::count(lang,preview.after.category_overrides.len()),tr(lang,"category overrides","categorías personalizadas"))} }
                if preview.before.steam_scan_records != preview.after.steam_scan_records || preview.before.steam_import_records != preview.after.steam_import_records {
                    p { {format!("{} → {} {} · {} → {} {}",
                        crate::localization::count(lang,preview.before.steam_scan_records.len()),crate::localization::count(lang,preview.after.steam_scan_records.len()),tr(lang,"saved Steam candidates","candidatos de Steam guardados"),
                        crate::localization::count(lang,preview.before.steam_import_records.len()),crate::localization::count(lang,preview.after.steam_import_records.len()),tr(lang,"imported Steam games","juegos importados de Steam"))} }
                }
                button {disabled:busy,onclick:move |_|{
                    if capture_local_state(data,settings,spin)!=preview.before{
                        backup.preview.set(None);backup.message.set("Workspace changed. Preview again.".into());return;
                    }
                    match save_desktop_state(&preview.after){
                        Ok(())=>{last_saved.set(preview.after.clone());restore_local_state(data,settings,spin,preview.after.clone());backup.undo.set(Some(preview.clone()));backup.preview.set(None);backup.message.set("Backup applied.".into());},
                        Err(error)=>backup.message.set(backup_io_status(&error,"Unable to apply backup. Current workspace preserved."))
                    }
                },{tr(lang,"Apply preview","Aplicar vista previa")}}
            }
            if (backup.undo)().is_some() {
                button {class:"ghost",disabled:busy,onclick:move |_|{
                    if let Some(previous)=(backup.undo)(){
                        if capture_local_state(data,settings,spin)!=previous.after {backup.message.set("Workspace changed after import. Export current edits before restoring.".into());return;}
                        let value=previous.before;
                        match save_desktop_state(&value){
                            Ok(())=>{last_saved.set(value.clone());restore_local_state(data,settings,spin,value);backup.undo.set(None);backup.message.set("Previous workspace restored.".into());},
                            Err(error)=>backup.message.set(backup_io_status(&error,"Unable to restore the previous workspace."))
                        }
                    }
                },{tr(lang,"Undo last import","Deshacer última importación")}}
            }
            p {role:"status","{backup_status(lang,&message)}"}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_status_and_parser_diagnostics_are_localized_at_display_time() {
        let invalid = parse_backup("{invalid").unwrap_err();
        assert_eq!(backup_status(UiLang::En, &invalid), "Invalid backup JSON.");
        assert_eq!(
            backup_status(UiLang::Es, &invalid),
            "JSON de copia inválido."
        );
        assert_eq!(
            backup_status(UiLang::Es, "Backup applied."),
            "Copia aplicada."
        );
        assert_eq!(
            backup_status(UiLang::En, "Backup applied."),
            "Backup applied."
        );
        assert_eq!(
            backup_status(UiLang::Es, "invalid or cyclic identity link"),
            "Vínculo de identidad inválido o circular."
        );
        let error = backup_io_status(
            &std::io::Error::from_raw_os_error(5),
            "Unable to save backup file.",
        );
        assert_eq!(
            backup_status(UiLang::Es, &error),
            "No se pudo guardar el archivo de copia. Código del sistema 5."
        );
        assert!(
            !backup_status(UiLang::Es, "malformed field synthetic-canonical-secret")
                .contains("synthetic-canonical-secret")
        );
    }

    #[test]
    fn shared_parity_fixture_preserves_ids_categories_profiles_and_local_machine_state() {
        let snapshot = parse_backup(include_str!(
            "../../../tests/fixtures/portable-parity-v2.json"
        ))
        .unwrap();
        let mut current = DesktopLocalState::default();
        current.settings.approved_scan_roots = "folder|D:\\protected-local-path".into();
        let local_profile = LocalSettings {
            approved_scan_roots: "folder|D:\\protected-profile-path".into(),
            ..LocalSettings::default()
        };
        current.profiles.push(LocalProfile {
            id: "profile-parity-alpha".into(),
            name: "Previously saved".into(),
            updated_at: String::new(),
            settings: local_profile,
        });
        current.collections.push(crate::collections::Collection {
            id: "shelf-parity".into(),
            name: "Local shelf".into(),
            game_ids: vec!["scan:protected-local-game".into()],
        });
        current.played_ids.push("scan:protected-local-game".into());
        let state = candidate_state(&current, &snapshot, true).unwrap();
        assert_eq!(state.manual_records[0].name, state.manual_records[1].name);
        assert_ne!(state.manual_records[0].id, state.manual_records[1].id);
        assert_eq!(state.settings.filters.genres, ["shooter", "rpg"]);
        assert_eq!(
            state.settings.filters.play_modes,
            ["single-player", "online-coop"]
        );
        assert_eq!(
            state.settings.filters.collection_id.as_deref(),
            Some("shelf-parity")
        );
        assert_eq!(
            state.settings.approved_scan_roots,
            current.settings.approved_scan_roots
        );
        assert!(state.active_profile_id.is_none());
        assert_eq!(state.profiles[0].name, state.profiles[1].name);
        assert_eq!(
            state.profiles[0].settings.approved_scan_roots,
            current.profiles[0].settings.approved_scan_roots
        );
        assert_eq!(
            state.profiles[1].settings.approved_scan_roots,
            current.settings.approved_scan_roots
        );
        assert_eq!(state.profiles[0].settings.filters.genres, ["shooter"]);
        assert_eq!(state.profiles[1].settings.filters.genres, ["rpg"]);
        assert_eq!(
            state.played_ids,
            ["scan:protected-local-game", "manual:parity-alpha"]
        );
        assert_eq!(state.completed_ids, ["manual:parity-beta"]);
        assert!(state.collections[0]
            .game_ids
            .contains(&"manual:orphaned".into()));
        assert!(state.collections[0]
            .game_ids
            .contains(&"scan:protected-local-game".into()));
        assert_eq!(
            state.category_overrides["manual:parity-alpha"]
                .genres
                .as_deref(),
            Some(&["shooter".into()][..])
        );
        assert_eq!(
            state.category_overrides["manual:parity-gamma"]
                .linked_to
                .as_deref(),
            Some("steam:424242")
        );
        assert_eq!(state.journal.len(), 2);

        let exported = export_backup(&state).unwrap();
        for secret in [
            "synthetic-gist-canary",
            "synthetic-steam-canary",
            "synthetic-account",
            "protected-local-path",
            "protected-profile-path",
            "scan:protected-local-game",
        ] {
            assert!(!exported.contains(secret));
        }
        let restored = candidate_state(&state, &parse_backup(&exported).unwrap(), true).unwrap();
        assert_eq!(restored, state);
        let mut actual: serde_json::Value = serde_json::from_str(&exported).unwrap();
        let mut golden: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/portable-native-v2.json"
        ))
        .unwrap();
        actual.as_object_mut().unwrap().remove("exportedAt");
        golden.as_object_mut().unwrap().remove("exportedAt");
        assert_eq!(actual, golden);
        if std::env::var_os("WSIP_PRINT_PORTABLE_PARITY_FIXTURE").is_some() {
            println!(
                "PORTABLE_FIXTURE={}",
                serde_json::to_string(
                    &serde_json::from_str::<serde_json::Value>(&exported).unwrap()
                )
                .unwrap()
            );
        }
    }

    #[test]
    fn shared_legacy_fixture_attaches_only_unambiguous_manual_references() {
        let input = parse_backup(include_str!(
            "../../../tests/fixtures/portable-parity-legacy-v1.json"
        ))
        .unwrap();
        let state = candidate_state(&DesktopLocalState::default(), &input, true).unwrap();
        assert_eq!(state.manual_records.len(), 3);
        assert_eq!(
            state
                .manual_records
                .iter()
                .map(|record| record.id.as_str())
                .collect::<Vec<_>>(),
            [
                "manual:legacy-9f8e1bfb612a2393-0",
                "manual:legacy-9f8e1bfb612a2393-1",
                "manual:legacy-ee8ba5702364221b-2"
            ]
        );
        assert_eq!(state.manual_records[2].name, "Écho");
        assert_eq!(
            state.history[0].id.as_ref(),
            Some(&state.manual_records[2].id)
        );
        assert!(state.history[1].id.is_none());
        assert_eq!(state.played_ids, [state.manual_records[2].id.clone()]);
        assert!(state.completed_ids.is_empty());
        assert!(state.active_profile_id.is_none());
        let first = export_backup(&state).unwrap();
        let merged = candidate_state(&state, &input, false).unwrap();
        assert_eq!(state, merged);
        assert!(!first.contains("synthetic-local-path-canary"));
        assert!(parse_backup(r#"{"version":null,"manualGames":["X"]}"#).is_err());
        assert!(parse_backup("name\n\"Unclosed").is_err());
        assert!(parse_backup("name\n\"Closed\"trailing").is_err());
    }

    #[test]
    fn incompatible_portable_limits_and_duplicate_records_fail_before_application() {
        assert!(parse_backup(r#"{"version":2,"settings":{"cooldownSpins":21}}"#).is_err());
        let duplicate = parse_backup(r#"{"version":2,"manualRecords":[{"id":"manual:x","name":"X"},{"id":"manual:x","name":"X"}]}"#).unwrap();
        assert!(candidate_state(&DesktopLocalState::default(), &duplicate, false).is_err());
        let collections = parse_backup(r#"{"version":2,"collections":[{"id":"c","name":"One","gameIds":[]},{"id":"c","name":"Two","gameIds":[]}]}"#).unwrap();
        assert!(candidate_state(&DesktopLocalState::default(), &collections, false).is_err());
        let mut maximum = Backup {
            version: Some(2),
            profiles: Some(WireProfiles {
                active_profile_id: None,
                items: (0..100)
                    .map(|index| WireProfile {
                        id: format!("profile-{index}"),
                        name: format!("Profile {index}"),
                        updated_at: String::new(),
                        settings: WireSettings::default(),
                    })
                    .collect(),
            }),
            ..Default::default()
        };
        let state = candidate_state(&DesktopLocalState::default(), &maximum, true).unwrap();
        assert_eq!(state.profiles.len(), 100);
        maximum.profiles.as_mut().unwrap().items.push(WireProfile {
            id: "too-many".into(),
            name: "Extra".into(),
            updated_at: String::new(),
            settings: WireSettings::default(),
        });
        assert!(candidate_state(&state, &maximum, true).is_err());
    }

    #[test]
    fn thousand_csv_rows_are_additive_and_keep_duplicate_display_names() {
        let mut csv = String::from("name\n");
        for _ in 0..1000 {
            csv.push_str("Same display title\n");
        }
        let backup = parse_backup(&csv).unwrap();
        let mut current = DesktopLocalState::default();
        current.manual_records.push(ManualGameRecord {
            id: "manual:existing".into(),
            name: "Same display title".into(),
        });
        let next = candidate_state(&current, &backup, false).unwrap();
        assert_eq!(next.manual_records.len(), 1001);
        assert_eq!(next.manual_records[0], current.manual_records[0]);
        assert_eq!(
            next.manual_records
                .iter()
                .map(|record| &record.id)
                .collect::<HashSet<_>>()
                .len(),
            1001
        );
    }
    #[test]
    fn portable_steam_manifest_retains_identity_without_claiming_ownership_or_installation() {
        let snapshot = parse_backup(r#"{"version":2,"steamImport":{"steamImportGames":[
            {"appId":7,"name":"Fog","source":"steamImport","manifestOnly":true,"installDir":"D:\\private","score":42},
            {"appId":9,"name":"Echo","source":"steamImport","score":11}
        ]}}"#).unwrap();
        let mut current = DesktopLocalState::default();
        current.steam_scan_records.push(SteamScanRecord {
            app_id: 12,
            name: "Stars".into(),
        });
        let merged = candidate_state(&current, &snapshot, false).unwrap();
        assert_eq!(merged.steam_scan_records.len(), 2);
        assert_eq!(candidate_state(&merged, &snapshot, false).unwrap(), merged);
        let restored = candidate_state(&current, &snapshot, true).unwrap();
        assert_eq!(restored.steam_import_records.len(), 1);
        assert_eq!(restored.steam_import_records[0].app_id, 9);
        assert_eq!(restored.steam_scan_records.len(), 1);
        let candidate = restored.steam_scan_records[0].to_candidate();
        assert_eq!(candidate.stable_id.as_deref(), Some("steam:7"));
        assert!(candidate.evidence.is_empty());
        let exported = export_backup(&restored).unwrap();
        let wire: serde_json::Value = serde_json::from_str(&exported).unwrap();
        assert_eq!(
            wire["steamImport"]["steamImportGames"],
            serde_json::json!([
                {"name":"Echo","appId":9,"source":"steamImport","score":11},
                {"name":"Fog","appId":7,"source":"steamImport","manifestOnly":true}
            ])
        );
        assert_eq!(
            candidate_state(
                &DesktopLocalState::default(),
                &parse_backup(&exported).unwrap(),
                true
            )
            .unwrap(),
            restored
        );
        let mut both = restored;
        both.steam_scan_records.push(SteamScanRecord {
            app_id: 9,
            name: "Other".into(),
        });
        assert_eq!(
            parse_backup(&export_backup(&both).unwrap())
                .unwrap()
                .steam_import
                .unwrap()
                .steam_import_games
                .len(),
            2
        );
    }

    #[test]
    fn portable_steam_rejects_invalid_or_ambiguous_manifest_identities() {
        for rows in [
            r#"{"name":"Invalid","manifestOnly":true}"#,
            r#"{"appId":0,"name":"Invalid","manifestOnly":true}"#,
            r#"{"appId":4294967296,"name":"Invalid","manifestOnly":true}"#,
            r#"{"appId":1,"name":"D:\\private","manifestOnly":true}"#,
            r#"{"appId":1,"name":"Echo","manifestOnly":true},{"appId":1,"name":"Another"}"#,
        ] {
            let input = format!(r#"{{"version":2,"steamImport":{{"steamImportGames":[{rows}]}}}}"#);
            let backup = parse_backup(&input).unwrap();
            assert!(candidate_state(&DesktopLocalState::default(), &backup, true).is_err());
        }
    }

    #[test]
    fn actual_web_v2_fixture_imports_and_reexports_supported_identity_context_and_events() {
        let backup =
            parse_backup(include_str!("../../../tests/fixtures/portable-web-v2.json")).unwrap();
        let state = candidate_state(&DesktopLocalState::default(), &backup, true).unwrap();
        assert_eq!(state.manual_records.len(), 2);
        assert_eq!(state.manual_records[0].id, "manual:web-alpha");
        assert_eq!(state.steam_import_records[0].app_id, 424242);
        assert_eq!(state.steam_import_records[0].score, Some(123));
        assert_eq!(state.played_ids, ["manual:web-alpha"]);
        assert_eq!(state.settings.filters.session_minutes, Some(60));
        assert_eq!(state.settings.filters.session_party, "solo");
        assert_eq!(state.settings.filters.collection_scope, "collection");
        assert!(state.settings.filters.include_unknown_session);
        assert_eq!(
            state.category_overrides["manual:web-alpha"].owned,
            Some(true)
        );
        assert_eq!(
            state.category_overrides["manual:web-alpha"]
                .platforms
                .as_deref(),
            Some(&["windows".to_string()][..])
        );
        assert_eq!(state.journal[0].name, "Web Shooter");
        assert_eq!(state.active_profile_id.as_deref(), Some("profile-web"));
        assert_eq!(state.collections[0].id, "collection-web");
        assert_eq!(state.collections[0].game_ids, ["manual:web-alpha"]);
        let exported = export_backup(&state).unwrap();
        assert!(!exported.contains("synthetic-account"));
        assert!(!exported.contains(": null"));
        let restored = candidate_state(
            &DesktopLocalState::default(),
            &parse_backup(&exported).unwrap(),
            true,
        )
        .unwrap();
        assert_eq!(state, restored);
    }
    #[test]
    fn web_legacy_backup_round_trip_omits_canary_secrets_and_local_paths() {
        let backup =
            parse_backup(include_str!("../../../tests/fixtures/legacy-snapshot.json")).unwrap();
        let mut restored = candidate_state(&DesktopLocalState::default(), &backup, true).unwrap();
        restored.settings.approved_scan_roots = "folder|D:\\fake-private".into();
        restored.settings.filters.genres = vec!["shooter".into()];
        restored.category_overrides.insert(
            restored.manual_records[0].id.clone(),
            GameAttributes {
                genres: Some(vec!["shooter".into()]),
                play_modes: Some(vec!["single-player".into()]),
                ..Default::default()
            },
        );
        let text = export_backup(&restored).unwrap();
        for secret in [
            "synthetic-steam-key-never-export",
            "synthetic-gist-token-never-export",
            "synthetic-steam-id",
            "fake-private",
        ] {
            assert!(!text.contains(secret));
        }
        assert!(
            !text.contains(": null"),
            "portable optional values must be absent"
        );
        let restored_again = candidate_state(
            &DesktopLocalState::default(),
            &parse_backup(&text).unwrap(),
            true,
        )
        .unwrap();
        assert_eq!(restored.manual_records, restored_again.manual_records);
        assert_eq!(restored.history, restored_again.history);
        assert_eq!(restored.profiles, restored_again.profiles);
        assert_eq!(
            restored.steam_import_records,
            restored_again.steam_import_records
        );
        assert_eq!(
            restored.category_overrides,
            restored_again.category_overrides
        );
        assert_eq!(
            restored.settings.filters.genres,
            restored_again.settings.filters.genres
        );
    }
    #[test]
    fn rejects_invalid_version_and_csv_supports_quoted_names() {
        assert!(parse_backup(r#"{"version":99,"manualRecords":[]}"#).is_err());
        let parsed = parse_backup("name\n\"Harbor, Echo\"\n").unwrap();
        assert_eq!(parsed.manual_records.unwrap()[0].name, "Harbor, Echo");
        assert!(parse_backup("title\nEcho").is_err());
    }
    #[test]
    fn journal_only_export_is_portable_and_filters_local_scan_identity() {
        use crate::journal::{JournalEvent, JournalKind};
        let events = vec![
            JournalEvent {
                id: "event:1".into(),
                game_id: "manual:a".into(),
                name: "Game".into(),
                kind: JournalKind::Abandoned,
                at: "2026-12-01T00:00:00Z".into(),
                reason: Some("C:\\private\\path".into()),
                enjoyed: None,
            },
            JournalEvent {
                id: "event:2".into(),
                game_id: "scan:local".into(),
                name: "Local".into(),
                kind: JournalKind::Chosen,
                at: "2026-12-01T00:00:00Z".into(),
                reason: None,
                enjoyed: None,
            },
        ];
        let (exported, count) = export_journal(&events).unwrap();
        assert_eq!(count, 1);
        let json: serde_json::Value = serde_json::from_str(&exported).unwrap();
        assert_eq!(json["version"], 2);
        assert_eq!(json["journal"].as_array().unwrap().len(), 1);
        assert_eq!(json["journal"][0]["gameId"], "manual:a");
        assert!(json["journal"][0].get("reason").is_none());
        assert!(json.get("settings").is_none());
    }
}
