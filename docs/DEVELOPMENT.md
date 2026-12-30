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

### SteamDB rankings

[SteamDB's FAQ](https://steamdb.info/faq/) rules out automated scraping. The updater and desktop recovery path never fetch the SteamDB charts page. The stable `steamdb` slot preserves saved preferences and weights. By default, Valve's Most Played API supplies the rankings and peak counts. A SteamDB snapshot supplies its own rankings and concurrent counts. Both paths use Steam Store data for prices. Web Feed details and desktop source notes distinguish them.

For a chart you have permission to redistribute, use the following **project input format**. Confirm the observation and redistribution rights during review. The validator checks format and freshness and cannot authenticate an export.

- Send one JSON object with exactly `source` set to `"steamdb"`, `observedAt` as an ISO UTC string ending in `Z`, and `games` as an ordered array. Each row contains only `appId` (positive 32-bit Steam App ID), `name` (1–300 characters) and `players` (nonnegative integer concurrent count). Array order gives ranks starting at one. Sort by descending count, preserving ties.
- Use 10–30 distinct IDs and at least 60% of the previous list (18 for a previous 30). Keep the JSON under 48 KiB. Use a real observation from the past 24 hours newer than the committed slot. Never substitute today's time for an older observation.
- Pass the JSON as the optional **steamdb_snapshot** input to **Refresh Top Game Data** on main. Only enter public data. No keys, cookies or personal information. Locally set `WSIP_STEAMDB_SNAPSHOT_JSON` to the same JSON for the `npm run fetch:data` process only. Leave the input empty to request Valve's fallback.
- Rejected input fails the refresh and preserves the prior file. A valid import retains the original observation time for both source timestamps. Review the data-only PR and prices before merging. Publishing requires a separate manual dispatch.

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

- For SteamDB input failures, check the [chart format and timestamp](#steamdb-rankings). Do not retry the protected HTML endpoint.
- Stale data:
  - Compare Settings observation times with the committed file and the served publication record. Refreshing locally changes the next build. A reviewable data update and authorized Pages deployment are required for the public site.
