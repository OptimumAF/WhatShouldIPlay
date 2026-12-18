# Game Room integration

[Roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) is the completion checklist. Run `git fetch origin main` then `git rev-parse origin/main` for the current [integration branch](https://github.com/OptimumAF/WhatShouldIPlay/commits/main).

## Ownership

- Coordinator in D:/Dev/Repositories/WhatShouldIPlay owns main, product design, web integration, native social tools, validation and issue evidence.
- Sol in D:/Worktrees/wsip-desktop on codex/desktop owns native persistence, UI and platform integration.
- Sol in D:/Worktrees/wsip-storage on codex/storage owns web persistence, PWA and notifications. The social handoff is in wsip-social on codex/social.
- Sol in D:/Worktrees/wsip-parity on codex/parity owns cross-client portable state and profiles. The quality handoff is in wsip-quality on codex/quality.
- Earlier integrated worker branches remain in wsip-selection, wsip-catalog and wsip-feed. No worker pushes main.

## December 18 checkpoint

Latest integrated product revision 0bc8bab. The [verification log](verification-log.md) records web and Windows evidence. Use [#49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) for live ticket status. #55 is verified and checked off. The staged shared feed is on main. The default branch remains master and separate publication approval is required to change the live site.

Current work includes the cross-client library and profile checks, local sync failure recovery, social tools, native interaction and visual/performance evidence. Reconcile each completion against #49. Review actual workflows, theme states and native UI before release. The owner requested that the coordinator perform the #83 walkthrough. Track those timings separately from the five-participant criterion.

SSH push works. GitHub issue edits use the signed-in browser because the connector requires unavailable interactive approval. Both hosted workflows passed at 050c4e2. Later builds can supersede queued desktop builds. Verify the exact SHA before assigning CI evidence. Local Firefox failed before page load on Windows registry access. Hosted Firefox, local Chromium and local WebKit are available. Account round trips, publication, controller hardware, platform signing and independent participant evidence remain separate from fixture results.
