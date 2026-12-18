param(
    [Parameter(Mandatory)][string]$SourcePath,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$Commit,
    [Parameter(Mandatory)][ValidateSet('windows', 'linux', 'macos')][string]$Platform,
    [Parameter(Mandatory)][ValidateSet('x86', 'x64', 'arm64')][string]$Architecture,
    [Parameter(Mandatory)][ValidateSet('signed-authenticode', 'unsigned', 'not-verified', 'not-applicable')][string]$Signing
)
$ErrorActionPreference = 'Stop'
$formats = @{
    windows = @{ kind = 'portable'; extension = '.exe' }
    linux = @{ kind = 'deb'; extension = '.deb' }
    macos = @{ kind = 'app-bundle'; extension = '.app.zip' }
}
$format = $formats[$Platform]
$source = Get-Item -LiteralPath $SourcePath
if ($source.PSIsContainer -or -not $source.Name.EndsWith($format.extension)) {
    throw "Expected a $($format.extension) file for $Platform."
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$stem = "WhatShouldIPlay-$Version-$Platform-$Architecture-$($format.kind)"
$packageName = $stem + $format.extension
$package = Join-Path $OutputDirectory $packageName
if (Test-Path -LiteralPath $package) { throw "Candidate already exists: $package" }
Copy-Item -LiteralPath $source.FullName -Destination $package
$hash = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumName = "$stem-SHA256SUMS.txt"
"$hash *$packageName" | Set-Content -LiteralPath (Join-Path $OutputDirectory $checksumName) -Encoding ascii
$manifest = [ordered]@{
    version = $Version
    commit = $Commit
    platform = $Platform
    architecture = $Architecture
    format = $format.kind
    package = $packageName
    sha256 = $hash
    checksum = $checksumName
    signing = $Signing
    notarization = if ($Platform -eq 'macos') { 'not-verified' } else { 'not-applicable' }
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory "$stem-candidate.json") -Encoding utf8
Write-Output "Prepared $packageName (SHA-256 $hash)"
