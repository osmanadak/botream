<#
.SYNOPSIS
  Builds the Botream Agent installer: installer\out\Botream-Agent-<version>.msi

.DESCRIPTION
  1. Publishes the service (Task1.Agent) and the tray app (Task1.Agent.UI) self-contained into one folder.
  2. Builds the installer's custom actions (Task1.Agent.Setup, .NET Framework, x64).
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
  signs with). The installer puts the extension id derived from it into the Chrome and Edge
  ExtensionInstallForcelist policies, pointing at <server>/extension/update.xml. Browsers accept
  such self-hosted extensions on managed machines (joined to a domain or enrolled in management).

.PARAMETER ExtensionStoreId
  Chrome Web Store id of the published extension: installs from the store instead, which works on
  every machine. Takes precedence over ExtensionKey.
#>
param(
  [string]$Version,
  [string]$ExtensionKey,
  [string]$ExtensionStoreId = ''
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
$ExtensionId = ''
$ExtensionUpdateUrl = ''
if ($ExtensionStoreId) {
  if ($ExtensionStoreId -notmatch '^[a-p]{32}$') { throw 'ExtensionStoreId must be a 32-letter Chrome extension id (a-p)' }
  $ExtensionId = $ExtensionStoreId
  $ExtensionUpdateUrl = 'https://clients2.google.com/service/update2/crx'
}
else {
  if (-not $ExtensionKey) { $ExtensionKey = Join-Path $root 'extension\dist.pem' }
  if (Test-Path $ExtensionKey) {
    # Left empty, the installer uses <SERVER>/extension/update.xml.
    $ExtensionId = (& node (Join-Path $PSScriptRoot 'scripts\pack-extension.mjs') --id $ExtensionKey).Trim()
  }
}

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

# The agent embeds the extension's element picker (extension\dist\content.js) for browsers tasks open.
Invoke-Step 'Build the browser extension' {
  pnpm --dir (Join-Path $root 'extension') build
}
# Same folder for both: the service starts Botream.Agent.UI.exe from next to itself.
Invoke-Step 'Publish the tray app' {
  dotnet publish (Join-Path $root 'agent\src\Task1.Agent.UI') -c Release -r win-x64 --self-contained -p:Version=$Version -o $stage --nologo -v quiet
}
Invoke-Step 'Publish the service' {
  dotnet publish (Join-Path $root 'agent\src\Task1.Agent') -c Release -r win-x64 --self-contained -p:Version=$Version -o $stage --nologo -v quiet
}
Get-ChildItem $stage -File | Where-Object { $_.Extension -eq '.pdb' -or $_.Name -like 'appsettings.Development.json' } | Remove-Item -Force

$caProject = Join-Path $PSScriptRoot 'Task1.Agent.Setup\Task1.Agent.Setup.csproj'
Invoke-Step 'Build the custom actions' { dotnet build $caProject -c Release --nologo -v quiet }
$caDll = Join-Path $PSScriptRoot 'Task1.Agent.Setup\bin\x64\Release\net472\Task1.Agent.Setup.CA.dll'

$msi = Join-Path $out "Botream-Agent-$Version.msi"
Invoke-Step "Build $msi" {
  wix build (Join-Path $PSScriptRoot 'agent\Package.wxs') -arch x64 `
    -ext WixToolset.UI.wixext -ext WixToolset.Util.wixext `
    -d "StageDir=$stage" -d "CaDll=$caDll" -d "ProductVersion=$Version" -d "ExtensionId=$ExtensionId" -d "ExtensionUpdateUrl=$ExtensionUpdateUrl" `
    -o $msi
}
Remove-Item (Join-Path $out "Botream-Agent-$Version.wixpdb") -ErrorAction SilentlyContinue

# Agents check this signature before they install an update (the key agents trust is committed).
Remove-Item "$msi.sig" -ErrorAction SilentlyContinue
Invoke-Step "Sign $msi" {
  dotnet run --project (Join-Path $root 'tools\Botream.UpdateSigner') -c Release -- sign $msi --public-key (Join-Path $PSScriptRoot 'update-signing-public-key.pem')
}

$size = (Get-Item $msi).Length / 1MB
Write-Host ("Done: {0} ({1:N1} MB){2}" -f $msi, $size, $(if ($ExtensionId) { ", extension $ExtensionId from $(if ($ExtensionUpdateUrl) { 'the Chrome Web Store' } else { 'the Botream server' })" } else { ', without the browser extension policy' })) -ForegroundColor Green
