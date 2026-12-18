# Game Room component system

Both clients use the shared [Game Room tokens](../shared/game-room.css). React adds the [web layout and controls](../src/styles.css), and Dioxus includes the same tokens alongside [native layout and controls](../apps/desktop/src/desktop.css). This keeps the existing renderers and domain components while giving them a common material and interaction vocabulary.

## Identity and typography

The application is WhatShouldIPlay. Its light theme uses parchment (#F4EBDD) for the canvas, ivory (#FFF9EF) for paper, walnut (#251E1B) for primary text, #65584B for secondary text, oxblood (#5A1F2E) for the brand, claret (#742C3C) for primary actions, sage (#546750) for supporting evidence, and brass (#D5A44C) for the wheel rim and draw action. Brass is reserved for large or dark-well contexts with `--on-brass` or `--brass` against `--well`.

System follows the OS light/dark preference. Dark uses walnut and umber backgrounds with ivory text and lighter action and evidence tokens. High Contrast uses black and white backgrounds/text, yellow actions and cyan focus, and removes material shadows and decorative skeleton shimmer. All themes use the same components and stored data.

Source Serif 4 is the editorial display type, Source Sans 3 is the body type, and the system monospace stack is reserved for compact metadata. Licensed local WOFF2 files and OFL licenses live in [src/fonts](../src/fonts/). Georgia/Times New Roman and Segoe UI/Arial provide fallback stacks, tested at 200% with font requests blocked. Dioxus embeds the same fonts. The [SVG icon](../public/icons/icon.svg) is shared by the page, manifest and Windows [icon resource build](../apps/desktop/build.rs). Existing storage keys retain their original names.

## Material and reusable components

| Level | Token and role | Existing application pattern |
| --- | --- | --- |
| Canvas | `--canvas`, no elevation | Page and workspace background |
| Paper surface | `--paper`, `--rule` or `--border`, `--shadow` | `.panel`, settings group and game card |
| Raised control | `--action`, `--on-action`, `--raised` | Button and choice; contact edge with 1px press |
| Recessed well | `--well`, `--on-well`, `--recessed` | Wheel stage, rim and hub |
| Foreground result | `--foreground`, `--scrim`, paper | Result dialog above the workspace |

Use the 4, 6 and 10px corner tokens and the spacing scale of 4, 8, 12, 16, 20, 24 and 32px. The base focus ring is a 3px visible outline. Actual targets are at least 44px where a pointer or touch interaction is needed.

| Primitive | Reusable markup / component |
|---|---|
| Button | Native `button`, `.ghost` for secondary, `aria-pressed` for selection, `disabled` for unavailable |
| Field | Native labelled input/select/textarea; link error with `aria-describedby` and `aria-invalid` |
| Surface | `section.panel` with a heading; use the surface and material tokens |
| GameRow | [CatalogPanel](../src/features/library/CatalogPanel.tsx) results row or Tonight pool list |
| GameCard | [ShortlistPanel](../src/components/ShortlistPanel.tsx) card and Library grid |
| Chip | [SourceAccentChips](../src/components/SourceAccentChips.tsx) with visible source text and `data-source` |
| Drawer | Native catalog detail dialog and responsive settings sheet |
| Dialog | [WinnerModal](../src/features/play/WinnerModal.tsx), onboarding and catalog detail; label, modal focus, Escape, return focus |
| Toast | [ToastStack](../src/features/layout/ToastStack.tsx), a region with message text and explicit dismiss control |
| Skeleton | `.mini-skeleton` with adjacent loading status; static under reduced motion and High Contrast |
| EmptyState | `.import-empty-state` or pool recovery with visible reason and concrete next action |

The [component gallery](../tests/fixtures/component-gallery.html) uses the existing native controls and component CSS. View it at `/tests/fixtures/component-gallery.html` on the Vite development server. The gallery is a test/development artifact excluded from the production build. The [gallery test](../tests/e2e/component-gallery.spec.ts) loads the production styles and takes screenshots and measurements, including a second fixture with the actual Dioxus styles and nested theme host. Feature state and focus lifecycle remain with the existing React and native component implementations.

## Interaction state contract

- Hover and pressed use named action/control surface tokens. Normal control feedback is 150ms, with 1px press movement (2px maximum from the elevated hover position).
- Selection combines filled action treatment with underlined text and an actual pressed/selected attribute. Navigation also uses active underline and weight.
- Focus uses a persistent outline independent of selection and shadows.
- Disabled has native semantics, a contrasting muted foreground and dashed border. Loading uses text and `aria-busy` or an adjacent status.
- Error fields have a 2px semantic danger border and an associated readable message. Toast success/error/info retain a semantic edge plus message. Status is conveyed by copy and controls as well as color.
- Motion respects `prefers-reduced-motion` and avoids animated hover movement and wheel transitions. Decorative overlays are pointer-inert. High Contrast uses outlines and solid surfaces in place of shadow.
- The wheel remains the recessed material; a result belongs in foreground. Shadows and color accents reinforce the hierarchy even when the wheel is static. Grayscale comparison preserves the paper, wheel, control and result boundaries.

## Measured contrast

Ratios are WCAG relative-luminance contrasts for the actual CSS token pairs, rounded to two decimals. System is identical to its matching Light/Dark theme. The token test checks 4.5:1 for text and 3:1 for control borders, plus all six wheel label pairings.

| Foreground / surface | Light | Dark | High Contrast |
|---|---:|---:|---:|
| Ink / paper | 15.66 | 13.44 | 21.00 |
| Ink / canvas | 13.88 | 15.66 | 21.00 |
| Muted / paper | 6.57 | 9.16 | 21.00 |
| Muted / canvas | 5.83 | 10.68 | 21.00 |
| Brand / paper | 12.00 | 8.82 | 21.00 |
| Sage / paper | 5.84 | 8.45 | 16.75 |
| Danger / paper | 7.88 | 7.86 | 11.42 |
| Border / paper | 3.99 | 5.45 | 21.00 |
| Focus / paper | 8.08 | 11.20 | 16.75 |
| On-action / action | 9.25 | 9.46 | 19.56 |
| On-action / hover | 12.00 | 11.58 | 21.00 |
| On-action / pressed | 10.56 | 7.52 | 19.56 |
| On-brass / brass | 7.22 | 7.22 | 19.56 |
| On-well / well | 13.44 | 17.36 | 20.05 |
| Minimum six wheel label ratios | 5.84 | 5.84 | 21.00 |

The rendered production CSS gallery samples computed foreground/background colors composited over ancestor surfaces, including source mixes. It checks font and control contrast, focus against adjacent surfaces, input error borders, status markers, selected/disabled and actual pointer hover/press states. The following are the observed minima, with primary and selected buttons measured separately.

| Rendered state | Light / System Light | Dark / System Dark | High Contrast |
|---|---:|---:|---:|
| All sampled text | 5.83 | 7.22 | 11.42 |
| Primary and selected | 9.25 | 9.46 | 19.56 |
| Hover | 8.59 | 7.25 | 21.00 |
| Pressed | 6.12 | 6.10 | 19.56 |
| Keyboard focus | 8.08 | 11.20 | 16.75 |
| Disabled and loading | 5.83 | 10.68 | 21.00 |
| Error text and field border | 7.88 | 7.86 | 11.42 |
| Source chip text | 12.23 | 8.79 | 21.00 |
| Control boundary | 3.99 | 5.45 | 11.42 |
| Toast state marker | 5.84 | 7.86 | 11.42 |
| Nested native CSS minimum text | 5.83 | 7.86 | 11.42 |

The developer gallery exercises the real control CSS. The separate [actual app journey suite](../tests/e2e/accessible-states.spec.ts) exercises onboarding, selecting, result/focus return, library, journal, settings and help. It checks Light, Dark and High Contrast, EN/ES, 320–1440px, font-load failure, 200% text, provider failure, 44px targets, layout overflow and keyboard. The gallery additionally verifies native stylesheet contrast in Chromium, grayscale material hierarchy, measured pressed displacement, dialog and details focus, and blocked-font reflow at 320px and 200%. Native stylesheet evidence is a browser fixture, with physical desktop WebView and screen reader checks tracked separately.

## Asset impact and verification

The checked production artifact changes consist of CSS; the gallery and its tests stay in development. Relative to the pinned source baseline (ff28497), the combined changed web stylesheet sources increased by approximately 7.6KB raw / 0.9KB gzip and the native/shared stylesheet sources by 4.6KB raw / 0.8KB gzip, measured by concatenating the affected UTF-8 source files and gzipping them. The tested production CSS bundle was approximately 69KB raw, 13.5KB gzip. The three existing font assets and renderer architecture are unchanged.

Reproduce with `npm run build`, then `npm run typecheck`, `npm run test:unit`, and the gallery, accessibility-state and storage-migration Playwright specs. Browser measurements include one JSON result and full-page screenshot per theme and system scheme, native-style fixture results, and the grayscale and 200% fallback captures. The gallery uses source-defined styles, so real device and assistive-technology behavior, each native renderer's visual paths, and packaging/installed appearance remain separate checks.
