# WhatShouldIPlay

[![Deploy Web App](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-deploy-pages.yml/badge.svg?branch=main)](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-deploy-pages.yml)
[![Build Desktop App](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-build-desktop.yml/badge.svg?branch=main)](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-build-desktop.yml)
[![Web CI](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-web-ci.yml/badge.svg?branch=main)](https://github.com/OptimumAF/WhatShouldIPlay/actions/workflows/manual-web-ci.yml)

Choose a game for the evening you have. Paste a few titles, select **Use my list**, then **Pick my game**. You can also import a file or try a temporary sample shelf. No account or API key is needed.

[Open the Game Room](https://optimumaf.github.io/WhatShouldIPlay/). The [live publication record](https://optimumaf.github.io/WhatShouldIPlay/publication.json) identifies the deployed revision and each feed observation. The default branch `main` can include newer changes. See [roadmap #49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49) for the current checklist, [client support](docs/feature-parity.md) for tested capabilities and [verification evidence](docs/verification-log.md) for results and limits.

## The Game Room

- **Tonight** narrows the pool by genre, play mode and available time. Try an equal-odds or weighted pick, skip the animation or compare a shortlist. The wheel reveals the decision. The displayed odds describe the draw.
- **Library** searches manual titles, imported Steam games and discovered titles. Track your own estimates and availability. A trend rank, game name or folder match alone cannot establish ownership or installation.
- **Journal** separates picks from intent, feedback and play progress. Mark a game played or completed intentionally. Reopen the last result after a reload.
- **Settings** manages sources, rules, appearance and [backups](docs/portable-backups.md). Profiles hold preferences and share the device library. Switching and deleting profiles leave the library in place.

**Start with local Steam games.** In the browser, open Settings → Sources and select `appmanifest_*.acf` files directly inside `steamapps`. Supported browsers can also select that folder. Desktop users can choose **Scan for Steam games** in Library or Settings to find libraries across drives. Review the list, then merge. Neither route needs a Steam account key. Desktop also offers an optional Web API import for an account’s uninstalled games. Browser sync is optional. Local groups use one screen and public vetoes. Preview the public data before sharing any choice.

## Technology

- Web UI: React 19, TypeScript 5, Vite 7, TanStack Query, Zod
- Data ingestion: Node.js + Cheerio
- Desktop: Rust + Dioxus 0.7 + Reqwest + Scraper
- CI/CD: GitHub Actions + GitHub Pages

## Repository Layout

```text
.
├─ src/                      # Web app source
├─ public/data/              # Generated source dataset consumed by web app
├─ scripts/                  # Data ingestion/updater scripts
├─ apps/desktop/             # Rust + Dioxus desktop app
├─ .github/workflows/        # CI/CD automation
└─ docs/                     # Contributor and architecture documentation
```

## Getting Started

### Prerequisites

- Node.js 22.23.3 (see `.nvmrc`; the feed parser requires at least Node 22.22.2 on this line)
- npm 10.9.9 (bundled with the pinned Node release)
- Rust 1.93.1 and [native build requirements](apps/desktop/README.md) for the desktop app

### Web App

```bash
npm ci
npm run dev
```

Build for production:

```bash
npm run build
```

### Desktop App

```bash
cd apps/desktop
cargo run --locked
```

Enable optional shortcut crawling scan:

```bash
cd apps/desktop
cargo run --locked --features deep-shortcut-scan
```

For package checks and signing prerequisites, read the [release guide](docs/RELEASING.md).

Release build:

```bash
cd apps/desktop
cargo build --locked --release
```

## NPM Scripts

- `npm run dev`: Start local web development server
- `npm run typecheck`: TypeScript type checking
- `npm run build`: Build web app
- `npm run fetch:data`: Refresh source data JSON
- `npm run build:all`: Refresh data and build web app
- `npm run test:unit`: Run pure TypeScript regression tests
- `npm run test:e2e:ci`: Run Chromium browser tests against a built `dist`
- `npm run ci:web`: Run web CI checks locally

`npm run fetch:data` and `npm run build:all` access live providers and rewrite the dataset. Use `npm run build` for a deterministic build from the committed `public/data/top-games.json`.

## Manual workflows

Open **Actions**, choose a workflow and select **Run workflow**. Use the default branch `main` for refreshes and publication. Pushes, PRs, tags and schedules do not start jobs. See the [release guide](docs/RELEASING.md) for review, verification and rollback.

- **Refresh Top Game Data** opens or updates a data-only PR if the feed changes. Observations become stale after 24 hours without a new publication.
- **Web CI**, **Visual and Performance Quality** and **Build Desktop App** check a selected revision. **Orca screen reader** runs on main.
- **Deploy Web App** publishes the reviewed feed and app together and verifies the live site. Merging a feed PR alone leaves Pages unchanged.
- **Check dependency updates** reports npm, Cargo and Actions versions on request. Weekly Dependabot PRs are off.
- **Package Desktop Installers** creates checksummed, attested candidates. **Publish Reviewed Desktop Candidate** requires separate authorization and an exact version tag.

## Data Source Caveats

- [SteamDB prohibits automated scraping](https://steamdb.info/faq/). The manual refresh accepts a [SteamDB chart snapshot authorized for redistribution](docs/DEVELOPMENT.md#steamdb-rankings). With no snapshot it uses Valve's Most Played rankings. Check Feed details for the origin.
- Browser scans read only selected manifests or direct children of a folder you choose. They cannot search drives or verify installation or ownership. To see local covers in supported browsers, select `Steam/appcache/librarycache` separately during review. The app looks up portraits for the visible page and falls back to initials. The optional CSV/JSON import remains available.
- If the browser blocks a Steam folder under Program Files, use **Choose manifest files** for that library. For optional cover previews, choose a local copy named `librarycache` outside protected folders. Keep the numeric App ID directories and any 40-character cache subdirectories containing `library_capsule.jpg` or `library_600x900.jpg`. There is no need to copy game installations or change permissions.
- Local Steam discovery runs only on request. Original files, paths and cover images stay on the device. Accepted names and App IDs are part of your library and can be included in backups or an explicit sync.

## Legacy sync data

Earlier versions could include a Steam API key in Gist sync snapshots and retain Steam/GitHub credentials in browser storage. The current local records are rewritten without those credentials when the app starts; imported games and IDs remain. If you used Gist sync with an earlier version, consider rotating the Steam API key. Updating the current Gist file does not remove older revisions, and this application does not delete remote Gist history. GitHub documents [Gist revision history](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists). This is a precaution based on the old serialization path, not evidence that anyone accessed a key.

## Optional Gist sync privacy

The web app creates or updates `whatshouldiplay-sync.json` through `api.github.com` only when you choose a sync action. Review the exact JSON before uploading. It can include settings, profiles, library records, collections, overrides, SteamID64, exclusions, notification preferences, history and journal activity. Credential fields are omitted. The GitHub token authenticates the API request and remains in page memory only; the Steam API key is also session-only. Reloading requires reentry. Gist ID and non-secret imported game data remain in local browser storage until changed or disconnected.

Anyone with the URL of an unlisted Gist can read it. Review [conflict handling and remote retention](docs/cloud-sync.md) before enabling sync. The app does not encrypt snapshots before upload. Disconnect clears the local token, Gist ID, and sync reference without deleting local games or remote Gist content. See [GitHub's Gist visibility guidance](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists).

## Open Source Standards

- License: MIT
- Contributor Covenant code of conduct
- Standard issue and pull request templates
- Security disclosure policy
- Governance and support docs

See:

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [SECURITY.md](SECURITY.md)
- [SUPPORT.md](SUPPORT.md)
- [GOVERNANCE.md](GOVERNANCE.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/desktop-ui-strategy.md](docs/desktop-ui-strategy.md)
- [docs/component-system.md](docs/component-system.md)
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- [docs/RELEASING.md](docs/RELEASING.md)
- [Candidate and acceptance evidence](docs/candidate-acceptance.md)
- [docs/feedback-loop.md](docs/feedback-loop.md)
