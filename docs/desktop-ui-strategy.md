# Desktop UI strategy

React and TypeScript render the web client. Dioxus and Rust render the native client and own local scanning, single-writer persistence and controlled launch requests.

The clients share [semantic tokens and fonts](component-system.md), [portable data rules](portable-backups.md), and [fixtures](../tests/fixtures/README.md) for selection, identities, metadata, session criteria and import compatibility. They share four destinations. Tonight answers the choice question. Library describes what is available. Journal separates choices from actual play. Settings controls preferences, rules and data.

Validate a behavior change on each affected client. A browser snapshot covers the React layout. For Dioxus, exercise the real application with a disposable workspace, keyboard, reduced motion and a restart. The Windows harness covers narrow and wide layouts, theme and locale combinations, controller simulation and persistence. The Linux workflow exercises WebKitGTK through AT-SPI and Orca. macOS bundle launch and writer checks have a narrower scope. See the [platform matrix](feature-parity.md) for evidence limits.

Keep platform-specific operations capability-gated. The browser accepts Steam files and cannot scan local launchers. Desktop supports local scans, and offers direct Steam launch only on a verified Windows path. Desktop uses portable files for exchange. Browser-only sync, offline caching and reminders have different permission and lifecycle constraints.

Record changed behavior and known gaps in [client support](feature-parity.md), with evidence in the [verification log](verification-log.md). Track any new acceptance work on [#49](https://github.com/OptimumAF/WhatShouldIPlay/issues/49).
