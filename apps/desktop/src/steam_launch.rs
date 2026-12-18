use crate::{
    scan::{ScanState, SteamLaunchEvidence},
    tr, SpinHistoryItem, UiLang,
};
use dioxus::prelude::*;
use std::{sync::mpsc, thread, time::Duration};

#[derive(Clone, Debug, PartialEq, Eq)]
struct ReceiptKey {
    app_id: u32,
    spun_at: Option<String>,
}

fn receipt_key(item: &SpinHistoryItem) -> Option<ReceiptKey> {
    let id = item.id.as_deref()?;
    let app_id = id.strip_prefix("steam:")?.parse::<u32>().ok()?;
    if app_id == 0 || id != format!("steam:{app_id}") {
        return None;
    }
    Some(ReceiptKey {
        app_id,
        spun_at: item.spun_at.clone(),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LaunchOutcome {
    EvidenceChanged,
    WorkerFailed,
    HandlerUnavailable,
    DispatchFailed,
    Canceled,
    Sent,
}

impl LaunchOutcome {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::EvidenceChanged => tr(lang, "The reviewed Steam manifest, directory, or approved roots changed. Scan again or open the game page.", "Cambió el manifiesto, carpeta o raíz aprobada de Steam. Escanea de nuevo o abre la página del juego."),
            Self::WorkerFailed => tr(lang, "Could not verify the local launch evidence. Open the game page.", "No se pudo verificar la evidencia local. Abre la página del juego."),
            Self::HandlerUnavailable => tr(lang, "Windows did not report a verifiable local Steam protocol handler. Open the game page.", "Windows no indicó un controlador de protocolo Steam local verificable. Abre la página del juego."),
            Self::DispatchFailed => tr(lang, "Windows did not accept the Steam launch request. Open the game page.", "Windows no aceptó la solicitud de inicio de Steam. Abre la página del juego."),
            Self::Canceled => tr(lang, "Launch canceled.", "Inicio cancelado."),
            Self::Sent => tr(lang, "The launch request was accepted by Windows. Check Steam and record play status when ready.", "Windows aceptó la solicitud de inicio. Comprueba Steam y registra tu estado cuando quieras."),
        }
    }
}

#[derive(Clone, Debug)]
struct ActiveCheck {
    receipt: ReceiptKey,
    canceled: bool,
}

#[derive(Clone, Default)]
pub(crate) struct LaunchSession {
    pending: Option<ReceiptKey>,
    checking: Option<ActiveCheck>,
    sent: Option<ReceiptKey>,
    feedback: Option<(ReceiptKey, LaunchOutcome)>,
}

impl LaunchSession {
    pub(crate) fn has_request(&self) -> bool {
        self.pending.is_some() || self.checking.is_some()
    }

    fn review(&mut self, receipt: ReceiptKey) {
        if self.checking.is_none() && self.sent.as_ref() != Some(&receipt) {
            self.pending = Some(receipt);
            self.feedback = None;
        }
    }

    fn begin(&mut self, receipt: &ReceiptKey, current: Option<&ReceiptKey>) -> bool {
        if self.checking.is_some()
            || self.pending.as_ref() != Some(receipt)
            || current != Some(receipt)
        {
            return false;
        }
        self.pending = None;
        self.checking = Some(ActiveCheck {
            receipt: receipt.clone(),
            canceled: false,
        });
        true
    }

    pub(crate) fn cancel(&mut self) {
        self.pending = None;
        if let Some(check) = self.checking.as_mut() {
            check.canceled = true;
        }
    }

    fn finish(
        &mut self,
        receipt: &ReceiptKey,
        current: Option<&ReceiptKey>,
        verification: Result<(), LaunchOutcome>,
        dispatch: impl FnOnce(&str) -> Result<(), LaunchOutcome>,
    ) -> Option<LaunchOutcome> {
        if self.checking.as_ref().map(|value| &value.receipt) != Some(receipt) {
            return None;
        }
        let check = self.checking.take()?;
        let outcome = if check.canceled || current != Some(receipt) {
            LaunchOutcome::Canceled
        } else if let Err(error) = verification {
            error
        } else {
            let uri = format!("steam://rungameid/{}", receipt.app_id);
            match dispatch(&uri) {
                Ok(()) => {
                    self.sent = Some(receipt.clone());
                    LaunchOutcome::Sent
                }
                Err(error) => error,
            }
        };
        self.feedback = Some((receipt.clone(), outcome));
        Some(outcome)
    }
}

fn validate_evidence(
    receipt: &ReceiptKey,
    evidence: &[SteamLaunchEvidence],
    roots: &str,
) -> Result<(), LaunchOutcome> {
    if evidence
        .iter()
        .any(|item| item.app_id() == receipt.app_id && item.validate(roots))
    {
        Ok(())
    } else {
        Err(LaunchOutcome::EvidenceChanged)
    }
}

#[cfg(windows)]
fn valid_handler_path(path: &std::path::Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("steam.exe"))
        && crate::scan::local_regular_file(path)
}

#[cfg(windows)]
fn registered_steam_handler() -> bool {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf, ptr};
    use windows_sys::Win32::UI::Shell::{
        AssocQueryStringW, ASSOCF_IS_PROTOCOL, ASSOCF_NOTRUNCATE, ASSOCF_VERIFY,
        ASSOCSTR_EXECUTABLE,
    };
    let protocol: Vec<u16> = "steam".encode_utf16().chain(Some(0)).collect();
    let mut buffer = vec![0_u16; 32768];
    let mut length = buffer.len() as u32;
    // Ask Windows for the executable registered for this protocol. This
    // capability check does not parse or execute a command line.
    let result = unsafe {
        AssocQueryStringW(
            ASSOCF_IS_PROTOCOL | ASSOCF_NOTRUNCATE | ASSOCF_VERIFY,
            ASSOCSTR_EXECUTABLE,
            protocol.as_ptr(),
            ptr::null(),
            buffer.as_mut_ptr(),
            &mut length,
        )
    };
    if result != 0 {
        return false;
    }
    let Some(end) = buffer.iter().position(|value| *value == 0) else {
        return false;
    };
    let path = PathBuf::from(OsString::from_wide(&buffer[..end]));
    valid_handler_path(&path)
}

#[cfg(windows)]
fn windows_dispatch(uri: &str) -> Result<(), LaunchOutcome> {
    use windows_sys::Win32::UI::{
        Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW},
        WindowsAndMessaging::SW_SHOWNORMAL,
    };
    if !registered_steam_handler() {
        return Err(LaunchOutcome::HandlerUnavailable);
    }
    // Only a fixed protocol URI built from a verified u32 App ID enters this
    // API. No executable path, shell fragment, or imported command is passed.
    let uri: Vec<u16> = uri.encode_utf16().chain(Some(0)).collect();
    let verb: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
    let mut request = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC,
        lpVerb: verb.as_ptr(),
        lpFile: uri.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    if unsafe { ShellExecuteExW(&mut request) } != 0 {
        Ok(())
    } else {
        Err(LaunchOutcome::DispatchFailed)
    }
}

#[cfg(not(windows))]
fn windows_dispatch(_uri: &str) -> Result<(), LaunchOutcome> {
    Err(LaunchOutcome::HandlerUnavailable)
}

fn visible_receipt(
    history: Signal<Vec<SpinHistoryItem>>,
    active_task: Signal<String>,
    spinning: Signal<bool>,
    dismissed: Signal<bool>,
) -> Option<ReceiptKey> {
    if active_task() == "tonight" && !spinning() && !dismissed() {
        history().first().and_then(receipt_key)
    } else {
        None
    }
}

fn verify_and_launch(
    mut state: Signal<LaunchSession>,
    scan: ScanState,
    receipt: ReceiptKey,
    history: Signal<Vec<SpinHistoryItem>>,
    task: Signal<String>,
    spinning: Signal<bool>,
    dismissed: Signal<bool>,
) {
    let current = visible_receipt(history, task, spinning, dismissed);
    if !state.write().begin(&receipt, current.as_ref()) {
        return;
    }
    let roots = (scan.roots)();
    let evidence = (scan.launch_evidence)();
    let worker_roots = roots.clone();
    let worker_evidence = evidence.clone();
    let worker_receipt = receipt.clone();
    let (sender, receiver) = mpsc::sync_channel(1);
    if thread::Builder::new()
        .name("validated-steam-launch".into())
        .spawn(move || {
            let result = validate_evidence(&worker_receipt, &worker_evidence, &worker_roots);
            let _ = sender.send(result);
        })
        .is_err()
    {
        state.write().finish(
            &receipt,
            current.as_ref(),
            Err(LaunchOutcome::WorkerFailed),
            windows_dispatch,
        );
        return;
    }
    spawn(async move {
        let verification = loop {
            match receiver.try_recv() {
                Ok(result) => break result,
                Err(mpsc::TryRecvError::Empty) => {
                    tokio::time::sleep(Duration::from_millis(80)).await
                }
                Err(mpsc::TryRecvError::Disconnected) => break Err(LaunchOutcome::WorkerFailed),
            }
        };
        // A canceled or detached receipt, or changed approved roots and
        // evidence, cannot reach the operating-system dispatch.
        let current = visible_receipt(history, task, spinning, dismissed);
        let verification = if (scan.roots)() != roots || (scan.launch_evidence)() != evidence {
            Err(LaunchOutcome::EvidenceChanged)
        } else {
            verification
        };
        state
            .write()
            .finish(&receipt, current.as_ref(), verification, windows_dispatch);
    });
}

pub(crate) fn render_steam_launch(
    lang: UiLang,
    scan: ScanState,
    mut state: Signal<LaunchSession>,
    history: Signal<Vec<SpinHistoryItem>>,
    task: Signal<String>,
    spinning: Signal<bool>,
    dismissed: Signal<bool>,
) -> Element {
    let Some(receipt) = visible_receipt(history, task, spinning, dismissed) else {
        return rsx! {};
    };
    if !cfg!(windows) {
        return rsx! {
            p {class:"muted", {tr(lang,"Direct Steam launch is unavailable on this platform. Open the game page.","El inicio directo de Steam no está disponible en esta plataforma. Abre la página del juego.")}}
        };
    }
    let session = state();
    let has_evidence = (scan.launch_evidence)()
        .iter()
        .any(|value| value.app_id() == receipt.app_id);
    let sent = session.sent.as_ref() == Some(&receipt);
    let pending = session.pending.as_ref() == Some(&receipt);
    let checking = session.checking.as_ref();
    let feedback = session
        .feedback
        .as_ref()
        .filter(|(key, _)| key == &receipt)
        .map(|(_, value)| *value);
    let review_key = receipt.clone();
    let confirm_key = receipt.clone();
    rsx! {
        div {class:"identity-review",
            if !has_evidence{
                p {class:"muted", {tr(lang,"Direct Steam launch requires a currently reviewed Steam manifest and matching game directory. Scan this library or open the game page.","El inicio directo requiere un manifiesto de Steam revisado y la carpeta del juego correspondiente. Escanea la biblioteca o abre la página del juego.")}}
            }else if !pending && !sent{
                button {class:"ghost",disabled:checking.is_some(),onclick:move |_|state.write().review(review_key.clone()),{tr(lang,"Review Steam launch","Revisar inicio de Steam")}}
            }
            if pending {
                p {{format!("{} {}. {}",tr(lang,"Steam App ID","ID de aplicación de Steam"),receipt.app_id,tr(lang,"Confirm to recheck the approved manifest and directory and ask Windows to open Steam.","Confirma para verificar el manifiesto y la carpeta aprobados y solicitar a Windows que abra Steam."))}}
                div {class:"button-row",
                    button {class:"ghost",disabled:!has_evidence,onclick:move |_|verify_and_launch(state,scan,confirm_key.clone(),history,task,spinning,dismissed),{tr(lang,"Confirm and open Steam","Confirmar y abrir Steam")}}
                    button {class:"ghost","data-cancel-launch":"true",onclick:move |_|{state.write().cancel();document::eval("requestAnimationFrame(()=>document.querySelector('[data-close-result]')?.focus());");},{tr(lang,"Cancel launch","Cancelar inicio")}}
                }
            }
            if let Some(check)=checking {
                if check.receipt==receipt{
                    p {role:"status",{if check.canceled{tr(lang,"Cancellation requested. Waiting for the current filesystem check.","Cancelación solicitada. Esperando la comprobación del sistema de archivos.")}else{tr(lang,"Rechecking local launch evidence…","Verificando evidencia local de inicio…")}}}
                    button {class:"ghost","data-cancel-launch":"true",disabled:check.canceled,onclick:move |_|{state.write().cancel();document::eval("requestAnimationFrame(()=>document.querySelector('[data-close-result]')?.focus());");},{tr(lang,"Cancel launch","Cancelar inicio")}}
                }
            }
            if let Some(outcome)=feedback{
                p {role:"status","{outcome.label(lang)}"}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture() -> (
        tempfile::TempDir,
        String,
        std::path::PathBuf,
        Vec<SteamLaunchEvidence>,
    ) {
        let directory = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(directory.path())
            .unwrap()
            .join("steamapps");
        fs::create_dir_all(root.join("common/Fixture")).unwrap();
        let manifest = root.join("appmanifest_101.acf");
        fs::write(
            &manifest,
            r#""appid" "101" "name" "Synthetic fixture" "installdir" "Fixture""#,
        )
        .unwrap();
        let roots = format!("steam|{}", root.display());
        let evidence = crate::scan::reviewed_steam_fixture(&roots);
        assert_eq!(evidence.len(), 1);
        (directory, roots, manifest, evidence)
    }

    fn receipt(id: u32) -> ReceiptKey {
        ReceiptKey {
            app_id: id,
            spun_at: Some("2026-12-18T00:00:00Z".into()),
        }
    }

    #[test]
    fn confirm_dispatches_exactly_one_fixed_uri_and_repeated_input_is_ignored() {
        let (_directory, roots, _, evidence) = fixture();
        let receipt = receipt(101);
        let mut state = LaunchSession::default();
        let mut calls = Vec::new();
        assert!(!state.begin(&receipt, Some(&receipt)));
        state.review(receipt.clone());
        assert!(state.begin(&receipt, Some(&receipt)));
        assert!(!state.begin(&receipt, Some(&receipt)));
        assert_eq!(
            state.finish(
                &receipt,
                Some(&receipt),
                validate_evidence(&receipt, &evidence, &roots),
                |uri| {
                    calls.push(uri.to_owned());
                    Ok(())
                }
            ),
            Some(LaunchOutcome::Sent)
        );
        assert_eq!(
            state.finish(&receipt, Some(&receipt), Ok(()), |_| panic!(
                "repeat must not dispatch"
            )),
            None
        );
        state.review(receipt.clone());
        assert!(!state.begin(&receipt, Some(&receipt)));
        assert_eq!(calls, ["steam://rungameid/101"]);
    }

    #[test]
    fn changed_manifest_id_or_directory_missing_approval_and_weak_evidence_fail() {
        let (_directory, roots, manifest, evidence) = fixture();
        let receipt = receipt(101);
        assert_eq!(validate_evidence(&receipt, &evidence, &roots), Ok(()));
        assert_eq!(
            validate_evidence(&receipt, &[], &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
        assert_eq!(
            validate_evidence(&receipt, &evidence, ""),
            Err(LaunchOutcome::EvidenceChanged)
        );
        assert_eq!(
            validate_evidence(
                &ReceiptKey {
                    app_id: 102,
                    ..receipt.clone()
                },
                &evidence,
                &roots
            ),
            Err(LaunchOutcome::EvidenceChanged)
        );
        fs::create_dir_all(manifest.parent().unwrap().join("common/Other")).unwrap();
        fs::write(
            &manifest,
            r#""appid" "101" "name" "Synthetic fixture" "installdir" "Other""#,
        )
        .unwrap();
        assert_eq!(
            validate_evidence(&receipt, &evidence, &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
        fs::write(
            &manifest,
            r#""appid" "102" "name" "Synthetic fixture" "installdir" "Fixture""#,
        )
        .unwrap();
        assert_eq!(
            validate_evidence(&receipt, &evidence, &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
        fs::write(
            &manifest,
            r#""appid" "101" "name" "Synthetic fixture" "installdir" "Missing""#,
        )
        .unwrap();
        assert!(crate::scan::reviewed_steam_fixture(&roots).is_empty());
    }

    #[test]
    fn moved_reviewed_directory_or_manifest_invalidates_evidence() {
        let (_directory, roots, manifest, evidence) = fixture();
        let key = receipt(101);
        let install = manifest.parent().unwrap().join("common/Fixture");
        let moved = install.with_file_name("Moved fixture");
        fs::rename(&install, &moved).unwrap();
        assert_eq!(
            validate_evidence(&key, &evidence, &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
        fs::rename(&moved, &install).unwrap();
        assert_eq!(validate_evidence(&key, &evidence, &roots), Ok(()));
        fs::rename(&manifest, manifest.with_file_name("appmanifest_102.acf")).unwrap();
        assert_eq!(
            validate_evidence(&key, &evidence, &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
    }

    #[test]
    fn canceled_or_detached_receipt_never_dispatches_and_handler_failure_is_explicit() {
        let receipt = receipt(101);
        let mut state = LaunchSession::default();
        state.review(receipt.clone());
        assert!(state.begin(&receipt, Some(&receipt)));
        state.cancel();
        assert_eq!(
            state.finish(&receipt, Some(&receipt), Ok(()), |_| panic!(
                "canceled launch"
            )),
            Some(LaunchOutcome::Canceled)
        );
        state.review(receipt.clone());
        assert!(state.begin(&receipt, Some(&receipt)));
        assert_eq!(
            state.finish(&receipt, None, Ok(()), |_| panic!("detached result")),
            Some(LaunchOutcome::Canceled)
        );
        state.review(receipt.clone());
        assert!(state.begin(&receipt, Some(&receipt)));
        assert_eq!(
            state.finish(
                &receipt,
                Some(&receipt),
                Err(LaunchOutcome::EvidenceChanged),
                |_| panic!("unverified evidence")
            ),
            Some(LaunchOutcome::EvidenceChanged)
        );
        state.review(receipt.clone());
        assert!(state.begin(&receipt, Some(&receipt)));
        assert_eq!(
            state.finish(&receipt, Some(&receipt), Ok(()), |_| Err(
                LaunchOutcome::HandlerUnavailable
            )),
            Some(LaunchOutcome::HandlerUnavailable)
        );
        assert!(state.sent.is_none());
    }

    #[test]
    fn only_canonical_positive_steam_ids_are_launchable_receipt_keys() {
        for invalid in [
            "steam:0",
            "steam:001",
            "steam:4294967296",
            "steam:1;start",
            "manual:101",
            "scan:101",
            "https://example.test",
        ] {
            let item = SpinHistoryItem {
                id: Some(invalid.into()),
                ..Default::default()
            };
            assert_eq!(receipt_key(&item), None);
        }
        let item = SpinHistoryItem {
            id: Some("steam:101".into()),
            ..Default::default()
        };
        assert_eq!(receipt_key(&item).unwrap().app_id, 101);
    }

    #[cfg(windows)]
    #[test]
    fn handler_path_must_identify_an_existing_local_steam_executable_file() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(fixture.path()).unwrap();
        let handler = root.join("steam.exe");
        let unrelated = root.join("other.exe");
        fs::write(&handler, b"synthetic path validation fixture").unwrap();
        fs::write(&unrelated, b"synthetic unrelated fixture").unwrap();
        assert!(valid_handler_path(&handler));
        assert!(!valid_handler_path(&unrelated));
        assert!(!valid_handler_path(&root.join("Missing/steam.exe")));
        assert!(!valid_handler_path(std::path::Path::new(
            r"\\server\share\steam.exe"
        )));
    }

    #[cfg(unix)]
    #[test]
    fn replaced_install_directory_link_invalidates_previous_evidence() {
        let (_directory, roots, manifest, evidence) = fixture();
        let install = manifest.parent().unwrap().join("common/Fixture");
        let moved = install.with_file_name("Original");
        fs::rename(&install, &moved).unwrap();
        std::os::unix::fs::symlink(&moved, &install).unwrap();
        assert_eq!(
            validate_evidence(&receipt(101), &evidence, &roots),
            Err(LaunchOutcome::EvidenceChanged)
        );
    }
}
