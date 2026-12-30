# Architecture

## Where a choice comes from

The browser runs React and TypeScript from `src/main.tsx`. The native entry point is `apps/desktop/src/main.rs`, using Dioxus and the platform WebView. Both clients can start with a manual library and no account. [Client support](feature-parity.md) describes how the integrations differ.

1. Manual entries get stable IDs. Provider keys and verified Steam app IDs keep different titles with the same name distinct. Users can link observations explicitly. A trend position, a library import and an installation observation establish different facts.
2. The catalog retains those observations separately from user overrides. The current profile supplies the applied rules. Browsing filters, uncommitted changes and the active session have separate scopes. The unknown-value policy and exclusion reasons are part of the preview.
3. A draw freezes the eligible IDs, weights and result before the animation begins. Cooldown affects the next pool. A receipt describes the original choice and odds. Current availability may change later. Shortlist decisions, a stated intent to play, progress and feedback have distinct meanings.
4. Both implementations test common fixtures in `tests/fixtures`. See `src/lib/selection.ts`, `src/hooks/useSpinController.ts`, `apps/desktop/src/ui/mod.rs` and the [UI strategy](desktop-ui-strategy.md). The [component system](component-system.md) describes shared tokens, fonts and keyboard conventions.

## Data boundaries

- Web workspace writes validate the stored revision under a Web Lock. The browser keeps recovery data and reports storage conflicts or quota failures. See `src/lib/workspacePersistence.ts`. The installed worker caches the application under its scope. Offline use requires a completed first cache.
- Desktop has a single workspace writer. `apps/desktop/src/manual_store.rs` reads older saves and preserves them on migration to v4. Scanning requires explicit roots and a separate review. Steam launch on Windows requires fresh, corroborated evidence and a confirmed request. See the [desktop guide](../apps/desktop/README.md).
- [Portable JSON](portable-backups.md) uses a shared allowlist. Both clients read v1 and write v2. Credentials, device paths and ephemeral launcher evidence stay out. Optional [Gist sync](cloud-sync.md) is manual and browser-only. Public shares use their own smaller payload. Group membership and vetoes are local to the group session.

## Feed and distribution

`scripts/fetch-top-games.mjs` builds `public/data/top-games.json` from SteamCharts, an authorized SteamDB snapshot or the labeled Steam API fallback, TwitchMetrics and itch.io. [The schema](../contracts/top-games.schema.json) and readers validate the contract. Retaining an older observation preserves its successful observation time. The interface identifies observations older than 24 hours as stale.

A refresh is a reviewable data change. The web build packages the committed dataset and records the exact document, service worker and feed digests in `publication.json`. Desktop embeds that dataset as a fallback when the shared feed is unavailable. Direct provider requests are a last resort. Users can still choose from local games.

The default branch `main` uses manual dispatch for integration checks and feed refreshes. A reviewed change reaches Pages through a separate, authorized manual deployment. The historical push deployment workflow is disabled. Release packaging, provenance verification, platform rehearsals and authorized publication are separate steps in the [release guide](RELEASING.md).
