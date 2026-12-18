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
$expectedSigning = @{
    windows = @('signed-authenticode', 'unsigned')
    linux = @('not-applicable')
    macos = @('not-verified')
}
if ($Signing -cnotin $expectedSigning[$Platform]) {
    throw "Signing state $Signing is incompatible with $Platform."
}
$source = Get-Item -LiteralPath $SourcePath
if ($source.PSIsContainer -or -not $source.Name.EndsWith($format.extension)) {
    throw "Expected a $($format.extension) file for $Platform."
}
if ($Platform -eq 'windows' -and [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
    $expectedSignature = if ($Signing -eq 'signed-authenticode') { 'Valid' } else { 'NotSigned' }
    if ((Get-AuthenticodeSignature -LiteralPath $source.FullName).Status.ToString() -cne $expectedSignature) {
        throw 'The source executable signature does not match the declared Windows signing state.'
    }
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$stem = "WhatShouldIPlay-$Version-$Platform-$Architecture-$($format.kind)"
$packageName = $stem + $format.extension
$package = Join-Path $OutputDirectory $packageName
$checksumName = "$stem-SHA256SUMS.txt"
$manifestName = "$stem-candidate.json"
foreach ($name in @($packageName, $checksumName, $manifestName)) {
    $destination = Join-Path $OutputDirectory $name
    if (Test-Path -LiteralPath $destination) { throw "Candidate already exists: $destination" }
}
Copy-Item -LiteralPath $source.FullName -Destination $package
$hash = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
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
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory $manifestName) -Encoding utf8
Write-Output "Prepared $packageName (SHA-256 $hash)"
