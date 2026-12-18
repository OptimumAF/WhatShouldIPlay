# Game Room integration

[Roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) tracks completion. [Live main revision](https://github.com/OptimumAF/WhatShouldIPlay/commits/main) is the integration line. Run `git fetch origin main` then `git rev-parse origin/main` to identify it. The default branch remains master. No deployment, release or tag is authorized.

## Working assignments

- Coordinator in D:/Dev/Repositories/WhatShouldIPlay owns main, React experience, design system, integration, review, validation and issue evidence.
- Sol in D:/Worktrees/wsip-selection owns codex/selection for #87, #84, #85 and Steam file import.
- Sol in D:/Worktrees/wsip-desktop owns codex/desktop for #74, #75 and native parity.
- Sol in D:/Worktrees/wsip-feed owns codex/feed for provider metadata, #80 and #82.

## December 18 checkpoint

Last integrated product revision 6205ae5. [Verification log](verification-log.md) records shared selection acceptance and ongoing work. #55 has matching web and native fixtures plus user-path evidence. Recheck the live #49 checklist for closures. The workspace, providers, offline updates, permissions, native scan, profiles and category rules have landed in stages. Next integrate the web Game Room shell, Tonight and Library category controls, onboarding and action journeys. Follow the current checklist through #87, including all P2 work.

SSH push works. The issue connector requires unavailable interactive approval, so roadmap updates use the signed-in browser. Local Firefox launch hit a Windows registry error. Use the hosted browser matrix as well as local Chromium and WebKit. Live release, publication, real account sync, signing and participant testing are separate from fixture evidence. No deployment or default-branch change.
