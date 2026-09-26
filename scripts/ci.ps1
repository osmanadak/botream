<#
.SYNOPSIS
  Runs the full Task1 check suite: lint, typecheck, unit and integration tests, the .NET build
  and tests, the production web build and the browser tests.

.DESCRIPTION
  Needs SQL Server with a Task1_Test database reachable through server/.env (the tests derive the
  test URL from it and refuse any other database), and Redis for the schedule tests
  (scripts/start-redis.ps1). The .NET build fails while the tray app is running from the same
  build output; stop it first.

.EXAMPLE
  ./scripts/ci.ps1                 # everything
  ./scripts/ci.ps1 -SkipE2E        # without the browser tests
  ./scripts/ci.ps1 -Coverage       # TypeScript tests with coverage reports
#>
param(
  [switch]$SkipE2E,
  [switch]$SkipAgent,
  [switch]$Coverage
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
foreach ($dir in 'nodejs', 'dotnet', 'git\cmd') {
  $path = Join-Path $programs $dir
  if ((Test-Path $path) -and ($env:Path -notlike "*$path*")) { $env:Path = "$path;$env:Path" }
}
if (-not $env:DOTNET_ROOT -and (Test-Path (Join-Path $programs 'dotnet'))) { $env:DOTNET_ROOT = Join-Path $programs 'dotnet' }

$results = [System.Collections.Generic.List[object]]::new()

function Step([string]$Name, [scriptblock]$Command) {
  Write-Host "`n=== $Name ===" -ForegroundColor Cyan
  $watch = [Diagnostics.Stopwatch]::StartNew()
  & $Command
  $ok = $LASTEXITCODE -eq 0
  $results.Add([pscustomobject]@{ Step = $Name; Result = if ($ok) { 'passed' } else { 'FAILED' }; Seconds = [math]::Round($watch.Elapsed.TotalSeconds) })
  if (-not $ok) { Write-Host "$Name failed (exit code $LASTEXITCODE)" -ForegroundColor Red }
}

Push-Location $root
try {
  Step 'Install' { pnpm install --frozen-lockfile }
  Step 'Lint' { pnpm lint }
  Step 'Typecheck' { pnpm typecheck }
  if ($Coverage) { Step 'TypeScript tests (coverage)' { pnpm test:coverage; if ($LASTEXITCODE -eq 0) { pnpm --filter @task1/extension-tests test } } }
  else { Step 'TypeScript tests' { pnpm test } }
  Step 'Web production build' { pnpm --filter @task1/client build }
  if (-not $SkipAgent) {
    Step '.NET build' { dotnet build agent/Task1.Agent.sln --nologo -v q }
    Step '.NET tests' { dotnet test agent/Task1.Agent.sln --no-build --nologo -v q }
  }
  if (-not $SkipE2E) { Step 'Browser tests (Playwright)' { pnpm test:e2e } }
}
finally {
  Pop-Location
}

Write-Host "`n=== Summary ===" -ForegroundColor Cyan
$results | Format-Table -AutoSize | Out-String | Write-Host
if ($results.Result -contains 'FAILED') { exit 1 }
