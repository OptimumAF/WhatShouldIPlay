# Windows native quality journey

Run this Windows-only review on a frozen debug or candidate executable. It exercises the native Dioxus app through its actual WebView2. The test generates synthetic fictional titles and uses the normal application UI and persistence path. It requires the installed WebView2 runtime, PowerShell 7, Node/npm with the repository's locked dependencies, and permission to run a local app and access a loopback test endpoint. A separate browser installation is unnecessary.

From the physical D: worktree with process-local build/cache configuration:

```powershell
$env:TEMP='D:\Dev\_Temp'; $env:TMP=$env:TEMP
$env:npm_config_cache='D:\Dev\_Caches\npm'
$env:CARGO_HOME='D:\Dev\_Caches\wsip-cargo'
$env:CARGO_TARGET_DIR='D:\Dev\_Caches\wsip-desktop-target'
npm ci
cargo build --locked --manifest-path apps/desktop/Cargo.toml
$revision=git rev-parse HEAD
$frozenDir=Join-Path $PWD ('test-results\native-quality\candidate-'+$revision.Substring(0,8)+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $frozenDir | Out-Null
$exe=Join-Path $frozenDir 'pick-a-game-desktop.exe'
Copy-Item (Join-Path $env:CARGO_TARGET_DIR 'debug\pick-a-game-desktop.exe') -Destination $exe
pwsh -NoProfile -File scripts/test-native-quality.ps1 -Exe $exe -Revision $revision
```

Point at a frozen copy on D:. The runner records the executable's SHA-256 and the specified revision. Use `-Only reflow` to inspect the actual narrow Spanish tasks at double text size with fallback system fonts. Its deliberate font substitution is recorded separately from initial layout shift. Run individual cases with `-Only journey`, `-Only restart` (includes the initial journey), `-Only wide`, `-Only empty`, `-Only large-100`, `-Only large-1000`, or `-Only large-5000`. The default runs all of those cases. An additional `-Only bulk-import` runs the 5,000-line manual input and add path through WebView2's CDP text insertion. Use `-Only catalog-mutations` on the updated native catalog to verify duplicate preview, bulk status/undo, collection membership, removal confirmation/cancel, undo and restart. Change the loopback port with `-Port` if occupied.

Each invocation creates a unique evidence directory under `test-results/native-quality`. All cases use test-owned state and separate WebView2 user-data folders there. Provider sources are disabled in the fixture and network proxy arguments point to a failing loopback address. The debugger binds to loopback only and a preflight checks port availability. The runner launches and closes only its own processes and sizes only their native windows; it never reads real user libraries, accounts, system clipboard or file choosers. A debugger-enabled run is appropriate for synthetic review only.

Run `-Only portable` on a verified Windows candidate. It stages a private copy, tests the first manual choice, reads a v3 fixture and writes v4 through real application edits. It archives the installed file, checks the saved state hash, replaces the executable and compares the reopened profile and receipt. The final launch uses the archived bytes and a copy of the protected save. This tests migrations and same-build replacement. The prior public binary kept manual entries in memory.

## Review

- The narrow case requests a 412 × 760 native outer window and the normal case requests 1224 × 880. The observed WebView content dimensions are recorded for each screenshot. Visual captures include all screens under each of the three themes and both supported languages, plus catalog content/long title, empty/filter-constrained states, shortlist, result and profile.
- Functional checks use staged time choices, unknown inclusion, cancellation, strict empty-pool recovery and reset. They exercise keyboard activation, shortlist selection, immutable receipt/history, Escape dismissal and focus return, native profile duplication and actual process restart. The fresh empty profile journey adds a fictional manual game in Spanish, makes a first useful pick and exports portable JSON to the synthetic evidence directory.
- The large-catalog cases initialize the real on-disk store with 100, 1,000 or 5,000 distinct fictional games. They measure Library navigation and repeated exact-title searches through visible rows, Tonight navigation, bounded wheel labels and result visibility. Search measures include Playwright input and a two-frame paint wait. The optional bulk-import journey reports input latency and Add-to-persist latency separately. It verifies every title and a subsequent draw. Choose `-BulkInputMethod cdp` for actual CDP insertion, `synthetic-input` for one synthetic input event, or `clipboard-event` to verify an application-handled synthetic paste. Real system clipboard timing is outside this synthetic measurement.
- `-Only draw-odds` verifies the last pick stays at one third after cooldown narrows the next pool to two titles at one half each, with English and Spanish keyboard checks.
- `-Only categories` mirrors the normalized manual classifications in the shared category-selection fixture. It exercises keyboard genre and play mode selection, exact IDs and odds across all three pick modes, strict unknown/empty recovery, individual chip removal, explicit Library transfer, actual user classification and relaunch including Spanish and high-contrast labels. Provider alias decoding remains covered by shared golden tests.
- `-Only group` uses two fictional members with different simulated platforms, known/unknown capacities, shared and private titles. It verifies empty intersection, recovery, participant removal, reconfirmation, bounded visible vetoes and exit/clear. It compares the persisted personal state before and after the group and checks that portable JSON omits participant names.
- `-Only couch` uses page-scoped Gamepad API and app focus/visibility mocks to exercise the actual native input loop, keyboard focus, held input, modal confinement, disconnect/reconnect and fullscreen recovery. A single synthetic Steam manifest/directory supports review and cancellation before any launcher dispatch. No real controller driver, operating-system input injection, launcher, or account is used. Physical controller/device mapping, couch-distance usability and actual launch behavior still require an owner-approved manual test.
- The report records hardware, WebView version and observed dimensions with the measurements. The 100 ms filter median reference flags slow interactions. WebView observer results report supported long tasks and layout shifts; Rust processing and native frame presentation can add work beyond those observers. The scripted first-pick duration is automation latency and does not establish the human usability target.
- Observations such as focus loss, horizontal overflow, external WebView requests after attachment or slow filters cause a nonzero status with evidence preserved. Functional failures also preserve evidence and do not silently skip assertions. Review the captures and reports against the design and acceptance criteria before claiming visual approval. Windows-only coverage cannot establish package installation, signing, Linux/macOS behavior or participant outcomes.
