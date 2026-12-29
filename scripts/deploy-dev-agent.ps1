<#
.SYNOPSIS
  Builds the agent tray app from the source tree and puts it in place of the development copy
  that runs on this machine, then starts it again.

.DESCRIPTION
  The development agent is a plain copy of the tray app (default: %LOCALAPPDATA%\Programs\Task1Agent,
  started at sign-in from HKCU\...\Run). It does not update itself like MSI installs do, so after
  agent changes run this script. Steps:
    1. dotnet publish Botream.Agent.UI (Botream.Agent.UI.exe) into a staging folder (nothing is touched if the build fails)
    2. stop when a task is running (the agent holds Global\Task1.Agent.Busy), unless -Force
    3. stop the running tray app of that folder, keep the old files in <Target>.previous
    4. mirror the new build into the folder and start it
  Settings live in %ProgramData%\Botream and are not touched.

.EXAMPLE
  ./scripts/deploy-dev-agent.ps1              # build, replace, restart
  ./scripts/deploy-dev-agent.ps1 -NoStart     # replace but do not start
  ./scripts/deploy-dev-agent.ps1 -Rollback    # go back to the previous build
#>
param(
  [string]$Target = (Join-Path $env:LOCALAPPDATA 'Programs\Task1Agent'),
  [ValidateSet('Release', 'Debug')]
  [string]$Configuration = 'Release',
  [switch]$NoStart,
  [switch]$Force,
  [switch]$Rollback
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$dotnetDir = Join-Path $programs 'dotnet'
if ((Test-Path $dotnetDir) -and ($env:Path -notlike "*$dotnetDir*")) { $env:Path = "$dotnetDir;$env:Path" }
if (-not $env:DOTNET_ROOT -and (Test-Path $dotnetDir)) { $env:DOTNET_ROOT = $dotnetDir }

$exeName = 'Botream.Agent.UI.exe'
# Builds before the rename to Botream: the folder is still recognised and their app stopped.
$legacyExeName = 'Task1.Agent.UI.exe'
$Target = [IO.Path]::GetFullPath($Target)
$previous = "$Target.previous"
$staging = Join-Path ([IO.Path]::GetTempPath()) 'botream-agent-deploy'

# /MIR deletes what the new build does not contain, so only ever mirror into an agent folder.
function Assert-AgentFolder([string]$Path) {
  if ((Test-Path $Path) -and (Get-ChildItem $Path -Force | Select-Object -First 1) -and -not (Test-Path (Join-Path $Path $exeName)) -and -not (Test-Path (Join-Path $Path $legacyExeName))) {
    throw "$Path is not empty and has no $exeName; refusing to replace its contents."
  }
}

function Test-TaskRunning {
  $handle = $null
  $busy = [Threading.EventWaitHandle]::TryOpenExisting('Global\Task1.Agent.Busy', [ref]$handle)
  if ($handle) { $handle.Dispose() }
  return $busy
}

function Stop-Agent {
  $running = @(Get-Process -Name 'Botream.Agent.UI', 'Task1.Agent.UI' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Target, [StringComparison]::OrdinalIgnoreCase) })
  if ($running.Count -eq 0) { return }
  Write-Host "Stopping the agent (process $($running.Id -join ', '))"
  $running | Stop-Process -Force -Confirm:$false
  $running | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue
}

function Copy-Mirror([string]$From, [string]$To) {
  robocopy $From $To /MIR /NFL /NDL /NJH /NJS /NP /R:3 /W:1 | Out-Null
  # robocopy: 0-7 = success (files copied, extras removed...), 8+ = failure.
  if ($LASTEXITCODE -ge 8) { throw "Copying to $To failed (robocopy exit code $LASTEXITCODE)" }
  $global:LASTEXITCODE = 0
}

function Start-Agent {
  if ($NoStart) { return }
  $exe = Join-Path $Target $exeName
  if (-not (Test-Path $exe)) { $exe = Join-Path $Target $legacyExeName }
  Start-Process $exe
  Write-Host "Agent started from $Target" -ForegroundColor Green
}

Assert-AgentFolder $Target

if ($Rollback) {
  if (-not (Test-Path (Join-Path $previous $exeName)) -and -not (Test-Path (Join-Path $previous $legacyExeName))) { throw "No previous build in $previous" }
  if ((Test-TaskRunning) -and -not $Force) { throw 'A task is running on the agent. Wait for it to finish, or use -Force.' }
  Stop-Agent
  Copy-Mirror $previous $Target
  Write-Host "Restored the previous build from $previous"
  Start-Agent
  exit 0
}

Write-Host "Building the agent ($Configuration)..." -ForegroundColor Cyan
if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
dotnet publish (Join-Path $root 'agent\src\Botream.Agent.UI') -c $Configuration -o $staging --nologo -v q
if ($LASTEXITCODE -ne 0) { throw "The build failed (exit code $LASTEXITCODE); the running agent was not touched." }

if ((Test-TaskRunning) -and -not $Force) {
  throw 'A task is running on the agent. Wait for it to finish (the new build is ready), or use -Force.'
}

Stop-Agent
if ((Test-Path (Join-Path $Target $exeName)) -or (Test-Path (Join-Path $Target $legacyExeName))) {
  Copy-Mirror $Target $previous
  Write-Host "Previous build kept in $previous (restore with -Rollback)"
}
Copy-Mirror $staging $Target
Remove-Item $staging -Recurse -Force
Write-Host "Agent updated in $Target"
Start-Agent
