#Requires -Version 5.1
param(
    [Parameter(Mandatory)][ValidateSet('Start','Stop','Version','Backup','Restore','Update','Rollback')]
    [string]$Action,
    [string]$Package,
    [string]$Snapshot,
    [switch]$Yes
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$state = "$root/state"
$record = "$state/installation.json"
$project = if ($env:COMPOSE_PROJECT_NAME) { $env:COMPOSE_PROJECT_NAME } else { 'nexfuxa-eventlogger' }
if ($project -cnotmatch '^[a-z0-9][a-z0-9_-]*$') { throw 'Invalid Compose project name' }
$defaultVolume = $project + '_runtime-data'
$api = 'https://api.github.com/repos/autokraft-tech/NexFuxa/releases/latest'

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE) { throw "Docker $($args[0]) failed ($LASTEXITCODE)" }
}

function Get-Runtime($slot) {
    $dir = $root
    if ($slot) {
        if ($slot -notmatch '^[a-f0-9]{32}$') { throw 'Invalid release directory' }
        $dir = "$root/versions/$slot"
    }
    $yaml = Get-Content -LiteralPath "$dir/compose.yaml" -Raw
    if ($yaml -notmatch '(?m)^    image: ([a-zA-Z0-9_./:@-]+)\s*$') { throw 'Missing runtime image' }
    $image = $Matches[1]
    if (Test-Path -LiteralPath "$dir/version.txt") {
        $version = (Get-Content -LiteralPath "$dir/version.txt" -Raw).Trim()
    } elseif ($image -in 'xsaaa/nexfuxa:0.1.0','xsaaa/nexfuxa@sha256:afa296c03ecdc81c4a222cb5d25efc273a652c3f1b9473e31055f7b86cb09744') {
        $version = '0.1.0'
    } else { throw 'Unknown deployment. Missing version.txt' }
    [pscustomobject]@{slot=$slot; dir=$dir; image=$image; version=$version}
}

function Get-ArchiveImageIds($dir, $image, $expected) {
    # The classic Docker store reports the config ID. Desktop's containerd store
    # can report the manifest digest for the very same single-image archive.
    $manifest = @(tar.exe -xOf "$dir/runtime.tar" manifest.json | ConvertFrom-Json)
    if ($LASTEXITCODE -or $manifest.Count -ne 1 -or $manifest[0].RepoTags -notcontains $image -or
        $manifest[0].Config -notmatch '^blobs/sha256/([a-f0-9]{64})$') { throw 'Unexpected offline image manifest' }
    $config = "sha256:$($Matches[1])"
    $index = tar.exe -xOf "$dir/runtime.tar" index.json | ConvertFrom-Json
    if ($LASTEXITCODE -or $index.manifests.Count -ne 1) { throw 'Unexpected image index' }
    $ids = @($config, $index.manifests[0].digest)
    if ($ids -notcontains $expected) { throw 'Archive and image.id do not match' }
    return $ids
}

function Initialize-Image($runtime) {
    $image = $runtime.image
    $dir = $runtime.dir
    # Windows PowerShell 5.1 treats stderr from an uncached image as an exception.
    $id = try { docker image inspect $image --format '{{.Id}}' 2>$null } catch { $null }
    if (Test-Path -LiteralPath "$dir/image.id") {
        $expected = (Get-Content -LiteralPath "$dir/image.id" -Raw).Trim()
        if ($expected -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Invalid image.id' }
        $ids = @($expected)
        if ($id -and $id -ne $expected) { $ids = Get-ArchiveImageIds $dir $image $expected }
        if ($ids -notcontains $id) {
            Invoke-Docker image load --input "$dir/runtime.tar"
            $id = Invoke-Docker image inspect $image --format '{{.Id}}'
            if ($id -ne $expected -and (Get-ArchiveImageIds $dir $image $expected) -notcontains $id) {
                throw 'Image ID mismatch'
            }
        }
    } elseif (!$id) {
        if ($image -notmatch '@sha256:[a-f0-9]{64}$') { throw 'Missing pinned runtime image' }
        Invoke-Docker pull $image
    }
}

function Invoke-Stack($runtime, $volume, $operation) {
    $dir = $runtime.dir
    Push-Location -LiteralPath $dir
    try {
        $opts = @('compose','-p',$project,'-f','compose.yaml')
        if ($volume -ne $defaultVolume) {
            if ($volume -notmatch ('^' + [regex]::Escape($defaultVolume) + '-[a-f0-9]{32}$')) { throw 'Invalid volume' }
            $override = "$state/$volume.json"
            @{volumes=@{'runtime-data'=@{external=$true;name=$volume}}} | ConvertTo-Json -Depth 4 |
                Set-Content -LiteralPath $override -Encoding Ascii
            $opts += @('-f',$override)
        }
        if ($operation -eq 'down') {
            Invoke-Docker @opts down
            return
        }
        if (!(Get-Content -LiteralPath "$root/targets.txt" | Select-String '[0-9]')) { throw 'Set targets.txt first' }
        if ($runtime.slot) { Copy-Item -LiteralPath "$root/targets.txt" -Destination "$dir/targets.txt" -Force }
        Invoke-Docker @opts up -d --wait --wait-timeout 90
        $probe = @'
const fs = require('fs');
const options = {
  host: 'host.docker.internal', port: 18761, path: '/health',
  ca: fs.readFileSync('/run/bridge/server.pem'),
  headers: { Authorization: 'Bearer ' + fs.readFileSync('/run/bridge/token') }
};
require('https').get(options, r => process.exit(r.statusCode === 200 ? 0 : 1))
  .setTimeout(10000, () => process.exit(1));
'@
        Invoke-Docker @opts exec -T runtime node -e $probe
        Write-Host "NexFuxa $($runtime.version) ready at http://127.0.0.1:1882"
    } finally { Pop-Location }
}

function Assert-IdleVolume($volume) {
    Invoke-Docker volume inspect $volume | Out-Null
    if (Invoke-Docker ps -q --filter "volume=$volume") { throw "Volume $volume is still in use" }
}

# Use the installed Linux runtime as the tar helper, including on disconnected PCs.
function Invoke-Archive($volume, $path, $mode) {
    $mount = "type=volume,src=$volume,dst=/data"
    $folder = "type=bind,src=$path,dst=/snapshot"
    if ($mode -ne 'x') { $mount += ',readonly' }
    if ($mode -ne 'c') { $folder += ',readonly' }
    Invoke-Docker run --rm --network none --mount $mount --mount $folder --entrypoint tar $current.image "-$($mode)zf" /snapshot/data.tar.gz -C /data .
}

function Test-DatabaseCopy($volume) {
    $check = @'
set -eu
for file in /data/_appdata/project.fuxap.db /data/_appdata/alarms.fuxap.db /data/_db/*.db /data/_db/archive/*.db; do
    case "$file" in *'*'*) continue;; esac
    test -s "$file" && test "$(sqlite3 -readonly "$file" 'PRAGMA quick_check;')" = ok || {
        echo "SQLite validation failed for $file" >&2
        exit 1
    }
done
'@
    # Send shell input via stdin so Windows PowerShell preserves double quotes.
    ($check.Replace("`r", '') + "`n#") | docker run --rm -i --network none --mount "type=volume,src=$volume,dst=/data,readonly" --entrypoint sh $current.image
    if ($LASTEXITCODE) { throw 'Candidate database check failed' }
}

function New-Snapshot {
    Assert-IdleVolume $active.volume
    $id = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
    $path = "$root/backups/$id"
    New-Item -ItemType Directory -Path $path -Force | Out-Null
    Invoke-Archive $active.volume $path c | Out-Host
    Invoke-Archive $active.volume $path d | Out-Host
    Copy-Item -LiteralPath "$root/targets.txt" -Destination $path
    @{version=$current.version; data=(Get-FileHash -LiteralPath "$path/data.tar.gz").Hash
      targets=(Get-FileHash -LiteralPath "$path/targets.txt").Hash} | ConvertTo-Json |
        Set-Content -LiteralPath "$path/manifest.json" -Encoding Ascii
    Write-Host "Verified backup: $path"
    return $path
}

function Get-Snapshot {
    if (!$Snapshot) {
        $items = @(Get-ChildItem -LiteralPath "$root/backups" -Directory |
            Where-Object { Test-Path -LiteralPath "$($_.FullName)/manifest.json" } |
            Sort-Object Name -Descending)
        if (!$items.Count) { throw 'No completed backups' }
        for ($i = 0; $i -lt $items.Count; $i++) { Write-Host "$($i + 1)  $($items[$i].Name)" }
        $index = [int](Read-Host 'Select backup number')
        if ($index -lt 1 -or $index -gt $items.Count) { throw 'Invalid selection' }
        $Snapshot = $items[$index - 1].Name
    }
    if ($Snapshot -notmatch '^\d{8}-\d{6}-[a-f0-9]{8}$') { throw 'Invalid backup name' }
    $path = "$root/backups/$Snapshot"
    $meta = Get-Content -LiteralPath "$path/manifest.json" -Raw | ConvertFrom-Json
    if ($meta.data -ne (Get-FileHash -LiteralPath "$path/data.tar.gz").Hash -or
        $meta.targets -ne (Get-FileHash -LiteralPath "$path/targets.txt").Hash) { throw 'Backup checksum mismatch' }
    Write-Host "Restore $Snapshot from $($meta.version), including targets.txt"
    return $path
}

function Get-LatestVersion {
    $release = Invoke-RestMethod -Uri $api -TimeoutSec 30
    if ($release.tag_name -notmatch '^nexfuxa-v(\d+\.\d+\.\d+)$') { throw 'Unexpected GitHub release tag' }
    return $Matches[1]
}

function Get-Update {
    $slot = [guid]::NewGuid().ToString('N')
    $dir = "$root/versions/$slot"
    if ($Package) {
        $zip = Get-Item -LiteralPath $Package
        $folder = $zip.DirectoryName
        $name = $zip.Name
    } else {
        $version = Get-LatestVersion
        if ([version]$version -le [version]$current.version) { return }
        $folder = "$state/downloads/$slot"
        New-Item -Path $folder -ItemType Directory -Force | Out-Null
        $name = "NexFuxa-$version-win-x64-online.zip"
        $url = "https://github.com/autokraft-tech/NexFuxa/releases/download/nexfuxa-v$version"
        foreach ($file in 'SHA256SUMS',$name) {
            & curl.exe --fail --location --proto '=https' --retry 3 --output "$folder/$file" "$url/$file"
            if ($LASTEXITCODE) { throw "Cannot download $file" }
        }
    }
    if ($name -notmatch '^NexFuxa-(\d+\.\d+\.\d+)-win-x64-(online|offline)\.zip$') { throw 'Expected a NexFuxa release ZIP' }
    $version = $Matches[1]
    $kind = $Matches[2]
    if ([version]$version -le [version]$current.version) { throw 'Select a newer version' }
    $hash = (Get-FileHash -LiteralPath "$folder/$name").Hash
    if ((Get-Content -LiteralPath "$folder/SHA256SUMS") -notcontains "$hash  $name") { throw 'ZIP checksum mismatch' }
    Expand-Archive -LiteralPath "$folder/$name" -DestinationPath $dir
    $candidate = Get-Runtime $slot
    if ($candidate.version -ne $version -or !(Test-Path -LiteralPath "$dir/EventLoggerBridge.exe") -or
        ($kind -eq 'online' -and $candidate.image -notmatch '@sha256:[a-f0-9]{64}$') -or
        ($kind -eq 'offline' -and !(Test-Path -LiteralPath "$dir/image.id"))) { throw 'Invalid release layout' }
    return $candidate
}

function Save-Installation($installation) {
    $temp = "$record.tmp"
    $installation | ConvertTo-Json | Set-Content -LiteralPath $temp -Encoding Ascii
    if (Test-Path -LiteralPath $record) { [IO.File]::Replace($temp,$record,"$record.bak") }
    else { [IO.File]::Move($temp,$record) }
}

function Invoke-Maintenance {
    $active = [pscustomobject]@{project=$project; slot=''; previous=$null; volume=$defaultVolume}
    if (Test-Path -LiteralPath $record) {
        $active = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
        if ($project -cne $active.project) { throw "Use original Compose project $($active.project)" }
        Invoke-Docker volume inspect $active.volume | Out-Null
    }
    $current = Get-Runtime $active.slot
    Write-Host "Installed: $($current.version)   Data: $($active.volume)"
    if ($Action -eq 'Version') { Write-Host "Latest: $(Get-LatestVersion)"; return }

    # A different unpacked copy can have the same Compose project name.
    $containers = Invoke-Docker ps -aq --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=runtime'
    foreach ($container in $containers) {
        $info = (Invoke-Docker inspect $container | ConvertFrom-Json)[0]
        $owner = $info.Config.Labels.'com.docker.compose.project.working_dir'
        $mount = $info.Mounts | Where-Object Destination -eq '/data'
        if (!$owner -or [IO.Path]::GetFullPath($owner) -ne [IO.Path]::GetFullPath($current.dir) -or
            $mount.Name -ne $active.volume) { throw "Different installation owns project $project. Use $owner" }
    }
    if ($Action -eq 'Stop') { Invoke-Stack $current $active.volume down; return }
    if ($Action -eq 'Start') {
        Initialize-Image $current
        Invoke-Stack $current $active.volume up
        if (!(Test-Path -LiteralPath $record)) { Save-Installation $active }
        return
    }

    $next = $current
    $previous = $active.previous
    $source = $null
    switch ($Action) {
        'Update' {
            if ($current.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Updates require a versioned release' }
            $next = Get-Update
            if (!$next) { Write-Host 'Already up to date'; return }
            $previous = $active.slot
        }
        'Rollback' {
            if ($null -eq $previous) { throw 'No previous version in this installation' }
            $next = Get-Runtime $previous
            $previous = $null
        }
        'Restore' { $source = Get-Snapshot }
    }
    Initialize-Image $current
    if ($next.slot -ne $current.slot) { Initialize-Image $next }
    Invoke-Docker volume inspect $active.volume | Out-Null
    Write-Host "$Action -> $($next.version). Local runtime and Bridge will stop for a verified backup."
    if (!$Yes -and (Read-Host 'Continue? [y/N]') -ne 'y') { return }
    $running = !!(Invoke-Docker ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=runtime')
    $attempted = $false
    $changedTargets = $false
    try {
        Invoke-Stack $current $active.volume down
        $backup = New-Snapshot
        if ($Action -eq 'Backup') {
            if ($running) { Invoke-Stack $current $active.volume up }
            return
        }

        # Never unpack a snapshot into the live volume. Rollback copies the newest data too.
        if (!$source) { $source = $backup }
        $volume = $defaultVolume + '-' + [guid]::NewGuid().ToString('N')
        Invoke-Docker volume create $volume | Out-Null
        Invoke-Archive $volume $source x
        Invoke-Archive $volume $source d
        Test-DatabaseCopy $volume
        if ($Action -eq 'Restore') {
            $changedTargets = $true
            Copy-Item -LiteralPath "$source/targets.txt" -Destination "$root/targets.txt" -Force
        }
        $attempted = $true
        Invoke-Stack $next $volume up
        Save-Installation @{project=$project; slot=$next.slot; previous=$previous; volume=$volume}
    } catch {
        $failure = $_
        Write-Warning "Operation failed: $failure. Retaining $($active.volume)"
        if ($attempted) { Invoke-Stack $next $volume down }
        if ($changedTargets) { Copy-Item -LiteralPath "$backup/targets.txt" -Destination "$root/targets.txt" -Force }
        if ($running) { Invoke-Stack $current $active.volume up }
        throw $failure
    }
}


[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
New-Item -ItemType Directory -Force -Path $state | Out-Null
$lock = [IO.File]::Open("$state/maintenance.lock",'OpenOrCreate','ReadWrite','None')
try { Invoke-Maintenance } finally { $lock.Dispose() }
