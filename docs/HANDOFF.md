# Game Room integration

[Roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) is the single completion checklist. The [live web app](https://optimumaf.github.io/WhatShouldIPlay/) was deployed from [44bcd9b](https://github.com/OptimumAF/WhatShouldIPlay/commit/44bcd9b94d79df42db89572a58c4bf573a774739) on [main](https://github.com/OptimumAF/WhatShouldIPlay/commits/main), now the default branch. The desktop package rehearsal remains at [7f30c42](https://github.com/OptimumAF/WhatShouldIPlay/commit/7f30c42). To include subsequent evidence updates, run `git fetch origin main` and `git rev-parse origin/main`. The protected historical branch `master` remains at b4f8203. No desktop release was published.

## Ownership and worktrees

- The coordinator owns reviews, integration, GitHub changes and validation in C:/Dev/Repositories/WhatShouldIPlay. No worker is active. Only the coordinator pushes main.
- The three Sol workers handed off their latest work in D:/Worktrees/wsip-installed-linux (feed, Linux package rehearsal), D:/Worktrees/wsip-installed-mac (desktop, macOS package rehearsal) and D:/Worktrees/wsip-web-edits (selection, catalog transactions and localization). Earlier worktrees and test evidence remain available. Use `git worktree list` for their exact revisions.
- The coordinator kept the v3 fixture producer isolated on codex/legacy-fixture in D:/Worktrees/wsip-legacy-fixture and the v0.2.4 comparison build at 824ad3e in D:/Worktrees/wsip-previous-v024. Preserve the test helper, generated lockfile and historical builds. The earlier 0.3.0 downloads are in D:/Dev/_Temp/wsip-hosted-50396717429. The latest rehearsal downloads use D:/Dev/_Temp/wsip-hosted-50401370522.

## Evidence on December 18, 2026

See the [verification log](verification-log.md) for individual results, [client matrix](feature-parity.md) for support and [candidate assessment](candidate-acceptance.md) for package identities and the remaining acceptance protocol. The earlier 0.3.0 rehearsal at 1924316 passed web, speech, visual and native build gates and all six packaging and rehearsal jobs. Windows ran the downloaded portable in ten scenarios. Linux performed a GTK choice and restart. macOS verified startup and save retention. Signing, notarization, Gatekeeper and interactive macOS usability remain outside that evidence.

[PR #90](https://github.com/OptimumAF/WhatShouldIPlay/pull/90) subsequently updated only the shared trend dataset. The integrated candidate at 7f30c42 includes per-provider protection against older and empty observations, even on the first desktop load. Its four push workflows passed. Local validation passed 115 web units, 222 browser journeys, 106 Rust tests in each configuration and a seven-part native check. The [repeat package rehearsal](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50401370522) also passed all six jobs, and the exact downloaded Windows portable passed 25 local phases. The candidate assessment now identifies those updated packages. Local Firefox could not write its Windows registry preference, so Firefox ran on GitHub. The [current checks](https://github.com/OptimumAF/WhatShouldIPlay/actions?query=branch%3Amain) follow the newest push. Any new distribution revision requires a fresh packaging rehearsal.

## December 19, 2026 UTC · Pages and feed

[Initial Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50419775415/job/155567199770) passed for #64 at db5b68c. The [publication record](https://optimumaf.github.io/WhatShouldIPlay/publication.json) and all 12 artifact files matched the public site. The live upgrade retained both synthetic games from a September tab. Both upgraded and new sessions completed offline picks. Local screenshots, the prior site, the published archive and the comparisons are under D:/Dev/_Temp/wsip-pages-db5b68c-20261219.

Manually dispatched refreshes and new PRs use `main`. The [December 19 refresh](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50427568756) opened [#93](https://github.com/OptimumAF/WhatShouldIPlay/pull/93) against 31d67e2. The PR contained only the feed. GitHub required a separate authorization to run CI. Check the exact head and review changes in provider coverage before merging. The detached verification worktree is D:/Worktrees/wsip-feed-93-c218d55. Local evidence is under D:/Dev/_Temp/wsip-refresh-50427568756. Publishing from `main` is a separate manual action. [PR #91](https://github.com/OptimumAF/WhatShouldIPlay/pull/91) was closed unmerged. The legacy deployment workflow is disabled. Use the manual workflows in the [release guide](RELEASING.md).

## CI follow-up on main

[96b3b37](https://github.com/OptimumAF/WhatShouldIPlay/commit/96b3b37833827063eb4cbb6c0644c7228ae78d4c) bounds the screen-reader helpers' shutdown after web and Linux native tests (#92). The [web journey](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50421028500) matched 35 speech checkpoints and the [native Linux job](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50421028432/job/155571098843) completed the pick, announcement and restart. This CI fix left the clients unchanged.

## December 19, 2026 UTC · Steam prices on main

[e25a48a](https://github.com/OptimumAF/WhatShouldIPlay/commit/e25a48a9e2cacfaa0d603663a87e438a33cad1ab) selects the US Steam storefront and checks price coverage before replacing the feed. The next [refresh](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50436297506/job/155621645210) produced [PR #95](https://github.com/OptimumAF/WhatShouldIPlay/pull/95), which merged at [1e72ac9](https://github.com/OptimumAF/WhatShouldIPlay/commit/1e72ac99d7d21f89c629dbf3f271298ade63b474) after all eight checks passed. The data file contains 24 USD observations across 16 apps. [PR #93](https://github.com/OptimumAF/WhatShouldIPlay/pull/93) was closed unmerged. Desktop package rehearsal evidence still applies to 7f30c42.

The corrected feed retains the previous itch.io observation after HTTP 429 and reports the Steam API fallback for SteamDB. Verify the source ages before any future authorized publication. The review worktree is D:/Worktrees/wsip-feed-95-d86b942. Store comparisons, browser screenshots and the desktop reader check are in D:/Dev/_Temp/wsip-steam-93-20261219.

The [manual Pages deployment](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/50440128956) published the corrected feed at 03:54 UTC. All 12 files and the site root matched the archive. Chromium displayed 24 prices matching the US store, preserved both test games through activation from db5b68c and repeated the price checks after an offline restart. The archive, screenshots and price comparisons are in D:/Dev/_Temp/wsip-live-48f252a-20261219.

## December 29, 2026 UTC · Feed and source controls

[PR #117](https://github.com/OptimumAF/WhatShouldIPlay/pull/117) merged at [b5994e6](https://github.com/OptimumAF/WhatShouldIPlay/commit/b5994e6687767f6cf89c7ddadd37902b74947fe6). The feed has 115 fresh observations, including 30 from itch.io. The source controls on both clients now report progress and recovery. See the [verification log](verification-log.md) for the parser change and price checks. The web UI review used [e2d50cf](https://github.com/OptimumAF/WhatShouldIPlay/commit/e2d50cfbe1ffd72ada33e593f07d75da248d9969). The [authorized manual deployment](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52637006322) updated Pages from 48f252a to [6a9941d](https://github.com/OptimumAF/WhatShouldIPlay/commit/6a9941d8b76ae0aa09d8a33be98e0b9018b56c58) at 23:29 UTC. Chromium upgraded the service worker and reopened offline with the saved games and prices. Live verification files are in D:/Dev/_Temp/wsip-pages-20261229-manual. No desktop release was published.

The coordinator used D:/Worktrees/wsip-feed-parser for the parser and web UI and D:/Worktrees/wsip-proof-117 for the Windows build at the exact PR head. The Sol desktop worker completed the handoff from D:/Worktrees/wsip-native-sources. Verification files are under D:/Dev/_Temp/wsip-itch-20261229 and D:/Dev/_Temp/wsip-sources-6c11b9f. The local install check stopped after npm replaced the primary junction. The coordinator preserved the generated tree on D:, restored the original link and checked 12,352 file names and sizes. Keep main-deps.log, generated-inventory.txt and restored-links-and-publication.log alongside the retained files. Run clean npm installs in a physical D: worktree. Installing over the primary checkout’s node_modules junction can detach it.

All project workflows now require manual dispatch. Run refresh, checks, review and deployment separately as described in the [release guide](RELEASING.md). No schedule renews stale observations. The nine active workflows include a read-only dependency report. Keep the seven retired workflow IDs disabled across refs.

[Keyboard follow-up #118](https://github.com/OptimumAF/WhatShouldIPlay/issues/118) was held for the next manual rollout after 6a9941d.

## December 30, 2026 UTC · Five remaining issues

The latest integrated application revision on main is [7f05bca](https://github.com/OptimumAF/WhatShouldIPlay/commit/7f05bca3bbf73fb454b83ebcf3aceea013a4f7cb). [0808c8b](https://github.com/OptimumAF/WhatShouldIPlay/commit/0808c8be43a3888bb0007d85d35066559ff5e2df) includes the subsequent test and session materials. Use the remote lookup above for the tip including this record. The [verification log](verification-log.md) links the manual runs and records coverage by issue. There were no deployments or new packages.

The three Sol handoffs used D:/Worktrees/wsip-final-steam69 (#69), wsip-final-gist73 (#73) and wsip-final-group85 (#85). The coordinator owned wsip-final-review83, wsip-final-native86 and wsip-final-integrated under the same parent. The Steam harness changes in the integrated checkout were copied byte for byte into 0808c8b. Leave the worktrees and local evidence intact. No workers remain active.

Windows results are under D:/Worktrees/wsip-final-integrated/test-results/native-quality in run-8fa0b705 (couch), run-0b1a02f6 (group), run-f29887eb (journey and restart) and run-bb9a9363 (Steam import and restart). The dedicated Windows harness option is `-Only steam-import`. Build and browser evidence, including first failures and successful reruns, is in D:/Dev/_Temp/wsip-remaining-20261229. Keep those reports and screenshots for acceptance review. All four manual validation workflows passed. Only the macOS job needed a manual retry after a hosted capacity cancellation. No live account or participant results were collected.

## December 30, 2026 UTC · Manual Pages deployment

[93e24e6](https://github.com/OptimumAF/WhatShouldIPlay/commit/93e24e6c6752200ad37c45ae2ef3b44860c1d981) was the previous deployment. [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52647385725/job/162924329136), US price comparisons, Firefox keyboard retry and the Chromium update from 6a9941d through offline restart and reconnect passed. See the [verification log](verification-log.md) and D:/Dev/_Temp/wsip-pages-93e24e6-20261230. The deployment reused the reviewed feed. Future checks, refreshes and deployments remain manual. The earlier desktop rehearsal and outstanding acceptance requirements are unchanged.

## December 30, 2026 UTC · Valve rankings and Steam prices

[PR #120](https://github.com/OptimumAF/WhatShouldIPlay/pull/120) merged at [40fde20](https://github.com/OptimumAF/WhatShouldIPlay/commit/40fde2067bc8d6b1d180800aa1e07b27d47f7523) after all eight checks passed. [Pages verification](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52653599431/job/162945133182) passed. The public feed has 115 fresh entries, including 30 from Valve in the SteamDB slot. All six Actions runs for this update were started by hand. Keep refreshes on main. The coordinator retained the feed, price comparisons, Pages artifact and browser evidence under D:/Dev/_Temp/wsip-valve-20261230. See the [verification log](verification-log.md). Desktop distribution remains on hold.

## December 30, 2026 UTC · Local Steam scans

The [desktop scanner](https://github.com/OptimumAF/WhatShouldIPlay/commit/2e919d3d395d9b2f2302cdd4dba0684aa3f62ce0) and [browser import](https://github.com/OptimumAF/WhatShouldIPlay/commit/1ea10bc881a9e160db3e416433e3242cce25b037) are on main. [Evidence for #69](verification-log.md#local-steam-scans) includes real local files and synthetic restart tests. Desktop API access stays optional and unverified against a live account. The [manual Pages rollout](https://github.com/OptimumAF/WhatShouldIPlay/actions/runs/52693822612/job/163077060527) passed on December 30 at 06:21 UTC. See the [live scan and offline checks](verification-log.md#local-steam-scanning-on-pages) for the artifact digest and tested scope. The coordinator retained the evidence at D:/Dev/_Temp/wsip-pages-local69-a9ba01f. All jobs remain manual. No desktop distribution was published.

Sol completed discovery, UI and storage in D:/Worktrees/wsip-steam69-libraries, wsip-steam69-preview and wsip-steam69-store respectively. The coordinator integrated the three changes, implemented web scanning and reviewed the Windows candidate in wsip-local69-validation under the same parent. The scripts and test cases there match main. Retain release runs run-e5c63751 and run-97653ccc under its test-results/native-quality directory and D:/Dev/_Temp/wsip-local69-20261230. No worker owns outstanding code.

## Open evidence and next actions

Use #49 for completed work across all phases. Five tickets still require external evidence or authorization.

- **#73** Authorize a disposable unlisted Gist write and use a temporary Gist-scoped token locally. Exercise concurrent changes and disconnect. Remote history remains after disconnect.
- **#83 and #85** The solo and automated runs found and resolved #88 and #89. The five-person unaided measure and the two-person pass-and-play observation still require consenting participants or anonymized results. Use the same group for both. No outside contact was made.
- **#86** Confirm an actual controller at seated distance, including repeat, disconnect, exit and a separately approved safe open or game launch. Windows evidence uses simulated Gamepad API input.
- **#119** [70205ba](https://github.com/OptimumAF/WhatShouldIPlay/commit/70205bab2ea6cf0b059d6b71ea10966187bed2ae) removes automatic requests to SteamDB and supports a [manual authorized snapshot](DEVELOPMENT.md#steamdb-rankings). A genuine observation with redistribution rights is outstanding. The coordinator tested locally against live providers and saved the candidate, Store results and logs under D:/Dev/_Temp/wsip-steamdb-20261230. The subsequent Pages deployment uses Valve's fallback. We sent the partnership request on December 30, 2026 UTC and are [waiting for SteamDB’s response](https://github.com/OptimumAF/WhatShouldIPlay/issues/119). Keep using Valve’s fallback until permission and a genuine observation are verified.

Keep desktop distribution on hold. Follow [release and rollback](RELEASING.md) for future authorized rollouts.
