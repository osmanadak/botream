<#
.SYNOPSIS
  Builds the Botream Server installer: installer\out\Botream-Server-<version>.msi

.DESCRIPTION
  1. Builds the monorepo (shared, server, client).
  2. Deploys the server with its production dependencies and keeps only the files it loads.
  3. Stages the web app, node.exe and the service host next to it.
  4. Packs the staging folder into an MSI with WiX 5.

  Needs: pnpm, Node.js (its node.exe is shipped), the .NET 8 SDK and the WiX 5 dotnet tool with
  the UI, Util and Firewall extensions (wix extension add -g WixToolset.UI.wixext/5.0.2 ...).

.PARAMETER Version
  Product version (major.minor.build). Defaults to the version in the root package.json.

.PARAMETER SkipBuild
  Reuse the existing build output (dist folders) instead of running `pnpm build`.

.PARAMETER ExtensionKey
  Private key the browser extension is signed with (default extension\dist.pem, never committed).
  The server then hosts the signed extension and /extension/update.xml for the Chrome and Edge
  policies the agent installer sets. The same key must be used for every release: the
  extension id derives from it. (Replaced in 0.1.10 because the old key had been committed; the
  agent installer takes the old id out of the browser policies, BrowserPolicy.RetiredExtensionIds.)
#>
param(
  [string]$Version,
  [switch]$SkipBuild,
  [string]$ExtensionKey
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $PSScriptRoot 'out'
$deploy = Join-Path $out 'server-deploy'
$stage = Join-Path $out 'stage'

function Invoke-Step([string]$name, [scriptblock]$action) {
  Write-Host "==> $name" -ForegroundColor Cyan
  # Windows PowerShell turns any stderr line of a native tool into an error; judge by exit code.
  $ErrorActionPreference = 'Continue'
  & $action
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$name failed (exit code $LASTEXITCODE)" }
}

function Reset-Folder([string]$path) {
  if (Test-Path $path) { Remove-Item $path -Recurse -Force }
  New-Item -ItemType Directory -Path $path | Out-Null
}

if (-not $Version) {
  $Version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
}
$Version = ($Version -split '-')[0]

Push-Location $root
try {
  if (-not $SkipBuild) {
    Invoke-Step 'Build shared, server and client' { pnpm build }
  }

  # --ignore-scripts: no prisma generate etc. in the copy; the generated client is already in dist.
  # server/package.json "files" limits the copy to dist, so server/.env can never be packed.
  Invoke-Step 'Deploy the server with production dependencies' {
    if (Test-Path $deploy) { Remove-Item $deploy -Recurse -Force }
    pnpm --filter '@botream/server' deploy --prod --legacy --ignore-scripts --config.node-linker=hoisted $deploy
  }

  Reset-Folder $stage
  Invoke-Step 'Keep only the files the server loads' {
    node (Join-Path $PSScriptRoot 'scripts\trace-server.mjs') $deploy (Join-Path $stage 'server')
  }
  $secrets = Get-ChildItem (Join-Path $stage 'server') -Recurse -Force -File -Filter '.env*'
  if ($secrets) { throw "Refusing to pack environment files: $($secrets.FullName -join ', ')" }

  Invoke-Step 'Stage the web app' {
    Copy-Item (Join-Path $root 'client\dist') (Join-Path $stage 'web') -Recurse
  }

  if (-not $ExtensionKey) { $ExtensionKey = Join-Path $root 'extension\dist.pem' }
  if (Test-Path $ExtensionKey) {
    # The .zip next to the MSIs is what to upload to the Chrome Web Store.
    Invoke-Step 'Pack the browser extension' {
      node (Join-Path $PSScriptRoot 'scripts\pack-extension.mjs') (Join-Path $root 'extension\dist') $ExtensionKey (Join-Path $stage 'web\extension') $out
    }
  }
  else {
    Write-Host "    No extension key at ${ExtensionKey}: the server will not host the browser extension" -ForegroundColor Yellow
  }

  # The web app offers it under Administration > Agents > Install an agent (build-agent.ps1 makes it).
  $agentMsi = Get-ChildItem $out -Filter 'Botream-Agent-*.msi' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  if ($agentMsi) {
    # Without its signature agents would not be offered it (and 0.1.10+ would not install it).
    $signature = "$($agentMsi.FullName).sig"
    if (-not (Test-Path $signature)) { throw "$($agentMsi.Name) has no signature ($signature): build it with build-agent.ps1, which signs it" }
    Invoke-Step "Stage the agent installer ($($agentMsi.Name) and its signature)" {
      New-Item -ItemType Directory -Path (Join-Path $stage 'web\downloads') | Out-Null
      Copy-Item $agentMsi.FullName (Join-Path $stage 'web\downloads')
      Copy-Item $signature (Join-Path $stage 'web\downloads')
    }
  }
  else {
    Write-Host '    No agent installer in installer\out (run build-agent.ps1 first to include it)' -ForegroundColor Yellow
  }

  Invoke-Step 'Stage node.exe' {
    $node = (Get-Command node).Source
    New-Item -ItemType Directory -Path (Join-Path $stage 'node') | Out-Null
    Copy-Item $node (Join-Path $stage 'node\node.exe')
    Write-Host "    Node.js $(node --version) from $node"
  }

  Invoke-Step 'Publish the service host' {
    dotnet publish (Join-Path $PSScriptRoot 'Botream.ServerHost\Botream.ServerHost.csproj') -c Release -o $stage --nologo -v quiet
  }
  Get-ChildItem $stage -File -Filter '*.pdb' | Remove-Item -Force

  # SQL Server detection, connection tests and local instance preparation (.NET Framework, x64).
  Invoke-Step 'Build the custom actions' {
    dotnet build (Join-Path $PSScriptRoot 'Botream.Server.Setup\Botream.Server.Setup.csproj') -c Release --nologo -v quiet
  }
  $caDll = Join-Path $PSScriptRoot 'Botream.Server.Setup\bin\x64\Release\net472\Botream.Server.Setup.CA.dll'

  $msi = Join-Path $out "Botream-Server-$Version.msi"
  Invoke-Step "Build $msi" {
    wix build (Join-Path $PSScriptRoot 'server\Package.wxs') -arch x64 `
      -ext WixToolset.UI.wixext -ext WixToolset.Util.wixext -ext WixToolset.Firewall.wixext `
      -d "StageDir=$stage" -d "CaDll=$caDll" -d "ProductVersion=$Version" `
      -o $msi
  }
  Remove-Item (Join-Path $out "Botream-Server-$Version.wixpdb") -ErrorAction SilentlyContinue

  $size = (Get-Item $msi).Length / 1MB
  Write-Host ("Done: {0} ({1:N1} MB)" -f $msi, $size) -ForegroundColor Green
}
finally {
  Pop-Location
}
