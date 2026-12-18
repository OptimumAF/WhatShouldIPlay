# WhatShouldIPlay Desktop (Dioxus)

The native app has Tonight, Library, Journal and Settings workspaces. Load online trend sources, import Steam game IDs using session credentials, add manual titles, filter the pool, choose a game, review history, and manage local settings profiles.

## Local scans

The desktop scanner is user-initiated. Library includes editable, approved roots, progress, cancellation and candidate review. Suggested launcher roots are only suggestions until you explicitly start a scan. Use one entry per line:

- `steam|<absolute steamapps folder>` checks declared Steam app IDs and corresponding game directories.
- `epic|<absolute Epic manifest folder>` checks Epic manifests; installation stays unverified.
- `folder|<absolute game library folder>` lists weak folder-name candidates. Launcher-specific prefixes `epic-folder`, `gog`, `ubisoft` and `xbox` retain launcher evidence.
- Build with `--features deep-shortcut-scan` for explicit `shortcuts|<absolute folder>` candidates.

Scans are limited to 32 roots, 4096 entries and 512 KiB per manifest. Linked or reparse entries are skipped. A missing root does not stop valid roots. Reviews start with only corroborated Steam manifest-and-directory candidates selected. Scan data is session-local. Approved paths remain on the machine and are saved locally for the next scan. There is no automatic launcher execution.

## State and backup

The per-user local application data directory contains `WhatShouldIPlay/desktop-state.v4.json` and a previous-good backup. Prior version files remain in place during migration. Recovery and retry UI preserve the previous file and session edits. Local state includes durable manual and Steam observations, settings, profiles, category overrides, exact status IDs and bounded history.

Settings provides portable JSON and CSV import, preview merge/replacement, JSON export and undo. Supported portable fields include manual IDs, Steam game IDs, source/rule/filter settings, profiles, category classifications, status and history. Machine paths, scan IDs, Steam account credentials and other unsupported client fields do not cross the boundary.

For isolated local testing, set absolute `WSIP_DATA_DIR` and, on Windows, `WEBVIEW2_USER_DATA_FOLDER` for the test process. Use a fresh dedicated directory, and clear the process-local overrides afterward. The application does not initiate a scan or online load at startup.

## Couch mode

Couch mode is an opt-in fullscreen layout. Arrow keys move focus, Enter confirms and Escape exits. If the standard Gamepad API detects a controller, D-pad or left stick moves focus, A confirms and B exits. Text and selection controls retain their native keyboard behavior. Controller absence or disconnect leaves the keyboard path available. Physical controller and platform combinations remain to be verified.

## Run and build

Use the pinned Rust toolchain in this directory.

```bash
cargo run --locked
cargo test --locked
cargo build --release --locked
```

## Native Packaging (CI)

Manually dispatch `.github/workflows/package-desktop.yml` to prepare candidate packages:

- Windows portable `.exe`
- Linux `.deb`
- macOS `.app.zip`

Each candidate includes its exact source revision, version, SHA-256 checksum and signing status. See [the release runbook](../../docs/RELEASING.md) for platform rehearsal and the manually authorized publication path.

Keep signing credentials in the configured secret store. Never include signing keys or passwords in release artifacts or shell arguments.
