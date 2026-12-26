#Requires -Version 5.1
param(
    [Parameter(Mandatory)][AllowEmptyString()][string]$Targets,
    [ValidatePattern('^[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)?:[a-zA-Z0-9_.-]+$')]
    [string]$Image = 'nexfuxa-local:eventlogger',
    [string]$ClientDist,
    [string]$Output
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../../..").Path
if (!$Output) { $Output = "$root/_reports/NexFuxa-Win64" }
if ((Test-Path -LiteralPath $Output) -or (Test-Path -LiteralPath "$Output.zip")) {
    throw "Choose an unused output directory. Existing bundle preserved: $Output"
}
if ($ClientDist) { $ClientDist = (Resolve-Path -LiteralPath $ClientDist).Path }
$Output = [IO.Path]::GetFullPath($Output)
$work = "$root/_reports/package-$([guid]::NewGuid())"
$source = "$work/source"
$runner = "$work/runner"
New-Item -ItemType Directory -Path $source,$runner | Out-Null

function Assert-BuildSuccess([string]$step) {
    if ($LASTEXITCODE -ne 0) { throw "$step failed (exit $LASTEXITCODE)" }
}

Push-Location $root
try {
    # Package only tracked inputs from the working tree. Do not send local data or credentials to Docker.
    $files = git -c core.quotepath=false ls-files -- Dockerfile .dockerignore client server node-red odbc custom/widgets
    Assert-BuildSuccess 'Source inventory'
    $files = $files | Where-Object { $_ -notmatch '^(client/dist/|server/dist/|server/nexfuxa/deployment/)' }
    [IO.File]::WriteAllLines("$work/inputs.txt", [string[]]$files, [Text.UTF8Encoding]::new($false))
    tar -cf "$work/inputs.tar" -T "$work/inputs.txt"
    Assert-BuildSuccess 'Archive inputs'
    tar -xf "$work/inputs.tar" -C $source
    Assert-BuildSuccess 'Extract inputs'

    if (!$ClientDist) {
        Push-Location "$source/client"
        try {
            npm ci --no-audit --no-fund
            Assert-BuildSuccess 'Client dependencies'
            $env:NG_BUILD_MAX_WORKERS = '1'
            $env:NG_CLI_ANALYTICS = 'false'
            $heap = if ($env:GITHUB_ACTIONS -eq 'true') { 6144 } else { 1536 }
            node --max-old-space-size=$heap node_modules/@angular/cli/bin/ng.js build --configuration production --no-progress
            Assert-BuildSuccess 'Angular build'
            $ClientDist = "$source/client/dist"
        } finally { Pop-Location }
    }
    if (!(Test-Path -LiteralPath "$ClientDist/index.html")) { throw 'Missing client index.html' }
    Copy-Item -LiteralPath $ClientDist -Destination "$runner/web" -Recurse
    Copy-Item -LiteralPath "$source/node-red" -Destination $runner -Recurse
    Copy-Item -LiteralPath "$PSScriptRoot/Dockerfile","$PSScriptRoot/bootstrap.cjs" -Destination $runner

    docker build --target server-builder --build-arg INSTALL_ODBC=false -t nexfuxa-local:alarm-server $source
    Assert-BuildSuccess 'Native server image'
    Copy-Item -LiteralPath "$root/LICENSE" -Destination $runner
    docker build -t $Image $runner
    Assert-BuildSuccess 'Deployment image'
    dotnet publish "$source/server/nexfuxa/alarms/bridge/EventLoggerBridge.csproj" -c Release -r win-x64 `
        --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o "$work/publish"
    Assert-BuildSuccess 'Bridge publish'

    $bundle = "$work/bundle"
    New-Item -ItemType Directory -Path "$bundle/licenses" -Force | Out-Null
    Copy-Item -LiteralPath "$root/LICENSE" -Destination "$bundle/licenses/FUXA.txt"
    Copy-Item -LiteralPath "$work/publish/EventLoggerBridge.exe" -Destination $bundle
    $files = @('Start.cmd','Stop.cmd','Backup.cmd','Restore.cmd','Rollback.cmd','Version.cmd',
               'Update.cmd','Maintenance.ps1','README.md','Bridge.ps1','bridge-provider.cmd','compose.yaml')
    foreach ($file in $files) {
        Copy-Item -LiteralPath "$PSScriptRoot/$file" -Destination $bundle
        if ($file.EndsWith('.cmd') -or $file -eq 'compose.yaml') {
            $path = Join-Path $bundle $file
            $content = [IO.File]::ReadAllText($path).Replace('nexfuxa-local:eventlogger', $Image)
            [IO.File]::WriteAllText($path, ($content -replace '\r?\n', "`r`n"))
        }
    }
    $packages = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { "$HOME/.nuget/packages" }
    $sdk = "$packages/beckhoff.twincat.tceventloggeradsproxy.net/2.10.2"
    Copy-Item -LiteralPath "$sdk/License.md","$sdk/Legal" -Destination "$bundle/licenses" -Recurse
    $deps = Get-Content -Raw "$source/server/nexfuxa/alarms/bridge/obj/project.assets.json" | ConvertFrom-Json
    foreach ($pack in $deps.project.frameworks.'net8.0'.downloadDependencies) {
        if ($pack.name -notlike '*.Runtime.win-x64') { continue }
        $path = "$packages/$($pack.name.ToLowerInvariant())/$($pack.version.Trim('[',']').Split(',')[0])"
        foreach ($notice in 'LICENSE.TXT','THIRD-PARTY-NOTICES.TXT') {
            if (Test-Path -LiteralPath "$path/$notice") {
                Copy-Item -LiteralPath "$path/$notice" -Destination "$bundle/licenses/$($pack.name)-$notice"
            }
        }
    }
    Set-Content "$bundle/version.txt" -Value ($Image.Split(':')[-1]) -Encoding Ascii
    Set-Content "$bundle/targets.txt" -Value $Targets -Encoding Ascii
    docker image save --output "$bundle/runtime.tar" $Image
    Assert-BuildSuccess 'Image export'
    $id = docker image inspect $Image --format '{{.Id}}'
    Assert-BuildSuccess 'Image ID'
    Set-Content "$bundle/image.id" -Value $id -Encoding Ascii
    New-Item -ItemType Directory -Path $Output | Out-Null
    Copy-Item -Path "$bundle/*" -Destination $Output -Recurse
    Compress-Archive -Path "$bundle/*" -DestinationPath "$Output.zip" -CompressionLevel Fastest
    Write-Host "Ready: $Output/Start.cmd"
} finally { Pop-Location }
