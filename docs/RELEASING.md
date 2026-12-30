# Releasing

[December candidate evidence, checksums and scope](candidate-acceptance.md) identify the exact tested bytes and remaining approval gates.

## Web

Only dispatch the active workflows. The files named **Retired** reserve the paths used by older branches. Removing those files caused GitHub to mark the workflows deleted, losing their explicit disabled state. Keep them disabled in Actions. The weekly Dependabot configuration is archived outside `.github`. Use **Check dependency updates** for a read-only report.

Use the default branch `main` for manual **Refresh Top Game Data** runs. Leave the [optional SteamDB input](DEVELOPMENT.md#steamdb-rankings) empty for Valve's Most Played API. The historical `master` workflow predates the removal of SteamDB requests. Do not dispatch refreshes there. Its old schedule is dormant because [GitHub runs scheduled workflows from the default branch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Start each refresh from Actions. It opens or updates a PR for changed data. The default workflow token remains read-only. The refresh job explicitly requests content and pull request write access. GitHub bundles [PR creation and approval](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#preventing-github-actions-from-creating-or-approving-pull-requests) in one repository setting. The job uses it to request review. Approval, merge and publication remain separate decisions.

The integration workflow appends a data-only commit to a review branch named for the base and its revision. After pushing, it allows up to 30 seconds of backoff for the PR index to show the exact commit. Only the read is retried. It rejects a moved base, unexpected changes and a PR pointing at different bytes. It never rebases, force-pushes or deletes a review branch. If automatic PR creation is denied, the job fails. Use the comparison in its summary to open the data-only PR manually, subject to the same review and checks. Verify the current branch head still matches the recorded commit. Keep the protected historical branch `master` separate. Its historical push and tag workflows are disabled in GitHub. Keep those workflow IDs disabled, including the retired EXE publisher.

Confirm the target is `main`, the head matches the job summary and the only change is `public/data/top-games.json`. Manually dispatch Web CI, Visual and Performance Quality and Build Desktop App against that reviewed branch. Verify each successful run used the exact PR SHA before merging. Repeat for a changed head. Run Orca on main after integration. Review source counts, observation times, fallback notes and changes in price coverage.

An itch.io HTTP 429 allows one retry after at least 60 seconds. A Retry-After longer than 120 seconds defers further requests until a future run. On continued failure, the producer retains the previous valid listing and observation time. The web retry button checks the published file. It cannot launch a provider refresh.

The shared Steam catalog requests the US storefront in English. Price parsing still checks the returned currency and formatted total. When a fresh Steam list loses three or more prices and retains less than 60% of the previously priced returning app IDs, the producer fails before replacing the file. Titles that left the list or became explicitly free are excluded from the comparison. Check the storefront response, rejected currency diagnostics and prior observations before retrying. Keep unsupported or absent prices unknown.

A new commit on main alone does not update Pages. Before an authorized deployment, confirm the exact `main` SHA, green CI and the reviewed dataset. In **Actions → Deploy Web App → Run workflow**, select `main` and confirm that the run uses the approved SHA. The Pages environment permits both branch names. Never use the legacy build that refetches during deployment.

The build compares the feed byte-for-byte with the committed file and records the digest of `dist/publication.json` before uploading. The publication record binds the revision, worker shell revision, SHA-256 of the document, worker and feed, and each source's observation, attempt and count. After deployment, the final job checks the public bytes against the original artifact's digest. The verifier fails on a stale, partial or oversized response. A post-deployment failure means the site may already be live. Inspect the actual site and use the rollback procedure before announcing the release.

For an independent check, copy `DIGEST` from the verification job or compute the SHA-256 of `publication.json` in the downloaded Pages artifact. Run `node scripts/verify-publication.mjs https://optimumaf.github.io/WhatShouldIPlay/ <approved-commit> <artifact-digest>`. Use the uploaded artifact as the reference. A separate local build can have a different shell revision. Record the digest, run link, source observations and browser results in the [verification log](verification-log.md).

For a rehearsal, serve the production build on loopback and run `node scripts/verify-publication.mjs http://127.0.0.1:4173/ <commit> <sha256-of-local-publication.json>`. Compare the Settings web revision and provider times after the service worker updates and again after an offline reopen. A retained observation keeps its original time.

## Desktop candidate

Build Desktop App runs locked tests and produces CI executables and checksums when dispatched. Only main builds receive provenance attestations. These are CI artifacts. The authoritative distributable route is the manually dispatched **Package Desktop Installers** workflow (`manual-package-desktop.yml`).

1. Update the desktop Cargo version and lockfile as needed. Add a versioned heading such as `## [0.3.0]` with actual release notes to `CHANGELOG.md`.
2. Dispatch the package workflow at the exact intended commit. Leave Windows signing off for an unsigned rehearsal. Turn it on only when signing is authorized and the Windows certificate secrets are configured.
3. Download the three named candidate workflow artifacts. Each contains the final package, a per-package SHA-256 checksum and an attested JSON manifest giving commit, version, platform, architecture, format and signing/notarization status.

| Platform | Format | Status |
|---|---|---|
| Windows | Portable .exe | Authenticode validity is checked when signing is requested. The package is a portable executable. |
| Linux | .deb | Native package, signing not applicable to this workflow. |
| macOS | .app.zip | Application bundle for transport, signing and notarization remain unverified. |

Each filename includes version, platform, architecture and format. The candidate workflow never creates a GitHub Release. Workflow artifacts follow the repository's configured access and retention settings.

Verify the downloaded bytes with:

```powershell
./scripts/verify-desktop-candidate.ps1 -CandidateDirectory <download-directory> -ExpectedVersion 0.3.0 -ExpectedCommit <40-character-commit>
```

For a local, unpublished Windows portable rehearsal, build the locked release and stage the unsigned executable in a fresh output directory using `prepare-desktop-candidate.ps1`. Verify that single artifact with `verify-desktop-candidate.ps1 -LocalPlatform windows` plus the exact candidate directory, Cargo version and commit. On Windows, both scripts check the executable's actual Authenticode status. Local verification cannot satisfy the publication signing gate, which still requires the complete three-platform set, signed Windows build and workflow attestations. Run `scripts/test-desktop-candidate.ps1` with the unsigned executable, new fixture directory, Cargo version and exact commit to exercise checksum tampering, incompatible metadata and publication rejection. Its Linux and macOS fixtures represent manifest verification only.

Verify the attestation of each package, checksum and JSON manifest against the packaging workflow:

```bash
gh attestation verify <artifact-path> --repo OptimumAF/WhatShouldIPlay --signer-workflow OptimumAF/WhatShouldIPlay/.github/workflows/manual-package-desktop.yml
```

## Candidate platform rehearsal

The packaging workflow downloads the exact candidate again on separate GitHub-hosted runners. It requires provenance for the final bytes, checksum and manifest before touching the package. Review the rehearsal jobs and their separate evidence archives.

- Windows runs the verified portable file with WebView2. The first saved edit to a legacy v3 library writes v4. Real selections, settings and history must survive portable file replacement and reopening a copy of the protected save.
- Ubuntu verifies Debian package metadata, ownership, binaries and the desktop launcher. It installs, reinstalls, removes and restores the original package in the disposable VM. Synthetic saved data must remain byte-identical. The restored app performs a new native pick and restarts with its own workspace.
- macOS validates archive paths, bundle identity, version and architecture. It launches from an isolated Applications directory, checks the writer lock and preserves synthetic saves during bundle replacement, removal and restoration. A process and writer lease check cannot establish visual or Gatekeeper acceptance.

The hosted rehearsals restore the same candidate bytes. The Windows and macOS legacy profile comes from the b4f8203 writer. The last public tag v0.2.4 was Windows-only and kept manual games in memory. Its downloadable executable used a temporary certificate. Never install a temporary root for a rehearsal.

For an additional Windows upgrade check, build v0.2.4 at 824ad3e in an isolated worktree and target directory. That tag did not commit a lockfile. Generate and retain a lockfile there with Rust 1.93.1, then build with `--locked`. Use a verified candidate from this repository and your own local build of that tag. From the current repository on D with dependencies installed, run the following in PowerShell.

```powershell
./scripts/test-native-quality.ps1 -Only cross-version -Exe $candidateExe -Revision $candidateCommit -PreviousSourceBuild $previousExe
```

The test stages both applications in a new test folder, exercises the previous manual list and injects a distinct historical v3 profile. It checks the migrated receipt and statuses after a real edit, restores the earlier executable, checks both saves against protected copies, then reinstalls and verifies the new app. Keep the evidence directory and both hashes. This checks source compatibility, separately from the trust and packaging of the old download.

Use independently controlled clean test profiles or machines. Record the package filename/hash, source commit, OS/version and architecture, and the exact result for each supported platform.

- Fresh install or portable launch, including first-open prompts, application identity, icon, menu integration, and the manual game and spin flow.
- Upgrade from the previous supported version with a saved manual library, enabled sources, settings, exclusions and history. Confirm the saved state remains usable after restart.
- Verify offline startup and trend-data failure handling, and inspect the native package for unexpected files.
- Rehearse uninstall or portable-file removal while preserving application data unless the tester separately elects to remove it. Restore the earlier version using a protected copy of the test profile and record rollback behavior.
- On Windows, check the published candidate's signature and checksum. On macOS, record Gatekeeper and notarization findings using the actual build. On Linux, confirm package installation and dependency handling.
- Leave unsupported or unavailable platform checks open. The candidate is not release-ready until the included scope and platform limitations are explicitly reviewed.

## Publish a reviewed candidate

On the integration branch, packaging runs only by manual dispatch and does not publish. The historical default branch still contains older publishing workflows. Verify that the reviewed workflows are present on the default branch and the intended tag commit before creating any tag. Do not dispatch a historical publisher. Once the candidate, its platform rehearsal and signing status have been reviewed, create the version tag at the candidate commit with the owner's authorization.

Dispatch **Publish Reviewed Desktop Candidate** (`release-desktop-signed.yml`) from the default branch. Enter the existing version tag and successful candidate run ID, and explicitly approve publication. Windows candidates require verified Authenticode signing. A macOS candidate whose signing/notarization is still unverified requires explicit acceptance and disclosure. The workflow checks the exact run, tagged source, Cargo version, versioned changelog, final checksums and workflow attestations. It creates a draft, checks the complete expected asset set, re-downloads and verifies every uploaded byte against the reviewed candidate, and publishes it. If the draft/upload fails, inspect the existing draft before any retry.

The former **Release Desktop EXE** workflow has been retired as a publisher. Its remaining historical entry point directs operators to the candidate route, preventing overlapping tag and signing jobs from publishing ambiguous assets.

No clean-machine install, upgrade, signing, notarization, attestation verification, or publication is implied by a successful static or synthetic packaging rehearsal.

## Rollback and observation

1. Before rollout, retain the previous approved build, publication manifest, feed, release artifacts, hashes and versioned backup. Confirm the destination and the owner-approved rollback path. Keep rollback data separate from the candidate. Stop if either the old or new build could destroy a newer save.
2. After an authorized web publish, verify the public URL using the expected artifact digest. Check the displayed build and each provider observation from a new session, then from an older tab after accepting the update. Reopen offline and confirm the saved manual library and pick. If the served resources disagree, halt announcements and further updates. With rollback approval, redeploy the previous verified artifact using the reviewed workflow, check the previous revision and worker, then retest both tab states. Do not clear site storage as a recovery shortcut.
3. After authorized desktop publication, download each asset from the release itself, verify its checksum, provenance and declared signing state, then repeat clean launch and saved-profile checks. If a regression appears, stop distribution, preserve the failed files and both profile generations, and obtain approval before modifying a public release. Close the app, restore the verified prior package and a compatible copy of the protected profile, then check startup and library contents. Reinstall the newer package only after the defect is resolved. Older versions cannot promise to read newly written fields.
4. Record URLs, source revision, OS, format, verification time, observed provider times, offline result, restart evidence and any recovery in the verification log. Use the existing issue for defects within its scope. Never include a user's backup, credential, account ID or device path.
