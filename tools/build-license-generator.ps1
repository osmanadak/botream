<#
.SYNOPSIS
  Builds the Botream License Generator: installer\out\Botream-License-Generator.exe

.DESCRIPTION
  Publishes tools\Botream.LicenseGenerator as one self-contained executable (no .NET install
  needed). It is an internal tool for whoever issues licenses: it is NOT part of the server or
  agent installers and must not be given to customers.

  The signing key is not part of the build: the program keeps it per Windows user in
  %LOCALAPPDATA%\Botream License Generator (DPAPI). Export a password-protected backup from its
  Key menu and keep it safe; without the key no new licenses can be made for existing servers.

  Needs: the .NET 8 SDK.

.PARAMETER Test
  Runs the generator's unit tests first.
#>
param(
  [switch]$Test
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'installer\out'
$stage = Join-Path $out 'stage-license-generator'
$project = Join-Path $PSScriptRoot 'Botream.LicenseGenerator\Botream.LicenseGenerator.csproj'

function Invoke-Step([string]$name, [scriptblock]$action) {
  Write-Host "==> $name" -ForegroundColor Cyan
  # Windows PowerShell turns any stderr line of a native tool into an error; judge by exit code.
  $ErrorActionPreference = 'Continue'
  & $action
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$name failed (exit code $LASTEXITCODE)" }
}

if ($Test) {
  Invoke-Step 'Test the license generator' { dotnet test (Join-Path $PSScriptRoot 'Botream.LicenseGenerator.sln') --nologo -v q }
}

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $out -Force | Out-Null

Invoke-Step 'Publish the license generator' {
  dotnet publish $project -c Release -r win-x64 --self-contained `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true `
    -p:DebugType=none -o $stage --nologo -v quiet
}

$exe = Join-Path $out 'Botream-License-Generator.exe'
Copy-Item (Join-Path $stage 'Botream.LicenseGenerator.exe') $exe -Force
Remove-Item $stage -Recurse -Force

$size = (Get-Item $exe).Length / 1MB
Write-Host ("Done: {0} ({1:N1} MB)" -f $exe, $size) -ForegroundColor Green
