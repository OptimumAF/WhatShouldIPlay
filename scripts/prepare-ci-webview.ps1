# Only prepare a disposable hosted test machine. The installed user app never
# downloads or changes runtimes. See Microsoft Learn's WebView2 distribution guide.
$ErrorActionPreference = 'Stop'

function Get-InstalledWebViewRuntime {
    $client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($parent in 'HKLM:\SOFTWARE\WOW6432Node', 'HKCU:\Software', 'HKLM:\SOFTWARE') {
        $value = (Get-ItemProperty -LiteralPath (Join-Path $parent $client) -ErrorAction SilentlyContinue).pv
        if ($value -and [version]$value -gt [version]'0.0.0.0') { return $value }
    }
}

if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
    throw 'WebView2 setup is restricted to ephemeral GitHub-hosted Windows runners.'
}
$version = Get-InstalledWebViewRuntime
if (!$version) {
    Write-Output 'WebView2 runtime not registered. Installing Microsoft Evergreen on this runner.'
    $installer = Join-Path $env:RUNNER_TEMP "WebView2Setup-$([Guid]::NewGuid()).exe"
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $installer -TimeoutSec 120
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)CN=Microsoft Corporation(,|$)') {
        throw 'WebView2 bootstrapper was not signed by Microsoft Corporation.'
    }
    $install = Start-Process -FilePath $installer -ArgumentList '/silent','/install' -PassThru -WindowStyle Hidden -Wait
    if ($install.ExitCode) { throw "WebView2 setup failed with exit code $($install.ExitCode)." }
    $version = Get-InstalledWebViewRuntime
    if (!$version) { throw 'WebView2 installation did not register a runtime.' }
}
Write-Output "WebView2 runtime $version"
