# Verification log

Record actual checks against the committed dataset and note environmental limits. A passing build alone does not complete a user journey.

## 2026-09-28 — Baseline and plan adoption

**Task:** M00.01 (DONE), M00.02 (VERIFY)  
**Base commit:** `3278b2a2ad100790a33368bafe93c1e97bc5e1d0`  
**Branch:** `codex/continuation-hardening`  
**Environment:** Windows, Node 23.10.0, npm 11.2.0, Cargo 1.93.1, rustc 1.93.1. This is the available local toolchain; a supported pinned Node version is still an M00.04 task.

- `gh repo view OptimumAF/WhatShouldIPlay --json nameWithOwner,url,defaultBranchRef`: confirmed repository and `master` default branch.
- `git remote -v`, `git status --short --branch`, `git rev-parse HEAD`: verified `origin` points to `OptimumAF/WhatShouldIPlay`, clean checkout before edits, and base SHA above. No repository `AGENTS.md` or existing execution plan was found. The supplied plan was copied to its canonical path and the roadmap now links it. No unrelated files were present.
- `npm ci`: passed; installed 126 packages. npm reported 9 audit findings (2 low, 1 moderate, 6 high); dependency audit is open under M10.04.
- `npm run typecheck`: passed.
- `npm run build`: passed with the committed `public/data/top-games.json`; no live data refresh was run.
- `npm run test:e2e:ci`: **1 passed, 3 failed** of 4 Chromium tests on the unchanged source. The manual-library add test passed. The spin test found the winner card but then looked for history in a panel that is now on the History tab. Two settings tests looked for controls immediately after opening Settings, while the UI now groups controls under settings tabs. These are pre-existing test/UI mismatches at the base SHA, not failures introduced by this branch. Screenshots and traces are local ignored test artifacts.
- `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`: failed on pre-existing formatting differences in `data.rs`, `engine.rs`, `main.rs`, and `ui/mod.rs`; no formatting changes made.
- `cargo check --manifest-path apps/desktop/Cargo.toml`: passed. Cargo generated an ignored `apps/desktop/Cargo.lock`; lockfile policy and committing it remain M00.04 work.
- `cargo test --manifest-path apps/desktop/Cargo.toml`: passed with **0 tests**. This confirms compilation only; engine behavior remains untested.

**Still to check for M00.02:** fresh-profile manual-game spin, repeat spin, settings persistence, desktop startup, and any available platform-specific behavior. Existing E2E tests require updating to match the current tab structure, with product behavior verified separately.

## 2026-09-28 — M01.01 portable snapshot boundary

**Task:** M01.01 (DONE); M00.04 unit harness (partial)  
**Implementation:** `src/lib/appSchemas.ts`, `src/lib/portableSnapshot.ts`, `src/lib/cloudSyncClient.ts`, the cloud snapshot/apply hooks, `tests/unit/portable-snapshot.test.ts`, and `tests/e2e/credential-snapshot.spec.ts`. Commit recorded in branch history.  
**Acceptance checked:** Legacy Steam keys and synthetic future token fields disappear from parsed snapshots, outgoing Gist create/update JSON, and persisted local restore points, including nested profile/settings/history/game objects. Manual games, Steam ID, App ID, and supported settings survive. Applying a portable snapshot no longer sets the local Steam key. Existing file export and sharing flows were absent on code inspection; M05.05 must use the same serializer when implemented.

- `npm run test:unit` before the fix: **3 failed / 3**, each on a synthetic credential canary leaking through the old schema or outgoing body.
- `npm run test:unit` after the fix: **3 passed / 3**.
- `npm run typecheck`: passed.
- `npm run build`: passed with the committed dataset.
- `npx playwright test tests/e2e/credential-snapshot.spec.ts --project=chromium`: **1 passed / 1** after correcting a test-only navigation wait. It seeded an old restore point and inspected the application's intercepted `PATCH` payload in Chromium.

**Limits:** GitHub was intercepted with synthetic credentials; this establishes the payload sent at the browser boundary, not successful live Gist sync. Live transport and disclosure remain M01.03/M07. Browser local Steam-key retention and historical remote revisions remain M01.02/M01.03. The three pre-existing Chromium failures recorded above are unresolved. Node pinning and a committed Cargo lockfile remain M00.04.

## 2026-09-28 — M01.02 legacy credential migration

**Task:** M01.02 (DONE); session-only credential state also advances M01.03.  
**Implementation:** Browser state initialization ignores old saved Steam/GitHub credentials; persistence rewrites only Steam ID/imported games and Gist ID/provider. The Cloud Sync panel and README warn that old snapshots could contain a Steam key, rotation may be appropriate, and replacing the current Gist file does not erase its revision history. No remote content is deleted by this migration.

- New Chromium local-storage test before the fix: **1 failed / 2 total**, showing the old Steam key still stored. The existing portable-payload test passed.
- `npm run typecheck`: passed after the fix.
- `npm run build`: passed with committed data.
- `npx playwright test tests/e2e/credential-snapshot.spec.ts --project=chromium`: **3 passed / 3**. Tests cover startup rewrite while preserving imported game/App ID/Steam ID/Gist ID, UI fields blank for keys, legacy Gist pull, no adoption of the remote key, subsequent credential-free push, and an intercepted GET/PATCH sequence with no DELETE. They also assert the visible revision-history notice.

**Limits:** The tests use synthetic credentials and intercepted GitHub responses. GitHub's historical revisions cannot be removed by rewriting the app's current file. No live account was used, and no claim of actual key access is made. Desktop credential persistence has not yet been audited. The adjacent “private Gist” copy remains incorrect and is the active M01.03 fix.

## 2026-09-28 — M01.03 Gist disclosure and error redaction

**Task:** M01.03 (VERIFY).  
**Implementation:** English/Spanish UI and README now describe secret Gists as unlisted and readable by anyone with the URL, state the exact categories sent to `api.github.com`, and explain session-only Steam/GitHub keys. Disconnect clears local token, Gist ID, conflict, and sync reference while preserving the library. Gist transport errors no longer echo response bodies; unexpected sync errors use generic text. Web and desktop Steam import errors no longer display arbitrary provider/HTTP error text. Desktop Steam key is a Dioxus signal initialized empty; no desktop persistence path was found in this audit.

- `npm run test:unit` before the error fix: **3 passed, 1 failed / 4**; the server-error canary appeared in the old message. After the fix: **4 passed / 4**.
- Targeted Chromium test before disclosure/disconnect implementation: **3 passed, 1 failed / 4**; the secret-Gist explanation was absent. After implementation and a test locator correction: `npx playwright test tests/e2e/credential-snapshot.spec.ts --project=chromium` **5 passed / 5**. It checks disclosure, disconnect, retained local games, and a synthetic provider error body remaining out of the UI.
- `npm run typecheck`: passed. `npm run build`: passed with committed data. `cargo check --manifest-path apps/desktop/Cargo.toml`: passed.
- `cargo run --manifest-path apps/desktop/Cargo.toml`: started on Windows; process `pick-a-game-desktop` had a responding `Dioxus App` window. It was then stopped. This is startup evidence only, not a desktop journey check.

**Limits:** No live GitHub credential was available, so upload/pull success and disconnect behavior against a real account are unverified. The browser tests intercepted GitHub and Steam API requests with synthetic values. The desktop import error UI compiled but was not exercised with a real request. M01.03 remains VERIFY. M00.02 still needs fresh-profile repeated-spin and settings-persistence checks.

## 2026-09-28 — M01.04 wheel landing

**Task:** M01.04 (DONE).
**Implementation:** Web spin selection accepts an injected random function for deterministic tests. Both clients now calculate the selected sector's absolute target orientation and advance from the current normalized orientation by whole turns plus a forward offset. The fractional profile values affect the number of whole visual turns, not the final sector. Rust exposes a pure selected-index target calculation and the desktop UI uses it.

- `npm run test:unit` before the web fix: **4 passed, 2 failed / 6**. The new cases showed a nonzero starting rotation and fractional profile landing on the wrong sector. After the fix: **6 passed / 6**. The new tests cover 1, 2, 3, 4, 5, 10, and 37 sectors; 10.5, 8, 6.4, and 2.2 revolution settings; bounded jitter samples; and repeated spins from accumulated rotations.
- Targeted Chromium pointer/result/history test with the corrected manual-only fixture against the previous build: **1 failed / 1**, with Delta under the pointer and Alpha reported as winner. The Playwright configuration serves `dist`, so the test was rerun after `npm run build` for the fix: **1 passed / 1**, checking two actual spins and the History tab.
- `npm run typecheck`: passed. `npm run build`: passed with committed data. `cargo test --manifest-path apps/desktop/Cargo.toml`: **1 passed / 1** after adding the Rust sector test. `cargo check --manifest-path apps/desktop/Cargo.toml`: passed. `git diff --check`: passed.

**Limits:** Desktop wheel rendering was not visually checked; the Rust engine test and successful wiring/compilation establish the desktop calculation. The Chromium test used a seeded profile, so fresh-profile onboarding and settings persistence remain M00.02 gaps. Spin state mutation and one-time finalization are M01.05 work.

## 2026-09-28 — M01.05 web spin lifecycle

**Task:** M01.05 (IN_PROGRESS, web portion verified).
**Implementation:** The web controller copies the eligible ordering, available entry keys/App IDs, effective weights, selected winner metadata, and motion duration into one spin operation before rotating. A synchronous ref blocks repeat entry, and finalization clears the pending operation before writing history. The wheel renders the captured labels through the completed result, and its transition handler ignores bubbled child events and other properties. The fallback uses the captured duration.

- New Chromium regressions against the pre-fix build: **2 failed / 2** after the fixture navigation wait was corrected. Adding a manual game during a spin changed the wheel labels, and a bubbled child transition ended the spin. The corrected fixture uses four manual games and a one-spin cooldown.
- `npm run typecheck`: passed. `npm run test:unit`: **6 passed / 6**. `npm run build`: passed with committed data.
- `npx playwright test tests/e2e/spin-lifecycle.spec.ts tests/e2e/wheel-landing.spec.ts --project=chromium`: **3 passed / 3** after rebuilding; the two lifecycle regressions and repeat-spin pointer/result/history check passed. A further synchronous repeat-activation test passed **3 / 3** targeted lifecycle tests, measuring one pair of random draws and one history item.

**Limits at this checkpoint:** The desktop UI still used live derived labels and had no fallback finalizer; the next chunk addresses those paths. Entry keys are provisional for manual games until M02.01 introduces persistent IDs. The web test did not use live data refresh or a real account.

## 2026-09-28 — M01.05 desktop spin lifecycle

**Task:** M01.05 (VERIFY).
**Implementation:** A desktop `SpinOperation` now copies the selected pool, effective weights, winner, labels, gradient, and transition before rotation. The Dioxus wheel renders that snapshot through the result; new settings or derived cooldown data cannot replace its labels mid-spin. A duration-based fallback and the transition handler both consume the pending operation by ID, so a duplicate or stale completion cannot write another history item. Child label/hub transition events stop propagation. A previous popup timeout cannot hide a newer spin's popup.

- `cargo check --manifest-path apps/desktop/Cargo.toml`: passed.
- `cargo test --manifest-path apps/desktop/Cargo.toml`: **2 passed / 2**. The new test mutates the original pool after snapshot creation, verifies preserved winner/weights/labels, rejects an old completion ID, consumes the matching ID once, and rejects a duplicate. The earlier varied-sector landing test also passes.
- `cargo run --manifest-path apps/desktop/Cargo.toml`: built and launched on Windows. `Get-Process pick-a-game-desktop` reported a responding `Dioxus App` main window. A temp screenshot of that window showed the masthead, pool summary, and wheel rendering; the run was then stopped.

**Limits:** The desktop startup screenshot did not exercise a spin, result, history, profile change, or fallback. No desktop automation or manual interaction has verified pointer/result/history identity. M01.05 stays unchecked. Current desktop entries have names and source lists but no persistent cross-client IDs; M02.01 owns that identity migration.

## 2026-09-28 — M01.06 service-worker cache isolation

**Task:** M01.06 (DONE).
**Implementation:** Cache names now include the application and exact service-worker registration scope. Activation removes obsolete names only within that namespace. The worker handles only this app's base/index navigation, exact top-games data path, generated assets, icons, and manifest, and sends update messages only to this app's clients. Cache writes are awaited. Old unscoped `pickagame-*-v1` caches are left untouched and not reused because another registration on the same origin could own them; the scoped caches refill normally.

- `npm run test:unit` before the fix: **6 passed, 3 failed / 9**. The new failures showed deletion of a sibling cache, handling of a sibling navigation, and absence of the new scoped data cache. After the fix: **9 passed / 9**. Unit tests exercise same-origin sibling paths, scope-specific stale-cache deletion, a changed data response, and update messages limited to this app's client.
- `npm run build`: passed with committed data; the worker was copied into the preview build.
- `npx playwright test tests/e2e/service-worker-cache.spec.ts --project=chromium`: **1 passed / 1**. In a fresh browser context, it seeded a sibling sentinel cache, the old unscoped cache name, and an obsolete cache for the app scope before registration. Activation preserved the first two, deleted only the scoped obsolete name, and stored the fetched top-games response in this scope's data cache.

**Limits:** The browser test used the local preview root scope; the unit test exercised a `/WhatShouldIPlay/` deployment scope. Cross-version upgrade of an existing installed user's worker was not exercised. Retaining legacy unscoped caches may consume storage until browser eviction or user cleanup, but avoids deleting data whose owner cannot be proven.

## 2026-09-28 — M00.02 fresh profile and suite recovery

**Task:** M00.02 (VERIFY); M01.05 (additional browser journey).
**Implementation:** Updated three pre-existing Chromium assertions to navigate the current History, Rules, Advanced, and Sources tabs. Added a fresh-profile journey that completes onboarding, configures an account-free manual-only pool, spins twice, checks two history entries, reloads, and checks retained source, animation, manual-library, and history settings. The first run found a genuine repeat-spin click failure: a transformed decorative wheel label intercepted the button. Both clients' wheel CSS now ignores pointer events so the control remains clickable.

- Initial `npx playwright test tests/e2e/critical-flows.spec.ts tests/e2e/storage-migration.spec.ts --project=chromium` after tab-navigation updates: **4 passed / 4**; the untouched-base run had **1 passed, 3 failed / 4** because the old assertions targeted hidden panels.
- Fresh-profile Chromium test before the wheel pointer-events fix: **1 failed / 1** after the first spin; the second button click was intercepted by `.wheel-label`. After the CSS fix and a correction to the test's preset expectation (changing reduced motion correctly marks the preset custom): **1 passed / 1**. The test uses ordinary clicks without force.
- `cargo check --manifest-path apps/desktop/Cargo.toml`: passed after the matching decorative-wheel CSS change. No desktop repeat-spin click was exercised.

**Limits:** The unchanged base's original web checks are recorded in the baseline entry. The fresh-profile journey and desktop startup happened later on this branch, so they do not prove the same journey at the untouched base SHA. M00.02 remains unchecked. No live provider credentials or fresh data download were used.

## 2026-09-28 — M01.07 first-claim reload

**Task:** M01.07 (DONE).
**Reason and dependency:** Two full Chromium runs lost page contexts or timed out while the first service worker claimed a page. `useRuntimeEffects` reloaded on every `controllerchange`. M01.07 was added after M01.06 because the activation check made this path visible; the reload race blocked reliable M00.02 journeys and credential regression runs.
**Implementation:** The runtime effect now remembers the previous controller. Initial claim updates that reference without reloading. Replacement of an existing controller still reloads to apply a confirmed update.

- A deterministic Chromium test stubs worker registration and dispatches controller changes: before the fix, the first synthetic claim navigated twice (**1 failed / 1**); after the fix, first claim stays on the page and replacement causes one reload (**1 passed / 1**).
- `npm run build`: passed with committed data. `npx playwright test --project=chromium --workers=4`: **16 passed / 16**. `npm run test:e2e:ci` at its default ten local workers: **16 passed / 16**. Before the fix, two full-suite runs had **13 passed / 15** and **12 passed / 15**, respectively, with navigation-context resets or settings waits; those failures are not treated as passing evidence.

**Limits:** The replacement behavior was tested with synthetic controller objects, not by installing a second production worker. Full browser runs still use local preview rather than a deployed GitHub Pages scope.

## 2026-09-28 — M00.04 toolchains and lockfiles

**Task:** M00.04 (DONE).
**Implementation:** `.nvmrc` pins Node 22.23.3, and package metadata names npm 10.9.9 and the supported Node 22 range. All three web workflows read `.nvmrc`; README and development instructions now use `npm ci` and the committed dataset for ordinary builds. `ci:web` and web CI run the TypeScript unit suite. The desktop application `Cargo.lock` is tracked; desktop build jobs use `--locked`, and the bundling job first builds the binary with `--locked`. Pre-existing Rust formatting differences were normalized without changing behavior.

- The installed Vite 7.3.1 manifest requires Node `^20.19.0 || >=22.12.0`. Official Node distribution metadata showed 22.23.3 with npm 10.9.9 on the current LTS line. `npx -y -p node@22.23.3 -p npm@10.9.9 -c "node --version"` printed `v22.23.3`; the corresponding npm command printed `10.9.9`.
- `npx -y -p node@22.23.3 -p npm@10.9.9 -c "npm ci"`: passed, installed 129 packages, and reported the same 9 audit findings (2 low, 1 moderate, 6 high) tracked under M10.04.
- `npx -y -p node@22.23.3 -p npm@10.9.9 -c "npm run ci:web"`: passed typecheck, **9/9** unit tests, build from committed data, and **16/16** Chromium E2E tests.
- `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`: passed after normalization. `cargo check --manifest-path apps/desktop/Cargo.toml --locked`: passed. `cargo test --manifest-path apps/desktop/Cargo.toml --locked`: **2 passed / 2**. `cargo build --manifest-path apps/desktop/Cargo.toml --locked`: passed. `cargo check --manifest-path apps/desktop/Cargo.toml --locked --features deep-shortcut-scan`: passed on Windows.

**Limits:** Local Rust verification used Windows only; macOS/Linux and the `cargo-bundle` packaging step were not run. The bundler does not expose a documented `--locked` flag, so its workflow performs a locked binary build first. The 9 npm audit findings remain M10.04 work; no dependency versions were upgraded here.

## 2026-09-28 — M00.03 capability and roadmap audit

**Task:** M00.03 (DONE).
**Implementation:** Added `docs/feature-parity.md`, mapping each README/roadmap capability to its reachable web and desktop path, current verification state, evidence, and plan gap. Replaced elapsed March–June roadmap targets with status and next dependencies, corrected README's web feed/desktop sync claims, and clarified that the desktop strategy's portable snapshot contract is still an intended interface rather than implemented client parity. No runtime behavior changed.

- `git status --short --branch` before editing: clean branch `codex/continuation-hardening`, 11 local commits ahead of `origin/master`; no unrelated work to preserve.
- `gh issue list --state all`: `[]`. `gh pr list --state all`: open product dependencies were Dependabot upgrade PRs, including Vite 8, TypeScript 6, Playwright, scraper, and Actions; no product roadmap PR was identified in the returned list. M10.04 should inspect those PRs before dependency changes.
- Workflow queries: latest queried `master` Web CI [run 23127112622](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/23127112622) failed at baseline SHA `3278b2a`; its job logs returned HTTP 410 when fetched, so the cause is unverified. The corresponding [desktop build](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/23127112634) and [Pages deploy](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/23127112623) succeeded on 2026-03-16. The most recent queried [package run](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/22527192060) succeeded on 2026-02-28; the signed-release workflow returned no runs. Recent September refresh runs succeeded, but `refresh-data.yml` has `continue-on-error: true` on its PR step, so success does not prove publication.
- Source audit inspected README, `docs/ARCHITECTURE.md`, `docs/desktop-ui-strategy.md`, roadmap, web features/hooks, `scripts/fetch-top-games.mjs`, desktop main/data/engine/UI, contracts, tests, and workflows. `rg` found no remaining roadmap `Target: March/April/May/June` headings. `git diff --check`: passed.

**Plan revision:** The M00.03 task text and acceptance criteria are unchanged. Documentation now exposes cross-client sync, filters, local persistence, and source quality as partial/absent/unverified where appropriate. M01.05 remains VERIFY pending desktop interaction and stable IDs; M02–M10 keep their original dependencies and scope. Historical workflow results are explicitly not treated as validation of the current branch.

## 2026-09-28 — M00.05 synthetic fixtures

**Task:** M00.05 (DONE).
**Implementation:** Added invented top-game observations that distinguish a shared Steam App ID across sources from a same-title game with a different App ID. Added manual-entry ID and extreme-weight cases, a retained-data source-failure note, missing metadata, the exact nonzero-rotation case from the M01.04 failure, and a version-1 credential-bearing snapshot with fake canaries. The existing credential and wheel tests now read those shared fixtures. TypeScript and Rust tests parse the same feed; the fixture guide identifies current and intended contract semantics.

- Pinned Node 22.23.3/npm 10.9.9 `npm run test:unit`: **11 passed / 11**. Two added fixture tests validate the top-game contract, distinct provider/manual IDs, unknown metadata, source-failure note, and extreme-weight deterministic landing. Existing snapshot and wheel tests still pass using the files.
- `cargo test --manifest-path apps/desktop/Cargo.toml --locked`: **3 passed / 3**, including a new Rust deserialization test of the shared feed.
- `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`: first failed on one new line wrap, then passed after `cargo fmt`. Pinned `npm run typecheck`: passed. `git diff --check`: passed.

**Recorded first failure:** [M01.04's red test](verification-log.md#2026-09-28--m0104-wheel-landing) observed the four-sector case from 90° start with eight turns land at the wrong pointer sector before the fix. `selection-edge-cases.json` now makes its inputs reusable and deterministic; the passing current wheel test is not presented as a newly discovered failure. Current name-keyed pool merging of distinct App IDs remains open for M02.01; these fixtures do not mark that task complete.

## 2026-09-28 — M02.01a web provider identity

**Task:** M02.01a (DONE); M02.01 aggregate remains IN_PROGRESS.
**Reason and dependency:** The web pool, Steam import, feed ingestion, desktop pool, and manual/status records each merge by name. M02.01 was split into provider web, manual migration, and ingestion/desktop children so identity changes can be checked without silently treating their untouched paths as complete. M01.05 still waits for the full identity and desktop interaction gates.
**Implementation:** Web entries with a valid Steam App ID now use `steam:<id>` as their pool key. Name-only observations are scoped by source rather than merged solely on title. Steam import sanitization and the live import handler retain distinct same-title App IDs. New spin history records the chosen key, which cooldown uses; older history without IDs still blocks by name. The portable history schema accepts the optional ID without changing version 1 compatibility.

- Regression before fix: pinned `npm run test:unit` **11 passed, 1 failed / 12**; the import dropped App ID 20202. Targeted Chromium **0 passed, 1 failed / 1**; the synthetic feed produced two wheel labels where three were expected.
- After fix: pinned `npm run ci:web` passed typecheck, **12/12** unit tests, committed-data production build, and **18/18** Chromium tests. The two new browser checks verify that App ID 10101 merges across sources, App ID 20202 stays separate despite the same title, and two spins under one-spin cooldown persist distinct provider IDs in history. Targeted identity browser run passed **2/2**.
- `git diff --check`: passed. No live Steam credentials or provider calls were used.

**Limits:** Existing manual games remain name strings, played/completed exclusions still use names, and the data ingester's `dedupeByName` and desktop pool still merge by name. The browser fixture intercepts the feed after ingestion; it does not validate published feed preservation. M02.01b/c own these gaps, and the parent stays unchecked.

## 2026-09-28 — M00.02 untouched SHA runtime journey

**Task:** M00.02 (DONE).
**Environment and isolation:** A managed, detached baseline checkout at original SHA `3278b2a2ad100790a33368bafe93c1e97bc5e1d0` was used solely for verification. Its `git status --short --branch` remained clean. The existing baseline checks from the first log entry used that same SHA; this later pass fills the fresh-profile and desktop-startup gaps without changing its source. No live data refresh or credentials were used.

- In the baseline checkout, pinned Node 22.23.3/npm 10.9.9 `npm ci` passed (126 packages; 9 audit findings: 2 low, 1 moderate, 6 high), and `npm run build` passed against the committed dataset.
- The current branch's `tests/e2e/fresh-profile.spec.ts` was run by Playwright against the baseline checkout's preview server, not the current branch build: **1 passed / 1**. It skipped onboarding, selected Owned Focus and reduced animation, added three manual games, spun twice with different winners, found two history entries, reloaded, and checked retained settings/manual games/history. This test file did not exist at the baseline SHA; its assertions exercise the untouched baseline runtime.
- Baseline `cargo run --manifest-path apps/desktop/Cargo.toml` built and launched on Windows using a shared ignored target directory. `Get-Process pick-a-game-desktop` reported one responding `Dioxus App` window. The preview server and desktop process were stopped after the check. No desktop spin or scan was exercised.
- Earlier unchanged-base checks: typecheck/build passed, original Chromium **1 passed / 4** with three stale-tab assertions, Cargo check passed, Cargo test found **0 tests**, and Cargo fmt check failed on pre-existing formatting. Those results are not recast as passes by the later corrected tests.

**Limits:** One successful baseline repeated-spin journey does not establish that the decorative-label click interception cannot occur intermittently; a later pre-fix run did fail at that click and the current branch has the pointer-events regression fix. Desktop startup does not verify a desktop spin. The baseline had no tracked `Cargo.lock`, which M00.04 addressed on the development branch. The baseline worktree was retired after use.

## 2026-09-28 — M02.01b manual identity and status

**Task:** M02.01b (DONE); M02.01 aggregate remains IN_PROGRESS.
**Implementation:** Manual games now have persistent `manual:` IDs in a separate local record list while the legacy name list remains stored. New entries, including equal titles, get distinct IDs. Rename retains the record ID and updates ID-based Played/Completed labels; history resolves current manual names by ID. Legacy history gets an ID only when its manual name is unique. A legacy name exclusion also gains a matching manual ID when unique, while the original name rule stays available because it may refer to a provider game. Ambiguous duplicate names remain name-only. Status rules and manual IDs are allowlisted in portable snapshots and restored from mocked Gist data. Record collisions are repaired without dropping a game.

- Before the first implementation, targeted Chromium **0 passed, 2 failed / 2**: the rename control was absent and equal-title manual records yielded no wheel sectors. During implementation, the rename test then failed because `playedRecords[0].id` was absent. After status migration, the test fixture's init script re-seeded old history on reload; it was corrected to seed once per browser session. No pass was claimed from that faulty assertion.
- Pinned Node 22.23.3/npm 10.9.9 `npm run ci:web`: passed typecheck, **17/17** unit tests, production build, and **22/22** Chromium tests. Focused manual browser tests passed **4/4**: legacy rename and reload, same-title record separation with independent Played/Completed exclusions and successive history IDs, mocked Gist push/pull after a local rename followed by reload, and removing a migrated ID rule without recreating it on reload. The portable unit test confirms credential canaries and unexpected fields are stripped while IDs, history, and status survive. `git diff --check`: passed.
- An initial extended browser assertion expected the wheel labels to update immediately after marking a winner Played; it failed even though the eligible pool count fell to one. The previous spin's sectors are deliberately frozen through its result under M01.05. The revised regression verifies the pool count and that the next spin contains only the surviving ID. The simultaneous old-sector and new-pool counts are a UI clarity risk to review with M01.05; this assertion change does not weaken M02.01b's status identity requirement.

**Limits and dependency impact:** Gist round-trip behavior used a local HTTP interception with a synthetic token; no live GitHub credential check was run, so M01.03 remains VERIFY. The manual-ID format and additive migration keep version-1 snapshots compatible. M02.01c still must preserve identity in ingestion and the Rust/Dioxus path before the aggregate M02.01 or dependent M01.05 can be completed. The frozen last-spin wheel can show a sector count different from the newly eligible pool until another spin; address this when reviewing M01.05 presentation without changing an active operation.

**Follow-up correction:** Diff review found that migrating legacy names on every load would recreate an ID rule the user explicitly removed. Migration now runs only when the corresponding record field is absent from the stored or incoming snapshot shape. Unit and Chromium regressions verify that an empty modern ID list remains empty while its legacy name rule persists. The first targeted Chromium runs after this fix served the previous `dist` bundle because the preview configuration reads the built assets; the test failed until `npm run build` was rerun. The rebuilt focused run passed **4/4**, followed by the full gate above.

## 2026-09-28 — M02.01c1 feed identity

**Task:** M02.01c1 (DONE); M02.01c and M02.01 remain IN_PROGRESS.
**Reason and dependency:** The producer's `dedupeByName` dropped distinct Steam App IDs before either client could see them. The feed and desktop paths were split into c1/c2 because the producer can be verified with synthetic data while desktop needs adapter, pool, cooldown, history, and interactive evidence. The original M02.01c acceptance and downstream dependencies remain intact.
**Implementation:** All five feed deduplication call sites now use a small pure helper. A valid positive Steam App ID is the deduplication key; an observation without one uses its normalized name. First observation wins for a repeated key. No live sources were fetched and the committed feed was not regenerated.

- Before the fix, the new shared-fixture unit test **1 failed, 1 passed / 2**: App ID 20202 disappeared behind equal-title App ID 10101. After the fix, focused unit tests passed **2/2**.
- Pinned Node 22.23.3/npm 10.9.9 `npm run ci:web` passed typecheck, **19/19** unit tests, production build, and **22/22** Chromium tests. `node --check scripts/fetch-top-games.mjs` passed. `git diff --check` passed.

**Limits:** The helper and call sites were checked without network access to live providers; this does not establish published feed freshness or provider reliability. The desktop shared-feed adapter and name-keyed pool remain M02.01c2 work. No desktop interaction was performed in this chunk.

## 2026-09-28 — M02.01c2a desktop provider identity

**Task:** M02.01c2a (DONE); M02.01c2, M02.01c, and M02.01 remain IN_PROGRESS.
**Reason and dependency:** The desktop feed contract parsed App IDs but `map_contract_games` discarded them, `dedupe_game_items` and the wheel pool merged equal titles, and Steam import explicitly ignored `appid`. Provider IDs can be carried without changing the currently absent manual-library persistence. c2a/c2b separate these checks while retaining the full c2 interactive and manual identity acceptance.
**Implementation:** `GameItem` now carries optional App ID. Shared-feed mapping, direct Steam source links, Steam API fallback, and Steam import preserve it. Deduplication uses `steam:<id>` when known and a scoped name key otherwise. `WeightedPoolGame` carries the key into the immutable spin result; new history stores it and cooldown matches IDs, while old name-only history still blocks by title. The pool sorts equal names by ID for deterministic display order.

- Before the fix, the new Rust fixture regression failed **1/4** because SteamDB App ID 20202 was dropped by the adapter (`left: 1, right: 2`). The fixture now reaches a two-entry pool: App ID 10101 merges across SteamCharts and SteamDB, while 20202 stays separate. The test also checks the winner's ID, the next eligible ID under one-spin cooldown, and legacy name-only cooldown behavior.
- `cargo test --manifest-path apps/desktop/Cargo.toml --locked`: **6 passed / 6**, including synthetic Steam import and direct-link App ID tests. `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`: passed after formatting. `cargo check --manifest-path apps/desktop/Cargo.toml --locked --features deep-shortcut-scan`: passed. `cargo build --manifest-path apps/desktop/Cargo.toml --locked`: passed. `git diff --check`: passed.

**Limits:** This is engine and build evidence, not an interactive desktop wheel check. The manual library remains a name-only session list; it has neither durable IDs nor persistence, so c2b and the parent stay unchecked. Live provider responses, other operating systems, and packaging were not checked in this chunk.

## 2026-09-28 — M02.01c2b desktop manual identity and interaction

**Task:** M02.01c2b, M02.01c2, M02.01c, and M01.05 (DONE); M02.01 and M06.01 remain IN_PROGRESS.
**Reason and dependency:** The desktop manual library was a `Vec<String>` with name deduplication and no restart persistence. That prevented same-title manual IDs and left M01.05's desktop identity gate unverified. The previous c2a provider checkpoint remains unchanged. This change closes the manual/interactive child; it supplies only manual-record persistence, so it does not complete M06.01 or desktop editing/status features.
**Implementation:** Manual entries now receive distinct `manual:<hex>` IDs, including repeated titles. A version-1 JSON file in the OS local app-data directory stores only manual IDs and names. The app loads it at startup and writes a same-directory temporary file, syncs it, then replaces the prior file on add. A malformed or unsupported file is left untouched and disables Add with a visible error; a failed save leaves typed input available for retry. Pool, immutable operation, history, and cooldown carry IDs. Equal-title sectors receive stable numbered display labels derived from ID ordering; canonical names remain unchanged for legacy name-only cooldown aliases.

- Before the change, the new Rust manual fixture test failed to compile: `build_weighted_pool` expected `&[String]` but received `&Vec<ManualGameRecord>`. After implementation, `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **9/9**. The test reads the same `tests/fixtures/selection-edge-cases.json` manual records used by web fixture coverage and checks two equal-title IDs, numbered labels, winner ID, and the remaining ID under cooldown. Persistence tests verify IDs after two Windows file replacements and reject malformed/unsupported state without overwriting it. `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`, `cargo check --manifest-path apps/desktop/Cargo.toml --locked --features deep-shortcut-scan`, `cargo build --manifest-path apps/desktop/Cargo.toml --locked`, and `git diff --check` passed.
- Interactive Windows check used only synthetic manual titles. The rebuilt app was launched with no prior manual-store file; local scanning was toggled off for the controlled pool. Entering the same title twice produced two sectors and a version-1 file with **2 records, 2 distinct IDs, 1 title**. After closing and relaunching the app, the file SHA-256 was unchanged and the UI again showed two manual records and two numbered sectors. First spin: pointer, result, and one history entry all showed `Echo Harbor (1)` at **50.0%**. Second spin: cooldown left only `Echo Harbor (2)` eligible; its pointer, result, and new history entry showed `(2)` at **100.0%**. The app was closed and the exact synthetic store file, which was absent before the test and whose hash still matched, was removed; its absence was verified.
- Cross-client fixture behavior: web and desktop both retain `manual:synthetic-one` and `manual:synthetic-two` as distinct choices and use ID-based cooldown. The desktop adds `(1)`/`(2)` display suffixes when equal titles coexist; these are display labels only. The shared provider fixture also keeps Steam IDs 10101 and 20202 separate while merging the repeated 10101 observation. The remaining policy and presentation parity choices belong to M02.06.

**Limits:** This Windows check verifies manual persistence and two interactive spins, including settled pointer/result/history. It does not verify other operating systems, Gist transfer, a live Steam import, or desktop editing/status. Desktop settings, imported games, exclusions, and spin history still do not survive restart; M06.01 remains open. The existing startup scan ran before the manual-only toggle; no personal scan names or paths were recorded. After the second spin, the UI's cooldown-saturation message described the next eligible pool while the finished wheel stayed frozen to its last operation; M08.02 owns that clarity gap. New manual-store error messages are English only; M08.06 owns localization.

## 2026-09-28 — M02.01d1 desktop ID-preserving rename

**Task:** M02.01d1 (DONE); M02.01d, M02.01d2, M02.01, M05.01, and M06.01 remain open.
**Reason and dependency:** Manual IDs persisted, but the desktop had no way to edit one of two equal-title entries. M02.01d was split because rename can safely update the existing manual store, whereas status/history durability needs a separate state migration. This does not change the parent criteria or the broader editing/persistence promises.
**Implementation:** `rename_manual_record` targets an exact ID, normalizes the new name, rejects empty names or missing IDs, and preserves every other record. The Library UI offers stable numbered labels for duplicate titles, loads the chosen name into an editor, and writes the full validated record set before updating its signal. A failed save keeps the typed edit. The immutable history snapshot keeps the old display name for that past spin; cooldown still matches its ID after the underlying record is renamed.

- The new Rust test initially failed to compile with unresolved `rename_manual_record`. After implementation, `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **10/10**. The shared equal-title fixture verifies rename/save/reload by ID; the engine regression verifies a prior ID-linked history item still blocks the renamed game and leaves the other ID eligible. `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`, `cargo check --manifest-path apps/desktop/Cargo.toml --locked --features deep-shortcut-scan`, `cargo build --manifest-path apps/desktop/Cargo.toml --locked`, and `git diff --check` passed.
- Interactive Windows check began with no manual-store file. Two synthetic `Echo Harbor` records were added with distinct generated IDs. The rename selector displayed `(1)` and `(2)` as separate choices. Selecting `(1)` and saving `New Harbor` changed only the selected record's name in the version-1 file; both IDs remained exactly the same. After close/relaunch, the app showed two manual entries and a two-entry manual-only wheel labelled `Echo Harbor` and `New Harbor`. The app was closed and the exact synthetic file was removed only after its hash and both records matched the test-created state; absence was verified.

**Limits:** The Windows journey verifies edit selection and restart persistence, but it did not spin before renaming. The Rust regression covers prior-history cooldown association. Desktop played/completed controls and history/status persistence remain M02.01d2; full desktop state, upgrade recovery, and editing breadth remain M06.01/M05.01. Other operating systems, hosted CI, and the full web gate were not run in this Rust/UI-only chunk. No real library data or credential was written to fixtures or committed documentation.

## 2026-09-28 — M02.01d2 desktop status and history

**Task:** M02.01d2, M02.01d, and aggregate M02.01 (DONE); M05.01 and M06.01 remain open.
**Reason and dependency:** The version-1 desktop file held only manual IDs and names; played/completed signals did not exist, and spin history disappeared on restart. The identity gate required an exact-ID status transition and durable history without replacing legacy records or merging duplicate titles. This closes the M02.01d split while leaving broader editing and desktop state scope unchanged.
**Implementation:** A version-2 OS local app-data file holds manual records, mutually exclusive manual Played/Completed ID lists, and at most 30 spin-history snapshots. Startup loads version 2 or reads the version-1 manual file without modifying it. Validated saves use a same-directory temporary file, `sync_all`, and rename; a malformed or unsupported current file blocks writes instead of falling back to legacy data. Library status controls target the selected manual ID and save before changing signals. The wheel excludes statused IDs before cooldown, and spin completion and Clear History persist the whole state. Past history keeps its original name/numbered label while its ID continues to identify the current record.

- Before implementation, the new migration test failed to compile with unresolved `load_desktop_state_at` and `save_desktop_state_at`; the new engine exclusion test failed with unresolved `exclude_statused_games`. After implementation, `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **11/11**. The shared equal-title fixture covers version-1 migration, exact-ID Played → Completed transition, rename, two distinct IDs, history round trip, and legacy-file preservation. Tests reject conflicting status lists, malformed version-2 JSON, and an unsupported version without replacing prior files. `cargo fmt --check`, `cargo check --locked --features deep-shortcut-scan`, `cargo build --locked`, and `git diff --check` passed from `apps/desktop` where applicable.
- Interactive Windows check began with neither version-1 nor version-2 file. Two equal-title synthetic manual records created a version-2 file with distinct IDs. With scanned games off, the first spin selected `(1)` and saved its ID in history. Marking `(1)` Played removed it from the eligible wheel; the next spin selected `(2)` and added its distinct ID to history. Marking `(1)` Completed moved that ID out of Played, and renaming it `New Harbor` preserved its ID, Completed status, and the older history name snapshot. After close/relaunch, the selector showed `New Harbor` as Completed, the manual-only wheel contained exactly the other `Echo Harbor`, and both prior history entries remained visible. The on-disk file had two records, two history IDs, and only the renamed record's ID in Completed. The app was closed and the exact synthetic version-2 file was removed after a hash/content check; absence was verified. No user library file existed before this controlled check.

**Limits:** The UI journey exercised Windows and controlled manual entries; migration and corrupt/unsupported-file behavior were exercised in temporary-directory Rust tests, not by deliberately corrupting real app data. Desktop settings, imports, other exclusions, recovery controls, macOS/Linux behavior, and packaging remain M06.01 or later work. The web gate was not rerun because this chunk changed only Rust/Dioxus and documentation; its latest recorded result remains 19/19 unit and 22/22 Chromium. No live account, Gist credential, provider refresh, hosted CI, or public release was used. M02.02 can now begin from the completed identity contract.

## 2026-09-28 — M02.02a web provenance and portable sources

**Task:** M02.02a (DONE); M02.02 remains IN_PROGRESS, with M02.02b next.
**Reason and dependency:** Web history snapshots accepted arbitrary source strings, and a restore path cast them to `SourceId` after parsing. That allowed display labels to enter portable state despite the existing canonical source IDs. The web can observe a trend or a Steam import, but cannot verify whether a game is locally installed. Desktop scan evidence and label migration need a separate child; this split preserves the M02.02 parent criteria.
**Implementation:** The portable schema validates history source arrays and source-setting keys against canonical IDs. The restore path now carries typed IDs without its source-array cast. Web pool entries derive separate trend, Steam-import ownership, and unknown-installation observations from their merged source IDs. Winner card and modal disclose “trend listing only” or “in imported Steam library” while explicitly saying installation has not been checked. The source-ID and observation contract is documented in `contracts/README.md`. No credentials or machine paths were added to portable state.

- The first focused unit run failed because the new observation module did not exist. A later unit run failed **1/21** because a presentation-label key in portable `enabledSources` still parsed as valid; the schema fix made it reject such keys and weights. With pinned Node **22.23.3**/npm **10.9.9**, `npm run test:unit` then passed **21/21**. The existing legacy snapshot, restore-point, and credential-canary tests still passed.
- The first full `npm run ci:web` passed typecheck, **21/21** units, and build, but finished **23/24** Chromium: the new trend-only case received the committed feed instead of its routed one-game fixture. The provider test file now blocks service workers so interception is deterministic. The focused provider browser file passed **4/4**, and the repeated full `npm run ci:web` passed typecheck, **21/21** units, production build, and **24/24** Chromium. The two new browser cases used the same synthetic Steam App ID as trend-only and then trend plus imported-library evidence; the winner disclosure changed accordingly and never claimed installation.

**Limits:** The browser check used a synthetic feed and local synthetic import state, not a real Steam account or provider refresh. “Observed ownership” means the ID appeared in the imported Steam library response; it is not proof of current installation. The web has no installation scanner, so installation remains unknown. Desktop local history still uses presentation strings and scanning returns bare names; M02.02b owns that work. No live Gist credential round trip or hosted CI ran in this chunk.

## 2026-09-28 — M02.02b1 desktop history migration partial

**Task:** M02.02b1 (IN_PROGRESS); M02.02b and M02.02 remain open.
**Reason and dependency:** Desktop version-2 history contained only presentation source chains, while new spins need canonical source IDs. The scan pipeline still loses launcher and evidence details. M02.02b was split into b1 history migration and b2 scan observations so neither partial path is presented as full provenance parity.
**Implementation:** Added a `SourceId` enum serialized to the web contract's IDs. The desktop pool and immutable spin result carry source IDs separately from English display labels. New local state writes `desktop-state.v3.json`; loading prefers version 3, otherwise validates and migrates version 2 in memory, otherwise reads version-1 manual entries. Migration recognizes known labels, leaves unknown labels without inferred IDs, and preserves the original history display text. No old file is deleted or overwritten by migration; malformed current or version-2 state blocks fallback. No scanner roots or traversal behavior changed.

- The new regression first failed to compile because `SourceId`, `source_ids`, and the three-path loader did not exist. After implementation, `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **14/14**. Tests cover known/unknown label migration, canonical serialized IDs, version-3 save/reload, unchanged version-2 bytes, version-1 manual preservation, and malformed/unsupported version-2 rejection. `cargo fmt --check`, `cargo check --locked --features deep-shortcut-scan`, `cargo build --locked`, and `git diff --check` passed.
- A controlled Windows check was prepared with an exact synthetic version-2 file and no prior v1/v2/v3 file. Launching the rebuilt app through Computer Use was interrupted by a physical Escape before a UI observation or restart check. No UI behavior is claimed. A read-only process check found only the launched test executable; that process was stopped. The synthetic file's expected hash, version, ID, and history count were verified before removing that exact file. A final check found no v1/v2/v3 test state and no test process.

**Limits:** The required interactive restart and new-spin source-ID check were not run. M02.02b1 stays unchecked, and b2 still must retain conservative launcher scan evidence and make truthful desktop availability claims. The latest web gate remains 21/21 unit and 24/24 Chromium from the previous chunk; web source did not change here. No credentials, live provider refresh, hosted CI, or other-platform runtime were used.

## 2026-09-28 — M02.02b2 scan evidence and availability partial

**Task:** M02.02b2 (IN_PROGRESS); M02.02b1, M02.02b, and M02.02 remain open. **Implementation commit:** `18bd4ce9ed0b877ea196d6f2a321db8a9ee00ad2` on `codex/continuation-hardening`.

**Reason and dependency:** The desktop scanner reduced Steam/Epic manifests and launcher/common directories to bare names. That erased why a game was considered a local candidate and left the winner/history UI displaying source labels without an ownership or installation distinction. This checkpoint consumes b1's canonical source IDs. It changes no acceptance criteria, scan roots, or parent dependencies.

**Implementation:** The existing scan roots now produce in-memory candidates with launcher and evidence kind (manifest, directory name, and feature-gated shortcut name). Equal normalized names merge their evidence without producing extra scan candidates. The desktop pool and frozen spin retain that evidence in memory; saved version-3 history still contains only canonical source IDs and the existing display snapshot. A pure observation model treats trend listings as trends, Steam imports as reported ownership, and scans as unverified local installation candidates. The winner card, popup, history, and scan settings use conservative English/Spanish copy. History loaded after restart uses a generic candidate statement when detailed evidence is unavailable. No location or credential fields were added to a serializable type.

- The first `cargo test --manifest-path apps/desktop/Cargo.toml --locked` after adding the synthetic fixture failed compilation with **6 errors**: the Steam-root fixture helper, evidence types, and observation function did not exist, and directory scanning still returned strings.
- Final locked default Rust tests passed **20/20**. Locked tests with `--features deep-shortcut-scan` passed **20/20**, including the optional code path's compilation. `cargo fmt --manifest-path apps/desktop/Cargo.toml --check`, `cargo build --manifest-path apps/desktop/Cargo.toml --locked`, and `git diff --check` passed.
- The temporary fixture contains a synthetic Steam `appmanifest_10101.acf` and a generic child directory. Tests assert distinct launcher/evidence kinds and no temporary root in candidate debug output; a duplicate-name test checks merged evidence. A pool fixture distinguishes a trend plus Steam import from a same-title scan candidate, and its serialized history has no launcher or evidence field. Copy tests cover trend-only, imported, directory-candidate, generic persisted candidate, and unknown-source cases, including Spanish output and frozen winner evidence.

**Manual checks and limits:** No desktop UI journey was performed. The prior user stop of Computer Use remains in force; it was not retried. The b1 version-2 restart and b2 scan/winner/history journey still need interactive evidence before either child can be checked. Local candidate names can still collide across launchers, and no scanner proves an installation; identity policy and candidate quality remain later work. The web source did not change; its latest full gate remains **21/21** unit and **24/24** Chromium from the earlier checkpoint. No live Steam/Gist credentials, provider refresh, hosted CI, other-platform runtime, packaging, push, deployment, or release were used.

## 2026-09-28 — M02.03a versioned metadata contract

**Task:** M02.03a (DONE); M02.03b and aggregate M02.03 remain open. **Implementation commit:** `138454b9b1c81e5a717379d68cf26760499b6d21` on `codex/continuation-hardening`.

**Reason and dependency:** The shared feed was unversioned. It carried Steam `appId`, URL, platform, `priceUsd`, and `estimatedLength`, but lacked a source-native provider ID, explicit currency, metadata observation time, and estimate method/confidence. The desktop parser could decode many legacy fields, yet `map_contract_games` discards them. M02.03 was split at the wire boundary so parser compatibility and consumer propagation have separate evidence; its original acceptance and M04.04/M04.05 obligations remain unchanged.

**Implementation:** JSON Schema, Zod, and Rust now accept an additive version-1 feed while continuing to accept the existing unversioned feed. The shared synthetic fixture contains a source timestamp, Steam App ID and provider ID, URL, Windows/Linux platforms, EUR amount/currency, low-confidence genre estimate, and metadata observation time; a second game intentionally omits price and free status. Explicit unsupported versions fail, and invalid currency or negative amount is rejected. The contract does not convert EUR into USD or infer free status from absence.

- Before the fix, the new TypeScript fixture test failed **1/22** because `schemaVersion` was stripped; the Rust fixture failed compilation with **9 missing-field errors**. After implementation, `npm run typecheck`, `npm run test:unit` (**22/22**), and `npm run build` passed. The JSON Schema file parsed as JSON. `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **21/21**; `cargo fmt --check`, `cargo check --locked --features deep-shortcut-scan`, and `git diff --check` passed.
- Both parsers accept the prior unversioned identity fixture and preserve unknown price/free fields. The version-1 fixture retains the new fields. Changing its version to 99 fails in both languages; changing EUR to lowercase or amount to negative fails in both.

**Manual checks and limits:** This is a wire-decoder checkpoint with no UI behavior changed, so no interactive check was needed for this child. The production ingester still writes an unversioned feed with legacy price/duration behavior, and the desktop `GameItem` adapter still discards parsed metadata; M02.03b and M04.04 are open. The latest full browser gate remains the earlier **24/24** Chromium run; only typecheck, unit, and build ran in this chunk. No live providers, real library, credentials, hosted CI, push, deployment, or release were used.

## 2026-09-28 — M02.03b1 client metadata propagation

**Task:** M02.03b1 (DONE); M02.03b2, M02.03b, and M02.03 remain open. **Implementation commit:** `be1230f0d7e432e0051cd62ead596692a7133a80` on `codex/continuation-hardening`.

**Reason and dependency:** The version-1 fixture decoded in both languages, but the web pool omitted the new fields and source timestamps, while desktop `map_contract_games` kept only name/rank/score/App ID. The producer still has separate price and duration truth problems. b1 verifies consumer propagation without claiming that b2's producer is ready; the original b/parent and M04.04/M04.05 requirements remain unchanged.

**Implementation:** `useGamePoolData` now attaches each source's `fetchedAt` and retains source-specific provider IDs, URLs, platforms, price/currency, release/tags, metadata observation time, and length-estimate provenance alongside the merged pool fields. Its USD price comparison uses only an explicit USD amount or a legacy USD field without incompatible currency evidence; EUR and mixed-currency observations remain uncomparable. The Rust feed adapter carries the same metadata into `GameItem`, and the weighted pool keeps a separate observation per source. Desktop Steam import retains the Steam App ID as both canonical ID and source-native provider ID. No metadata is added to portable spin history.

- Before the fix, the web pool regression failed **1/23** because `providerId` was missing; Rust test compilation failed with **5 missing-field errors**. After implementation, `npm run typecheck`, `npm run test:unit` (**23/23**), and `npm run build` passed. `cargo test --manifest-path apps/desktop/Cargo.toml --locked` passed **22/22**; locked feature check, locked desktop build, final `cargo fmt --check`, and `git diff --check` passed. An intermediate format check reported one line-wrap difference, corrected by `cargo fmt` before the final passing check.
- The augmented shared fixture has one Steam App ID observed by SteamCharts and SteamDB with distinct provider IDs and source timestamps. Web and Rust tests assert both observations survive merging, platform/tag/release details stay intact, and an explicit EUR price keeps USD filtering unknown. A web regression also covers a legacy `priceUsd` beside EUR and the reverse USD-then-EUR source order. Rust import tests assert an App ID survives to the weighted pool.

**Manual checks and limits:** This child changes in-memory adapters but adds no new visible metadata control. The production feed remains unversioned and still has unsupported price/free/duration certainty; M02.03b2/M04.04 remain open. No browser or desktop interactive journey, live provider refresh, real Steam/Gist credential, hosted CI, other-platform runtime, packaging, push, deployment, or release ran. The latest full Chromium gate remains the earlier **24/24** run and is not claimed for this changed hook.

## 2026-09-28 — M02.03b2 offline version-1 producer

**Task:** M02.03b2 (DONE); M02.03b/M02.03 and M04.04/M04.05 remain open. **Reason and dependency:** The networked ingester still emitted an unversioned feed, treated missing itch.io price text as free, labeled every Steam amount USD, and returned a genre-derived duration without provenance. It also reused legacy fallback data with those unsupported claims. The version-1 wire and client adapters from M02.03a/b1 made producer output independently testable. No original acceptance criterion or later price/publication obligation was removed.

**Implementation:** Pure Steam and itch.io metadata parsers produce explicit USD/EUR amounts only from recognized inputs, leave missing/pay-what-you-want and unsupported currencies unknown, and label recognized genre guesses `genreHeuristic` with low confidence. Successful provider observations receive metadata timestamps; source fetches receive their own timestamps. Steam App IDs become source-native provider IDs, and invalid App-ID URL fragments are not promoted to IDs. The writer emits `schemaVersion: 1`, preserves version-1 cached observations on refresh failure, and strips unsupported legacy price/free/duration assertions before a cached legacy source enters a new feed. The Rust shared-feed adapter retains itch.io metadata even though the desktop wheel does not yet select that source.

- The first web unit run failed **1/24** because the new pure metadata module did not exist. A later focused Rust test failed compilation with **5 missing `OnlineData.itchio` field errors** before the adapter fix. After implementation, pinned Node **22.23.3**/npm **10.9.9** passed `typecheck`, **29/29** web units, and production `build`. Rust locked default tests passed **23/23**; the locked feature check, locked desktop build, and final `cargo fmt --check` passed. An intermediate Rust format check found one test layout difference, corrected with `cargo fmt`.
- Offline JSON and HTML fixtures cover Steam USD/EUR paid, explicit free, missing price, unsupported JPY, and a formatted-total disagreement; itch.io `$`/`€` minima, literal free, pay-what-you-want, and missing price; recognized and absent genre-duration estimates. A static version-1 producer fixture exactly matches the pure parser output, parses under Zod, reaches the web pool with unknowns intact, and reaches Rust `GameItem`/`OnlineData` with source and metadata times. Supported Steam entries also reach the Rust weighted pool.
- The actual producer `run` entrypoint wrote a temporary version-1 file using only stubbed responses for all provider requests. Zod decoded that emitted file. A second offline run preserved version-1 cached source times after simulated failures; a third run from a synthetic legacy cache removed fabricated legacy price/free/duration fields. The test removed its verified temporary directory. `node --check scripts/fetch-top-games.mjs` and `git diff --check` passed.

**Manual checks and limits:** No live provider request, browser or desktop interactive journey, real account/key, hosted CI, package, push, deployment, or release was used. The committed `public/data/top-games.json` is still the legacy unversioned feed. USD/EUR are the deliberately narrow interpreted Steam currencies; other currency amounts remain unknown. Itch.io amounts are observed minimums under [itch.io's pricing model](https://itch.io/docs/creators/pricing), not a promised final payment. Desktop itch.io decoding does not make it a selectable wheel source; that user-facing gap remains M06.05. M02.03b/M02.03 still need suitable changed user-path verification. M04.04 owns the fuller filter and user-override policy, and M04.05 owns publication validation. The earlier **24/24** Chromium result predates the changed web hook and is not claimed for this chunk.

## 2026-12-18 · Main integration and first checks

- 36aff6f (#79, #64) starts main from b4f8203 and enables both CI jobs. Only master retains automatic Pages publication. Pages consumes committed data. This change on main does not replace the scheduled or deployed workflow on master.
- 3c31738 (#74) passed Windows debug build, rustfmt and 26 locked Rust tests, including v3 migration, damaged primary and failed backup. Native restart and OS failure injection remain open.
- c4c207e (#53, #54) fixed 390×844 overflow from 610px to 390px and spin top from y≈1082 to y≈660. Inspected Chromium screenshots and exercised EN/ES at 320, 360, 390, 768, 1024, 1440 and 320 with doubled root font. Sheet Escape restores focus. Local Axe 4.10.3 did not reproduce the hosted onboarding violation. The light button now uses ivory on claret. Expanded theme and assistive technology checks remain.
- 3aab96b (#64) adds validation, failure-preserving provider refresh, bounded transport and PR verification. 30 web unit and 26 Rust tests passed. The old Pages build fetched independently from the reviewed feed. No live refresh, deployment or served-revision acceptance is claimed.
- 364c71a (#55, #57) integrated the selection fixtures, equal-mode precedence, explicit cooldown exhaustion and filter recovery. Passed typecheck, 35 unit tests, production build, 26 Chromium tests, Rust format, 28 Rust tests and Windows debug build. Desktop UI consumption and broader parity remain open.
- Hosted [Web CI job](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50350084830/job/155324779980) passed typecheck, unit and build, then failed at browser installation on unsupported Ubuntu 26.04. Pin Linux checks to 24.04 and verify the new hosted runs. Local Node 22.23.3, npm 10.9.9, Rust 1.93.1, Chromium 145.
