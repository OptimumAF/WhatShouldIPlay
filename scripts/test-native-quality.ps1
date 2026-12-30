param(
    [Parameter(Mandatory)][string]$Exe,
    [string]$Revision=(git rev-parse HEAD),
    [string]$PreviousSourceBuild,
    [ValidateSet('all','cross-version','portable','draw-odds','journey','wide','empty','restart','large-100','large-1000','large-5000','bulk-import','catalog-mutations','reflow','categories','group','couch','steam-import')][string]$Only='all',
    [ValidateSet('cdp','synthetic-input','clipboard-event')][string]$BulkInputMethod='cdp',
    [ValidateScript({$_ -eq 0 -or ($_ -ge 1024 -and $_ -le 65535)})][int]$Port=0
)
$ErrorActionPreference='Stop'
$env:TEMP='D:\Dev\_Temp'; $env:TMP=$env:TEMP
if($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:RUNNER_TEMP -like 'D:\*'){
    $env:TEMP=$env:RUNNER_TEMP; $env:TMP=$env:TEMP
}
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Exe=(Resolve-Path -LiteralPath $Exe).Path
if(!$repo.StartsWith('D:\',[StringComparison]::OrdinalIgnoreCase) -or !$Exe.StartsWith('D:\',[StringComparison]::OrdinalIgnoreCase)){
    throw 'The Windows synthetic harness must run from a physical D: worktree and executable.'
}
if(!(Test-Path -LiteralPath (Join-Path $repo 'node_modules\playwright'))){throw 'Run npm ci in this worktree first.'}
function Test-LocalPort {
    if(!$Port){return $false}
    $listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,$Port)
    try {$listener.Server.ExclusiveAddressUse=$true;$listener.Start();return $false}
    catch [System.Net.Sockets.SocketException] {
        if($_.Exception.SocketErrorCode -eq [System.Net.Sockets.SocketError]::AddressAlreadyInUse){return $true}
        throw
    } finally {$listener.Stop()}
}
if(Test-LocalPort){throw "Local test port $Port is in use."}
$root=Join-Path $repo ('test-results\native-quality\run-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $root -Force | Out-Null
$env:HTTP_PROXY='http://127.0.0.1:9';$env:HTTPS_PROXY=$env:HTTP_PROXY;$env:ALL_PROXY=$env:HTTP_PROXY;$env:NO_PROXY='127.0.0.1,localhost,.localhost'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$Port --remote-debugging-address=127.0.0.1 --disable-background-networking --proxy-server=http://127.0.0.1:9"
$env:WSIP_NATIVE_QUALITY_CDP="http://127.0.0.1:$Port"
$env:WSIP_NATIVE_QUALITY_ROOT=$root
$env:WSIP_NATIVE_QUALITY_BULK_INPUT=$BulkInputMethod
$report=@{revision=$Revision;exe=$Exe;exeSha256=(Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash;host=[System.Environment]::OSVersion.VersionString;logicalProcessors=[System.Environment]::ProcessorCount;node=(node --version);port=$Port;network='failed loopback proxy; no external provider requests intended';phases=@()}
$reportPath=Join-Path $root 'report.json'
function Write-Report {$report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $reportPath -Encoding utf8NoBOM}
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WsipNativeQualityWindow {
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
}
'@
function New-Workspace([string]$Case,[int]$Count){
    $dir=Join-Path $root "$Case-state"
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    if($Case -eq 'fresh'){return $dir}
    if($Case -eq 'legacy'){
        Copy-Item -LiteralPath (Join-Path $repo 'tests/fixtures/desktop-state.v3.json') -Destination $dir
        return $dir
    }
    $settings=@{ui_lang='en';theme='dark';include_steamcharts=$false;include_steamdb=$false;include_twitch=$false;include_itchio=$false;include_steam_import=$false;include_manual=$true;include_scanned=$false;weighted_mode=$false;adaptive_recommendations=$false;cooldown_spins=0;reduced_spin_animation=$true}
    $records=@();$attributes=@{};$profiles=@();$collections=@()
    if($Case -eq 'draw-odds'){$settings.cooldown_spins=1}
    if($Case -eq 'categories'){
        # Manual classifications mirror the normalized meaning and IDs of
        # category-selection-v1.json; provider alias decoding has its own golden tests.
        $fixtures=@(
            @{id='solo-shooter';name='Solo Shooter';genres=@('shooter');playModes=@('single-player')},
            @{id='multi-shooter';name='Multiplayer Shooter';genres=@('shooter');playModes=@('competitive-multiplayer')},
            @{id='hybrid-shooter';name='Hybrid Shooter';genres=@('shooter');playModes=@('single-player','multiplayer')},
            @{id='solo-rpg';name='Solo RPG';genres=@('rpg');playModes=@('single-player')},
            @{id='hybrid-genres';name='Hybrid Genres';genres=@('rpg','shooter');playModes=@('single-player','online-coop')},
            @{id='local';name='Local Puzzle';genres=@('puzzle');playModes=@('local-coop')},
            @{id='online';name='Online Puzzle';genres=@('puzzle');playModes=@('online-coop')},
            @{id='generic-coop';name='Generic Co-op';genres=@('action');playModes=@('coop')},
            @{id='unknown-mode';name='Unknown Mode';genres=@('shooter');playModes=@()},
            @{id='unknown-genre';name='Unknown Genre';genres=@();playModes=@('single-player')},
            @{id='unknown';name='Unknown Both';genres=@();playModes=@()},
            @{id='manual';name='Manual Classified';genres=@('shooter');playModes=@('single-player')},
            @{id='override';name='Overridden RPG';genres=@('rpg');playModes=@('online-coop')}
        )
        $records=@(foreach($item in $fixtures){
            $id='manual:category-'+$item.id
            $attributes[$id]=@{genres=$item.genres;playModes=$item.playModes}
            @{id=$id;name=('Synthetic '+$item.name)}
        })
        $profiles=@(@{id='category-profile';name='Synthetic Categories';updated_at='2026-12-18T00:00:00Z';settings=$settings})
    } elseif($Case -eq 'group'){
        $records=@(
            @{id='manual:group-alpha';name='Synthetic Shared Alpha'},
            @{id='manual:group-beta';name='Synthetic Shared Beta'},
            @{id='manual:group-gamma';name='Synthetic Shared Gamma'},
            @{id='manual:group-private';name='Synthetic Private Solo'},
            @{id='manual:group-small';name='Synthetic Too Small'}
        )
        $attributes=@{
            'manual:group-beta'=@{players=2}
            'manual:group-gamma'=@{players=2}
            'manual:group-private'=@{players=1}
            'manual:group-small'=@{players=1}
        }
    } elseif($Count -eq 4){
        $records=@(
            @{id='manual:quality-short';name='Synthetic Quick Adventure'},
            @{id='manual:quality-long';name='Synthetic Long Expedition Across the Impossible Mountains and Beyond the Very Long Fictional Horizon'},
            @{id='manual:quality-unknown';name='Synthetic Unknown Runtime'},
            @{id='manual:quality-group';name='Synthetic Four Player Quest'})
        $attributes=@{
            'manual:quality-short'=@{genres=@('adventure');playModes=@('single-player');sessionMinutes=15;players=1}
            'manual:quality-long'=@{genres=@('rpg');playModes=@('single-player');sessionMinutes=90;players=1}
            'manual:quality-group'=@{genres=@('strategy');playModes=@('online-coop');sessionMinutes=30;players=4}
        }
        $collections=@(@{id='quality-shelf';name='Synthetic Shelf';gameIds=@('manual:quality-short','manual:quality-group')})
        $profiles=@(@{id='quality-profile';name='Synthetic Evening';updated_at='2026-12-18T00:00:00Z';settings=$settings})
    } elseif($Count -gt 0) {
        $records=@(for($i=1;$i -le $Count;$i++){ @{id=('manual:quality-'+$i);name=('Synthetic Title {0:D5}' -f $i)} })
    }
    if($Case -in 'couch','steam-import'){
        # Synthetic evidence only. There is no executable and no real Steam
        # installation. The test cancels the review without opening a protocol.
        $steamApps=Join-Path $dir 'synthetic-steamapps'
        New-Item -ItemType Directory -Path (Join-Path $steamApps 'common\SyntheticFixture') -Force | Out-Null
        @'
"AppState"
{
    "appid" "99999999"
    "name" "Synthetic Couch Launch Candidate"
    "installdir" "SyntheticFixture"
}
'@ | Set-Content -LiteralPath (Join-Path $steamApps 'appmanifest_99999999.acf') -Encoding utf8NoBOM
        if($Case -eq 'steam-import'){
            '"AppState" { "appid" "99999998" "name" "Missing directory" "installdir" "Missing" }' |
                Set-Content -LiteralPath (Join-Path $steamApps 'appmanifest_99999998.acf') -Encoding utf8NoBOM
        }
        $settings.approved_scan_roots='steam|'+$steamApps
    }
    $state=@{version=4;state=@{
        manual_records=$records;history=@();played_ids=@();completed_ids=@();settings=$settings;profiles=$profiles
        category_overrides=$attributes;collections=$collections
    }}
    if($profiles.Count -gt 0){$state.state.active_profile_id=$profiles[0].id}
    $state | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath (Join-Path $dir "desktop-state.v$($state.version).json") -Encoding utf8NoBOM
    return $dir
}
function Invoke-Case([string]$Case,[string]$State,[int]$Width,[int]$Height){
    $env:WSIP_DATA_DIR=$State
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $root "$Case-webview"
    New-Item -ItemType Directory -Path $env:WEBVIEW2_USER_DATA_FOLDER -Force | Out-Null
    $env:WSIP_NATIVE_QUALITY_CASE=$Case
    $phase=@{case=$Case;state=$State;requestedOuterWidth=$Width;requestedOuterHeight=$Height}
    $p=$null
    try{
        for($i=0;$i -lt 20 -and (Test-LocalPort);$i++){
            Start-Sleep -Milliseconds 250
        }
        if(Test-LocalPort){throw "Previous test endpoint still occupied."}
        $p=Start-Process -FilePath $Exe -WorkingDirectory $root -WindowStyle Hidden -PassThru
        $phase.pid=$p.Id
        $ready=$false
        # A new WebView profile owns each ephemeral endpoint. Never discover
        # targets by enumerating other running browsers or other profile paths.
        $portFile=Join-Path $env:WEBVIEW2_USER_DATA_FOLDER 'EBWebView\DevToolsActivePort'
        $endpointPort=$Port
        $probeError=$null
        $timer=[System.Diagnostics.Stopwatch]::StartNew()
        while($timer.Elapsed.TotalSeconds -lt 45){
            if($p.HasExited){throw "Native app exited before isolated WebView was available."}
            if(!$endpointPort -and (Test-Path -LiteralPath $portFile)){
                $assigned=Get-Content -LiteralPath $portFile -First 1 -ErrorAction SilentlyContinue
                if($assigned -match '^\d{4,5}$' -and [int]$assigned -ge 1024 -and [int]$assigned -le 65535){$endpointPort=[int]$assigned}
            }
            if($endpointPort){
                $phase.port=$endpointPort
                $env:WSIP_NATIVE_QUALITY_CDP="http://127.0.0.1:$endpointPort"
                try{
                    $version=Invoke-RestMethod -Uri "$($env:WSIP_NATIVE_QUALITY_CDP)/json/version" -NoProxy -TimeoutSec 2
                    if($version.webSocketDebuggerUrl){
                        # The browser process can answer before a native page exists.
                        $pages=Invoke-RestMethod -Uri "$($env:WSIP_NATIVE_QUALITY_CDP)/json/list" -NoProxy -TimeoutSec 2
                        $native=@($pages | Where-Object {$_.type -eq 'page' -and $_.url -match '^https?://dioxus\.(index\.html|localhost)/'})
                        if($native.Count -eq 1){$ready=$true;break}
                        $probeError="Native page count $($native.Count)"
                    }else{$probeError='Missing browser endpoint'}
                }catch{$probeError=$_.Exception.GetType().Name}
            }
            Start-Sleep -Milliseconds 250
        }
        $phase.endpointWaitMs=$timer.ElapsedMilliseconds
        if(!$ready){
            $p.Refresh()
            $phase.endpointPublished=Test-Path -LiteralPath $portFile
            $phase.lastProbeError=$probeError
            $phase.windowTitle=$p.MainWindowTitle
            $phase.hasWindow=[bool]$p.MainWindowHandle
            $phase.hasRuntimeProfile=Test-Path -LiteralPath (Join-Path $env:WEBVIEW2_USER_DATA_FOLDER 'EBWebView')
            throw "Native WebView endpoint unavailable. Window: $($phase.windowTitle). Runtime profile: $($phase.hasRuntimeProfile). Published: $($phase.endpointPublished). Probe: $probeError."
        }
        $p.Refresh()
        if(!$p.MainWindowHandle){throw 'Native app window handle unavailable.'}
        # Move only this synthetic window; SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE.
        $phase.resizeAccepted=[WsipNativeQualityWindow]::SetWindowPos($p.MainWindowHandle,[IntPtr]::Zero,0,0,$Width,$Height,0x16)
        Start-Sleep -Milliseconds 350
        node (Join-Path $repo 'tests\native-quality\journey.mjs')
        $phase.exitCode=$LASTEXITCODE
    }catch{
        $phase.error=$_.Exception.Message;$phase.exitCode=1
        Write-Warning "$Case failed: $($phase.error)"
    }finally{
        if($p -and !$p.HasExited){$null=$p.CloseMainWindow();if(!$p.WaitForExit(8000)){Stop-Process -Id $p.Id;$null=$p.WaitForExit(5000)}}
        $phase.closed=(!$p -or $p.HasExited)
        $report.phases+=@($phase);Write-Report
    }
}
Write-Report
Write-Output "Native quality evidence: $root"
if($Only -eq 'cross-version'){
    # Use a locally built copy of tag v0.2.4. That release's published file
    # used a temporary signing certificate. Never modify a trust store.
    if(!$PreviousSourceBuild){throw 'Supply the v0.2.4 source build for this rehearsal.'}
    $previous=(Resolve-Path -LiteralPath $PreviousSourceBuild).Path
    if(!$previous.StartsWith('D:\',[StringComparison]::OrdinalIgnoreCase) -or
       [IO.Path]::GetFileName($previous) -ne 'pick-a-game-desktop.exe'){
        throw 'Expected the desktop source build on D:.'
    }
    $report.previousSha256=(Get-FileHash -LiteralPath $previous).Hash
    if($report.previousSha256 -eq $report.exeSha256){throw 'Expected distinct previous and current bytes.'}
    $package=$Exe
    $Exe=Join-Path $root 'installed.exe'
    $previousArchive=Join-Path $root 'original-v024.exe'
    $workspace=New-Workspace 'fresh' 0
    Copy-Item -LiteralPath $previous -Destination $Exe
    Invoke-Case 'previous-start' $workspace 1224 880
    if(!$report.phases[-1].closed -or $report.phases[-1].exitCode){throw 'Previous app did not start cleanly.'}
    if(@(Get-ChildItem -LiteralPath $workspace -Force).Count){throw 'Unexpected previous-version workspace.'}
    # The public version kept manual games in memory. The next development
    # revision wrote v3, so place its real save beside the in-place upgrade.
    $fixture=Join-Path $repo 'tests/fixtures/desktop-state.v3.json'
    Copy-Item -LiteralPath $fixture -Destination $workspace
    Move-Item -LiteralPath $Exe -Destination $previousArchive
    Copy-Item -LiteralPath $package -Destination $Exe
    if((Get-FileHash -LiteralPath $Exe).Hash -ne $report.exeSha256){throw 'Upgrade checksum mismatch.'}
    Invoke-Case 'legacy-upgrade' $workspace 1224 880
    if(!$report.phases[-1].closed -or $report.phases[-1].exitCode){throw 'Upgrade failed.'}
    $primary=Join-Path $workspace 'desktop-state.v4.json'
    $snapshot=(Get-FileHash -LiteralPath $primary).Hash
    $protected=Join-Path $root 'protected-state'
    Copy-Item -LiteralPath $workspace -Destination $protected -Recurse
    Move-Item -LiteralPath $Exe -Destination (Join-Path $root 'preserved-candidate.exe')
    Copy-Item -LiteralPath $previousArchive -Destination $Exe
    if((Get-FileHash -LiteralPath $Exe).Hash -ne $report.previousSha256){throw 'Previous checksum mismatch.'}
    Invoke-Case 'previous-rollback' $workspace 1224 880
    if(!$report.phases[-1].closed -or $report.phases[-1].exitCode){throw 'Previous version did not reopen.'}
    foreach($profile in $workspace,$protected){
        if((Get-FileHash -LiteralPath (Join-Path $profile 'desktop-state.v4.json')).Hash -ne $snapshot -or
           (Get-FileHash -LiteralPath (Join-Path $profile 'desktop-state.v3.json')).Hash -ne (Get-FileHash -LiteralPath $fixture).Hash){
            throw 'Rollback altered the legacy or upgraded save.'
        }
    }
    Move-Item -LiteralPath $Exe -Destination (Join-Path $root 'reopened-previous.exe')
    Copy-Item -LiteralPath $package -Destination $Exe
    Invoke-Case 'upgraded-restart' $workspace 1224 880
}
if($Only -eq 'portable'){
    # Exercise the release bytes in a disposable portable install. The previous
    # public app did not persist libraries. Use a supported v3 store to exercise
    # actual migration, then roll back the installed file and profile together.
    $package=$Exe
    $Exe=Join-Path $root 'installed.exe'
    $archive=Join-Path $root 'preserved-original.exe'
    $replacement=Join-Path $root 'preserved-replacement.exe'
    Copy-Item -LiteralPath $package -Destination $Exe
    Invoke-Case 'empty' (New-Workspace 'fresh' 0) 412 760
    $oldWorkspace=New-Workspace 'legacy' 3
    $legacy=Join-Path $oldWorkspace 'desktop-state.v3.json'
    $before=(Get-FileHash -LiteralPath $legacy).Hash
    Invoke-Case 'legacy-upgrade' $oldWorkspace 1224 880
    if($before -ne (Get-FileHash -LiteralPath $legacy).Hash){throw 'Legacy store changed.'}
    $workspace=New-Workspace 'journey' 4
    Invoke-Case 'journey' $workspace 412 760
    if($report.phases.Where({$_.exitCode -ne 0 -or !$_.closed}).Count){throw 'Fresh launch or migration failed.'}
    $primary=Join-Path $workspace 'desktop-state.v4.json'
    $saved=Get-Content -LiteralPath $primary -Raw | ConvertFrom-Json
    if($saved.version -ne 4 -or $saved.state.manual_records.Count -ne 4 -or $saved.state.history.Count -ne 3){throw 'Workspace preparation failed.'}
    $backup=Join-Path $root 'protected-state'
    New-Item -ItemType Directory -Path $backup | Out-Null
    Copy-Item -LiteralPath $primary -Destination $backup
    $snapshot=(Get-FileHash -LiteralPath $primary).Hash
    Move-Item -LiteralPath $Exe -Destination $archive
    if((Test-Path -LiteralPath $Exe) -or (Get-FileHash -LiteralPath $primary).Hash -ne $snapshot){throw 'Removal affected data.'}
    Copy-Item -LiteralPath $package -Destination $Exe
    Invoke-Case 'restart' $workspace 1224 880
    if(!$report.phases[-1].closed -or $report.phases[-1].exitCode){throw 'Replacement failed.'}
    Move-Item -LiteralPath $Exe -Destination $replacement
    Copy-Item -LiteralPath $archive -Destination $Exe
    $restore=Join-Path $root 'rollback-state'
    New-Item -ItemType Directory -Path $restore | Out-Null
    Copy-Item -LiteralPath (Join-Path $backup 'desktop-state.v4.json') -Destination $restore
    if((Get-FileHash -LiteralPath $Exe).Hash -ne $report.exeSha256){throw 'Rollback executable mismatch.'}
    Invoke-Case 'rollback' $restore 1224 880
    if((Get-FileHash -LiteralPath (Join-Path $backup 'desktop-state.v4.json')).Hash -ne $snapshot){throw 'Backup changed.'}
}
if($Only -in 'all','journey','restart'){
    $journey=New-Workspace 'journey' 4
    Invoke-Case 'journey' $journey 412 760
    if($Only -in 'all','restart'){Invoke-Case 'restart' $journey 1224 880}
}
if($Only -in 'all','wide'){Invoke-Case 'wide' (New-Workspace 'wide' 4) 1224 880}
if($Only -in 'all','empty'){Invoke-Case 'empty' (New-Workspace 'empty' 0) 412 760}
foreach($size in 100,1000,5000){
    $case="large-$size"
    if($Only -in 'all',$case){Invoke-Case $case (New-Workspace $case $size) 1224 880}
}
if($Only -eq 'draw-odds'){Invoke-Case 'draw-odds' (New-Workspace 'draw-odds' 3) 412 760}
if($Only -eq 'reflow'){Invoke-Case 'reflow' (New-Workspace 'reflow' 4) 412 760}
if($Only -eq 'bulk-import'){Invoke-Case 'bulk-import' (New-Workspace 'bulk-import' 0) 1224 880}
if($Only -eq 'catalog-mutations'){
    $catalog=New-Workspace 'catalog-mutations' 4
    Invoke-Case 'catalog-mutations' $catalog 412 760
    Invoke-Case 'catalog-restart' $catalog 1224 880
}
if($Only -eq 'categories'){
    $categories=New-Workspace 'categories' 13
    Invoke-Case 'categories' $categories 412 760
    Invoke-Case 'categories-restart' $categories 1224 880
}
if($Only -eq 'steam-import'){
    $steam=New-Workspace 'steam-import' 0
    Invoke-Case 'steam-import' $steam 1224 880
    Invoke-Case 'steam-restart' $steam 1224 880
}
if($Only -eq 'group'){Invoke-Case 'group' (New-Workspace 'group' 5) 412 760}
if($Only -eq 'couch'){Invoke-Case 'couch' (New-Workspace 'couch' 4) 1224 880}
Write-Output "Native quality evidence saved: $root"
if($report.phases.Where({$_.exitCode -ne 0}).Count -gt 0){exit 1}
