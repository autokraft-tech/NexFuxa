#Requires -Version 5.1
# Windows integration test. Run only on an idle Docker Desktop host.
param(
    [Parameter(Mandatory)][string]$BaselineZip,
    [Parameter(Mandatory)][string]$UpgradeZip
)
$ErrorActionPreference = 'Stop'
$previousProject = $env:COMPOSE_PROJECT_NAME
$project = 'nxmaint-' + [guid]::NewGuid().ToString('N').Substring(0,12)
$work = Join-Path ([IO.Path]::GetTempPath()) $project
$UpgradeZip = (Resolve-Path -LiteralPath $UpgradeZip).Path
if ((Get-Process EventLoggerBridge -ErrorAction SilentlyContinue) -or
    (Get-NetTCPConnection -State Listen -LocalPort 1882,18761 -ErrorAction SilentlyContinue)) {
    throw 'Stop the test site first. Ports 1882 and 18761 must be free.'
}
if (docker volume ls -q --filter "name=$project") { throw 'Test volume already exists' }
if ($LASTEXITCODE) { throw 'Docker unavailable' }
Expand-Archive -LiteralPath $BaselineZip -DestinationPath $work
Copy-Item "$PSScriptRoot/*.cmd","$PSScriptRoot/Maintenance.ps1" -Destination $work -Force
Set-Content -LiteralPath "$work/targets.txt" -Value '127.0.0.1.1.1' -Encoding Ascii

function Invoke-Operation([string]$Command, [string[]]$Options = @()) {
    & "$work/$Command.cmd" -Yes @Options
    if ($LASTEXITCODE) { throw "$Command failed" }
}

function Invoke-LabSql([string]$Script) {
    $id = @(docker ps -q --filter "label=com.docker.compose.project=$project")
    if ($LASTEXITCODE -or $id.Count -ne 1) { throw 'Expected one test runtime' }
    ("set -eu`ncd /data`n" + $Script.Replace("`r",'') + "`n#") | docker exec -i $id[0] sh
    if ($LASTEXITCODE) { throw 'SQL check failed' }
}

function Assert-Records([bool]$Edited) {
    $rows = Invoke-LabSql @'
sqlite3 _appdata/project.fuxap.db "SELECT value FROM general WHERE name='name'; SELECT value FROM devices WHERE name='d_lab';"
sqlite3 _appdata/alarms.fuxap.db "SELECT text FROM chronicle WHERE nametype LIKE 'lab-%' ORDER BY Sn;"
for file in _db/daq-data*.db _db/archive/daq-data*.db; do
    if test -f "$file"; then sqlite3 "$file" "SELECT dt,value FROM data WHERE id=1;"; fi
done
'@
    $expected = @('{"id":"d_lab","name":"TC-Lab","type":"ADSclient","enabled":false,"tags":{}}',
        'alarm-1','1700000000000|123.45')
    if ($Edited) { $expected += @('"Edited"','alarm-2','1700000001000|456.78') }
    else { $expected += '"Baseline"' }
    if (Compare-Object $expected $rows -CaseSensitive) { throw "Unexpected records: $rows" }
    if ((Get-Content "$work/targets.txt") -ne '127.0.0.1.1.1') { throw 'Lost allowed AMS target' }
    Write-Host "Project, ADS configuration, alarm and DAQ records verified. Edited=$Edited"
}

$env:COMPOSE_PROJECT_NAME = $project
Push-Location -LiteralPath $work
try {
    Invoke-Operation Start
    $first = Get-Content state/installation.json -Raw | ConvertFrom-Json
    if ($first.volume -ne ($project + '_runtime-data')) { throw 'Unexpected data volume' }
    Invoke-LabSql @'
sqlite3 _appdata/project.fuxap.db "INSERT OR REPLACE INTO general VALUES ('name','\"Baseline\"'); INSERT INTO devices(name,value) VALUES ('d_lab','{\"id\":\"d_lab\",\"name\":\"TC-Lab\",\"type\":\"ADSclient\",\"enabled\":false,\"tags\":{}}');"
sqlite3 _appdata/alarms.fuxap.db "INSERT INTO chronicle(nametype,text,ontime) VALUES ('lab-1','alarm-1',1700000000000);"
sqlite3 _db/daq-map_0.db "INSERT INTO data(id,name,type) VALUES ('lab','Lab','number');"
sqlite3 _db/daq-data*.db "INSERT INTO data VALUES(1700000000000,1,'123.45');"
'@
    Invoke-Operation Backup
    Assert-Records $false
    $snapshot = (Get-ChildItem backups -Directory).Name
    Invoke-Operation Update @('-Package',$UpgradeZip)
    $second = Get-Content state/installation.json -Raw | ConvertFrom-Json
    if (!$second.slot -or $second.volume -eq $first.volume) { throw 'No upgrade' }
    Assert-Records $false
    Invoke-LabSql @'
sqlite3 _appdata/project.fuxap.db "UPDATE general SET value='\"Edited\"' WHERE name='name';"
sqlite3 _appdata/alarms.fuxap.db "INSERT INTO chronicle(nametype,text,ontime) VALUES ('lab-2','alarm-2',1700000001000);"
sqlite3 _db/daq-data*.db "INSERT INTO data VALUES(1700000001000,1,'456.78');"
'@
    Invoke-Operation Rollback
    $third = Get-Content state/installation.json -Raw | ConvertFrom-Json
    if ($third.slot -or $third.volume -in $first.volume,$second.volume) { throw 'No rollback' }
    Assert-Records $true
    Invoke-Operation Restore @('-Snapshot',$snapshot)
    Assert-Records $false
    $undo = (Get-ChildItem backups -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name
    Invoke-Operation Restore @('-Snapshot',$undo)
    Assert-Records $true
} finally {
    try { Invoke-Operation Stop } finally {
        Pop-Location
        $env:COMPOSE_PROJECT_NAME = $previousProject
        Write-Host "Retained isolated backups and Docker volumes for inspection: $work ($project)"
    }
}
