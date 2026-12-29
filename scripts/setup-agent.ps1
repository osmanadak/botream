<#
.SYNOPSIS
    Scaffolds the Botream .NET agent solution (Phase 1). Run once, from the repository root.
.DESCRIPTION
    Creates agent/Botream.Agent.sln with six projects, wires project references and
    retargets every project to net8.0-windows (FlaUI and WPF are Windows-only).
#>
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$agentDir = Join-Path $root 'agent'
$srcDir = Join-Path $agentDir 'src'
$sln = Join-Path $agentDir 'Botream.Agent.sln'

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
    Invoke-Dotnet new sln -n Botream.Agent -o $agentDir --format sln
} else {
    Invoke-Dotnet new sln -n Botream.Agent -o $agentDir
}

$projects = [ordered]@{
    'Botream.Agent'                    = 'worker'
    'Botream.Agent.Core'               = 'classlib'
    'Botream.Agent.Execution'          = 'classlib'
    'Botream.Agent.Automation.Web'     = 'classlib'
    'Botream.Agent.Automation.Desktop' = 'classlib'
    'Botream.Agent.UI'                 = 'wpf'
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

Add-Reference 'Botream.Agent.Automation.Web'     @('Botream.Agent.Core')
Add-Reference 'Botream.Agent.Automation.Desktop' @('Botream.Agent.Core')
Add-Reference 'Botream.Agent.Execution'          @('Botream.Agent.Core', 'Botream.Agent.Automation.Web', 'Botream.Agent.Automation.Desktop')
Add-Reference 'Botream.Agent'                    @('Botream.Agent.Core', 'Botream.Agent.Execution')
Add-Reference 'Botream.Agent.UI'                 @('Botream.Agent.Core')

Invoke-Dotnet build $sln
Write-Host 'Agent solution created and built successfully.'
