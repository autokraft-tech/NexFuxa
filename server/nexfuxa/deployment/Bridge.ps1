param([Parameter(Mandatory)][ValidateSet('up','down')][string]$Action)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'EventLoggerBridge.exe'
$state = Join-Path $PSScriptRoot 'state'
$connection = Join-Path $state 'connection'
$record = Join-Path $state 'bridge.json'
$tokenFile = Join-Path $connection 'token'
$certificate = Join-Path $connection 'server.pem'

# Only manage the process created by this bundle, even if Windows reused the PID.
$owned = $null
if (Test-Path -LiteralPath $record) {
    $saved = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
    $candidate = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if ($candidate -and $candidate.Path -eq $exe -and $candidate.StartTime.ToUniversalTime().Ticks -eq $saved.started) {
        $owned = $candidate
    }
}
if ($Action -eq 'down') {
    if ($owned) {
        $signal = [Threading.EventWaitHandle]::OpenExisting($saved.stopEvent)
        try { [void]$signal.Set() } finally { $signal.Dispose() }
        if (!$owned.WaitForExit(10000)) { throw 'Bridge did not stop' }
    }
    if (Test-Path -LiteralPath $record) { Remove-Item -LiteralPath $record }
    exit 0
}
if ($owned) { exit 0 }
if (!(Test-Path -LiteralPath $exe)) { throw 'Build the deployment bundle first.' }
$targets = (Get-Content -LiteralPath "$PSScriptRoot\targets.txt" -Raw).Trim()
foreach ($target in $targets.Split(',')) {
    if ($target.Trim() -notmatch '^(\d{1,3}\.){5}\d{1,3}$' -or
        ($target.Trim().Split('.') | Where-Object { [int]$_ -gt 255 })) { throw 'Invalid AMS Net ID in targets.txt' }
}
New-Item -ItemType Directory -Path $connection -Force | Out-Null
if (!(Test-Path -LiteralPath $tokenFile)) {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    [IO.File]::WriteAllText($tokenFile, [Convert]::ToBase64String($bytes))
}
$env:NEX_ALARM_TOKEN = [IO.File]::ReadAllText($tokenFile)
$env:NEX_ALARM_TARGETS = $targets
$env:NEX_ALARM_CONFIRM_TARGETS = ''
$env:NEX_ALARM_PORT = '18761'
$env:NEX_ALARM_PUBLIC_CERT = $certificate
$env:NEX_ALARM_STOP_EVENT = "Local\NexFuxa-Bridge-$([guid]::NewGuid())"
$previous = if (Test-Path -LiteralPath $certificate) { [IO.File]::ReadAllText($certificate) }
# Shell launch keeps the long-lived child from inheriting Compose's provider pipes.
$child = Start-Process -FilePath $exe -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
try {
    @{ id = $child.Id; started = $child.StartTime.ToUniversalTime().Ticks; stopEvent = $env:NEX_ALARM_STOP_EVENT } |
        ConvertTo-Json | Set-Content -LiteralPath $record
    for ($i = 0; $i -lt 150; $i++) {
        Start-Sleep -Milliseconds 200
        if ($child.HasExited) { throw 'Bridge exited. Check targets.txt and port 18761.' }
        if ((Test-Path -LiteralPath $certificate) -and [IO.File]::ReadAllText($certificate) -ne $previous) { exit 0 }
    }
    throw 'Bridge startup timed out.'
} catch {
    if (!$child.HasExited) { $child.Kill() }
    throw
}
