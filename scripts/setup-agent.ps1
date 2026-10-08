<#
.SYNOPSIS
    Scaffolds the Botream .NET agent solution (Phase 1). Run once, from the repository root.
.DESCRIPTION
    Creates agent/Task1.Agent.sln with six projects, wires project references and
    retargets every project to net8.0-windows (FlaUI and WPF are Windows-only).
#>
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$agentDir = Join-Path $root 'agent'
$srcDir = Join-Path $agentDir 'src'
$sln = Join-Path $agentDir 'Task1.Agent.sln'

if (Test-Path $sln) {
    Write-Host "Solution already exists: $sln - nothing to do."
    exit 0
}

function Invoke-Dotnet {
    & dotnet @args
    if ($LASTEXITCODE -ne 0) { throw "dotnet $($args -join ' ') failed with exit code $LASTEXITCODE" }
}

# .NET 9.0.200+ SDKs default to .slnx; force the classic .sln format when supported.
$sdkMajor = [int]((dotnet --version).Split('.')[0])
if ($sdkMajor -ge 9) {
    Invoke-Dotnet new sln -n Task1.Agent -o $agentDir --format sln
} else {
    Invoke-Dotnet new sln -n Task1.Agent -o $agentDir
}

$projects = [ordered]@{
    'Task1.Agent'                    = 'worker'
    'Task1.Agent.Core'               = 'classlib'
    'Task1.Agent.Execution'          = 'classlib'
    'Task1.Agent.Automation.Web'     = 'classlib'
    'Task1.Agent.Automation.Desktop' = 'classlib'
    'Task1.Agent.UI'                 = 'wpf'
}

foreach ($name in $projects.Keys) {
    $dir = Join-Path $srcDir $name
    Invoke-Dotnet new $projects[$name] -n $name -o $dir -f net8.0
    $csproj = Join-Path $dir "$name.csproj"

    # Retarget to Windows; drop per-project settings now provided by Directory.Build.props.
    $content = Get-Content $csproj -Raw
    $content = $content -replace '<TargetFramework>net8\.0</TargetFramework>', '<TargetFramework>net8.0-windows</TargetFramework>'
    $content = $content -replace '\s*<Nullable>enable</Nullable>', ''
    $content = $content -replace '\s*<ImplicitUsings>enable</ImplicitUsings>', ''
    Set-Content -Path $csproj -Value $content -Encoding utf8

    # Remove template placeholder class from class libraries.
    $placeholder = Join-Path $dir 'Class1.cs'
    if (Test-Path $placeholder) { Remove-Item $placeholder }

    Invoke-Dotnet sln $sln add $csproj
}

function Add-Reference([string]$from, [string[]]$to) {
    $fromProj = Join-Path $srcDir "$from\$from.csproj"
    # @() keeps a single result as an array; splatting a bare string would split it into characters.
    $toProjs = @($to | ForEach-Object { Join-Path $srcDir "$_\$_.csproj" })
    Invoke-Dotnet add $fromProj reference @toProjs
}

Add-Reference 'Task1.Agent.Automation.Web'     @('Task1.Agent.Core')
Add-Reference 'Task1.Agent.Automation.Desktop' @('Task1.Agent.Core')
Add-Reference 'Task1.Agent.Execution'          @('Task1.Agent.Core', 'Task1.Agent.Automation.Web', 'Task1.Agent.Automation.Desktop')
Add-Reference 'Task1.Agent'                    @('Task1.Agent.Core', 'Task1.Agent.Execution')
Add-Reference 'Task1.Agent.UI'                 @('Task1.Agent.Core')

Invoke-Dotnet build $sln
Write-Host 'Agent solution created and built successfully.'
