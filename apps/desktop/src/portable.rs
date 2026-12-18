use std::{
    collections::{BTreeMap, HashSet},
    io::Read,
};

use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};

use crate::{
    capture_local_state,
    categories::GameAttributes,
    current_timestamp,
    manual_store::{save_desktop_state, validate_desktop_state, write_atomically},
    profiles::LocalProfile,
    provenance::SourceId,
    restore_local_state, tr, DesktopDataState, DesktopLocalState, DesktopSettingsState,
    DesktopSpinState, LocalSettings, ManualGameRecord, SpinHistoryItem, SteamImportRecord, UiLang,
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
                s.filters.genres = value.clone();
                s.filters.tag = "any".into();
            }
            if let Some(value) = &filters.play_modes {
                s.filters.play_modes = value.clone();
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
    played_records: Vec<ManualGameRecord>,
    completed_records: Vec<ManualGameRecord>,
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
fn valid_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.len() <= 1024
        && !name.chars().any(char::is_control)
        && !name.contains(":\\")
        && !name.contains(":/")
        && !name.starts_with("\\\\")
        && !name.starts_with('/')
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
fn export_backup(state: &DesktopLocalState) -> Result<String> {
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
                })
                .collect(),
        }),
        exclusions: Some(WireExclusions {
            played_records: status_records(&state.played_ids),
            completed_records: status_records(&state.completed_ids),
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
        journal: Some(
            state
                .journal
                .iter()
                .filter(|event| portable_id(&event.game_id))
                .cloned()
                .map(|mut event| {
                    if !valid_name(&event.name) {
                        event.name.clear();
                    }
                    event.reason = event.reason.filter(|reason| valid_name(reason));
                    event
                })
                .collect(),
        ),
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
    let text = serde_json::to_string_pretty(&backup).map_err(|error| error.to_string())?;
    if text.len() > MAX_BYTES {
        return Err("Backup exceeds 10 MiB".into());
    }
    Ok(text)
}

fn parse_backup(text: &str) -> Result<Backup> {
    if text.len() > MAX_BYTES {
        return Err("Backup exceeds 10 MiB".into());
    }
    let text = text.trim_start_matches('\u{feff}').trim();
    if !text.starts_with('{') {
        let mut reader = csv::ReaderBuilder::new()
            .trim(csv::Trim::All)
            .from_reader(text.as_bytes());
        let headers = reader.headers().map_err(|error| error.to_string())?;
        let name_index = headers
            .iter()
            .position(|value| value.eq_ignore_ascii_case("name"))
            .ok_or("CSV requires a name column")?;
        let mut records = Vec::new();
        for row in reader.records() {
            let row = row.map_err(|error| error.to_string())?;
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
    let backup: Backup = serde_json::from_str(text).map_err(|error| error.to_string())?;
    if !matches!(backup.version.unwrap_or(1), 1 | 2) {
        return Err("Unsupported backup version".into());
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
                name: name.clone(),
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
    if let Some(records) = backup.manual_records.clone().or_else(|| {
        backup
            .manual_games
            .as_ref()
            .map(|names| legacy_manual(names))
    }) {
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
                id: item.id.clone().filter(|id| portable_id(id)),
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
        for game in &import.steam_import_games {
            let Some(app_id) = game.app_id else {
                continue;
            };
            if app_id == 0 || app_id > u64::from(u32::MAX) || !valid_name(&game.name) {
                return Err("Invalid Steam import record".into());
            }
            games.push(SteamImportRecord {
                app_id,
                name: game.name.clone(),
                rank: None,
                score: game.score,
            });
        }
        let unique: HashSet<_> = games.iter().map(|item| item.app_id).collect();
        if unique.len() != games.len() {
            return Err("Duplicate Steam game ID".into());
        }
        if replace {
            next.steam_import_records = games;
        } else {
            merge_unique(&mut next.steam_import_records, games, |game| {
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
            if profile.id.is_empty()
                || profile.id.contains(['\\', '/'])
                || !valid_name(&profile.name)
            {
                return Err("Invalid profile".into());
            }
            let mut settings = LocalSettings::default();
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
        let ids = |entries: &[ManualGameRecord], names: &[String]| {
            let mut output: Vec<_> = entries
                .iter()
                .filter(|entry| portable_id(&entry.id))
                .map(|entry| entry.id.clone())
                .collect();
            for name in names {
                let matches: Vec<_> = next
                    .manual_records
                    .iter()
                    .filter(|entry| entry.name.eq_ignore_ascii_case(name))
                    .collect();
                if matches.len() == 1 {
                    output.push(matches[0].id.clone());
                }
            }
            output.sort();
            output.dedup();
            output
        };
        let played = ids(&exclusions.played_records, &exclusions.played_games);
        let completed = ids(&exclusions.completed_records, &exclusions.completed_games);
        if replace {
            next.played_ids = played;
            next.completed_ids = completed;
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
            next.collections = incoming;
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
                    Ok(value)=>{backup.text.set(value);backup.preview.set(None);backup.message.set(tr(lang,"JSON prepared. You can copy or save it.","JSON preparado. Puedes copiarlo o guardarlo.").into());}
                    Err(error)=>backup.message.set(error)
                },{tr(lang,"Prepare JSON export","Preparar exportación JSON")}}
                button {class:"ghost",onclick:move |_|{
                    match export_backup(&capture_local_state(data,settings,spin)){
                        Ok(value)=>{
                            if let Some(path)=rfd::FileDialog::new().add_filter("JSON",&["json"]).set_file_name("whatshouldiplay-backup.json").save_file(){
                                match write_atomically(&path,value.as_bytes()){Ok(())=>backup.message.set(tr(lang,"Backup saved.","Copia guardada.").into()),Err(error)=>backup.message.set(error.to_string())}
                            }
                        },Err(error)=>backup.message.set(error)
                    }
                },{tr(lang,"Save JSON file","Guardar archivo JSON")}}
                button {class:"ghost",onclick:move |_|{
                    if let Some(path)=rfd::FileDialog::new().add_filter("JSON or CSV",&["json","csv"]).pick_file(){
                        let result=(||->Result<String>{
                            let mut bytes=Vec::new();
                            std::fs::File::open(&path).map_err(|error|error.to_string())?.take((MAX_BYTES+1) as u64).read_to_end(&mut bytes).map_err(|error|error.to_string())?;
                            if bytes.len()>MAX_BYTES{return Err("Backup exceeds 10 MiB".into());}
                            String::from_utf8(bytes).map_err(|error|error.to_string())
                        })();
                        match result{Ok(value)=>{backup.text.set(value);backup.preview.set(None);backup.message.set(tr(lang,"File loaded. Choose a preview before restoring.","Archivo cargado. Elige una vista previa antes de restaurar.").into());},Err(error)=>backup.message.set(error)}
                    }
                },{tr(lang,"Open JSON or CSV file","Abrir archivo JSON o CSV")}}
                for (replace,label) in [(false,tr(lang,"Preview merge","Vista previa: combinar")),(true,tr(lang,"Preview replacement","Vista previa: reemplazar"))] {
                    button {disabled:busy, class:"ghost",onclick:move |_|{
                        let before=capture_local_state(data,settings,spin);
                        match parse_backup(&(backup.text)()).and_then(|incoming|candidate_state(&before,&incoming,replace)){
                            Ok(after)=>{backup.preview.set(Some(Preview{before,after,replace}));backup.message.set(tr(lang,"Preview ready. Confirm to apply.","Vista previa lista. Confirma para aplicar.").into());},
                            Err(error)=>{backup.preview.set(None);backup.message.set(error);}
                        }
                    },"{label}"}
                }
            }
            if let Some(preview)=preview {
                p { {format!("{}: {} → {} manual · {} → {} history · {} → {} profiles · {} → {} category overrides",
                    if preview.replace{tr(lang,"Replace included fields","Reemplazar campos incluidos")}else{tr(lang,"Merge (keep local conflicts)","Combinar (conservar conflictos locales)")},
                    preview.before.manual_records.len(),preview.after.manual_records.len(),preview.before.history.len(),preview.after.history.len(),
                    preview.before.profiles.len(),preview.after.profiles.len(),preview.before.category_overrides.len(),preview.after.category_overrides.len())} }
                button {disabled:busy,onclick:move |_|{
                    if capture_local_state(data,settings,spin)!=preview.before{
                        backup.preview.set(None);backup.message.set(tr(lang,"Workspace changed. Preview again.","El espacio cambió. Vuelve a previsualizar.").into());return;
                    }
                    match save_desktop_state(&preview.after){
                        Ok(())=>{last_saved.set(preview.after.clone());restore_local_state(data,settings,spin,preview.after.clone());backup.undo.set(Some(preview.clone()));backup.preview.set(None);backup.message.set(tr(lang,"Backup applied.","Copia aplicada.").into());},
                        Err(error)=>backup.message.set(error.to_string())
                    }
                },{tr(lang,"Apply preview","Aplicar vista previa")}}
            }
            if (backup.undo)().is_some() {
                button {class:"ghost",disabled:busy,onclick:move |_|{
                    if let Some(previous)=(backup.undo)(){
                        if capture_local_state(data,settings,spin)!=previous.after {backup.message.set(tr(lang,"Workspace changed after import; export current edits before restoring.","El espacio cambió después de la importación; exporta tus cambios antes de restaurar.").into());return;}
                        let value=previous.before;
                        match save_desktop_state(&value){
                            Ok(())=>{last_saved.set(value.clone());restore_local_state(data,settings,spin,value);backup.undo.set(None);backup.message.set(tr(lang,"Previous workspace restored.","Espacio anterior restaurado.").into());},
                            Err(error)=>backup.message.set(error.to_string())
                        }
                    }
                },{tr(lang,"Undo last import","Deshacer última importación")}}
            }
            p {role:"status","{message}"}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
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
}
