# Development Guide

## Prerequisites

- Node.js 22.23.3 from `.nvmrc` and npm 10.9.9
- Rust 1.93.1 with rustfmt and Clippy from the root toolchain file. Follow the [native dependency guide](../apps/desktop/README.md).

## Install

```bash
npm ci
```

## Common Tasks

### Refresh source data (uses live providers and rewrites the dataset)

```bash
npm run fetch:data
```

### Run web app

```bash
npm run dev
```

### Web quality checks (use the committed dataset)

```bash
npm run ci:web
```

`ci:web` includes typecheck, unit tests, a build from committed data, and Chromium E2E. Run `npm run test:unit` alone for focused checks.

### Run desktop app

```bash
cd apps/desktop
cargo run --locked
```

## CI Expectations

Before opening a pull request:

- Run `npm run ci:web` against the committed dataset
- For browser changes, use the [visual suite](visual-quality.md). Hosted Web CI includes Firefox, WebKit, headed Chromium, Axe and Lighthouse. The separate Orca workflow captures speech in a disposable Linux session.
- For desktop changes run `cargo fmt --check`, `cargo test --locked`, `cargo test --locked --all-features`, `cargo clippy --locked --all-targets --all-features` and `cargo build --locked --release` in `apps/desktop`.
- For Windows native checks use `scripts/test-native-quality.ps1` from the repository root with the absolute `-Exe` path and source `-Revision`. Each run stages a new synthetic workspace and isolated WebView2 profile. See the [release rehearsal](RELEASING.md) for rollback coverage.

## Troubleshooting

- SteamDB fetch failures:
  - Expected occasionally due Cloudflare protections.
  - Script automatically falls back to Steam charts API.
- Stale data:
  - Compare Settings observation times with the committed file and the served publication record. Refreshing locally changes the next build. A reviewable data update and authorized Pages deployment are required for the public site.
