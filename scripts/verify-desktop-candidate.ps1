param(
    [Parameter(Mandatory)][string]$CandidateDirectory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$')][string]$ExpectedVersion,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$ExpectedCommit,
    [switch]$RequireSignedWindows
)
$ErrorActionPreference = 'Stop'
$formats = @{
    windows = @{ kind = 'portable'; extension = '.exe' }
    linux = @{ kind = 'deb'; extension = '.deb' }
    macos = @{ kind = 'app-bundle'; extension = '.app.zip' }
}
$manifests = @(Get-ChildItem -LiteralPath $CandidateDirectory -Filter '*-candidate.json' -File -Recurse)
if ($manifests.Count -ne 3) { throw 'Expected exactly one candidate manifest for each of Windows, Linux and macOS.' }
$platforms = @{}
$verified = @()
foreach ($manifestFile in $manifests) {
    $manifest = Get-Content -LiteralPath $manifestFile.FullName -Raw | ConvertFrom-Json
    $platform = $manifest.platform
    if (-not $formats.ContainsKey($platform) -or $platforms.ContainsKey($platform)) {
        throw "Missing, duplicate or unsupported platform: $platform"
    }
    if ($manifest.version -cne $ExpectedVersion -or $manifest.commit -cne $ExpectedCommit) {
        throw "Candidate source or version mismatch: $($manifestFile.Name)"
    }
    if ($manifest.architecture -cnotmatch '^(x86|x64|arm64)$' -or $manifest.format -cne $formats[$platform].kind) {
        throw "Candidate architecture or format mismatch: $($manifestFile.Name)"
    }
    $stem = "WhatShouldIPlay-$ExpectedVersion-$platform-$($manifest.architecture)-$($manifest.format)"
    if ($manifestFile.Name -cne "$stem-candidate.json" -or
        $manifest.package -cne ($stem + $formats[$platform].extension) -or
        $manifest.checksum -cne "$stem-SHA256SUMS.txt") {
        throw "Candidate file names do not match its manifest: $($manifestFile.Name)"
    }
    if ($manifest.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw "Invalid SHA-256 in $($manifestFile.Name)" }
    $package = Join-Path $manifestFile.DirectoryName $manifest.package
    $checksum = Join-Path $manifestFile.DirectoryName $manifest.checksum
    $actual = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -cne $manifest.sha256 -or
        (Get-Content -LiteralPath $checksum -Raw).Trim() -cne "$actual *$($manifest.package)") {
        throw "Candidate integrity check failed for $($manifest.package)"
    }
    if ($manifest.signing -cnotmatch '^(signed-authenticode|unsigned|not-verified|not-applicable)$' -or
        $manifest.notarization -cnotmatch '^(not-verified|not-applicable)$') {
        throw "Unsupported signing or notarization status: $($manifestFile.Name)"
    }
    if ($RequireSignedWindows -and $platform -eq 'windows' -and $manifest.signing -cne 'signed-authenticode') {
        throw 'Publication requires a verified Authenticode-signed Windows candidate.'
    }
    $platforms[$platform] = $true
    $verified += [pscustomobject]@{
        package = $package
        checksum = $checksum
        manifest = $manifestFile.FullName
        signing = $manifest.signing
        notarization = $manifest.notarization
        platform = $platform
        architecture = $manifest.architecture
    }
}
return $verified
