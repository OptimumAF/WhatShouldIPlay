# December 18, 2026 dependency review (#81)

The public repository PR API returned 18 open dependency PRs against `master` on December 18. The following dispositions preserve the existing PRs for their maintainers and identify the checks needed before integrating major or independent updates. The compatible npm lockfile remediation in this revision is a separate security change.

| PR | Proposed upgrade | Disposition and required verification |
|---|---|---|
| [#10](https://github.com/OptimumAF/WhatShouldIPlay/pull/10) | create-pull-request 7 → 8 | Defer major upgrade until action runtime and output changes are reviewed, including changed/unchanged data, errors and exact data-only PR creation. Current v7 is pinned. |
| [#15](https://github.com/OptimumAF/WhatShouldIPlay/pull/15) | resvg 0.45 → 0.47 | Keep separate from feature changes. Verify generated icons, locked Windows desktop build, signed-package rehearsal. |
| [#16](https://github.com/OptimumAF/WhatShouldIPlay/pull/16) | ico 0.4 → 0.5 | Coordinate with #15 if shared icon APIs change. Verify Windows resource generation and packaged icon. |
| [#19](https://github.com/OptimumAF/WhatShouldIPlay/pull/19) | React Vite plugin 5 → 6 | Coordinate with Vite 8 (#44), checking peer versions, build output, HMR and all supported browsers. |
| [#26](https://github.com/OptimumAF/WhatShouldIPlay/pull/26) | configure-pages 5 → 6 | Defer to an authorized Pages rehearsal together with #27/#45. Verify base-path configuration and artifact compatibility. |
| [#27](https://github.com/OptimumAF/WhatShouldIPlay/pull/27) | deploy-pages 4 → 5 | Review updated artifact/environment permissions and deployment compatibility. Requires authorized rehearsal with #26/#45. |
| [#30](https://github.com/OptimumAF/WhatShouldIPlay/pull/30) | TypeScript 5.9 → 6.0 | Separate compiler migration. Verify TS config, contracts and all units, builds and browser checks. |
| [#34](https://github.com/OptimumAF/WhatShouldIPlay/pull/34) | react-i18next 16 → 17 | Coordinate with #41 and validate EN/ES switch, persisted locale, fallback and accessible labels. |
| [#35](https://github.com/OptimumAF/WhatShouldIPlay/pull/35) | Playwright 1.58 → 1.59 | Separate browser upgrade. Reinstall matching browsers, verify lockfile and run all Chromium/Firefox/WebKit CI and accessibility journeys. |
| [#39](https://github.com/OptimumAF/WhatShouldIPlay/pull/39) | react-dom 19.2.4 → 19.2.5 | Candidate patch paired with matching React version. Typecheck, build, rendering, focus and complete E2E before integrating. |
| [#40](https://github.com/OptimumAF/WhatShouldIPlay/pull/40) | lucide-react 0.x → 1.x | Separate icon migration. Verify imports, semantics, names and screenshot/contrast checks under the Game Room design. |
| [#41](https://github.com/OptimumAF/WhatShouldIPlay/pull/41) | i18next 25 → 26.0.4 | Superseded by the security floor 26.3.4. A separate 26.7.2 candidate retains the compatible React binding and requires targeted EN/ES verification. |
| [#42](https://github.com/OptimumAF/WhatShouldIPlay/pull/42) | Node types 25.3 → 25.6 | Superseded by alignment to the declared and pinned Node 22 runtime. Verify source typecheck before integration. |
| [#43](https://github.com/OptimumAF/WhatShouldIPlay/pull/43) | Tanstack React Query 5.90 → 5.97 | Candidate compatible minor update. Verify caching, error/retry behavior, query invalidation and feed fallback in all browsers. |
| [#44](https://github.com/OptimumAF/WhatShouldIPlay/pull/44) | Vite 7 → 8 | Compatible Vite 7 security patch is applied first. Coordinate major migration with #19 and verify PWA output, base path, unit tooling and all supported browsers. |
| [#45](https://github.com/OptimumAF/WhatShouldIPlay/pull/45) | upload-pages-artifact 4 → 5 | Verify upload format, retention and deploy action compatibility alongside #26/#27 in an authorized rehearsal. |
| [#46](https://github.com/OptimumAF/WhatShouldIPlay/pull/46) | action-gh-release 2 → 3 | Separate release-action migration. Review permission changes, exact release selection and asset upload in an authorized tagged rehearsal. |
| [#47](https://github.com/OptimumAF/WhatShouldIPlay/pull/47) | scraper 0.25 → 0.27 | Separate parser upgrade. Verify Rust direct-provider fallback fixtures, lockfile, all features and target builds. |

No PR was merged, closed, rebased or altered as part of this review.

## Compatible npm remediation

`npm audit` initially reported 17 affected packages (2 low, 7 moderate, 7 high, 1 critical). Running the compatible-only lockfile update with `npm audit fix --package-lock-only --ignore-scripts` and aligning Node types to Node 22 reduces the reported total to five moderate packages. This updates Vite to 7.3.8, Zod to 4.6.7, undici to 7.30.5, and affected compatible build-tool dependencies. Review the exact lockfile diff and verify `npm ci`, units, typecheck and production build.

Remaining advisories affect i18next v25 ([GHSA-6jcc-5g8w-32mx](https://github.com/advisories/GHSA-6jcc-5g8w-32mx)) and the Cheerio/css-select/css-what parser chain ([GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942), [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff)). The proposed forced resolution would install an older incompatible Cheerio 0.22 and migrate i18next. The parser uses fixed selectors and bounded input; plan the compatible parser fix and localization migration separately.

### Follow-up advisory review

The separately tested i18next 26.7.2 update moves above the patched 26.3.4 floor. The current 16.5.4 React binding accepts this version through its existing peer dependency, preserving the binding version. The [v25-to-v26 migration guide](https://www.i18next.com/misc/migration-guide) removes legacy customization options that this application's initialization does not use. The advisory's affected merge path needs untrusted resource data merged through a deep overwrite, and the application's translation resources are source-controlled EN/ES dictionary literals ([upstream advisory](https://github.com/i18next/i18next/security/advisories/GHSA-6jcc-5g8w-32mx/)). After this follow-up, the full audit reports four moderate packages. `npm audit --omit=dev --audit-level moderate` reports zero vulnerabilities in installed runtime dependencies.

The remaining installed chain is Cheerio 1.2.0 → cheerio-select 2.1.0 → css-select 5.2.2 and css-what 6.2.2. All three selector advisories have a css-what 8.1.0 patch. The latest published cheerio-select wrappers depend on older selector engines. Its [upstream development manifest](https://github.com/cheeriojs/cheerio-select/blob/master/package.json) has moved to css-select 7 and css-what 8, so the preferred remedy is a published, supported wrapper update that resolves to css-what 8.1.0 or later. The affected nested-selector and serialization paths require adversarial selectors; our parser passes only fixed selector literals in the two ingestion modules. External provider HTML remains untrusted and is subject to request/body limits. This limits the currently identified selector attack paths while the dependency advisory remains unresolved. Cheerio's own [supported-version policy](https://github.com/cheeriojs/cheerio/security) makes a forced downgrade to 0.22 inappropriate. A separate compatibility migration to a supported HTML parser and selector engine is an alternative if an upstream release is delayed.

## Workflow and artifact review

- Pin the existing action major tags to the GitHub tag commit objects verified at review time. Since December 29, use the manually dispatched **Check dependency updates** report to compare pins against the latest releases. One-off tools are versioned, including browser-driver-manager 2.0.1 and cargo-bundle 0.12.0. The Node runtime and npm version are pinned and the Rust toolchain is 1.93.1. Package install remains locked; verify the packaging tool in the release rehearsal.
- Keep PR checks read-only for source content. Restrict refresh writes to the existing review branch and data PR. Its token retains only content and PR write permissions needed for that operation. Never bypass branch protection or alter app/repository settings to make it pass.
- The native build job needs artifact and OIDC/attestation permissions for its non-PR provenance path. Signing credentials are confined to the optional signing step. Signed/tagged release workflows retain their explicit publication scope; review them under #82, including optional unsigned artifact handling, trusted tag selection, and signing-secret lifetime.
- Lighthouse reports are stored on the runner filesystem. Public report upload is unnecessary for the CI gate.
- Pages and release workflow action changes require an authorized staged rehearsal. This review does not certify a release or deployment.

## December 29, 2026 · Feed parser (#115)

The December 19 lockfile failed the high-severity audit during refresh review. The compatible automatic fix left the Cheerio chain in place. The producer now uses inert jsdom fragments, fixed selectors and the existing response size limits. It never enables external resources or scripts. jsdom 31.3 requires Node 22.22.2 or later on the pinned 22 line. A clean install with Node 22.23.3 and npm 10.9.9 reported zero advisories. Run the producer fixtures and an actual feed review when updating this parser.
