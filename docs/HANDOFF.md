# Game Room integration

[Roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) is the authoritative completion checklist. The latest product revision at this checkpoint is 7b66cbf on [main](https://github.com/OptimumAF/WhatShouldIPlay/commits/main). Run `git fetch origin main` and `git rev-parse origin/main` for the exact current revision. The original default remains master. Pages and scheduled workflows on the default branch are separate from this integration work.

## Ownership on December 18

- The coordinator owns main in D:/Dev/Repositories/WhatShouldIPlay and handles reviews, client integration, product design, CI, pushes and GitHub issue updates.
- Sol on codex/native-locale in D:/Worktrees/wsip-native-locale handles #66. Earlier release, scan and desktop worktrees retain their evidence.
- Sol on codex/native-catalog in D:/Worktrees/wsip-native-catalog handles #60 and #87 after the integrated Library changes. The selection and decision branches retain fixture evidence.
- Sol on codex/native-quality in D:/Worktrees/wsip-native-quality handles the #80 Windows harness and repeat journeys. Earlier durability, profile, quality, catalog and feed worktrees remain available. Only the coordinator integrates main.

## Status and next checks

The [verification log](verification-log.md) records browser, cross-client and Windows evidence. [Client support](feature-parity.md) describes current capabilities. Use the checked entries on #49 for closed work. Current focus includes native metadata, localization, acceptance and screenshot comparisons. Keep open any requirement for which the evidence remains partial.

Both hosted workflows passed at 050c4e2. Main now also has a visual and performance workflow. Spanish mobile layout shift passed after b059c23. The web and visual checks passed at f45f74f. Later pushes supersede queued jobs. Record the exact candidate after an uninterrupted regression pass. Local Firefox could not launch because of Windows registry access. Hosted Firefox, local Chromium and local WebKit are available. Windows runs use synthetic profiles with dedicated target directories and WebView2 user data.

The coordinator ran the #83 automated task sequence as requested. This cannot count as five independent participants. No live Steam/Gist account, Windows controller hardware, production deployment, signed release or non-Windows interactive acceptance is established. Keep these evidence boundaries clear in release notes. Follow [RELEASING.md](RELEASING.md) before any separately authorized publication.
