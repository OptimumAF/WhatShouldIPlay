# WhatShouldIPlay Desktop (Dioxus)

The native app has Tonight, Library, Journal and Settings workspaces. Load online trend sources, preview Steam JSON/CSV/portable imports or use session-only credentials, add and edit manual titles, filter the pool, choose a game, review outcomes and manage named local settings profiles and collections. Tonight filters and Library browsing filters are independent until you explicitly transfer the latter.

## Local scans

Choose **Scan for Steam games** in Library or Settings → Sources. The app checks known Steam locations, including the Windows registry, and reads Steam’s local `libraryfolders.vdf` for additional libraries. It checks manifest App IDs and installation folders and shows locally cached covers when available. It never requests Steam credentials for a scan. Review the selections and apply to merge by App ID. A complete Steam-only scan can optionally replace earlier Steam scans while keeping other launchers. Cancel to leave existing games unchanged.

If a drive is missing, connect it and rescan or choose its `steamapps` folder manually. For other launchers, open the folder controls. Use one entry per line.

- `steam|<absolute steamapps folder>` checks declared Steam app IDs and corresponding game directories.
- `epic|<absolute Epic manifest folder>` checks Epic manifests; installation stays unverified.
- `folder|<absolute game library folder>` lists weak folder-name candidates. Launcher-specific prefixes `epic-folder`, `gog`, `ubisoft` and `xbox` retain launcher evidence.
- Build with `--features deep-shortcut-scan` for explicit `shortcuts|<absolute folder>` candidates.

Scans are limited to 32 roots, 4096 entries and 512 KiB per manifest. Windows rejects UNC, device-namespace and mapped remote-drive roots. The app checks parent directories before their descendants and opens final manifest files without following links. Unix network-mounted folders are not independently classified, so approve only local folders. Linked or reparse entries are skipped. A missing root does not stop valid roots. Expand Scan diagnostics by approved root to see each input position, outcome, observation counts and categorized skipped manifest reasons. The diagnostic list contains no machine paths. Cancel requests stop further work between entries, but the current operating-system filesystem call must return before the worker can finish. Reviews display at most 20 rows per page and report the selected count across pages. They start with only corroborated Steam manifest-and-directory candidates selected. Weak candidates require your confirmation. Accepted Steam titles and App IDs survive restart. Backups mark a scan-only row with `manifestOnly: true`. Use full backup restore for those rows. Installation evidence and launch permission expire on restart. Other launcher results are session-only. Manually approved folders stay in local settings. Discovered paths and cover images never enter backups. There is no automatic launcher execution.

On Windows, a chosen Steam App ID with selected manifest-and-directory evidence offers **Review Steam launch**. A separate confirmation rechecks that the exact manifest, directory and approved root still match. The app checks the registered local Steam protocol executable before requesting Windows to open the fixed game URI. The request is sent once per confirmed receipt and can be canceled while verification is running. An unavailable handler, stale evidence, failed dispatch or unsupported platform leaves the HTTPS Steam store page available. Trend results, Steam imports and user availability labels alone cannot authorize direct launch. Launch evidence and confirmation state are session-local and excluded from backups. The Windows launcher checks verify the protocol registration and local executable path without claiming the Steam signer or a running game was verified. Actual game execution and non-Windows direct launching require separate platform verification.

## Steam imports

Preview a Steam GetOwnedGames JSON export, a compatible portable Steam library, or CSV containing app IDs and names. Review the counts before merging or replacing imported games. Explicit empty libraries appear in the preview, and private, hidden, malformed or incomplete responses preserve the current imported library.

The optional Web API request uses session-only credentials and a fixed HTTPS endpoint, refuses redirects and limits requests to 20 seconds and responses to 10 MiB. Cancel the pending request or change or clear its credentials to invalidate its preview. An obsolete response cannot replace a newer request. Authentication, access, rate-limit, server, connectivity, timeout and malformed-response failures are shown separately. Retry explicitly after resolving the error. Preview and undo also check whether the imported library changed in another workflow before applying changes. No account credential is included in the workspace or portable backup.

## State and backup

The per-user local application data directory contains `WhatShouldIPlay/desktop-state.v4.json` and a previous-good backup. Prior version files remain in place during migration. Recovery and retry UI preserve the previous file and session edits. Local state includes durable manual and Steam observations, settings, profiles, category and metadata overrides, exact status IDs, collections, journal entries, learning reset time and bounded history. The journal records a chosen game separately from started, played, completed and explicit feedback. A failure to write the previous-good backup leaves the primary intact. The app offers retry and retains current session edits.

Settings provides portable JSON and CSV import, preview merge/replacement, JSON export and undo. Supported portable fields include manual IDs, Steam game IDs, source/rule/filter settings, profiles, explicit identity links, category and availability classifications, metadata overrides, collections, journal, status and history. Machine paths, scan IDs, Steam account credentials and other unsupported client fields do not cross the boundary.

For isolated local testing, set absolute `WSIP_DATA_DIR` and, on Windows, `WEBVIEW2_USER_DATA_FOLDER` for the test process. Use a fresh dedicated directory, and clear the process-local overrides afterward. The application does not initiate a scan or online load at startup.

## Online observations and artwork

Load online sources from Settings. The source cards show reported freshness, observation and attempt times, retained in-session observations and bundled fallback data. The committed bundled snapshot is available when the online shared feed fails. Source evidence and installation/ownership remain distinct. Details show provenance, unknown fields and any user overrides. Loading a remote cover requires an explicit click in Game details.

## Language

Choose English or Español from the top of the Game Room. The selected language is saved with local settings and can also be stored in a named profile. Displayed counts, weights, odds, currency amounts, dates, freshness, supported status messages and provider diagnostic summaries use the current language. Timestamps shown in the interface retain their UTC reference. Game names, user notes, tags, profile and collection names, exact IDs and portable fields preserve their original values. OS-provided file and date controls can use the system locale.

## Couch mode

Couch mode is an opt-in fullscreen layout. Arrow keys move focus and Enter confirms. Escape goes back from a pending Steam confirmation, detail dialog or focused result before exiting couch mode. If the standard Gamepad API detects a controller, D-pad or left stick moves focus, A confirms and B follows the same path as Escape. Text and selection controls retain their native keyboard behavior. Controller absence or disconnect leaves the keyboard path available. Physical controller and platform combinations remain to be verified.

## Run and build

Use the pinned Rust toolchain in this directory. Windows requires the [Microsoft WebView2 Runtime](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution). If the portable app cannot open on a clean Windows machine, check for the Evergreen Runtime first. The app itself does not install system components.

```bash
cargo run --locked
cargo test --locked
node --test tests/couch-input.test.mjs
cargo check --locked --features deep-shortcut-scan
cargo build --release --locked
```

## Native Packaging (CI)

Manually dispatch `.github/workflows/manual-package-desktop.yml` to prepare candidate packages:

- Windows portable `.exe`
- Linux `.deb`
- macOS `.app.zip`

Each candidate includes its exact source revision, version, SHA-256 checksum and signing status. See [the release runbook](../../docs/RELEASING.md) for platform rehearsal and the manually authorized publication path.

Keep signing credentials in the configured secret store. Never include signing keys or passwords in release artifacts or shell arguments.
