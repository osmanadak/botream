<#
.SYNOPSIS
  Builds the Botream Agent installer: installer\out\Botream-Agent-<version>.msi

.DESCRIPTION
  1. Publishes the service (Botream.Agent) and the tray app (Botream.Agent.UI) self-contained into one folder.
  2. Builds the installer's custom actions (Botream.Agent.Setup, .NET Framework, x64).
  3. Packs everything into an MSI with WiX 5.
  4. Signs it (Botream-Agent-<version>.msi.sig) with the update signing key: installed agents
     update only to packages signed with it (tools\Botream.UpdateSigner).
  Run build-server.ps1 afterwards to offer this MSI for download from the server's web app.

  Needs: the .NET 8 SDK, the WiX 5 dotnet tool with the UI and Util extensions, and the update
  signing key of this Windows user (%LOCALAPPDATA%\Botream Build; on another build machine import
  its backup: dotnet run --project tools\Botream.UpdateSigner -- import-backup <file>).

.PARAMETER Version
  Product version (major.minor.build). Defaults to the version in the root package.json.

.PARAMETER ExtensionKey
  Private key of the browser extension (default extension\dist.pem, the same one build-server.ps1
  signs with). The extension id derived from it is the one the Botream server hosts
  (<server>/extension/update.xml); browsers accept such self-hosted extensions only on managed
  machines (joined to a domain or enrolled in management).

.PARAMETER ExtensionStoreId
  Chrome Web Store id of the published extension (default: "chrome" in installer\extension-store.json).

.PARAMETER EdgeStoreId
  Edge Add-ons id of the published extension (default: "edge" in installer\extension-store.json).

  With store ids the installer offers both sources and installs from the stores by default, which
  works on every machine; the Botream server stays the choice for networks without internet
  (EXTENSIONSOURCE=server). The agent accepts each of the ids.
#>
param(
  [string]$Version,
  [string]$ExtensionKey,
  [string]$ExtensionStoreId = '',
  [string]$EdgeStoreId = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $PSScriptRoot 'out'
$stage = Join-Path $out 'stage-agent'

function Invoke-Step([string]$name, [scriptblock]$action) {
  Write-Host "==> $name" -ForegroundColor Cyan
  # Windows PowerShell turns any stderr line of a native tool into an error; judge by exit code.
  $ErrorActionPreference = 'Continue'
  & $action
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$name failed (exit code $LASTEXITCODE)" }
}

if (-not $Version) {
  $Version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
}
$Version = ($Version -split '-')[0]
# The extension the Botream server hosts: its id derives from the key.
$ExtensionId = ''
if (-not $ExtensionKey) { $ExtensionKey = Join-Path $root 'extension\dist.pem' }
if (Test-Path $ExtensionKey) {
  $ExtensionId = (& node (Join-Path $PSScriptRoot 'scripts\pack-extension.mjs') --id $ExtensionKey).Trim()
}
# The published extension: ids from the stores.
$storeIds = Get-Content (Join-Path $PSScriptRoot 'extension-store.json') -Raw | ConvertFrom-Json
if (-not $ExtensionStoreId) { $ExtensionStoreId = "$($storeIds.chrome)".Trim() }
if (-not $EdgeStoreId) { $EdgeStoreId = "$($storeIds.edge)".Trim() }
foreach ($id in @($ExtensionStoreId, $EdgeStoreId)) {
  if ($id -and $id -notmatch '^[a-p]{32}$') { throw "Store id $id is not a 32-letter extension id (a-p)" }
}
if ($EdgeStoreId -and -not $ExtensionStoreId) { throw 'An Edge Add-ons id needs the Chrome Web Store id too' }

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

# The agent embeds the extension's element picker (extension\dist\content.js) for browsers tasks open.
Invoke-Step 'Build the browser extension' {
  pnpm --dir (Join-Path $root 'extension') build
}
# Same folder for both: the service starts Botream.Agent.UI.exe from next to itself.
Invoke-Step 'Publish the tray app' {
  dotnet publish (Join-Path $root 'agent\src\Botream.Agent.UI') -c Release -r win-x64 --self-contained -p:Version=$Version -o $stage --nologo -v quiet
}
Invoke-Step 'Publish the service' {
  dotnet publish (Join-Path $root 'agent\src\Botream.Agent') -c Release -r win-x64 --self-contained -p:Version=$Version -o $stage --nologo -v quiet
}
Get-ChildItem $stage -File | Where-Object { $_.Extension -eq '.pdb' -or $_.Name -like 'appsettings.Development.json' } | Remove-Item -Force

$caProject = Join-Path $PSScriptRoot 'Botream.Agent.Setup\Botream.Agent.Setup.csproj'
Invoke-Step 'Build the custom actions' { dotnet build $caProject -c Release --nologo -v quiet }
$caDll = Join-Path $PSScriptRoot 'Botream.Agent.Setup\bin\x64\Release\net472\Botream.Agent.Setup.CA.dll'

$msi = Join-Path $out "Botream-Agent-$Version.msi"
Invoke-Step "Build $msi" {
  wix build (Join-Path $PSScriptRoot 'agent\Package.wxs') -arch x64 `
    -ext WixToolset.UI.wixext -ext WixToolset.Util.wixext `
    -d "StageDir=$stage" -d "CaDll=$caDll" -d "ProductVersion=$Version" -d "ExtensionId=$ExtensionId" -d "ChromeStoreId=$ExtensionStoreId" -d "EdgeStoreId=$EdgeStoreId" `
    -o $msi
}
Remove-Item (Join-Path $out "Botream-Agent-$Version.wixpdb") -ErrorAction SilentlyContinue

# Agents check this signature before they install an update (the key agents trust is committed).
Remove-Item "$msi.sig" -ErrorAction SilentlyContinue
Invoke-Step "Sign $msi" {
  dotnet run --project (Join-Path $root 'tools\Botream.UpdateSigner') -c Release -- sign $msi --public-key (Join-Path $PSScriptRoot 'update-signing-public-key.pem')
}

$size = (Get-Item $msi).Length / 1MB
$sources = @()
if ($ExtensionStoreId) { $sources += "Chrome Web Store $ExtensionStoreId" }
if ($EdgeStoreId) { $sources += "Edge Add-ons $EdgeStoreId" }
if ($ExtensionId) { $sources += "Botream server $ExtensionId" }
Write-Host ("Done: {0} ({1:N1} MB), extension: {2}" -f $msi, $size, $(if ($sources) { $sources -join ', ' } else { 'none (no browser extension policy)' })) -ForegroundColor Green
