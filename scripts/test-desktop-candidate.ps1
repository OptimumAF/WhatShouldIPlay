param(
    [Parameter(Mandatory)][string]$WindowsExecutable,
    [Parameter(Mandatory)][string]$FixtureDirectory,
    [Parameter(Mandatory)][string]$Version,
    [ValidateSet('x86', 'x64', 'arm64')][string]$WindowsArchitecture = 'x64',
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$Commit
)

$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath $FixtureDirectory) {
    throw "Fixture directory must be new: $FixtureDirectory"
}
New-Item -ItemType Directory -Path $FixtureDirectory | Out-Null
$FixtureDirectory = (Get-Item -LiteralPath $FixtureDirectory).FullName
$prepare = Join-Path $PSScriptRoot 'prepare-desktop-candidate.ps1'
$verify = Join-Path $PSScriptRoot 'verify-desktop-candidate.ps1'
$windows = Join-Path $FixtureDirectory 'windows'
$matrix = Join-Path $FixtureDirectory 'matrix'
$null = New-Item -ItemType Directory -Path $matrix
$null = & $prepare -SourcePath $WindowsExecutable -OutputDirectory $windows -Version $Version -Commit $Commit -Platform windows -Architecture $WindowsArchitecture -Signing unsigned

function Expect-Failure {
    param([string]$Name, [scriptblock]$Action, [string]$Message)
    try { $null = & $Action }
    catch {
        if ($_.Exception.Message -notlike $Message) {
            throw "$Name failed for the wrong reason: $($_.Exception.Message)"
        }
        Write-Output "PASS $Name"
        return
    }
    throw "$Name unexpectedly succeeded."
}

$result = @(& $verify -CandidateDirectory $windows -ExpectedVersion $Version -ExpectedCommit $Commit -LocalPlatform windows)
if ($result.Count -ne 1 -or $result[0].signing -ne 'unsigned') {
    throw 'Local Windows verification did not return the expected unsigned package.'
}
Write-Output 'PASS local Windows candidate'

Expect-Failure 'full matrix cannot accept a single Windows candidate' {
    & $verify -CandidateDirectory $windows -ExpectedVersion $Version -ExpectedCommit $Commit
} '*Expected exactly one candidate manifest*'
Expect-Failure 'local mode cannot bypass the publication gate' {
    & $verify -CandidateDirectory $windows -ExpectedVersion $Version -ExpectedCommit $Commit -LocalPlatform windows -RequireSignedWindows
} '*cannot be combined*'
Expect-Failure 'prepare rejects incompatible signing status' {
    & $prepare -SourcePath $WindowsExecutable -OutputDirectory (Join-Path $FixtureDirectory 'invalid-state') -Version $Version -Commit $Commit -Platform windows -Architecture $WindowsArchitecture -Signing not-applicable
} '*incompatible*'
Expect-Failure 'prepare refuses file collision' {
    & $prepare -SourcePath $WindowsExecutable -OutputDirectory $windows -Version $Version -Commit $Commit -Platform windows -Architecture $WindowsArchitecture -Signing unsigned
} '*Candidate already exists*'
Expect-Failure 'verifier rejects wrong source revision' {
    & $verify -CandidateDirectory $windows -ExpectedVersion $Version -ExpectedCommit ('f' * 40) -LocalPlatform windows
} '*source or version mismatch*'

Copy-Item -LiteralPath $windows -Destination $matrix -Recurse
$linuxPackage = Join-Path $FixtureDirectory 'synthetic.deb'
$macPackage = Join-Path $FixtureDirectory 'synthetic.app.zip'
[IO.File]::WriteAllText($linuxPackage, 'Synthetic Linux hash fixture only')
[IO.File]::WriteAllText($macPackage, 'Synthetic macOS hash fixture only')
$null = & $prepare -SourcePath $linuxPackage -OutputDirectory (Join-Path $matrix 'linux') -Version $Version -Commit $Commit -Platform linux -Architecture x64 -Signing not-applicable
$null = & $prepare -SourcePath $macPackage -OutputDirectory (Join-Path $matrix 'macos') -Version $Version -Commit $Commit -Platform macos -Architecture arm64 -Signing not-verified
$matrixResults = @(& $verify -CandidateDirectory $matrix -ExpectedVersion $Version -ExpectedCommit $Commit)
if ($matrixResults.Count -ne 3) { throw 'Expected three distinct candidate checks.' }
Write-Output 'PASS three-platform manifest fixtures (Linux/macOS packages are placeholder bytes)'
Expect-Failure 'unsigned Windows cannot pass publication requirement' {
    & $verify -CandidateDirectory $matrix -ExpectedVersion $Version -ExpectedCommit $Commit -RequireSignedWindows
} '*Publication requires*'

$badChecksum = Join-Path $FixtureDirectory 'tampered-checksum'
Copy-Item -LiteralPath $windows -Destination $badChecksum -Recurse
$checksumFile = Get-ChildItem -LiteralPath $badChecksum -Filter '*-SHA256SUMS.txt' -File
[IO.File]::AppendAllText($checksumFile.FullName, 'invalid')
Expect-Failure 'checksum tampering' {
    & $verify -CandidateDirectory $badChecksum -ExpectedVersion $Version -ExpectedCommit $Commit -LocalPlatform windows
} '*integrity check failed*'

$badPackage = Join-Path $FixtureDirectory 'tampered-package'
Copy-Item -LiteralPath $windows -Destination $badPackage -Recurse
$packageFile = Get-ChildItem -LiteralPath $badPackage -Filter '*.exe' -File
[IO.File]::AppendAllText($packageFile.FullName, 'tamper fixture')
Expect-Failure 'package tampering' {
    & $verify -CandidateDirectory $badPackage -ExpectedVersion $Version -ExpectedCommit $Commit -LocalPlatform windows
} '*integrity check failed*'

$wrongManifest = Join-Path $FixtureDirectory 'wrong-notarization'
Copy-Item -LiteralPath $windows -Destination $wrongManifest -Recurse
$manifestFile = Get-ChildItem -LiteralPath $wrongManifest -Filter '*-candidate.json' -File
$manifest = Get-Content -LiteralPath $manifestFile.FullName -Raw | ConvertFrom-Json
$manifest.notarization = 'not-verified'
$manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestFile.FullName -Encoding utf8
Expect-Failure 'incompatible notarization state' {
    & $verify -CandidateDirectory $wrongManifest -ExpectedVersion $Version -ExpectedCommit $Commit -LocalPlatform windows
} '*Unsupported signing or notarization status*'

Write-Output "Candidate verification fixtures preserved in $FixtureDirectory"
