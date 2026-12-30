use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
};

use rand::RngExt;
use serde::{Deserialize, Serialize};

use crate::{
    normalize_name, provenance::ids_from_legacy_labels, DesktopLocalState, ManualGameRecord,
    SpinHistoryItem,
};

const MANUAL_STORE_VERSION: u32 = 1;
const LEGACY_DESKTOP_STATE_VERSION: u32 = 2;
const DESKTOP_STATE_VERSION: u32 = 4;
const MAX_STATE_BYTES: u64 = 32 * 1024 * 1024;
const WRITER_LOCK_NAME: &str = "desktop-state.writer.lock";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WriteAccess {
    Writable,
    OtherInstance,
    Unavailable,
}

struct WriterLease {
    directory: PathBuf,
    _handle: File,
}

enum WriterState {
    Acquired(WriterLease),
    Contended,
    Unavailable,
}

// Never unlink the lock file. All cooperating processes open the same file and
// the OS releases the lock when this app's handle closes, even on process exit.
static WRITER_STATE: OnceLock<WriterState> = OnceLock::new();

fn acquire_writer(directory: &Path) -> io::Result<Option<WriterLease>> {
    fs::create_dir_all(directory)?;
    let directory = fs::canonicalize(directory)?;
    let handle = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join(WRITER_LOCK_NAME))?;
    match handle.try_lock() {
        Ok(()) => Ok(Some(WriterLease {
            directory,
            _handle: handle,
        })),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

fn writer_state() -> &'static WriterState {
    WRITER_STATE.get_or_init(|| {
        match state_directory().and_then(|directory| acquire_writer(&directory)) {
            Ok(Some(lease)) => WriterState::Acquired(lease),
            Ok(None) => WriterState::Contended,
            Err(_) => WriterState::Unavailable,
        }
    })
}

pub(crate) fn storage_write_access() -> WriteAccess {
    match writer_state() {
        WriterState::Acquired(_) => WriteAccess::Writable,
        WriterState::Contended => WriteAccess::OtherInstance,
        WriterState::Unavailable => WriteAccess::Unavailable,
    }
}

fn require_writer() -> io::Result<&'static WriterLease> {
    match writer_state() {
        WriterState::Acquired(lease) => Ok(lease),
        WriterState::Contended | WriterState::Unavailable => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Workspace writer lock unavailable for this session",
        )),
    }
}

#[derive(Deserialize, Serialize)]
struct ManualStore {
    version: u32,
    records: Vec<ManualGameRecord>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct DesktopStateFile {
    version: u32,
    state: DesktopLocalState,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyDesktopStateFile {
    version: u32,
    state: LegacyDesktopLocalState,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyDesktopLocalState {
    manual_records: Vec<ManualGameRecord>,
    history: Vec<LegacySpinHistoryItem>,
    played_ids: Vec<String>,
    completed_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacySpinHistoryItem {
    id: Option<String>,
    name: String,
    display_name: String,
    sources: String,
    odds: f64,
}

fn state_directory() -> io::Result<PathBuf> {
    if let Some(directory) = std::env::var_os("WSIP_DATA_DIR") {
        let directory = PathBuf::from(directory);
        if !directory.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "WSIP_DATA_DIR must be absolute",
            ));
        }
        return Ok(directory);
    }
    let app_data = dirs::data_local_dir().ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "local app-data directory unavailable",
        )
    })?;
    Ok(app_data.join("WhatShouldIPlay"))
}

fn storage_path() -> io::Result<PathBuf> {
    Ok(state_directory()?.join("manual-games.v1.json"))
}

fn current_storage_path() -> io::Result<PathBuf> {
    Ok(state_directory()?.join("desktop-state.v4.json"))
}

fn legacy_desktop_state_path() -> io::Result<PathBuf> {
    Ok(state_directory()?.join("desktop-state.v2.json"))
}

pub(crate) struct LoadOutcome {
    pub(crate) state: DesktopLocalState,
    pub(crate) warning: Option<String>,
    pub(crate) recovery_required: bool,
}

pub(crate) fn load_desktop_state() -> io::Result<LoadOutcome> {
    // Acquire the lease before inspecting the workspace. A secondary instance
    // can read the accepted snapshot but cannot become writer mid-session.
    let _ = storage_write_access();
    load_with_recovery(
        &current_storage_path()?,
        &legacy_desktop_state_path()?,
        &storage_path()?,
    )
}

fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("json.bak")
}

fn load_with_recovery(
    current: &Path,
    legacy_state: &Path,
    legacy_manual: &Path,
) -> io::Result<LoadOutcome> {
    match load_desktop_state_at(current, legacy_state, legacy_manual) {
        Ok(state) => Ok(LoadOutcome {
            state,
            warning: None,
            recovery_required: false,
        }),
        Err(error) => {
            let state = read_current(&backup_path(current))
                .map_err(|_| io::Error::new(error.kind(), error.to_string()))?;
            Ok(LoadOutcome {
                state,
                warning: Some(format!("Desktop state could not be loaded ({error}). The prior saved copy is open in memory. Confirm recovery to save edits while preserving the damaged original.")),
                recovery_required: true,
            })
        }
    }
}

pub(crate) fn recover_desktop_state(state: &DesktopLocalState) -> io::Result<()> {
    let lease = require_writer()?;
    recover_at(&lease.directory.join("desktop-state.v4.json"), state)
}

fn recover_at(path: &Path, state: &DesktopLocalState) -> io::Result<()> {
    validate_desktop_state(state)?;
    let payload = encode_state(state)?;
    // Preserve even unreadable/newer-format state before replacing it.
    match read_bounded(path) {
        Ok(bytes) => {
            let archive = path.with_extension(format!(
                "json.recovery-{:032x}",
                rand::rng().random::<u128>()
            ));
            write_internal_atomically(&archive, &bytes)?;
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    write_internal_atomically(path, &payload)
}

pub(crate) fn save_desktop_state(state: &DesktopLocalState) -> io::Result<()> {
    let lease = require_writer()?;
    save_desktop_state_at(&lease.directory.join("desktop-state.v4.json"), state)
}

pub(crate) fn append_manual_records(
    existing: &[ManualGameRecord],
    input: &str,
) -> Vec<ManualGameRecord> {
    let mut records = existing.to_vec();
    let mut used = records
        .iter()
        .map(|entry| entry.id.clone())
        .collect::<HashSet<_>>();
    let mut rng = rand::rng();
    for line in input.split(['\n', ',']) {
        let name = normalize_name(line);
        if name.is_empty() {
            continue;
        }
        let id = loop {
            let id = format!("manual:{:032x}", rng.random::<u128>());
            if used.insert(id.clone()) {
                break id;
            }
        };
        records.push(ManualGameRecord { id, name });
    }
    records
}

pub(crate) fn rename_manual_record(
    existing: &[ManualGameRecord],
    id: &str,
    input: &str,
) -> io::Result<Vec<ManualGameRecord>> {
    let name = normalize_name(input);
    if name.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "empty manual game name",
        ));
    }
    let mut records = existing.to_vec();
    let record = records
        .iter_mut()
        .find(|entry| entry.id == id)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "manual game ID not found"))?;
    record.name = name;
    Ok(records)
}

pub(crate) fn manual_record_label(records: &[ManualGameRecord], id: &str) -> Option<String> {
    let record = records.iter().find(|entry| entry.id == id)?;
    let name_key = record.name.to_lowercase();
    let mut matching_ids = records
        .iter()
        .filter(|entry| entry.name.to_lowercase() == name_key)
        .map(|entry| entry.id.as_str())
        .collect::<Vec<_>>();
    if matching_ids.len() == 1 {
        return Some(record.name.clone());
    }
    matching_ids.sort_unstable();
    let ordinal = matching_ids.iter().position(|entry| *entry == id)? + 1;
    Some(format!("{} ({ordinal})", record.name))
}

#[derive(Clone, Copy)]
pub(crate) enum ManualStatus {
    Eligible,
    Played,
    Completed,
}

pub(crate) fn set_manual_status(
    current: &DesktopLocalState,
    id: &str,
    status: ManualStatus,
) -> io::Result<DesktopLocalState> {
    if !current.manual_records.iter().any(|entry| entry.id == id) {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "manual game ID not found",
        ));
    }
    let mut next = current.clone();
    next.played_ids.retain(|entry| entry != id);
    next.completed_ids.retain(|entry| entry != id);
    match status {
        ManualStatus::Eligible => {}
        ManualStatus::Played => next.played_ids.push(id.to_string()),
        ManualStatus::Completed => next.completed_ids.push(id.to_string()),
    }
    Ok(next)
}

fn invalid_data(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn validate(records: &[ManualGameRecord]) -> io::Result<()> {
    let mut used = HashSet::new();
    for entry in records {
        let suffix = entry
            .id
            .strip_prefix("manual:")
            .ok_or_else(|| invalid_data("invalid manual ID"))?;
        if suffix.is_empty()
            || !suffix
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err(invalid_data("invalid manual ID"));
        }
        if normalize_name(&entry.name).is_empty() {
            return Err(invalid_data("empty manual game name"));
        }
        if !used.insert(&entry.id) {
            return Err(invalid_data("duplicate manual ID"));
        }
    }
    Ok(())
}

fn valid_status_id(id: &str, manual_ids: &HashSet<&str>) -> bool {
    if id.starts_with("manual:") {
        return manual_ids.contains(id);
    }
    if let Some(raw) = id.strip_prefix("steam:") {
        return raw.parse::<u64>().is_ok_and(|value| value > 0);
    }
    id.len() <= 1024
        && !id.chars().any(char::is_control)
        && ["source:", "itch:", "itchio:", "epic:", "scan:"]
            .iter()
            .any(|prefix| id.starts_with(prefix))
}

fn validate_local_settings(settings: &crate::LocalSettings) -> io::Result<()> {
    let weights = [
        settings.steamcharts_weight,
        settings.steamdb_weight,
        settings.twitch_weight,
        settings.itchio_weight,
        settings.steam_import_weight,
        settings.manual_weight,
        settings.scanned_weight,
    ];
    if !weights
        .iter()
        .all(|weight| weight.is_finite() && (0.0..=10.0).contains(weight))
        || !matches!(
            settings.theme.as_str(),
            "system" | "light" | "dark" | "high-contrast"
        )
        || !settings.filters.valid()
        || settings.cooldown_spins > 30
        || !matches!(
            settings.spin_speed_profile.as_str(),
            "balanced" | "cinematic" | "rapid"
        )
    {
        return Err(invalid_data("invalid desktop settings"));
    }
    Ok(())
}

pub(crate) fn validate_desktop_state(state: &DesktopLocalState) -> io::Result<()> {
    validate(&state.manual_records)?;
    validate_local_settings(&state.settings)?;
    let mut profile_ids = HashSet::new();
    if state.profiles.len() > 100 {
        return Err(invalid_data("too many profiles"));
    }
    for profile in &state.profiles {
        if profile.id.is_empty()
            || profile.name.trim().is_empty()
            || !profile_ids.insert(profile.id.as_str())
        {
            return Err(invalid_data("invalid local profile"));
        }
        validate_local_settings(&profile.settings)?;
    }
    if state
        .active_profile_id
        .as_ref()
        .is_some_and(|id| !profile_ids.contains(id.as_str()))
    {
        return Err(invalid_data("unknown active profile ID"));
    }
    let mut imported_ids = HashSet::new();
    for record in &state.steam_import_records {
        if record.app_id == 0
            || normalize_name(&record.name).is_empty()
            || !imported_ids.insert(record.app_id)
        {
            return Err(invalid_data("invalid Steam import record"));
        }
    }
    let mut scan_ids = HashSet::new();
    for record in &state.steam_scan_records {
        if record.app_id == 0
            || !crate::portable::valid_name(&record.name)
            || !scan_ids.insert(record.app_id)
        {
            return Err(invalid_data("invalid Steam scan record"));
        }
    }
    if state.collections.len() > 1000 {
        return Err(invalid_data("too many collections"));
    }
    let mut collection_ids = HashSet::new();
    for collection in &state.collections {
        let mut members = HashSet::new();
        if collection.id.is_empty()
            || collection.id.len() > 256
            || collection.name.trim().is_empty()
            || collection.name.len() > 256
            || !collection_ids.insert(&collection.id)
            || collection.game_ids.len() > 100000
            || collection
                .game_ids
                .iter()
                .any(|id| id.is_empty() || !members.insert(id))
        {
            return Err(invalid_data("invalid collection"));
        }
    }
    if state.journal.len() > 1000 {
        return Err(invalid_data("too many journal events"));
    }
    let mut event_ids = HashSet::new();
    if state.journal.iter().any(|event| {
        event.id.is_empty() || event.game_id.is_empty() || !event_ids.insert(&event.id)
    }) {
        return Err(invalid_data("invalid journal event"));
    }
    if state.history.len() > 30 {
        return Err(invalid_data("too many spin history entries"));
    }
    let manual_ids = state
        .manual_records
        .iter()
        .map(|record| record.id.as_str())
        .collect::<HashSet<_>>();
    if state.category_overrides.len() > 10000 {
        return Err(invalid_data("too many category overrides"));
    }
    for (id, overrides) in &state.category_overrides {
        if overrides
            .cover
            .as_ref()
            .is_some_and(|value| crate::safe_game_page(value).is_none())
        {
            return Err(invalid_data("unsafe cover reference"));
        }
        if let Some(target) = overrides.linked_to.as_deref() {
            if target == id
                || !valid_status_id(target, &manual_ids)
                || crate::identity::canonical_identity(id, &state.category_overrides) == *id
            {
                return Err(invalid_data("invalid or cyclic identity link"));
            }
        }
        if overrides.platforms.as_ref().is_some_and(|values| {
            values.len() > 3
                || values
                    .iter()
                    .any(|value| !matches!(value.as_str(), "windows" | "linux" | "mac"))
        }) || overrides
            .session_minutes
            .is_some_and(|value| value == 0 || value > 10080)
            || overrides
                .players
                .is_some_and(|value| value == 0 || value > 64)
            || overrides.tags.as_ref().is_some_and(|values| {
                values.len() > 100 || values.iter().any(|value| value.len() > 256)
            })
            || overrides.status.as_ref().is_some_and(|value| {
                !matches!(
                    value.as_str(),
                    "started" | "playing" | "saved" | "abandoned"
                )
            })
            || overrides.snooze_until.as_ref().is_some_and(|value| {
                time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
                    .is_err()
            })
        {
            return Err(invalid_data("invalid game attributes"));
        }
        if !valid_status_id(id, &manual_ids)
            || overrides.genres.as_ref().is_some_and(|values| {
                values.len() > crate::categories::taxonomy().genres.len()
                    || values.iter().any(|id| {
                        !crate::categories::taxonomy()
                            .genres
                            .iter()
                            .any(|category| category.id == *id)
                    })
            })
            || overrides.play_modes.as_ref().is_some_and(|values| {
                values.len() > crate::categories::taxonomy().play_modes.len()
                    || values.iter().any(|id| {
                        !crate::categories::taxonomy()
                            .play_modes
                            .iter()
                            .any(|category| category.id == *id)
                    })
            })
        {
            return Err(invalid_data("invalid category override"));
        }
    }
    let mut seen = HashSet::new();
    for status_ids in [&state.played_ids, &state.completed_ids] {
        for id in status_ids {
            if !valid_status_id(id, &manual_ids) || !seen.insert(id) {
                return Err(invalid_data("invalid or conflicting status ID"));
            }
        }
    }
    for item in &state.history {
        if normalize_name(&item.name).is_empty()
            || !item.odds.is_finite()
            || !(0.0..=1.0).contains(&item.odds)
            || item.id.as_ref().is_some_and(|id| id.is_empty())
        {
            return Err(invalid_data("invalid spin history entry"));
        }
        let mut sources_seen = HashSet::new();
        if !item.source_ids.iter().all(|id| sources_seen.insert(*id)) {
            return Err(invalid_data("duplicate spin history source ID"));
        }
    }
    Ok(())
}

fn load_at(path: &Path) -> io::Result<Vec<ManualGameRecord>> {
    let content = match read_bounded(path) {
        Ok(content) => content,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let stored: ManualStore = serde_json::from_slice(&content).map_err(io::Error::other)?;
    if stored.version != MANUAL_STORE_VERSION {
        return Err(invalid_data("unsupported manual library version"));
    }
    validate(&stored.records)?;
    Ok(stored.records)
}

#[cfg(test)]
fn save_at(path: &Path, records: &[ManualGameRecord]) -> io::Result<()> {
    validate(records)?;
    let payload = serde_json::to_vec_pretty(&ManualStore {
        version: MANUAL_STORE_VERSION,
        records: records.to_vec(),
    })
    .map_err(io::Error::other)?;
    write_internal_atomically(path, &payload)
}

fn load_desktop_state_at(
    current: &Path,
    legacy_state: &Path,
    legacy_manual: &Path,
) -> io::Result<DesktopLocalState> {
    match read_current(current) {
        Ok(state) => Ok(state),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            // A missing primary after an interrupted replacement is a recovery
            // condition, not permission to fall back to stale legacy state.
            if backup_path(current).try_exists()? {
                return Err(invalid_data("primary desktop state is missing"));
            }
            let v3 = current.with_file_name("desktop-state.v3.json");
            match read_state_version(&v3, 3) {
                Ok(state) => Ok(state),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    load_legacy_desktop_state_at(legacy_state, legacy_manual)
                }
                Err(error) => Err(error),
            }
        }
        Err(error) => Err(error),
    }
}

fn read_bounded(path: &Path) -> io::Result<Vec<u8>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(MAX_STATE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_STATE_BYTES {
        return Err(invalid_data("desktop state exceeds size limit"));
    }
    Ok(bytes)
}

fn read_current(path: &Path) -> io::Result<DesktopLocalState> {
    read_state_version(path, DESKTOP_STATE_VERSION)
}

fn read_state_version(path: &Path, expected: u32) -> io::Result<DesktopLocalState> {
    decode_state_version(&read_bounded(path)?, expected)
}

fn decode_state_version(bytes: &[u8], expected: u32) -> io::Result<DesktopLocalState> {
    let stored: DesktopStateFile = serde_json::from_slice(bytes).map_err(io::Error::other)?;
    if stored.version != expected {
        return Err(invalid_data("unsupported desktop state version"));
    }
    validate_desktop_state(&stored.state)?;
    Ok(stored.state)
}

fn load_legacy_desktop_state_at(
    legacy_state: &Path,
    legacy_manual: &Path,
) -> io::Result<DesktopLocalState> {
    let content = match read_bounded(legacy_state) {
        Ok(content) => content,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(DesktopLocalState {
                manual_records: load_at(legacy_manual)?,
                ..DesktopLocalState::default()
            });
        }
        Err(error) => return Err(error),
    };
    let stored: LegacyDesktopStateFile =
        serde_json::from_slice(&content).map_err(io::Error::other)?;
    if stored.version != LEGACY_DESKTOP_STATE_VERSION {
        return Err(invalid_data("unsupported legacy desktop state version"));
    }
    let state = DesktopLocalState {
        manual_records: stored.state.manual_records,
        history: stored
            .state
            .history
            .into_iter()
            .map(|item| SpinHistoryItem {
                choice_method: None,
                spun_at: None,
                url: None,
                id: item.id,
                name: item.name,
                display_name: item.display_name,
                source_ids: ids_from_legacy_labels(&item.sources),
                sources: item.sources,
                odds: item.odds,
            })
            .collect(),
        played_ids: stored.state.played_ids,
        completed_ids: stored.state.completed_ids,
        ..DesktopLocalState::default()
    };
    validate_desktop_state(&state)?;
    Ok(state)
}

fn save_desktop_state_at(path: &Path, state: &DesktopLocalState) -> io::Result<()> {
    save_desktop_state_at_with(path, state, write_internal_atomically)
}

fn save_desktop_state_at_with(
    path: &Path,
    state: &DesktopLocalState,
    mut write: impl FnMut(&Path, &[u8]) -> io::Result<()>,
) -> io::Result<()> {
    validate_desktop_state(state)?;
    let payload = encode_state(state)?;
    // Preserve the last validated primary in a separate atomic write before
    // replacing it. A failed backup never touches the primary.
    match read_bounded(path) {
        Ok(bytes) => {
            let existing = decode_state_version(&bytes, DESKTOP_STATE_VERSION)?;
            if &existing == state {
                // A previous replace may have succeeded immediately before a
                // directory-sync error. Confirm durability without rotating the
                // last distinct good backup away on a retry of these same edits.
                return sync_parent(
                    path.parent()
                        .ok_or_else(|| invalid_data("state path has no parent"))?,
                );
            }
            write(&backup_path(path), &bytes)?;
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if backup_path(path).try_exists()? {
                return Err(invalid_data("primary missing; explicit recovery required"));
            }
        }
        Err(error) => return Err(error),
    }
    write(path, &payload)
}

#[cfg(test)]
fn write_state_file(path: &Path, state: &DesktopLocalState) -> io::Result<()> {
    write_internal_atomically(path, &encode_state(state)?)
}

fn encode_state(state: &DesktopLocalState) -> io::Result<Vec<u8>> {
    let payload = serde_json::to_vec_pretty(&DesktopStateFile {
        version: DESKTOP_STATE_VERSION,
        state: state.clone(),
    })
    .map_err(io::Error::other)?;
    if payload.len() as u64 > MAX_STATE_BYTES {
        return Err(invalid_data("desktop state exceeds size limit"));
    }
    Ok(payload)
}

// Export remains available from a session-only window but must never be an
// alternate write path for the app's primary, recovery, or writer-lock files.
pub(crate) fn write_atomically(path: &Path, payload: &[u8]) -> io::Result<()> {
    let workspace = match writer_state() {
        WriterState::Acquired(lease) => Some(lease.directory.clone()),
        _ => state_directory().ok(),
    };
    check_export_destination(path, workspace.as_deref())?;
    write_internal_atomically(path, payload)
}

fn check_export_destination(path: &Path, workspace: Option<&Path>) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| invalid_data("export path has no parent"))?;
    let filename = path
        .file_name()
        .ok_or_else(|| invalid_data("export path has no filename"))?;
    let name = filename.to_string_lossy().to_ascii_lowercase();
    let reserved = name.starts_with("desktop-state.")
        || name.starts_with(".manual-games-")
        || name.starts_with("manual-games.v1.json");
    if reserved {
        let workspace = workspace.ok_or_else(|| {
            invalid_data("Choose a backup filename distinct from workspace state files.")
        })?;
        fs::create_dir_all(parent)?;
        match fs::canonicalize(workspace) {
            Ok(directory) if fs::canonicalize(parent)? == directory => {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Choose a backup filename outside the saved workspace state files.",
                ));
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn write_internal_atomically(path: &Path, payload: &[u8]) -> io::Result<()> {
    write_atomically_with(
        path,
        payload,
        |file, bytes| file.write_all(bytes),
        File::sync_all,
        |from, to| fs::rename(from, to),
        sync_parent,
    )
}

#[cfg(unix)]
fn sync_parent(parent: &Path) -> io::Result<()> {
    match File::open(parent)?.sync_all() {
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::Unsupported | io::ErrorKind::InvalidInput
            ) =>
        {
            Ok(())
        }
        result => result,
    }
}

#[cfg(not(unix))]
fn sync_parent(_parent: &Path) -> io::Result<()> {
    Ok(())
}

fn write_atomically_with(
    path: &Path,
    payload: &[u8],
    write: impl FnOnce(&mut File, &[u8]) -> io::Result<()>,
    sync: impl FnOnce(&File) -> io::Result<()>,
    replace: impl FnOnce(&Path, &Path) -> io::Result<()>,
    sync_directory: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| invalid_data("state path has no parent"))?;
    fs::create_dir_all(parent)?;
    let mut rng = rand::rng();
    let (temporary, mut file) = loop {
        let temporary = parent.join(format!(".manual-games-{:032x}.tmp", rng.random::<u128>()));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
        {
            Ok(file) => break (temporary, file),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    };
    let write_result = (|| {
        write(&mut file, payload)?;
        sync(&file)
    })();
    drop(file);
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temporary);
        return Err(error);
    }
    if let Err(error) = replace(&temporary, path) {
        let _ = fs::remove_file(&temporary);
        return Err(error);
    }
    sync_directory(parent)
}

#[cfg(test)]
mod tests {
    use super::{
        append_manual_records, load_at, load_desktop_state_at, manual_record_label,
        rename_manual_record, save_at, save_desktop_state_at, set_manual_status, ManualStatus,
    };
    use crate::{provenance::SourceId, ManualGameRecord, SpinHistoryItem};
    use std::io::{self, Write};

    #[test]
    fn writer_lock_probe_process() {
        // Invoked by the cross-process test only. The normal test-suite run has
        // no probe environment and never touches the user's storage location.
        let Some(expected) = std::env::var_os("WSIP_SYNTHETIC_WRITER_PROBE") else {
            return;
        };
        let access = super::storage_write_access();
        let mut edited = super::load_desktop_state().unwrap().state;
        assert_eq!(edited.settings.cooldown_spins, 3);
        edited.settings.cooldown_spins = 9;
        if expected == "contended" {
            assert_eq!(access, super::WriteAccess::OtherInstance);
            assert_eq!(
                super::save_desktop_state(&edited).unwrap_err().kind(),
                io::ErrorKind::PermissionDenied
            );
            assert_eq!(
                super::recover_desktop_state(&edited).unwrap_err().kind(),
                io::ErrorKind::PermissionDenied
            );
        } else {
            assert_eq!(access, super::WriteAccess::Writable);
            super::save_desktop_state(&edited).unwrap();
        }
    }

    #[test]
    fn lifetime_writer_lock_blocks_another_process_and_releases_on_owner_exit() {
        let directory = tempfile::tempdir().unwrap();
        let primary = directory.path().join("desktop-state.v4.json");
        let lease = super::acquire_writer(directory.path()).unwrap().unwrap();
        assert!(super::acquire_writer(directory.path()).unwrap().is_none());
        let mut state = crate::DesktopLocalState::default();
        state.settings.cooldown_spins = 3;
        save_desktop_state_at(&primary, &state).unwrap();
        let original = std::fs::read(&primary).unwrap();
        let child = |expectation: &str| {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "manual_store::tests::writer_lock_probe_process",
                    "--nocapture",
                ])
                .env("WSIP_DATA_DIR", directory.path())
                .env("WSIP_SYNTHETIC_WRITER_PROBE", expectation)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{} {}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
        };
        child("contended");
        assert_eq!(std::fs::read(&primary).unwrap(), original);
        assert!(!super::backup_path(&primary).exists());
        assert!(directory.path().join(super::WRITER_LOCK_NAME).exists());
        drop(lease);
        child("writable");
        assert_eq!(
            super::read_current(&primary)
                .unwrap()
                .settings
                .cooldown_spins,
            9
        );
        assert_eq!(
            std::fs::read(super::backup_path(&primary)).unwrap(),
            original
        );
        // The marker remains; unlinking it could let two processes lock distinct inodes.
        assert!(directory.path().join(super::WRITER_LOCK_NAME).exists());
    }

    #[test]
    fn export_destinations_cannot_replace_workspace_state_or_writer_lock() {
        let directory = tempfile::tempdir().unwrap();
        let workspace = directory.path();
        for filename in [
            "desktop-state.v4.json",
            "desktop-state.v4.json.bak",
            "desktop-state.v4.json.recovery-copy",
            "desktop-state.v2.json",
            "manual-games.v1.json",
            "desktop-state.writer.lock",
            "DESKTOP-STATE.V4.JSON",
            ".manual-games-partial.tmp",
        ] {
            assert!(
                super::check_export_destination(&workspace.join(filename), Some(workspace))
                    .is_err(),
                "{filename}"
            );
        }
        let external = tempfile::tempdir().unwrap();
        assert!(super::check_export_destination(
            &external.path().join("desktop-state.v4.json"),
            Some(workspace)
        )
        .is_ok());
        assert!(super::check_export_destination(
            &workspace.join("whatshouldiplay-backup.json"),
            Some(workspace)
        )
        .is_ok());
        assert!(
            super::check_export_destination(&external.path().join("backup.json"), None).is_ok()
        );
    }

    #[test]
    fn injected_disk_full_or_interrupted_primary_replace_keeps_recoverable_state() {
        #[derive(Clone, Copy)]
        enum Fault {
            Write,
            Sync,
            Rename,
        }
        for fault in [Fault::Write, Fault::Sync, Fault::Rename] {
            let directory = tempfile::tempdir().unwrap();
            let primary = directory.path().join("desktop-state.v4.json");
            let mut prior = crate::DesktopLocalState::default();
            prior.settings.cooldown_spins = 4;
            save_desktop_state_at(&primary, &prior).unwrap();
            let original = std::fs::read(&primary).unwrap();
            let mut edited = prior.clone();
            edited.settings.cooldown_spins = 8;
            let error = super::save_desktop_state_at_with(&primary, &edited, |path, bytes| {
                if path != primary {
                    return super::write_internal_atomically(path, bytes);
                }
                super::write_atomically_with(
                    path,
                    bytes,
                    |file, payload| {
                        if matches!(fault, Fault::Write) {
                            file.write_all(&payload[..16])?;
                            return Err(io::Error::new(
                                io::ErrorKind::StorageFull,
                                "injected partial write",
                            ));
                        }
                        file.write_all(payload)
                    },
                    |file| {
                        if matches!(fault, Fault::Sync) {
                            return Err(io::Error::new(
                                io::ErrorKind::StorageFull,
                                "injected sync failure",
                            ));
                        }
                        file.sync_all()
                    },
                    |from, to| {
                        if matches!(fault, Fault::Rename) {
                            return Err(io::Error::new(
                                io::ErrorKind::Interrupted,
                                "injected before replace",
                            ));
                        }
                        std::fs::rename(from, to)
                    },
                    super::sync_parent,
                )
            })
            .unwrap_err();
            assert!(matches!(
                error.kind(),
                io::ErrorKind::StorageFull | io::ErrorKind::Interrupted
            ));
            assert_eq!(std::fs::read(&primary).unwrap(), original);
            assert_eq!(
                std::fs::read(super::backup_path(&primary)).unwrap(),
                original
            );
            assert_eq!(super::read_current(&primary).unwrap(), prior);
        }
    }

    #[test]
    fn interrupted_backup_write_and_directory_sync_retry_preserve_last_good_copy() {
        let directory = tempfile::tempdir().unwrap();
        let primary = directory.path().join("desktop-state.v4.json");
        let mut first = crate::DesktopLocalState::default();
        first.settings.cooldown_spins = 1;
        save_desktop_state_at(&primary, &first).unwrap();
        let mut current = first.clone();
        current.settings.cooldown_spins = 4;
        save_desktop_state_at(&primary, &current).unwrap();
        let original = std::fs::read(&primary).unwrap();
        let original_backup = std::fs::read(super::backup_path(&primary)).unwrap();
        let mut edited = current.clone();
        edited.settings.cooldown_spins = 8;
        let broken_backup = super::backup_path(&primary);
        assert!(
            super::save_desktop_state_at_with(&primary, &edited, |path, bytes| {
                assert_eq!(path, broken_backup);
                super::write_atomically_with(
                    path,
                    bytes,
                    |file, payload| file.write_all(payload),
                    |_| {
                        Err(io::Error::new(
                            io::ErrorKind::StorageFull,
                            "injected backup sync failure",
                        ))
                    },
                    |from, to| std::fs::rename(from, to),
                    super::sync_parent,
                )
            })
            .is_err()
        );
        assert_eq!(std::fs::read(&primary).unwrap(), original);
        assert_eq!(std::fs::read(&broken_backup).unwrap(), original_backup);

        // Replacement succeeded but syncing its containing directory did not.
        // The visible new state is recoverable and the previous primary remains
        // the backup. Retrying the same state must not rotate that backup away.
        assert!(
            super::save_desktop_state_at_with(&primary, &edited, |path, bytes| {
                if path != primary {
                    return super::write_internal_atomically(path, bytes);
                }
                super::write_atomically_with(
                    path,
                    bytes,
                    |file, payload| file.write_all(payload),
                    std::fs::File::sync_all,
                    |from, to| std::fs::rename(from, to),
                    |_| Err(io::Error::other("injected after rename")),
                )
            })
            .is_err()
        );
        assert_eq!(super::read_current(&primary).unwrap(), edited);
        assert_eq!(std::fs::read(&broken_backup).unwrap(), original);
        save_desktop_state_at(&primary, &edited).unwrap();
        assert_eq!(std::fs::read(&broken_backup).unwrap(), original);
        assert_eq!(super::read_current(&primary).unwrap(), edited);
    }

    #[test]
    fn abandoned_synced_temporary_file_does_not_override_accepted_primary() {
        let directory = tempfile::tempdir().unwrap();
        let primary = directory.path().join("desktop-state.v4.json");
        let legacy = directory.path().join("desktop-state.v2.json");
        let manual = directory.path().join("manual-games.v1.json");
        let mut accepted = crate::DesktopLocalState::default();
        accepted.settings.cooldown_spins = 3;
        save_desktop_state_at(&primary, &accepted).unwrap();
        let mut interrupted = accepted.clone();
        interrupted.settings.cooldown_spins = 10;
        let temporary = directory.path().join(".manual-games-interrupted.tmp");
        let mut file = std::fs::File::create(&temporary).unwrap();
        file.write_all(&super::encode_state(&interrupted).unwrap())
            .unwrap();
        file.sync_all().unwrap();
        drop(file);
        assert_eq!(
            super::load_with_recovery(&primary, &legacy, &manual)
                .unwrap()
                .state,
            accepted
        );
        assert_eq!(super::read_current(&temporary).unwrap(), interrupted);
    }

    #[test]
    fn historical_writer_receipt_survives_v4_save_and_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-state.v4.json");
        let old = directory.path().join("desktop-state.v3.json");
        let bytes = include_bytes!("../../../tests/fixtures/desktop-state.v3.json");
        std::fs::write(&old, bytes).unwrap();
        let load = || {
            load_desktop_state_at(
                &path,
                &directory.path().join("desktop-state.v2.json"),
                &directory.path().join("manual-games.v1.json"),
            )
            .unwrap()
        };
        let mut migrated = load();
        assert_eq!(migrated.manual_records.len(), 3);
        assert_eq!(migrated.played_ids, ["manual:legacy-1"]);
        assert_eq!(migrated.completed_ids, ["manual:legacy-2"]);
        assert_eq!(migrated.history.len(), 1);
        assert_eq!(migrated.history[0].name, "North Fixture");
        assert_eq!(migrated.history[0].odds, 1.0 / 3.0);
        migrated.settings.theme = "high-contrast".into();
        save_desktop_state_at(&path, &migrated).unwrap();
        assert_eq!(load(), migrated);
        assert_eq!(std::fs::read(&old).unwrap(), bytes);
    }

    #[test]
    fn accepted_steam_scan_restarts_with_only_the_game_identity() {
        use crate::provenance::{LauncherId, ScanCandidate, ScanEvidence, ScanEvidenceKind};
        use crate::{DesktopLocalState, SteamScanRecord};
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-state.v4.json");
        let mut candidate = ScanCandidate {
            stable_id: Some("steam:123".into()),
            name: "Stars Above".into(),
            evidence: vec![ScanEvidence {
                launcher: LauncherId::Steam,
                kind: ScanEvidenceKind::Manifest,
            }],
        };
        let mut state = DesktopLocalState::default();
        save_desktop_state_at(&path, &state).unwrap();
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("steam_scan_records"));
        state
            .steam_scan_records
            .push(SteamScanRecord::from_candidate(&candidate).unwrap());
        save_desktop_state_at(&path, &state).unwrap();
        let restored = super::read_current(&path).unwrap();
        assert_eq!(restored, state);
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            json["state"]["steam_scan_records"],
            serde_json::json!([{"app_id":123, "name":"Stars Above"}])
        );
        let saved = restored.steam_scan_records[0].to_candidate();
        assert_eq!(saved.stable_id, candidate.stable_id);
        assert_eq!(saved.name, candidate.name);
        assert!(saved.evidence.is_empty());
        for invalid in ["scan:local", "steam:0", "steam:4294967296", "steam:4/../7"] {
            candidate.stable_id = Some(invalid.into());
            assert!(SteamScanRecord::from_candidate(&candidate).is_none());
        }
        let first = state.steam_scan_records[0].clone();
        state.steam_scan_records.push(first);
        assert!(save_desktop_state_at(&path, &state).is_err());
        assert_eq!(super::read_current(&path).unwrap(), restored);
    }

    #[test]
    fn version_three_migrates_and_complete_settings_restart_with_no_account_credentials() {
        use crate::{LocalSettings, SteamImportRecord, UiLang};
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-state.v4.json");
        let v3_path = directory.path().join("desktop-state.v3.json");
        let v2_path = directory.path().join("desktop-state.v2.json");
        let manual_path = directory.path().join("manual-games.v1.json");
        let v3 = br#"{"version":3,"state":{"manual_records":[{"id":"manual:synthetic","name":"Echo Harbor"}],"history":[],"played_ids":["manual:synthetic"],"completed_ids":[]}}"#;
        std::fs::write(&v3_path, v3).unwrap();
        let mut state = load_desktop_state_at(&path, &v2_path, &manual_path).unwrap();
        assert_eq!(state.settings, LocalSettings::default());
        assert_eq!(state.played_ids, ["manual:synthetic"]);
        state.settings = LocalSettings {
            ui_lang: UiLang::Es,
            approved_scan_roots: String::new(),
            theme: "dark".into(),
            filters: crate::filters::LocalFilters::default(),
            include_steamcharts: false,
            include_steamdb: false,
            include_twitch: false,
            include_itchio: false,
            include_steam_import: false,
            include_manual: false,
            include_scanned: false,
            weighted_mode: false,
            adaptive_recommendations: true,
            cooldown_spins: 8,
            steamcharts_weight: 2.1,
            steamdb_weight: 2.2,
            twitch_weight: 2.3,
            itchio_weight: 1.7,
            steam_import_weight: 2.4,
            manual_weight: 2.5,
            scanned_weight: 2.6,
            spin_speed_profile: "cinematic".into(),
            reduced_spin_animation: true,
        };
        state.steam_import_records = vec![SteamImportRecord {
            app_id: 10101,
            name: "Synthetic Steam".into(),
            rank: Some(1),
            score: Some(90),
        }];
        state.profiles = vec![crate::profiles::LocalProfile {
            id: "profile:synthetic".into(),
            name: "Synthetic profile".into(),
            updated_at: String::new(),
            settings: state.settings.clone(),
        }];
        state.category_overrides.insert(
            "manual:synthetic".into(),
            crate::categories::GameAttributes {
                genres: Some(vec!["shooter".into()]),
                play_modes: Some(vec!["single-player".into()]),
                ..Default::default()
            },
        );
        state.active_profile_id = Some("profile:synthetic".into());
        save_desktop_state_at(&path, &state).unwrap();
        assert_eq!(
            load_desktop_state_at(&path, &v2_path, &manual_path).unwrap(),
            state
        );
        assert_eq!(std::fs::read(&v3_path).unwrap(), v3);
        let json = std::fs::read_to_string(&path).unwrap();
        for forbidden in ["steam_api_key", "steam_id", "steamID", "absolute_path"] {
            assert!(!json.contains(forbidden));
        }
    }

    #[test]
    fn primary_truncation_requires_confirmation_and_recovers_prior_save() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-state.v4.json");
        let old = directory.path().join("desktop-state.v2.json");
        let manual = directory.path().join("manual-games.v1.json");
        let mut state = crate::DesktopLocalState::default();
        state.settings.cooldown_spins = 3;
        save_desktop_state_at(&path, &state).unwrap();
        let prior = state.clone();
        state.settings.cooldown_spins = 5;
        save_desktop_state_at(&path, &state).unwrap();
        let corrupt = b"{broken";
        std::fs::write(&path, corrupt).unwrap();

        assert!(save_desktop_state_at(&path, &state).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), corrupt);
        let recovery = super::load_with_recovery(&path, &old, &manual).unwrap();
        assert_eq!(recovery.state, prior);
        assert!(recovery.recovery_required && recovery.warning.is_some());

        // Explicit acceptance archives the corrupt file and retains the good backup.
        super::recover_at(&path, &prior).unwrap();
        assert_eq!(load_desktop_state_at(&path, &old, &manual).unwrap(), prior);
        let archive = std::fs::read_dir(directory.path())
            .unwrap()
            .filter_map(Result::ok)
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .contains("json.recovery-")
            })
            .unwrap();
        assert_eq!(std::fs::read(archive.path()).unwrap(), corrupt);
        assert_eq!(
            super::read_current(&super::backup_path(&path)).unwrap(),
            prior
        );
    }

    #[test]
    fn backup_failure_leaves_primary_unchanged() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("desktop-state.v4.json");
        let mut state = crate::DesktopLocalState::default();
        save_desktop_state_at(&path, &state).unwrap();
        let original = std::fs::read(&path).unwrap();
        // A directory at the backup target simulates an interrupted/denied replacement.
        std::fs::create_dir(super::backup_path(&path)).unwrap();
        state.settings.cooldown_spins = 9;
        assert!(save_desktop_state_at(&path, &state).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), original);
    }

    #[test]
    fn missing_primary_after_interrupted_replacement_requires_explicit_recovery() {
        let directory = tempfile::tempdir().unwrap();
        let primary = directory.path().join("desktop-state.v4.json");
        let backup = super::backup_path(&primary);
        let legacy = directory.path().join("desktop-state.v2.json");
        let manual = directory.path().join("manual-games.v1.json");
        let mut prior = crate::DesktopLocalState::default();
        prior.settings.cooldown_spins = 7;
        super::write_state_file(&backup, &prior).unwrap();
        let backup_bytes = std::fs::read(&backup).unwrap();
        std::fs::write(&legacy, b"stale legacy state").unwrap();

        let outcome = super::load_with_recovery(&primary, &legacy, &manual).unwrap();
        assert!(outcome.recovery_required);
        assert_eq!(outcome.state, prior);
        assert!(save_desktop_state_at(&primary, &prior).is_err());
        assert!(!primary.exists());
        assert_eq!(std::fs::read(&backup).unwrap(), backup_bytes);

        let mut recovered = prior;
        recovered.settings.cooldown_spins = 2;
        super::recover_at(&primary, &recovered).unwrap();
        assert_eq!(
            load_desktop_state_at(&primary, &legacy, &manual).unwrap(),
            recovered
        );
        assert_eq!(std::fs::read(&backup).unwrap(), backup_bytes);
        assert_eq!(std::fs::read(&legacy).unwrap(), b"stale legacy state");
    }

    #[test]
    fn oversized_primary_cannot_be_recovered_without_preserving_original_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let primary = directory.path().join("desktop-state.v4.json");
        let backup = super::backup_path(&primary);
        let legacy = directory.path().join("desktop-state.v2.json");
        let manual = directory.path().join("manual-games.v1.json");
        let prior = crate::DesktopLocalState::default();
        super::write_state_file(&backup, &prior).unwrap();
        let backup_bytes = std::fs::read(&backup).unwrap();
        let oversized = std::fs::File::create(&primary).unwrap();
        oversized.set_len(super::MAX_STATE_BYTES + 1).unwrap();
        drop(oversized);

        let outcome = super::load_with_recovery(&primary, &legacy, &manual).unwrap();
        assert!(outcome.recovery_required);
        assert_eq!(outcome.state, prior);
        assert!(super::recover_at(&primary, &prior).is_err());
        assert_eq!(
            std::fs::metadata(&primary).unwrap().len(),
            super::MAX_STATE_BYTES + 1
        );
        assert_eq!(std::fs::read(&backup).unwrap(), backup_bytes);
    }

    #[test]
    fn version_two_history_labels_migrate_to_canonical_sources_without_overwrite() {
        let directory = tempfile::tempdir().unwrap();
        let current_path = directory.path().join("desktop-state.v4.json");
        let version_two_path = directory.path().join("desktop-state.v2.json");
        let manual_path = directory.path().join("manual-games.v1.json");
        let version_two = serde_json::json!({
            "version": 2,
            "state": {
                "manual_records": [],
                "history": [
                    {"id":"steam:10101","name":"Echo Harbor","display_name":"Echo Harbor",
                     "sources":"SteamCharts + Steam Import","odds":0.5},
                    {"id":null,"name":"Unknown Adventure","display_name":"Unknown Adventure",
                     "sources":"Unknown Provider","odds":0.5}
                ],
                "played_ids": [],
                "completed_ids": []
            }
        });
        let original = serde_json::to_vec(&version_two).unwrap();
        std::fs::write(&version_two_path, &original).unwrap();

        let migrated =
            load_desktop_state_at(&current_path, &version_two_path, &manual_path).unwrap();
        assert_eq!(
            migrated.history[0].source_ids,
            [SourceId::Steamcharts, SourceId::SteamImport]
        );
        assert_eq!(migrated.history[0].sources, "SteamCharts + Steam Import");
        assert!(migrated.history[1].source_ids.is_empty());
        assert_eq!(migrated.history[1].sources, "Unknown Provider");
        assert!(!current_path.exists());
        assert_eq!(std::fs::read(&version_two_path).unwrap(), original);

        save_desktop_state_at(&current_path, &migrated).unwrap();
        let saved: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&current_path).unwrap()).unwrap();
        assert_eq!(saved["version"], 4);
        assert_eq!(
            saved["state"]["history"][0]["source_ids"],
            serde_json::json!(["steamcharts", "steamImport"]),
        );
        assert_eq!(
            load_desktop_state_at(&current_path, &version_two_path, &manual_path).unwrap(),
            migrated,
        );
        assert_eq!(std::fs::read(&version_two_path).unwrap(), original);
    }

    #[test]
    fn malformed_or_unsupported_version_two_state_blocks_fallback_without_replacement() {
        let directory = tempfile::tempdir().unwrap();
        let current_path = directory.path().join("desktop-state.v4.json");
        let version_two_path = directory.path().join("desktop-state.v2.json");
        let manual_path = directory.path().join("manual-games.v1.json");
        let legacy_records = vec![ManualGameRecord {
            id: "manual:synthetic-one".into(),
            name: "Echo Harbor".into(),
        }];
        save_at(&manual_path, &legacy_records).unwrap();
        let original_manual = std::fs::read(&manual_path).unwrap();

        for content in [
            "{broken".to_string(),
            serde_json::json!({"version": 99, "state": {
                "manual_records": [], "history": [], "played_ids": [], "completed_ids": []
            }})
            .to_string(),
        ] {
            std::fs::write(&version_two_path, &content).unwrap();
            assert!(load_desktop_state_at(&current_path, &version_two_path, &manual_path).is_err());
            assert_eq!(std::fs::read_to_string(&version_two_path).unwrap(), content);
            assert_eq!(std::fs::read(&manual_path).unwrap(), original_manual);
            assert!(!current_path.exists());
        }
    }

    #[test]
    fn version_one_manual_data_migrates_with_id_status_and_history_round_trip() {
        let directory = tempfile::tempdir().unwrap();
        let legacy_path = directory.path().join("manual-games.v1.json");
        let legacy_state_path = directory.path().join("desktop-state.v2.json");
        let current_path = directory.path().join("desktop-state.v4.json");
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/selection-edge-cases.json"
        ))
        .unwrap();
        let records: Vec<ManualGameRecord> =
            serde_json::from_value(fixture["manualGames"].clone()).unwrap();
        save_at(&legacy_path, &records).unwrap();
        let mut state =
            load_desktop_state_at(&current_path, &legacy_state_path, &legacy_path).unwrap();
        assert_eq!(state.manual_records, records);
        assert!(state.played_ids.is_empty());
        assert!(state.completed_ids.is_empty());
        assert!(state.history.is_empty());

        state = set_manual_status(&state, "manual:synthetic-one", ManualStatus::Played).unwrap();
        assert_eq!(state.played_ids, ["manual:synthetic-one"]);
        assert!(state.completed_ids.is_empty());
        assert!(set_manual_status(&state, "manual:missing", ManualStatus::Played).is_err());
        state = set_manual_status(&state, "manual:synthetic-one", ManualStatus::Completed).unwrap();
        assert!(state.played_ids.is_empty());
        assert_eq!(state.completed_ids, ["manual:synthetic-one"]);
        state.history.push(SpinHistoryItem {
            choice_method: None,
            spun_at: None,
            url: None,
            id: Some("manual:synthetic-one".into()),
            name: "Echo Harbor".into(),
            display_name: "Echo Harbor (1)".into(),
            sources: "Manual".into(),
            source_ids: vec![SourceId::Manual],
            odds: 0.5,
        });
        state.manual_records =
            rename_manual_record(&state.manual_records, "manual:synthetic-one", "New Harbor")
                .unwrap();
        save_desktop_state_at(&current_path, &state).unwrap();
        let restored =
            load_desktop_state_at(&current_path, &legacy_state_path, &legacy_path).unwrap();
        assert_eq!(restored, state);
        assert_eq!(
            load_at(&legacy_path).unwrap(),
            records,
            "migration leaves legacy file untouched"
        );

        let valid_current = std::fs::read(&current_path).unwrap();
        let mut conflicting = state.clone();
        conflicting.played_ids.push("manual:synthetic-one".into());
        assert!(save_desktop_state_at(&current_path, &conflicting).is_err());
        assert_eq!(std::fs::read(&current_path).unwrap(), valid_current);

        std::fs::write(&current_path, b"{broken").unwrap();
        assert!(load_desktop_state_at(&current_path, &legacy_state_path, &legacy_path).is_err());
        assert_eq!(std::fs::read(&current_path).unwrap(), b"{broken");
        assert_eq!(load_at(&legacy_path).unwrap(), records);

        let unsupported = serde_json::json!({"version": 99, "state": state}).to_string();
        std::fs::write(&current_path, &unsupported).unwrap();
        assert!(load_desktop_state_at(&current_path, &legacy_state_path, &legacy_path).is_err());
        assert_eq!(std::fs::read_to_string(&current_path).unwrap(), unsupported);
        assert_eq!(load_at(&legacy_path).unwrap(), records);
    }

    #[test]
    fn rename_one_equal_title_record_keeps_its_id_after_reload() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/selection-edge-cases.json"
        ))
        .unwrap();
        let records: Vec<ManualGameRecord> =
            serde_json::from_value(fixture["manualGames"].clone()).unwrap();
        assert_eq!(
            manual_record_label(&records, "manual:synthetic-one").as_deref(),
            Some("Echo Harbor (1)")
        );
        assert_eq!(
            manual_record_label(&records, "manual:synthetic-two").as_deref(),
            Some("Echo Harbor (2)")
        );
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("manual-games.v1.json");
        save_at(&path, &records).unwrap();

        let renamed = rename_manual_record(
            &load_at(&path).unwrap(),
            "manual:synthetic-one",
            "New Harbor",
        )
        .unwrap();
        save_at(&path, &renamed).unwrap();
        assert_eq!(
            load_at(&path).unwrap(),
            vec![
                ManualGameRecord {
                    id: "manual:synthetic-one".into(),
                    name: "New Harbor".into()
                },
                ManualGameRecord {
                    id: "manual:synthetic-two".into(),
                    name: "Echo Harbor".into()
                },
            ]
        );
        assert!(rename_manual_record(&renamed, "manual:missing", "Another").is_err());
        assert!(rename_manual_record(&renamed, "manual:synthetic-one", "   ").is_err());
    }

    #[test]
    fn same_title_records_keep_unique_ids_across_two_replacements() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("manual-games.v1.json");
        let first = append_manual_records(&[], "Echo Harbor\nEcho Harbor");
        assert_eq!(first.len(), 2);
        assert_ne!(first[0].id, first[1].id);
        save_at(&path, &first).unwrap();
        assert_eq!(load_at(&path).unwrap(), first);
        let second = append_manual_records(&first, "Another Game");
        save_at(&path, &second).unwrap();
        assert_eq!(load_at(&path).unwrap(), second);
    }

    #[test]
    fn corrupt_or_unsupported_state_is_rejected_without_replacement() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("manual-games.v1.json");
        std::fs::write(&path, b"{broken").unwrap();
        assert!(load_at(&path).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"{broken");
        std::fs::write(&path, br#"{"version":2,"records":[]}"#).unwrap();
        assert!(load_at(&path).is_err());
        let repeated_id = vec![
            ManualGameRecord {
                id: "manual:one".into(),
                name: "One".into(),
            },
            ManualGameRecord {
                id: "manual:one".into(),
                name: "Two".into(),
            },
        ];
        assert!(save_at(&path, &repeated_id).is_err());
        assert_eq!(
            std::fs::read(&path).unwrap(),
            br#"{"version":2,"records":[]}"#
        );
    }
}
