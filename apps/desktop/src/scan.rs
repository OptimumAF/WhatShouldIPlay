use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc,
    },
    thread,
    time::Duration,
};

use dioxus::prelude::*;
use regex::Regex;
use serde_json::Value;

use crate::{
    normalize_name,
    provenance::{LauncherId, ScanCandidate, ScanEvidence, ScanEvidenceKind},
    tr, UiLang,
};

const MAX_ROOTS: usize = 32;
const MAX_ENTRIES: usize = 4096;
const MAX_MANIFEST_BYTES: u64 = 512 * 1024;
const REVIEW_PAGE_SIZE: usize = 100;

#[derive(Clone, Copy, Debug)]
enum RootKind {
    Steam,
    Epic,
    Folders(LauncherId),
    #[cfg(feature = "deep-shortcut-scan")]
    Shortcuts,
}

#[derive(Clone, Debug)]
struct ScanRoot {
    kind: RootKind,
    path: PathBuf,
}

#[cfg(windows)]
fn local_volume(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    use windows_sys::Win32::{
        Storage::FileSystem::GetDriveTypeW, System::WindowsProgramming::DRIVE_REMOTE,
    };
    let drive = match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) => drive,
            _ => return false,
        },
        _ => return false,
    };
    let root = [u16::from(drive), b':' as u16, b'\\' as u16, 0];
    // This queries the OS drive type without enumerating or opening its contents.
    unsafe { GetDriveTypeW(root.as_ptr()) != DRIVE_REMOTE }
}

#[cfg(not(windows))]
fn local_volume(_path: &Path) -> bool {
    true
}

fn parse_roots(text: &str) -> Result<Vec<ScanRoot>, &'static str> {
    let mut roots = Vec::new();
    for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let (kind, path) = line
            .split_once('|')
            .ok_or("Use kind|absolute path on each line.")?;
        let kind = match kind.trim() {
            "steam" => RootKind::Steam,
            "epic" => RootKind::Epic,
            "folder" => RootKind::Folders(LauncherId::Generic),
            "gog" => RootKind::Folders(LauncherId::Gog),
            "ubisoft" => RootKind::Folders(LauncherId::Ubisoft),
            "xbox" => RootKind::Folders(LauncherId::Xbox),
            "epic-folder" => RootKind::Folders(LauncherId::Epic),
            #[cfg(feature = "deep-shortcut-scan")]
            "shortcuts" => RootKind::Shortcuts,
            _ => return Err("Unknown scan root kind."),
        };
        let path = PathBuf::from(path.trim());
        if !path.is_absolute()
            || path.parent().is_none()
            || path
                .components()
                .any(|part| matches!(part, std::path::Component::ParentDir))
        {
            return Err("Scan roots must be specific absolute folders without parent traversal.");
        }
        if !local_volume(&path) {
            return Err("Windows scan roots must be local drive folders.");
        }
        if roots.len() == MAX_ROOTS {
            return Err("Too many scan roots (maximum 32).");
        }
        roots.push(ScanRoot { kind, path });
    }
    if roots.is_empty() {
        return Err("Choose at least one scan root.");
    }
    Ok(roots)
}

/// Suggestions only. Roots are never traversed until the user presses Scan.
pub(crate) fn suggested_roots() -> String {
    let mut roots = Vec::<(String, PathBuf)>::new();
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(program_files) = std::env::var_os(variable) {
            let path = PathBuf::from(program_files);
            roots.extend([
                ("steam".into(), path.join("Steam").join("steamapps")),
                ("epic-folder".into(), path.join("Epic Games")),
                ("gog".into(), path.join("GOG Galaxy").join("Games")),
                ("gog".into(), path.join("GOG Games")),
                (
                    "ubisoft".into(),
                    path.join("Ubisoft")
                        .join("Ubisoft Game Launcher")
                        .join("games"),
                ),
                ("xbox".into(), path.join("ModifiableWindowsApps")),
            ]);
        }
    }
    if let Some(program_data) = std::env::var_os("ProgramData") {
        roots.push((
            "epic".into(),
            PathBuf::from(program_data)
                .join("Epic")
                .join("EpicGamesLauncher")
                .join("Data")
                .join("Manifests"),
        ));
    }
    #[cfg(target_os = "linux")]
    if let Some(home) = dirs::home_dir() {
        roots.push(("steam".into(), home.join(".local/share/Steam/steamapps")));
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        roots.push((
            "steam".into(),
            home.join("Library/Application Support/Steam/steamapps"),
        ));
    }
    roots.sort();
    roots.dedup();
    roots
        .into_iter()
        .map(|(kind, path)| format!("{kind}|{}", path.display()))
        .collect::<Vec<_>>()
        .join("\n")
}

#[derive(Default, Debug)]
struct Progress {
    canceled: AtomicBool,
    visited: AtomicUsize,
    roots_finished: AtomicUsize,
}

impl Progress {
    fn visit(&self) -> bool {
        if self.canceled.load(Ordering::Relaxed) {
            return false;
        }
        let visited = self.visited.load(Ordering::Relaxed);
        if visited >= MAX_ENTRIES {
            return false;
        }
        self.visited.store(visited + 1, Ordering::Relaxed);
        true
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RootOutcome {
    Checked,
    Missing,
    AccessDenied,
    Linked,
    NotDirectory,
    NonLocal,
    IoFailure,
    LimitReached,
    Canceled,
}
impl RootOutcome {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Checked => tr(lang, "Checked", "Comprobada"),
            Self::Missing => tr(lang, "Missing folder", "Carpeta ausente"),
            Self::AccessDenied => tr(lang, "Access denied", "Acceso denegado"),
            Self::Linked => tr(
                lang,
                "Linked or reparse folder skipped",
                "Carpeta vinculada omitida",
            ),
            Self::NotDirectory => tr(lang, "Not a directory", "No es una carpeta"),
            Self::NonLocal => tr(lang, "Nonlocal drive skipped", "Unidad no local omitida"),
            Self::IoFailure => tr(lang, "Folder read failed", "Falló la lectura de la carpeta"),
            Self::LimitReached => tr(lang, "Entry limit reached", "Límite de entradas alcanzado"),
            Self::Canceled => tr(lang, "Canceled", "Cancelado"),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum EntryIssue {
    Io,
    Linked,
    NonLocal,
    Oversized,
    InvalidUtf8,
    InvalidManifest,
    InvalidId,
    InvalidTitle,
}
impl EntryIssue {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Io => tr(lang, "Read failed", "Falló la lectura"),
            Self::Linked => tr(lang, "Linked or reparse entry", "Entrada vinculada"),
            Self::NonLocal => tr(
                lang,
                "Nonlocal drive changed during scan",
                "La unidad cambió a una unidad no local",
            ),
            Self::Oversized => tr(
                lang,
                "Manifest exceeds 512 KiB",
                "El manifiesto supera 512 KiB",
            ),
            Self::InvalidUtf8 => tr(lang, "Invalid UTF-8 manifest", "Manifiesto UTF-8 inválido"),
            Self::InvalidManifest => tr(lang, "Malformed manifest", "Manifiesto mal formado"),
            Self::InvalidId => tr(
                lang,
                "Invalid or mismatched game ID",
                "ID de juego inválido o no coincidente",
            ),
            Self::InvalidTitle => tr(lang, "Invalid game title", "Título del juego inválido"),
        }
    }
}

#[derive(Clone, Debug)]
struct RootSummary {
    number: usize,
    kind: RootKind,
    outcome: RootOutcome,
    visited: usize,
    observations: usize,
    issues: BTreeMap<EntryIssue, usize>,
}

impl RootKind {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Steam => "Steam",
            Self::Epic => "Epic",
            Self::Folders(LauncherId::Steam) => "Steam",
            Self::Folders(LauncherId::Epic) => "Epic",
            Self::Folders(LauncherId::Gog) => "GOG",
            Self::Folders(LauncherId::Ubisoft) => "Ubisoft",
            Self::Folders(LauncherId::Xbox) => "Xbox",
            Self::Folders(LauncherId::Generic) => tr(lang, "Game folders", "Carpetas de juegos"),
            #[cfg(feature = "deep-shortcut-scan")]
            Self::Shortcuts => tr(lang, "Shortcuts", "Accesos directos"),
        }
    }
}
#[derive(Clone, Debug, Default)]
struct ScanReport {
    candidates: Vec<ScanCandidate>,
    roots: Vec<RootSummary>,
    launch_evidence: Vec<SteamLaunchEvidence>,
    skipped_roots: usize,
    skipped_entries: usize,
    limited: bool,
}

impl ScanReport {
    fn selected_launch_evidence(&self, checked: &BTreeSet<String>) -> Vec<SteamLaunchEvidence> {
        self.launch_evidence
            .iter()
            .filter(|evidence| checked.contains(&format!("steam:{}", evidence.app_id())))
            .cloned()
            .collect()
    }
}

#[derive(Clone, Copy, Default)]
enum ScanMessage {
    #[default]
    Idle,
    InvalidRoot(&'static str),
    WorkerFailed,
    Canceled,
    CancelRequested,
    Reviewing,
    Progress {
        roots: usize,
        entries: usize,
    },
    Interrupted,
    Applied,
}

impl ScanMessage {
    fn label(self, lang: UiLang) -> String {
        match self {
            Self::Idle => String::new(),
            Self::InvalidRoot(error) => match error {
                "Use kind|absolute path on each line." => tr(lang,error,"Usa tipo|ruta absoluta en cada línea.").into(),
                "Unknown scan root kind." => tr(lang,error,"Tipo de carpeta desconocido.").into(),
                "Scan roots must be specific absolute folders without parent traversal." => tr(lang,error,"Las carpetas deben ser específicas y absolutas, sin recorridos a carpetas superiores.").into(),
                "Too many scan roots (maximum 32)." => tr(lang,error,"Demasiadas carpetas (máximo 32).").into(),
                "Choose at least one scan root." => tr(lang,error,"Elige al menos una carpeta.").into(),
                "Windows scan roots must be local drive folders." => tr(lang,error,"Las carpetas de escaneo de Windows deben estar en unidades locales.").into(),
                _ => tr(lang,"Invalid scan roots.","Carpetas inválidas.").into(),
            },
            Self::WorkerFailed => tr(lang,"Unable to start scan worker.","No se pudo iniciar el escaneo.").into(),
            Self::Canceled => tr(lang,"Scan canceled. The existing library is unchanged.","Escaneo cancelado. La biblioteca existente no cambió.").into(),
            Self::CancelRequested => tr(lang,"Cancellation requested. Waiting for the current filesystem operation.","Cancelación solicitada. Esperando la operación del sistema de archivos actual.").into(),
            Self::Reviewing => tr(lang,"Review the results before applying.","Revisa los resultados antes de aplicarlos.").into(),
            Self::Progress { roots,entries } => format!("{} · {}",crate::localization::count_label(lang,roots,"root checked","roots checked","carpeta comprobada","carpetas comprobadas"),crate::localization::count_label(lang,entries,"entry visited","entries visited","entrada visitada","entradas visitadas")),
            Self::Interrupted => tr(lang,"Scan interrupted. The existing library is unchanged.","Escaneo interrumpido. La biblioteca existente no cambió.").into(),
            Self::Applied => tr(lang,"Reviewed candidates applied.","Candidatos revisados aplicados.").into(),
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct ScanState {
    pub(crate) roots: Signal<String>,
    pub(crate) launch_evidence: Signal<Vec<SteamLaunchEvidence>>,
    active: Signal<Option<Arc<Progress>>>,
    report: Signal<Option<ScanReport>>,
    checked: Signal<BTreeSet<String>>,
    page: Signal<usize>,
    message: Signal<ScanMessage>,
}

pub(crate) fn use_scan_state(initial_roots: String) -> ScanState {
    ScanState {
        roots: use_signal(|| initial_roots),
        launch_evidence: use_signal(Vec::new),
        active: use_signal(|| None),
        report: use_signal(|| None),
        checked: use_signal(BTreeSet::new),
        page: use_signal(|| 0),
        message: use_signal(ScanMessage::default),
    }
}

fn linked(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn root_io_issue(error: io::Error) -> RootOutcome {
    match error.kind() {
        io::ErrorKind::NotFound => RootOutcome::Missing,
        io::ErrorKind::PermissionDenied => RootOutcome::AccessDenied,
        _ => RootOutcome::IoFailure,
    }
}

fn directory_issue(path: &Path) -> Result<(), RootOutcome> {
    if !local_volume(path) {
        return Err(RootOutcome::NonLocal);
    }
    // Visit parents before their descendants. A linked ancestor must never be
    // followed even to check the metadata of a descendant.
    for component in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if !component.has_root() {
            continue;
        }
        let metadata = fs::symlink_metadata(component).map_err(root_io_issue)?;
        if linked(&metadata) {
            return Err(RootOutcome::Linked);
        }
        if !metadata.is_dir() {
            return Err(RootOutcome::NotDirectory);
        }
    }
    Ok(())
}

fn approved_directory(path: &Path) -> bool {
    directory_issue(path).is_ok()
}

#[cfg(windows)]
pub(crate) fn local_regular_file(path: &Path) -> bool {
    path.is_absolute()
        && path.parent().is_some_and(approved_directory)
        && fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file() && !linked(&metadata))
}

fn read_manifest(path: &Path) -> Result<String, EntryIssue> {
    let parent = path.parent().ok_or(EntryIssue::Io)?;
    directory_issue(parent).map_err(|issue| match issue {
        RootOutcome::Linked => EntryIssue::Linked,
        RootOutcome::NonLocal => EntryIssue::NonLocal,
        _ => EntryIssue::Io,
    })?;
    let initial = fs::symlink_metadata(path).map_err(|_| EntryIssue::Io)?;
    if linked(&initial) {
        return Err(EntryIssue::Linked);
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|_| EntryIssue::Io)?;
    let metadata = file.metadata().map_err(|_| EntryIssue::Io)?;
    if linked(&metadata) {
        return Err(EntryIssue::Linked);
    }
    if !metadata.is_file() {
        return Err(EntryIssue::Io);
    }
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err(EntryIssue::Oversized);
    }
    let mut bytes = Vec::new();
    file.take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| EntryIssue::Io)?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(EntryIssue::Oversized);
    }
    String::from_utf8(bytes).map_err(|_| EntryIssue::InvalidUtf8)
}

fn display_candidate(
    stable_id: String,
    name: &str,
    launcher: LauncherId,
    kind: ScanEvidenceKind,
) -> Result<ScanCandidate, EntryIssue> {
    let name = normalize_name(name);
    if name.is_empty() || name.chars().count() > 512 {
        return Err(EntryIssue::InvalidTitle);
    }
    Ok(ScanCandidate {
        name,
        stable_id: Some(stable_id),
        evidence: vec![ScanEvidence { launcher, kind }],
    })
}

struct SteamPatterns {
    appid: Regex,
    name: Regex,
    install: Regex,
}

impl Default for SteamPatterns {
    fn default() -> Self {
        Self {
            appid: Regex::new(r#""appid"\s+"([0-9]+)""#).unwrap(),
            name: Regex::new(r#""name"\s+"([^"]+)""#).unwrap(),
            install: Regex::new(r#""installdir"\s+"([^"]+)""#).unwrap(),
        }
    }
}

struct SteamManifest {
    app_id: u32,
    name: String,
    install_path: Option<PathBuf>,
}

fn parse_steam_manifest(
    path: &Path,
    patterns: &SteamPatterns,
) -> Result<SteamManifest, EntryIssue> {
    let app_id = path
        .file_name()
        .and_then(|value| value.to_str())
        .and_then(|value| value.strip_prefix("appmanifest_"))
        .and_then(|value| value.strip_suffix(".acf"))
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|id| *id > 0)
        .ok_or(EntryIssue::InvalidId)?;
    let text = read_manifest(path)?;
    let mut declarations = patterns.appid.captures_iter(&text);
    let declared_id = declarations
        .next()
        .and_then(|capture| capture.get(1))
        .and_then(|value| value.as_str().parse::<u32>().ok())
        .ok_or(EntryIssue::InvalidId)?;
    if app_id != declared_id || declarations.next().is_some() {
        return Err(EntryIssue::InvalidId);
    }
    let name = patterns
        .name
        .captures(&text)
        .and_then(|value| value.get(1))
        .ok_or(EntryIssue::InvalidManifest)?
        .as_str();
    let mut install_declarations = patterns.install.captures_iter(&text);
    let install = install_declarations
        .next()
        .and_then(|captures| captures.get(1))
        .map(|value| value.as_str());
    if install_declarations.next().is_some() {
        return Err(EntryIssue::InvalidManifest);
    }
    let install_path = install
        .filter(|folder| {
            !folder.is_empty()
                && !folder.contains(['/', '\\', ':'])
                && *folder != "."
                && *folder != ".."
        })
        .map(|folder| {
            path.parent()
                .expect("manifest parent")
                .join("common")
                .join(folder)
        });
    Ok(SteamManifest {
        app_id,
        name: normalize_name(name),
        install_path,
    })
}

/// Session-only corroborating evidence from a selected scan. Never implements
/// serialization and deliberately redacts every path from Debug.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct SteamLaunchEvidence {
    app_id: u32,
    root: PathBuf,
    manifest: PathBuf,
    install: PathBuf,
    name: String,
}
impl std::fmt::Debug for SteamLaunchEvidence {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SteamLaunchEvidence")
            .field("app_id", &self.app_id)
            .finish_non_exhaustive()
    }
}
impl SteamLaunchEvidence {
    pub(crate) fn app_id(&self) -> u32 {
        self.app_id
    }

    /// Confirm the exact observation is still in an approved, local root, with
    /// the same manifest identity and corroborating nonlinked directory.
    pub(crate) fn validate(&self, approved_roots: &str) -> bool {
        let Ok(roots) = parse_roots(approved_roots) else {
            return false;
        };
        if !roots
            .iter()
            .any(|root| matches!(root.kind, RootKind::Steam) && root.path == self.root)
            || self.manifest.parent() != Some(self.root.as_path())
            || !approved_directory(&self.root)
            || !approved_directory(&self.install)
        {
            return false;
        }
        parse_steam_manifest(&self.manifest, &SteamPatterns::default()).is_ok_and(|manifest| {
            manifest.app_id == self.app_id
                && manifest.name == self.name
                && manifest.install_path.as_deref() == Some(self.install.as_path())
        })
    }
}

fn steam_candidate(
    path: &Path,
    patterns: &SteamPatterns,
    launch_evidence: &mut Vec<SteamLaunchEvidence>,
) -> Result<ScanCandidate, EntryIssue> {
    let manifest = parse_steam_manifest(path, patterns)?;
    let install = manifest
        .install_path
        .filter(|path| approved_directory(path));
    let candidate = display_candidate(
        format!("steam:{}", manifest.app_id),
        &manifest.name,
        LauncherId::Steam,
        if install.is_some() {
            ScanEvidenceKind::Manifest
        } else {
            ScanEvidenceKind::ManifestMissingInstall
        },
    )?;
    if let Some(install) = install {
        let evidence = SteamLaunchEvidence {
            app_id: manifest.app_id,
            root: path.parent().expect("manifest parent").to_path_buf(),
            manifest: path.to_path_buf(),
            install,
            name: manifest.name,
        };
        if !launch_evidence.contains(&evidence) {
            launch_evidence.push(evidence);
        }
    }
    Ok(candidate)
}

#[cfg(test)]
pub(crate) fn reviewed_steam_fixture(roots: &str) -> Vec<SteamLaunchEvidence> {
    run_scan(
        &parse_roots(roots).expect("synthetic roots"),
        &Progress::default(),
    )
    .launch_evidence
}

fn epic_candidate(path: &Path) -> Result<ScanCandidate, EntryIssue> {
    let json: Value =
        serde_json::from_str(&read_manifest(path)?).map_err(|_| EntryIssue::InvalidManifest)?;
    let id = json
        .get("AppName")
        .and_then(Value::as_str)
        .ok_or(EntryIssue::InvalidId)?;
    if id.is_empty()
        || id.len() > 256
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err(EntryIssue::InvalidId);
    }
    let name = json
        .get("DisplayName")
        .and_then(Value::as_str)
        .ok_or(EntryIssue::InvalidTitle)?;
    // Do not traverse another root declared inside a launcher file without
    // explicit user approval.
    display_candidate(
        format!("epic:{id}"),
        name,
        LauncherId::Epic,
        ScanEvidenceKind::ManifestMissingInstall,
    )
}

fn local_candidate_id(path: &Path) -> String {
    // A fixed local-only fingerprint preserves identity across scans without
    // serializing the machine path. Never export these IDs in portable backups.
    let hash = path
        .as_os_str()
        .to_string_lossy()
        .as_bytes()
        .iter()
        .fold(0xcbf29ce484222325_u64, |hash, byte| {
            (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
        });
    format!("scan:{hash:016x}")
}

fn insert_candidate(candidates: &mut BTreeMap<String, ScanCandidate>, candidate: ScanCandidate) {
    let key = candidate
        .stable_id
        .clone()
        .expect("scanner always provides an identity");
    let item = candidates.entry(key).or_insert_with(|| candidate.clone());
    for evidence in candidate.evidence {
        if !item.evidence.contains(&evidence) {
            item.evidence.push(evidence);
        }
    }
}

fn run_scan(roots: &[ScanRoot], progress: &Progress) -> ScanReport {
    let mut report = ScanReport::default();
    let mut candidates = BTreeMap::new();
    let steam_patterns = SteamPatterns::default();
    for (index, root) in roots.iter().enumerate() {
        let mut summary = RootSummary {
            number: index + 1,
            kind: root.kind,
            outcome: RootOutcome::Checked,
            visited: 0,
            observations: 0,
            issues: BTreeMap::new(),
        };
        if progress.canceled.load(Ordering::Relaxed) {
            summary.outcome = RootOutcome::Canceled;
        } else if progress.visited.load(Ordering::Relaxed) >= MAX_ENTRIES {
            summary.outcome = RootOutcome::LimitReached;
        } else if let Err(issue) = directory_issue(&root.path) {
            summary.outcome = issue;
            report.skipped_roots += 1;
            progress.roots_finished.fetch_add(1, Ordering::Relaxed);
        } else {
            match fs::read_dir(&root.path) {
                Err(error) => {
                    summary.outcome = root_io_issue(error);
                    report.skipped_roots += 1;
                }
                Ok(entries) => {
                    for entry in entries {
                        if !progress.visit() {
                            break;
                        }
                        summary.visited += 1;
                        let candidate = (|| -> Option<Result<ScanCandidate, EntryIssue>> {
                            let entry = match entry {
                                Ok(entry) => entry,
                                Err(_) => return Some(Err(EntryIssue::Io)),
                            };
                            let path = entry.path();
                            let metadata = match fs::symlink_metadata(&path) {
                                Ok(value) => value,
                                Err(_) => return Some(Err(EntryIssue::Io)),
                            };
                            if linked(&metadata) {
                                return Some(Err(EntryIssue::Linked));
                            }
                            Some(match root.kind {
                                RootKind::Steam
                                    if metadata.is_file()
                                        && path.extension().is_some_and(|ext| ext == "acf") =>
                                {
                                    steam_candidate(
                                        &path,
                                        &steam_patterns,
                                        &mut report.launch_evidence,
                                    )
                                }
                                RootKind::Epic
                                    if metadata.is_file()
                                        && path.extension().is_some_and(|ext| {
                                            ext == "item" || ext == "manifest"
                                        }) =>
                                {
                                    epic_candidate(&path)
                                }
                                RootKind::Folders(launcher) if metadata.is_dir() => path
                                    .file_name()
                                    .and_then(|name| name.to_str())
                                    .ok_or(EntryIssue::InvalidTitle)
                                    .and_then(|name| {
                                        display_candidate(
                                            local_candidate_id(&path),
                                            name,
                                            launcher,
                                            ScanEvidenceKind::DirectoryName,
                                        )
                                    }),
                                #[cfg(feature = "deep-shortcut-scan")]
                                RootKind::Shortcuts
                                    if metadata.is_file()
                                        && path
                                            .extension()
                                            .is_some_and(|ext| ext == "lnk" || ext == "url") =>
                                {
                                    path.file_stem()
                                        .and_then(|name| name.to_str())
                                        .ok_or(EntryIssue::InvalidTitle)
                                        .and_then(|name| {
                                            display_candidate(
                                                local_candidate_id(&path),
                                                name,
                                                LauncherId::Generic,
                                                ScanEvidenceKind::ShortcutName,
                                            )
                                        })
                                }
                                _ => return None,
                            })
                        })();
                        match candidate {
                            Some(Ok(candidate)) => {
                                summary.observations += 1;
                                insert_candidate(&mut candidates, candidate);
                            }
                            Some(Err(issue)) => {
                                *summary.issues.entry(issue).or_default() += 1;
                                report.skipped_entries += 1;
                            }
                            None => {}
                        }
                    }
                    if progress.canceled.load(Ordering::Relaxed) {
                        summary.outcome = RootOutcome::Canceled;
                    } else if progress.visited.load(Ordering::Relaxed) >= MAX_ENTRIES {
                        summary.outcome = RootOutcome::LimitReached;
                    }
                }
            }
            progress.roots_finished.fetch_add(1, Ordering::Relaxed);
        }
        report.roots.push(summary);
    }
    report.limited = progress.visited.load(Ordering::Relaxed) >= MAX_ENTRIES;
    report.candidates = candidates.into_values().collect();
    report
}

fn start_scan(mut state: ScanState) {
    if (state.active)().is_some() {
        return;
    }
    let roots = match parse_roots(&(state.roots)()) {
        Ok(roots) => roots,
        Err(error) => {
            state.message.set(ScanMessage::InvalidRoot(error));
            return;
        }
    };
    let progress = Arc::new(Progress::default());
    state.active.set(Some(progress.clone()));
    state.report.set(None);
    state.checked.set(BTreeSet::new());
    state.page.set(0);
    let (sender, receiver) = mpsc::sync_channel(1);
    let worker_progress = progress.clone();
    if thread::Builder::new()
        .name("local-scan".into())
        .spawn(move || {
            let result = run_scan(&roots, &worker_progress);
            let _ = sender.send(result);
        })
        .is_err()
    {
        state.active.set(None);
        state.message.set(ScanMessage::WorkerFailed);
        return;
    }
    spawn(async move {
        loop {
            match receiver.try_recv() {
                Ok(report) => {
                    state.active.set(None);
                    if progress.canceled.load(Ordering::Relaxed) {
                        state.message.set(ScanMessage::Canceled);
                    } else {
                        state.checked.set(
                            report
                                .candidates
                                .iter()
                                .filter(|candidate| {
                                    candidate
                                        .evidence
                                        .iter()
                                        .any(|evidence| evidence.kind == ScanEvidenceKind::Manifest)
                                })
                                .filter_map(|candidate| candidate.stable_id.clone())
                                .collect(),
                        );
                        state.report.set(Some(report));
                        state.message.set(ScanMessage::Reviewing);
                    }
                    break;
                }
                Err(mpsc::TryRecvError::Empty) => {
                    state
                        .message
                        .set(if progress.canceled.load(Ordering::Relaxed) {
                            ScanMessage::CancelRequested
                        } else {
                            ScanMessage::Progress {
                                roots: progress.roots_finished.load(Ordering::Relaxed),
                                entries: progress.visited.load(Ordering::Relaxed),
                            }
                        });
                    tokio::time::sleep(Duration::from_millis(80)).await;
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    state.active.set(None);
                    state.message.set(ScanMessage::Interrupted);
                    break;
                }
            }
        }
    });
}

pub(crate) fn render_scan_controls(
    lang: UiLang,
    mut state: ScanState,
    mut scanned_games: Signal<Vec<ScanCandidate>>,
) -> Element {
    let active = (state.active)();
    let scanning = active.is_some();
    let report = (state.report)();
    let roots_text = (state.roots)();
    let message = (state.message)().label(lang);
    let page_count = report.as_ref().map_or(1, |report| {
        report.candidates.len().div_ceil(REVIEW_PAGE_SIZE).max(1)
    });
    let page = (state.page)().min(page_count - 1);
    let selected_count = (state.checked)().len();
    rsx! {
        section { class: "panel",
            h2 { {tr(lang, "Local scan", "Escaneo local")} }
            p { {tr(lang, "Choose specific folders. Enter steam|path to a steamapps folder, epic|path to manifest folder, or folder|path to a game library. Launcher-specific folder prefixes are gog, ubisoft, xbox, and epic-folder. Add other Steam library folders explicitly.", "Elige carpetas específicas. Usa steam|ruta para steamapps, epic|ruta para manifiestos o folder|ruta para una biblioteca. Prefijos específicos: gog, ubisoft, xbox, epic-folder. Añade otras bibliotecas de Steam explícitamente.")} }
            textarea {
                rows: "5",
                "aria-label": tr(lang, "Approved scan roots", "Carpetas aprobadas"),
                value: "{roots_text}",
                disabled: scanning,
                oninput: move |event| state.roots.set(event.value()),
            }
            div { class: "button-row",
                button {
                    class: "ghost",
                    disabled: scanning,
                    onclick: move |_| state.roots.set(suggested_roots()),
                    {tr(lang, "Suggest launcher folders", "Sugerir carpetas de plataformas")}
                }
                button {
                    disabled: scanning,
                    onclick: move |_| start_scan(state),
                    {tr(lang, "Scan approved folders", "Escanear carpetas aprobadas")}
                }
                if let Some(progress) = active {
                    button {
                        class: "ghost",
                        disabled: matches!((state.message)(), ScanMessage::CancelRequested),
                        onclick: move |_| {
                            progress.canceled.store(true, Ordering::Relaxed);
                            state.message.set(ScanMessage::CancelRequested);
                        },
                        {tr(lang, "Cancel scan", "Cancelar escaneo")}
                    }
                }
            }
            p { role: "status", "{message}" }
            if let Some(report) = report {
                p { {format!("{} · {} · {}",crate::localization::count_label(lang,report.candidates.len(),"candidate","candidates","candidato","candidatos"),crate::localization::count_label(lang,report.skipped_roots,"unavailable folder","unavailable folders","carpeta inaccesible","carpetas inaccesibles"),crate::localization::count_label(lang,report.skipped_entries,"skipped entry","skipped entries","entrada omitida","entradas omitidas"))} }
                if report.limited {
                    p { {match lang{UiLang::En=>format!("Scan reached the {}-entry limit. Narrow the roots to review more results.",crate::localization::count(lang,MAX_ENTRIES)),UiLang::Es=>format!("Se alcanzó el límite de {} entradas. Reduce las carpetas para revisar más resultados.",crate::localization::count(lang,MAX_ENTRIES))}} }
                }
                details {class:"pool-preview",
                    summary {{tr(lang,"Scan diagnostics by approved root","Diagnóstico por carpeta aprobada")}}
                    for root in &report.roots{
                        article {class:"metadata-observation",
                            strong {{format!("{} {} · {}",tr(lang,"Root","Carpeta"),root.number,root.kind.label(lang))}}
                            p {{format!("{} · {} · {}",root.outcome.label(lang),crate::localization::count_label(lang,root.visited,"entry visited","entries visited","entrada visitada","entradas visitadas"),crate::localization::count_label(lang,root.observations,"candidate observation","candidate observations","observación de candidato","observaciones de candidatos"))}}
                            for (issue,count) in &root.issues{small {{format!("{}: {}",issue.label(lang),crate::localization::count(lang,*count))}}}
                        }
                    }
                }
                p { {tr(lang, "Review each candidate. A missing or unchecked installation requires confirmation; launcher and ownership verification are unavailable.", "Revisa cada candidato. Una instalación ausente o sin comprobar requiere confirmación; la propiedad no se verifica.")} }
                div { class: "scan-review",
                    for candidate in report.candidates.iter().skip(page * REVIEW_PAGE_SIZE).take(REVIEW_PAGE_SIZE).cloned() {
                        {
                            let id = candidate.stable_id.unwrap_or_default();
                            let checked = (state.checked)().contains(&id);
                            rsx! {
                                label { key: "{id}",
                                    input {
                                        r#type: "checkbox",
                                        checked,
                                        onchange: move |event| {
                                            let mut checked = (state.checked)();
                                            if event.checked() { checked.insert(id.clone()); } else { checked.remove(&id); }
                                            state.checked.set(checked);
                                        }
                                    }
                                    "{candidate.name} · "
                                    {if candidate.evidence.iter().any(|evidence| evidence.kind == ScanEvidenceKind::Manifest) {
                                        tr(lang, "Manifest + directory", "Manifiesto + carpeta")
                                    } else if candidate.evidence.iter().any(|evidence| evidence.kind == ScanEvidenceKind::ManifestMissingInstall) {
                                        tr(lang, "Manifest; install unverified", "Manifiesto; instalación sin comprobar")
                                    } else {
                                        tr(lang, "Weak candidate", "Candidato sin confirmar")
                                    }}
                                }
                            }
                        }
                    }
                }
                if page_count>1 {
                    div {class:"button-row",
                        button {class:"ghost",disabled:page==0,onclick:move |_|state.page.set(page.saturating_sub(1)),{tr(lang,"Previous review page","Página anterior de revisión")}}
                        span { {format!("{} {} / {}",tr(lang,"Page","Página"),page+1,page_count)} }
                        button {class:"ghost",disabled:page+1>=page_count,onclick:move |_|state.page.set(page+1),{tr(lang,"Next review page","Página siguiente de revisión")}}
                    }
                }
                p {class:"muted", {format!("{}. {}",crate::localization::count_label(lang,selected_count,"selected across all pages","selected across all pages","seleccionado en todas las páginas","seleccionados en todas las páginas"),tr(lang,"Manifest and directory matches are preselected; weak candidates need your confirmation.","Los manifiestos con carpetas están preseleccionados; los candidatos débiles requieren confirmación."))} }
                button {
                    onclick: move |_| {
                        let checked = (state.checked)();
                        let selected: Vec<_> = report.candidates.iter().filter(|candidate| candidate.stable_id.as_ref().is_some_and(|id| checked.contains(id))).cloned().collect();
                        let reviewed=report.selected_launch_evidence(&checked);
                        state.launch_evidence.set(reviewed);
                        scanned_games.set(selected);
                        state.report.set(None);
                        state.message.set(ScanMessage::Applied);
                    },
                    {tr(lang, "Apply selected candidates", "Aplicar candidatos seleccionados")}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn linked_scan_ancestor_is_never_traversed() {
        let temp = tempfile::tempdir().unwrap();
        let parent = fs::canonicalize(temp.path()).unwrap();
        fs::create_dir_all(parent.join("real/games")).unwrap();
        std::os::unix::fs::symlink(parent.join("real"), parent.join("alias")).unwrap();
        assert!(approved_directory(&parent.join("real/games")));
        assert!(!approved_directory(&parent.join("alias/games")));
    }

    #[test]
    fn approved_roots_keep_manifest_ids_distinct_and_weak_candidates_separate() {
        let fixture = tempfile::tempdir().unwrap();
        // macOS may put TMPDIR under /var, an alias to /private/var.
        // Exercise a real physical root without relaxing scanner link rejection.
        let physical = fs::canonicalize(fixture.path()).unwrap();
        let steam = physical.join("steamapps");
        let folder = physical.join("Games");
        fs::create_dir_all(steam.join("common").join("Echo")).unwrap();
        fs::create_dir_all(folder.join("Same Title")).unwrap();
        fs::write(
            steam.join("appmanifest_101.acf"),
            r#""AppState" { "appid" "101" "name" "Same Title" "installdir" "Echo" }"#,
        )
        .unwrap();
        fs::write(
            steam.join("appmanifest_102.acf"),
            r#""AppState" { "appid" "102" "name" "Same Title" "installdir" "Missing" }"#,
        )
        .unwrap();
        fs::write(
            steam.join("appmanifest_103.acf"),
            r#""AppState" { "appid" "911" "name" "Bad ID" }"#,
        )
        .unwrap();
        let input = format!(
            "steam|{}\nfolder|{}\nfolder|{}",
            steam.display(),
            folder.display(),
            physical.join("removed").display()
        );
        let roots = parse_roots(&input).unwrap();
        let report = run_scan(&roots, &Progress::default());
        assert_eq!(report.candidates.len(), 3);
        assert_eq!(report.skipped_roots, 1);
        assert_eq!(report.skipped_entries, 1);
        for (id, kind) in [
            ("steam:101", ScanEvidenceKind::Manifest),
            ("steam:102", ScanEvidenceKind::ManifestMissingInstall),
        ] {
            assert!(report
                .candidates
                .iter()
                .any(|candidate| candidate.stable_id.as_deref() == Some(id)
                    && candidate.evidence[0].kind == kind));
        }
        assert_eq!(report.launch_evidence.len(), 1);
        assert_eq!(report.launch_evidence[0].app_id(), 101);
        assert!(report.launch_evidence[0].validate(&input));
        assert!(report
            .selected_launch_evidence(&BTreeSet::from(["steam:102".into()]))
            .is_empty());
        assert_eq!(
            report
                .selected_launch_evidence(&BTreeSet::from(["steam:101".into()]))
                .len(),
            1
        );
        assert!(!format!("{report:?}").contains(&fixture.path().to_string_lossy().to_string()));
        assert!(!format!("{report:?}").contains(&physical.display().to_string()));
    }

    #[test]
    fn reports_path_free_root_outcomes_and_manifest_failure_reasons() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(fixture.path()).unwrap();
        let steam = root.join("Steam");
        fs::create_dir_all(steam.join("common/Valid")).unwrap();
        fs::write(
            steam.join("appmanifest_901.acf"),
            r#""appid" "901" "name" "Valid Game" "installdir" "Valid""#,
        )
        .unwrap();
        fs::write(
            steam.join("appmanifest_902.acf"),
            r#""appid" "903" "name" "Mismatched""#,
        )
        .unwrap();
        fs::write(
            steam.join("appmanifest_904.acf"),
            r#""appid" "904" "appid" "990" "name" "Ambiguous""#,
        )
        .unwrap();
        fs::write(steam.join("appmanifest_905.acf"), [0xff, 0xfe]).unwrap();
        let oversized = fs::File::create(steam.join("appmanifest_906.acf")).unwrap();
        oversized.set_len(MAX_MANIFEST_BYTES + 1).unwrap();
        fs::write(steam.join("appmanifest_907.acf"), r#""appid" "907""#).unwrap();
        let regular = root.join("not-directory");
        fs::write(&regular, b"not a directory").unwrap();
        let roots = parse_roots(&format!(
            "steam|{}\nfolder|{}\nfolder|{}",
            steam.display(),
            root.join("missing").display(),
            regular.display()
        ))
        .unwrap();
        let report = run_scan(&roots, &Progress::default());
        assert_eq!(report.candidates.len(), 1);
        assert_eq!(report.skipped_roots, 2);
        assert_eq!(report.skipped_entries, 5);
        assert_eq!(report.roots[0].number, 1);
        assert_eq!(report.roots[0].outcome, RootOutcome::Checked);
        assert_eq!(report.roots[0].observations, 1);
        assert_eq!(report.roots[0].issues[&EntryIssue::InvalidId], 2);
        assert_eq!(report.roots[0].issues[&EntryIssue::Oversized], 1);
        assert_eq!(report.roots[0].issues[&EntryIssue::InvalidUtf8], 1);
        assert_eq!(report.roots[0].issues[&EntryIssue::InvalidManifest], 1);
        assert_eq!(report.roots[1].outcome, RootOutcome::Missing);
        assert_eq!(report.roots[2].outcome, RootOutcome::NotDirectory);
        assert!(!format!("{report:?}").contains(&root.display().to_string()));
    }

    #[cfg(windows)]
    #[test]
    fn network_and_device_root_syntax_is_rejected_before_traversal() {
        for value in [
            r"folder|\\server\share\games",
            r"folder|\\?\UNC\server\share\games",
            r"folder|\\.\PhysicalDrive0",
        ] {
            assert!(parse_roots(value).is_err(), "{value}");
        }
    }

    #[test]
    fn canceled_or_exhausted_worker_never_enumerates_unbounded_entries() {
        let fixture = tempfile::tempdir().unwrap();
        fs::create_dir(fixture.path().join("Candidate")).unwrap();
        let roots = parse_roots(&format!("folder|{}", fixture.path().display())).unwrap();
        let progress = Progress::default();
        progress.canceled.store(true, Ordering::Relaxed);
        let canceled = run_scan(&roots, &progress);
        assert!(canceled.candidates.is_empty());
        assert_eq!(canceled.roots[0].outcome, RootOutcome::Canceled);
        progress.canceled.store(false, Ordering::Relaxed);
        progress.visited.store(MAX_ENTRIES, Ordering::Relaxed);
        let limited = run_scan(&roots, &progress);
        assert!(limited.limited);
        assert_eq!(limited.roots[0].outcome, RootOutcome::LimitReached);
        assert_eq!(progress.visited.load(Ordering::Relaxed), MAX_ENTRIES);
    }

    #[test]
    fn roots_require_explicit_absolute_folder_and_supported_kind() {
        assert!(parse_roots("folder|relative").is_err());
        assert!(parse_roots("unknown|relative").is_err());
        assert!(parse_roots("").is_err());
    }
}
