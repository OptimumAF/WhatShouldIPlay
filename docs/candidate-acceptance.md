# Game Room 0.3.0 candidate assessment

**Web published December 30, 2026 UTC. Desktop distribution remains on hold.** The owner authorized the [live web app](https://optimumaf.github.io/WhatShouldIPlay/) at [40fde20](https://github.com/OptimumAF/WhatShouldIPlay/commit/40fde2067bc8d6b1d180800aa1e07b27d47f7523). It serves the four fresh lists and verified Steam prices from [PR #120](https://github.com/OptimumAF/WhatShouldIPlay/pull/120). The SteamDB slot uses Valve's Most Played rankings. The desktop rehearsal used an earlier feed.

The reviewed desktop candidate is [7f30c420aa8caaad42fe0e4d334e082147765a34](https://github.com/OptimumAF/WhatShouldIPlay/commit/7f30c420aa8caaad42fe0e4d334e082147765a34). Version 0.3.0 distinguishes this work from the previous public Windows tag v0.2.4. This build replaces the earlier 1924316 rehearsal. It includes the December feed from [PR #90](https://github.com/OptimumAF/WhatShouldIPlay/pull/90) and protections against replacing good provider observations with older or empty results. A new release revision requires its own checks, packages and approval.

[Roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) owns acceptance for all phases. [Client support](feature-parity.md) defines available features. [The log](verification-log.md) records failures as well as passes. The core under review is local choice without an account, explanation of the result, library editing, session rules, shortlist, journal, recovery and portable backup. The web build supports offline reopening after a complete cache. Desktop provides a local workspace, scan review and platform-specific launch controls. No open roadmap item has been waived.

The December 30 [engineering checks](verification-log.md) used [7f05bca](https://github.com/OptimumAF/WhatShouldIPlay/commit/7f05bca3bbf73fb454b83ebcf3aceea013a4f7cb) on main. They cover the newer Steam import, Gist conflict, group membership and controller fixes. Use this code or a verified successor for the [individual and group sessions](usability-session.md). The published web app includes the browser changes. The earlier desktop package predates these changes.

## Candidate evidence

| Target | Evidence | Limits |
|---|---|---|
| Live Pages at 40fde20 | [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52653599431/job/162945133182), independent root and 12-file comparison, all four lists and 23 US price observations. Chromium upgraded from 93e24e6 and reopened offline. | The chart in the SteamDB slot is from Valve. A genuine SteamDB observation still needs authorization. |
| Previous Pages at 93e24e6 | [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52647385725/job/162924329136), root and all 12 files, all four lists and 23 US price observations. Firefox retry retained keyboard focus. Chromium updated from 6a9941d and reopened offline. | The feed was collected December 29. Refresh and deployment remain separate manual actions. |
| Previous Pages at 6a9941d | [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52637006322/job/162889511538) and direct byte comparison of the root and all 12 files passed. The controller changed after explicit activation from 48f252a. Both saved games, all four lists and a paid observation were available after an offline Chromium restart. | Test library. Feed publication and deployment require separate manual runs. |
| Previous Pages at 48f252a | [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50440128956/job/155634402109) and independent comparison of all 12 files and the site root. A fresh session and an upgrade from db5b68c verified the Steam prices. Offline restart and 360 px Chromium and WebKit checks passed. | Synthetic local libraries. No physical device or participant claim. |
| December 18 web rehearsal | [Web CI](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401289413), [Orca](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401289367) and [visual comparison](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401289438). Desktop and narrow viewports, Chromium, Firefox, WebKit, keyboard, reduced motion, Axe and Lighthouse. | Browser engine coverage excludes actual phones and Safari hardware. The published artifact has a separate verification record above. |
| Windows x64 portable | [Clean Server 2022 rehearsal](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401370522/job/155508307509) and local Windows build 26300. First pick, legacy upgrade, receipt, settings and history after restart and rollback. | Unsigned. Server 2025 could build the app but could not expose the test endpoint. No SmartScreen or trusted signing claim. |
| Linux x64 Debian package | [Ubuntu 24.04](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401370522/job/155508307478). Install, reinstall, remove, restore, native selection and restart on an isolated display. | Package dependencies and desktop entry checked. Other distributions and interactive desktop sessions are outside this evidence. |
| macOS ARM64 bundle | [macOS 26.7.3](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401370522/job/155508307461). Archive, plist, executable, writer lease, clean and historical profiles, staged replacement, removal and restored saves. | Startup did not write v4 over v3. Interactive migration, Gatekeeper, VoiceOver, signature and notarization need separate verification. |

The [nonpublishing run](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401370522) verifies provenance on the packages, manifests and checksums. Reviewed SHA-256 values follow.

| Candidate | SHA-256 |
|---|---|
| Windows portable | `8c40e3f315f15f83f882040e7e014a954f1a3a55f557c88621615b57627b356a` |
| Linux deb | `e92a18563f8326a2e803b4f1bbe3e9c064b6695de13b4ab45a84a89244e7c18c` |
| macOS app archive | `c2c29e2328206f7ddd8cb59960f01e09753cd3415cf39fe21a507a98f8b94967` |

The last published tag was Windows only. Its older in-memory manual list cannot be recovered after quitting. The local upgrade check used the tag's source build, a genuine v3 save produced by the later b4f8203 writer and the downloaded 0.3.0 Windows candidate. The historical release download had a temporary certificate with an untrusted chain. No trust settings were changed. Linux and macOS used same-candidate replacement. See [the release procedure](RELEASING.md) for the distinctions and rollback instructions.

## Visual review

- Tonight has a distinct wheel well, one prominent draw action, readable next-draw counts and a foreground receipt. Long names wrap. The last receipt keeps its own odds after cooldown. Empty, unavailable and unknown-data states retain a route back to the library or filters.
- Library keeps search, categories and source evidence above the catalog. Details, duplicate review and destructive confirmations preserve focus. Missing artwork reserves its space. Windows list and grid paging cap the visible rows.
- Journal distinguishes the original choice from intent and progress. Receipt sources remain readable after migration. Light, dark and high-contrast layouts keep the status and undo actions legible.
- Settings groups rules, providers, import, backup and optional services. The mobile sheet keeps the main controls reachable. Error and recovery text fits the narrow Spanish layout. File controls can use the system locale.
- The [492 reviewed references](visual-quality.md) also cover onboarding, shortlist, participant setup, group consent, share and challenge previews, errors, loading and empty states. Windows evidence covers keyboard and simulated controller focus, language switching and enlarged text. Linux receipt screenshots show the chosen game before and after restart. Early window-map captures precede rendering and were excluded from visual conclusions.

## Unaided acceptance session

Use the [individual prompts, group exercise and anonymous response form](usability-session.md) with the [synthetic Steam file](session-steam.csv). No outside participants have been tested. A solo agent walkthrough and scripted journeys exercised the tasks. A solo Chrome pass took 10.481 seconds to reach a result and exposed ambiguous odds, fixed in #88. Scripted walkthrough times include automation and animation differences. Neither contributes a participant score. No release-readiness threshold has been passed on that basis.

Use a new disposable profile for each approved participant. Record the build, client, input method, viewport, language and anonymous row ID. Use fictional titles and a synthetic Steam file. Never collect credentials, personal libraries or account identifiers. No recording, telemetry or outreach is necessary. Give one task at a time without naming the control or demonstrating it.

1. **First choice.** From entry, choose among three given titles without an account or online suggestions. Stop the timer at the first useful result the participant can identify.
2. **Library.** Add a fourth title, preview the supplied Steam file, cancel once and merge it. Verify the original games remain.
3. **Constraints.** Mark one game suitable for a short session. Select a game that fits a 30-minute evening and explain why it qualified.
4. **Result.** Decide to play, find the decision again and distinguish intent from completed play. Check that the displayed odds describe the same choice.
5. **Recovery.** Apply a rule that leaves no candidate, identify the reason, restore a viable pool and make another choice.
6. **Backup.** Prepare a local backup. Preview it, cancel without data loss, then restore in a disposable second workspace and find the original games.

Use U for unaided, H for help and F for failure or abandonment. Keep missing observations blank. Record failures even if a retry succeeds. For the first-pick median, order all five times with failed or assisted attempts counted as over target. Require at least four of five participants completing all six tasks unaided and a median strictly under 60 seconds. Report platform-specific findings separately. Stop release review for data loss, an inaccessible core action or an unexplained incorrect choice, even if the timing target passes.

| ID | Client and setup | Seconds | 1 | 2 | 3 | 4 | 5 | 6 | Observation and issue |
|---|---|---:|---|---|---|---|---|---|---|
| A | | | | | | | | | |
| B | | | | | | | | | |
| C | | | | | | | | | |
| D | | | | | | | | | |
| E | | | | | | | | | |

## Remaining live checks

- **#69** uses [local Steam scans](verification-log.md#local-steam-scans) for the primary journey. No account is needed. Desktop Web API import is optional. Testing it against a live account still needs separate consent and a session key entered locally. Record counts and outcomes only.
- **#73** requires separate permission and a disposable Gist-scoped token entered locally. Use synthetic data, preview the payload, push, pull in a second session, diverge, cancel, reconcile and disconnect. Record only results. Disconnect leaves the unlisted remote and history intact. See [sync limits](cloud-sync.md).
- **#85** needs two or more approved people on one device. Give each a different library with overlapping fictional titles, different platforms and incomplete player counts. Check that they can explain an empty result, supply crossplay evidence, remove a member, renew consent, use the visible vetoes and accept or cancel. End the session and verify no participant data in a backup. The automated group used two simulated roles.
- **#86** requires a physical standard-mapped controller and a normal seated viewing distance. Record OS, WebView, controller, display and distance. Try directions, confirm, held input, Back, detail focus, disconnect, keyboard recovery and exit. Confirm an approved safe open action or an explicitly permitted installed Steam title exactly once. No real game was started.

For **#83**, attach anonymized observations to the acceptance record, review every open finding with the owner and obtain a decision on distribution scope. Signing, desktop distribution terms and further public rollouts require separate authorization. Follow [release and rollback](RELEASING.md) and retain the previous approved bytes until post-release checks pass.
