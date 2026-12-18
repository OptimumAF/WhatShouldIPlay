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

#[derive(Clone, Debug, Default)]
struct ScanReport {
    candidates: Vec<ScanCandidate>,
    skipped_roots: usize,
    skipped_entries: usize,
    limited: bool,
}

#[derive(Clone, Copy, Default)]
enum ScanMessage {
    #[default]
    Idle,
    InvalidRoot(&'static str),
    WorkerFailed,
    Canceled,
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
                _ => tr(lang,"Invalid scan roots.","Carpetas inválidas.").into(),
            },
            Self::WorkerFailed => tr(lang,"Unable to start scan worker.","No se pudo iniciar el escaneo.").into(),
            Self::Canceled => tr(lang,"Scan canceled. The existing library is unchanged.","Escaneo cancelado. La biblioteca existente no cambió.").into(),
            Self::Reviewing => tr(lang,"Review the results before applying.","Revisa los resultados antes de aplicarlos.").into(),
            Self::Progress { roots,entries } => format!("{} {} · {} {}",roots,tr(lang,"roots checked","carpetas comprobadas"),entries,tr(lang,"entries visited","entradas visitadas")),
            Self::Interrupted => tr(lang,"Scan interrupted. The existing library is unchanged.","Escaneo interrumpido. La biblioteca existente no cambió.").into(),
            Self::Applied => tr(lang,"Reviewed candidates applied.","Candidatos revisados aplicados.").into(),
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct ScanState {
    pub(crate) roots: Signal<String>,
    active: Signal<Option<Arc<Progress>>>,
    report: Signal<Option<ScanReport>>,
    checked: Signal<BTreeSet<String>>,
    page: Signal<usize>,
    message: Signal<ScanMessage>,
}

pub(crate) fn use_scan_state(initial_roots: String) -> ScanState {
    ScanState {
        roots: use_signal(|| initial_roots),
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

fn approved_directory(path: &Path) -> bool {
    path.ancestors().all(|component| {
        fs::symlink_metadata(component)
            .is_ok_and(|metadata| metadata.is_dir() && !linked(&metadata))
    })
}

fn read_manifest(path: &Path) -> io::Result<String> {
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "manifest exceeds scan size limit",
        ));
    }
    String::from_utf8(bytes).map_err(io::Error::other)
}

fn display_candidate(
    stable_id: String,
    name: &str,
    launcher: LauncherId,
    kind: ScanEvidenceKind,
) -> Option<ScanCandidate> {
    let name = normalize_name(name);
    if name.is_empty() || name.chars().count() > 512 {
        return None;
    }
    Some(ScanCandidate {
        name,
        stable_id: Some(stable_id),
        evidence: vec![ScanEvidence { launcher, kind }],
    })
}

fn install_kind(path: Option<&Path>) -> ScanEvidenceKind {
    if path.is_some_and(approved_directory) {
        ScanEvidenceKind::Manifest
    } else {
        ScanEvidenceKind::ManifestMissingInstall
    }
}

fn steam_candidate(
    path: &Path,
    appid_regex: &Regex,
    name_regex: &Regex,
    install_regex: &Regex,
) -> Option<ScanCandidate> {
    let app_id = path
        .file_name()?
        .to_str()?
        .strip_prefix("appmanifest_")?
        .strip_suffix(".acf")?
        .parse::<u64>()
        .ok()?;
    let text = read_manifest(path).ok()?;
    let declared_id = appid_regex
        .captures(&text)?
        .get(1)?
        .as_str()
        .parse::<u64>()
        .ok()?;
    if app_id == 0 || app_id != declared_id {
        return None;
    }
    let name = name_regex.captures(&text)?.get(1)?.as_str();
    let install = install_regex
        .captures(&text)
        .and_then(|captures| captures.get(1))
        .map(|value| value.as_str());
    let install_path = install
        .filter(|folder| {
            !folder.is_empty()
                && !folder.contains(['/', '\\', ':'])
                && *folder != "."
                && *folder != ".."
        })
        .map(|folder| path.parent().unwrap().join("common").join(folder));
    display_candidate(
        format!("steam:{app_id}"),
        name,
        LauncherId::Steam,
        install_kind(install_path.as_deref()),
    )
}

fn epic_candidate(path: &Path) -> Option<ScanCandidate> {
    let json: Value = serde_json::from_str(&read_manifest(path).ok()?).ok()?;
    let id = json.get("AppName")?.as_str()?;
    if id.is_empty()
        || id.len() > 256
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return None;
    }
    let name = json.get("DisplayName")?.as_str()?;
    // The manifest path remains unverified here. Do not traverse another root
    // declared inside a launcher file without explicit user approval.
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
    let appid = Regex::new(r#""appid"\s+"([0-9]+)""#).unwrap();
    let name = Regex::new(r#""name"\s+"([^"]+)""#).unwrap();
    let install = Regex::new(r#""installdir"\s+"([^"]+)""#).unwrap();
    for root in roots {
        if progress.canceled.load(Ordering::Relaxed)
            || progress.visited.load(Ordering::Relaxed) >= MAX_ENTRIES
        {
            break;
        }
        if !approved_directory(&root.path) {
            report.skipped_roots += 1;
        } else if let Ok(entries) = fs::read_dir(&root.path) {
            for entry in entries {
                if !progress.visit() {
                    break;
                }
                let Ok(entry) = entry else {
                    report.skipped_entries += 1;
                    continue;
                };
                let path = entry.path();
                let Ok(metadata) = fs::symlink_metadata(&path) else {
                    report.skipped_entries += 1;
                    continue;
                };
                if linked(&metadata) {
                    report.skipped_entries += 1;
                    continue;
                }
                let candidate = match root.kind {
                    RootKind::Steam
                        if metadata.is_file()
                            && path.extension().is_some_and(|ext| ext == "acf") =>
                    {
                        steam_candidate(&path, &appid, &name, &install)
                    }
                    RootKind::Epic
                        if metadata.is_file()
                            && path
                                .extension()
                                .is_some_and(|ext| ext == "item" || ext == "manifest") =>
                    {
                        epic_candidate(&path)
                    }
                    RootKind::Folders(launcher) if metadata.is_dir() => path
                        .file_name()
                        .and_then(|name| name.to_str())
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
                            .and_then(|name| {
                                display_candidate(
                                    local_candidate_id(&path),
                                    name,
                                    LauncherId::Generic,
                                    ScanEvidenceKind::ShortcutName,
                                )
                            })
                    }
                    _ => continue,
                };
                if let Some(candidate) = candidate {
                    insert_candidate(&mut candidates, candidate);
                } else {
                    report.skipped_entries += 1;
                }
            }
        } else {
            report.skipped_roots += 1;
        }
        progress.roots_finished.fetch_add(1, Ordering::Relaxed);
    }
    report.limited = progress.visited.load(Ordering::Relaxed) >= MAX_ENTRIES;
    report.candidates = candidates.into_values().collect();
    report
        .candidates
        .sort_by(|left, right| left.name.cmp(&right.name));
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
                    state.message.set(ScanMessage::Progress {
                        roots: progress.roots_finished.load(Ordering::Relaxed),
                        entries: progress.visited.load(Ordering::Relaxed),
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
                        onclick: move |_| progress.canceled.store(true, Ordering::Relaxed),
                        {tr(lang, "Cancel scan", "Cancelar escaneo")}
                    }
                }
            }
            p { role: "status", "{message}" }
            if let Some(report) = report {
                p { "{report.candidates.len()} " {tr(lang, "candidates", "candidatos")} " · {report.skipped_roots} " {tr(lang, "unavailable folders", "carpetas inaccesibles")} " · {report.skipped_entries} " {tr(lang, "skipped entries", "entradas omitidas")} }
                if report.limited {
                    p { {tr(lang, "Scan reached the 4096-entry limit. Narrow the roots to review more results.", "Se alcanzó el límite de 4096 entradas. Reduce las carpetas para revisar más resultados.")} }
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
                p {class:"muted", {format!("{} {}. {}", selected_count,tr(lang,"selected across all pages","seleccionados en todas las páginas"),tr(lang,"Manifest and directory matches are preselected; weak candidates need your confirmation.","Los manifiestos con carpetas están preseleccionados; los candidatos débiles requieren confirmación."))} }
                button {
                    onclick: move |_| {
                        let checked = (state.checked)();
                        let selected: Vec<_> = report.candidates.iter().filter(|candidate| candidate.stable_id.as_ref().is_some_and(|id| checked.contains(id))).cloned().collect();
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
        assert!(!format!("{report:?}").contains(&fixture.path().to_string_lossy().to_string()));
    }

    #[test]
    fn canceled_or_exhausted_worker_never_enumerates_unbounded_entries() {
        let fixture = tempfile::tempdir().unwrap();
        fs::create_dir(fixture.path().join("Candidate")).unwrap();
        let roots = parse_roots(&format!("folder|{}", fixture.path().display())).unwrap();
        let progress = Progress::default();
        progress.canceled.store(true, Ordering::Relaxed);
        assert!(run_scan(&roots, &progress).candidates.is_empty());
        progress.canceled.store(false, Ordering::Relaxed);
        progress.visited.store(MAX_ENTRIES, Ordering::Relaxed);
        assert!(run_scan(&roots, &progress).limited);
        assert_eq!(progress.visited.load(Ordering::Relaxed), MAX_ENTRIES);
    }

    #[test]
    fn roots_require_explicit_absolute_folder_and_supported_kind() {
        assert!(parse_roots("folder|relative").is_err());
        assert!(parse_roots("unknown|relative").is_err());
        assert!(parse_roots("").is_err());
    }
}
