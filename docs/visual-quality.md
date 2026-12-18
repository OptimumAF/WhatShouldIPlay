# Visual and performance acceptance (#80)

The quality suite operates on the production web build with synthetic local profiles, intercepted source feeds and provider artwork failures. It is separate from the functional Playwright matrix and does not contact an external provider or use the owner's library.

## Review and compare

Use the pinned Node/npm runtime, install the matching Playwright Chromium browser and build the committed data. From the repository root:

```bash
node node_modules/@playwright/test/cli.js test --config playwright.quality.config.ts
```

The screenshot suite covers 1440×900 and 390×844, English and Spanish, light/dark/high-contrast, onboarding, Tonight, Library, catalog details, Journal, each Settings subsection, cloud sync, result, empty library and success/loading/error trend requests. It tests focus on task navigation and inside the mobile Settings sheet, Escape and focus return, result dismissal and focus return, reduced motion, mobile primary action visibility, horizontal overflow and initial layout shift. It searches a fictional provider title, checks that artwork is not requested before explicit opt-in, intercepts a 404 after opt-in, and verifies that the placeholder keeps its reserved size. The long-title and artwork-failure fixtures are fictional. Reports go to `test-results/quality`; set `WSIP_QUALITY_OUTPUT_DIR` to a distinct directory to retain prior local-run evidence.

Review the generated screenshots against the Game Room design before approving a baseline. Check long titles, empty and error states, image placeholders, reserved artwork dimensions, typography, theme contrast and focus states.

Once approved, generate the baseline under `tests/quality/baselines` on the pinned Chromium/runner platform:

```bash
WSIP_VISUAL_COMPARE=1 node node_modules/@playwright/test/cli.js test --config playwright.quality.config.ts --grep "visual" --update-snapshots
```

Commit the reviewed baselines with an explanation of the intentional visual changes. CI will compare subsequent builds using the same runner family. A missing reference fails CI. Local runs without WSIP_VISUAL_COMPARE record candidates for review. Never update baselines solely to silence a failing test.

## Browser performance

Controlled manual imports of 100, 1,000 and 5,000 titles exercise actual paste/add, catalog search, transition to the wheel, and a concrete draw with a result. The script reports import event-to-next-paint and persistence times, repeated filter medians, wheel navigation and draw times, rendered wheel labels, DOM size, layout shifts and main-thread long tasks. Each report records browser, Node, runner OS, CPU, memory, viewport and exact fixture size.

The 100-entry catalog is the typical interactive reference for the initial 100 ms median filter budget. Larger libraries record the same measurements, including any interaction above 100 ms. Investigate main-thread tasks over 50 ms and measured large-library delays using the actual report. The scope and hardware are important, so measurements on a hosted runner or a local Windows machine must be identified independently. Catalog rows are deliberately bounded to 40 and wheel labels to 8 for the three large-library fixtures. The initial layout-shift budget is 0.1. Small inputs use normal Playwright fill. Bulk lists exercise the React paste handler with a synthetic clipboard event because fill bypasses the paste event. The suite asserts the event was handled and the complete input is present before pressing Add. The diagnostic threshold is five seconds for placing a bulk list in the textarea. No OS clipboard data is read or changed.

### Local browser evidence, 2026-12-18

Test worktree revision `33388b5` includes product revision `f3a1fc5` (Library polish at `6081548`). The 15 visual/state cases passed in all English and Spanish theme/viewport variants. The first combined run passed 17 of 18; the 5,000-title case exceeded a 15-second Playwright `fill` timeout before clicking Add. The separate instrumented performance run passed all three sizes. Both the first failure and retry are retained in the local run artifacts. The screenshots are capture candidates awaiting independent design approval.

Windows, Intel Core Ultra 7 270K Plus (24 logical processors, approximately 68 GB memory), Chromium 145.0.7632.6, Node 22.23.3, 1440×900, single worker, local production preview. Measured values in milliseconds:

| Entries | Browser fill ready | Input event to paint | Add event to paint | Add to persisted | Filter median | Wheel nav to paint | Result visible |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 95 | 22 | 28 | 312 | 25 | 24 | 303 |
| 1,000 | 869 | 21 | 50 | 138 | 24 | 22 | 306 |
| 5,000 | 26,286 | 76 | 142 | 236 | 28 | 22 | 367 |

The 5,000-title case recorded long tasks of 26,203 ms and 122 ms. The 1,000-title case recorded 814 ms, and the 100-title case recorded none. Every run rendered eight wheel labels and non-input layout shift 0.00026. The same synthetic text inserted by `locator.fill` into a bare HTML textarea without the application took 587 ms for 1,000 titles and 21,516 ms for 5,000. This identifies a substantial automation/browser text insertion cost. The fill numbers should be interpreted as browser automation timings; real system-clipboard paste latency remains unknown. The 142 ms Add interaction and subsequent 122 ms task at 5,000 entries remain application performance observations.

A subsequent complete run passed the three performance cases and the twelve theme/language/viewport journeys. It exposed a misplaced test locator for the global error notice (the application renders it outside the mobile Settings sheet). Correcting the locator left the error assertion intact, and the three empty/loading/error journeys passed on their focused rerun. The final 5,000-entry measurement was 29,042 ms browser fill, 143 ms Add event to paint, 21 ms median filter and 383 ms to visible result.

### Bulk paste follow-up

On the same local Windows reference system the 5,000-line Chromium fill exceeded 50 seconds in a later run. In both onboarding and Library, multiline pastes of 4,096 characters or more now replace the selected range in a single operation. Smaller edits keep native insertion. Bulk replacement can reset the native text undo stack. The title draft remains editable before adding the games.

The synthetic clipboard event took 80 ms for 1,000 entries and 108 ms for 5,000 through input verification. Add took 59 and 152 ms to paint and 112 and 243 ms to persist. The 5,000-entry Add still included a 141 ms main-thread task. Filtering medians were 20, 23 and 31 ms at the three sizes. OS clipboard latency and WebDriver insertText are separate paths.

## Native reference

Native performance requires the matching Rust toolchain and real engine tests at the same three fixture sizes. The native Dioxus interface needs separate captured Windows/Linux/macOS review evidence and clean user-path runs. Browser screenshots cannot establish native parity, layout, signing or install behavior. Record the native measured engine output and the platform limitations in the verification log alongside the matching source revision.

The existing Desktop build matrix runs the timing test with `--nocapture` after its normal Rust behavior gate and uploads a dedicated `native-performance-{platform}-{run}` artifact containing source revision, runner/toolchain details and the benchmark output. This uses the existing platform build and keeps executable/checksum artifact paths stable.

The native engine test `engine::tests::synthetic_large_pool_timings` at revision `5e40009b1237abb9629934b897d389ec44a5314f` was run with `cargo test --locked synthetic_large_pool_timings -- --nocapture`, Rust 1.93.1, an Intel Core Ultra 7 270K Plus (24 logical processors), Windows NT 10.0.26300.0, debug test build. It uses the real pool builder, category filter and derive path.

| Synthetic entries | Eligible after filtering | Build (ms) | Category filter (ms) | Derive (ms) |
|---:|---:|---:|---:|---:|
| 100 | 50 | 0.600 | 1.303 | 0.196 |
| 1,000 | 500 | 3.912 | 3.997 | 0.944 |
| 5,000 | 2,500 | 17.582 | 17.524 | 4.585 |

The measured revision indexes category aliases and bounds native catalog pages. These single-machine debug timings describe engine computation. Native WebView layout, input latency and animation were outside this test.

## Hosted Chromium reference · December 18, 2026

The first 201 references under `tests/quality/baselines/chromium` come from [7b66cbf on Ubuntu 24.04](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50377211199). Compared with f45f74f, 110 files were byte-identical. The larger differences were the newly localized personal/provider tag wording and wrapping in advanced filters. Source details now use translated content types. The visible build stamp also changes between commits. The existing 0.5% pixel allowance applies per view.

Review covered the two languages, three themes and both widths. The small screen places the pick button below the dial, keeps the two category controls within the viewport and shows result actions without a cover blocking the title. The wider layout aligns the text and pool with the recessed dial. The overlay, foreground close control, raised secondary actions and paper boundaries stay distinct. The high-contrast design uses visible outlines. Long names wrap in the compact catalog. The missing provider cover retains a monogram. Settings opens with content, and the Spanish filter labels wrap above the aligned inputs. Reviewed empty, failed and loading conditions separately. The controlled clock and seeded selection keep results repeatable. All game names in these captures are test inputs.

Hosted Chromium 145.0.7632.6, Node 22.23.3, AMD EPYC 7763, four reported logical processors, 16.76 GB, 1440×900. At 100, 1,000 and 5,000 records the filter medians were 29, 30 and 38 ms. Wheel navigation took 24, 23 and 31 ms. Add to persisted took 146, 193 and 358 ms. The slowest task was 251 ms during the 5,000-title run. Bulk Add, persisting complete records and drawing from the entire pool still cost more than filtering 40 rendered rows. These are reference measurements. They do not predict performance on other machines.

## Windows WebView2 reference · December 18, 2026

Run the [native harness](../tests/native-quality/README.md) against an isolated executable. On Windows 10.0.26300, Core Ultra 7 270K Plus, 24 logical processors and WebView2 159.0.4402.55, coordinator run a4e3222b passed all seven phases. The large catalogs used a 1208×821 content area. Search included a two-frame paint wait.

| Records | Library open (ms) | Median filter (ms) | Tonight open (ms) | Result (ms) |
|---:|---:|---:|---:|---:|
| 100 | 97.8 | 27.4 | 48.7 | 310.9 |
| 1,000 | 118.4 | 38.0 | 55.9 | 80.3 |
| 5,000 | 249.4 | 40.7 | 86.8 | 177.7 |

At 5,000, a 143 ms task occurred on entering Library and two tasks of 61 and 86 ms occurred during the instant draw. Filtering stayed under the reference budget with 40 rendered rows. Before paging, filtering the same large set took about 3,091 ms. The earlier 0.648 shift after four seconds was traced to focused result reveal scrolling the dial and preview away. No startup image or font change was involved.

WebView text insertion via CDP in e1614ad4 took 134 seconds for 5,000 lines. A single input event took 74 ms in 71a9e5b7. The long-list paste handler updates the selection in one operation. In 5a7bded9 a synthetic clipboard event took 83 ms to populate the field and 363 ms elapsed from Add to persistence of all 5,000 titles. A draw then reported 0.02% odds. Neither method reads or writes the Windows clipboard. System clipboard latency is unmeasured.

## Expanded review on fe0ae77

[Hosted recording](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50387550749) captured 492 unique frames on Ubuntu. The original comparison correctly failed six wide Tonight views. The new live count has a persistent place in the category grid. It adds one gap before the session controls and keeps the dial, primary action and category headings in place. The Spanish journal now groups its 1.000-event retention count. These six Tonight and six journal references were updated. The other 189 original references were retained.

The additional 291 references exercise session previews and invalid values, shortlist, group setup, intersection recovery and result, opt-in share and challenge previews, received and malformed links, duplicate paste, Steam and backup previews and errors. Empty, failed and loading views now cover both languages, widths and all three themes. Reviewed samples across the matrix include narrow Spanish dark and high contrast and wide English paper layouts. The consent box remains separate from the copy action, keyboard focus stands out on the active field, long group titles wrap, the preview stays readable above the sticky sheet controls and the group result remains distinct from personal choices. Operating-system file controls use the browser locale. Data in the references is fictional.

## Regression after the odds clarification

The [7b36e7a comparison](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50392313242) used Chromium 145.0.7632.6, Ubuntu, Node 22.23.3, Intel Xeon 6975P-C and a 1440 × 900 performance viewport. Medians over five search samples were 25, 24 and 22 ms at 100, 1,000 and 5,000 rows. At 5,000 entries paste-to-ready was 122 ms, import-to-persistence was 303 ms and draw-to-result was 161 ms. The 100 ms target applies to median search time on this reference setup. The smaller-pool measurements illustrate the variation from frame scheduling. All 492 references matched within the checked-in budgets without a baseline update.
