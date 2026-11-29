# SPDX-FileCopyrightText: KandoAir contributors
# SPDX-License-Identifier: MIT

<#
.SYNOPSIS
  Benchmarks the first visibly changed desktop pixels of the KandoAir menu.
.DESCRIPTION
  Uses DXGI Desktop Duplication and an isolated configuration in a new output
  directory. The benchmark owns the foreground during global hotkey injection.
  Run on an interactive Windows desktop with KandoAir closed and leave input
  idle while it runs. Visual Studio Build Tools with the x64 C++ SDK are required.
.EXAMPLE
  ./scripts/benchmark-menu.ps1 -ExePath ./dist/KandoAir/KandoAir.exe -Warm 100 -Suspended 30 -Cold 6
#>
param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [string]$OutputDirectory,
  [ValidateRange(0, 10000)][int]$Warm = 100,
  [ValidateRange(0, 1000)][int]$Suspended = 10,
  [ValidateRange(0, 100)][int]$Cold = 3,
  [ValidateRange(0, 10000)][int]$Rapid = 0,
  [ValidateRange(5001, 120000)][int]$SuspendWaitMs = 6200,
  [ValidateRange(0, 32)][int]$MonitorIndex = 0
)

$ErrorActionPreference = 'Stop'
$exeItem = Get-Item -LiteralPath $ExePath
$exe = $exeItem.FullName
if (Get-Process -Name KandoAir -ErrorAction SilentlyContinue) {
  throw 'Close the running KandoAir instance before starting the benchmark.'
}
if (($Warm + $Suspended + $Cold + $Rapid) -eq 0) { throw 'Select at least one benchmark phase.' }
if (Get-ChildItem Env: | Where-Object Name -match '^KANDOAIR_(WEB_DIR|DEBUG_PORT)$|^WEBVIEW2_') {
  throw 'Start with the KandoAir and WebView2 environment overrides cleared.'
}

if (-not $OutputDirectory) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
  $OutputDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) "dist/performance/menu-$stamp"
}
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw "Output directory already exists: $output" }
New-Item -ItemType Directory -Path $output | Out-Null

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Install the Visual Studio x64 C++ build tools and Windows SDK.' }
$toolsVersion = (Get-Content -Raw -LiteralPath (Join-Path $vs 'VC/Auxiliary/Build/Microsoft.VCToolsVersion.default.txt')).Trim()
$tools = Join-Path $vs "VC/Tools/MSVC/$toolsVersion"
$compiler = Join-Path $tools 'bin/Hostx64/x64/cl.exe'
$sdk = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$sdkVersion = Get-ChildItem -LiteralPath (Join-Path $sdk 'Include') -Directory |
  Where-Object { Test-Path -LiteralPath (Join-Path $sdk "Lib/$($_.Name)/um/x64/d3d11.lib") } |
  Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1 -ExpandProperty Name
if (-not $sdkVersion) { throw 'No usable x64 Windows SDK found.' }
$helper = Join-Path $output 'capture-menu.exe'
& $compiler /nologo /std:c++17 /W4 /WX /EHsc /O2 /MT /DUNICODE /D_UNICODE `
  "/I$tools/include" "/I$sdk/Include/$sdkVersion/ucrt" "/I$sdk/Include/$sdkVersion/shared" `
  "/I$sdk/Include/$sdkVersion/um" "/I$sdk/Include/$sdkVersion/winrt" `
  "/Fo$(Join-Path $output 'capture-menu.obj')" "/Fe$helper" (Join-Path $PSScriptRoot 'benchmark-menu.cpp') `
  /link "/LIBPATH:$tools/lib/x64" "/LIBPATH:$sdk/Lib/$sdkVersion/ucrt/x64" "/LIBPATH:$sdk/Lib/$sdkVersion/um/x64" `
  user32.lib gdi32.lib d3d11.lib dxgi.lib dwmapi.lib imm32.lib
if ($LASTEXITCODE -ne 0) { throw 'Could not build the DXGI benchmark helper.' }

$profiles = @(for ($i = 1; $i -le $Cold; $i++) { "profile-$i" })
if ($Warm + $Suspended + $Rapid -gt 0) { $profiles += 'profile-hotkeys' }
# Keep the normal menu tree and appearance. Suppress actions in this fixture.
function Clear-MenuActions($item) {
  foreach ($property in $item.PSObject.Properties) {
    if ($property.Name -like '*Workflow' -and $null -ne $property.Value.actions) {
      $property.Value.actions = @()
    }
  }
  foreach ($child in $item.children) { Clear-MenuActions $child }
}
$menu = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '../assets/example-menu.json') | ConvertFrom-Json
$menu.shortcut = 'Control+Alt+Shift+F10'
$menu.root.name = 'KandoAir benchmark menu'
Clear-MenuActions $menu.root
$utf8 = [Text.UTF8Encoding]::new($false)
$version = $exeItem.VersionInfo.FileVersion
$settings = @{ version = $version; locale = 'en'; showIntroductionDialog = $false; warpMouse = $false; useDefaultOsShowSettingsHotkey = $false } | ConvertTo-Json
$menus = @{ version = $version; menus = @($menu) } | ConvertTo-Json -Depth 50
foreach ($profile in $profiles) {
  $fixture = Join-Path $output $profile
  New-Item -ItemType Directory -Path $fixture | Out-Null
  [IO.File]::WriteAllText((Join-Path $fixture 'config.json'), $settings, $utf8)
  [IO.File]::WriteAllText((Join-Path $fixture 'menus.json'), $menus, $utf8)
}

$hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
[IO.File]::WriteAllText((Join-Path $output 'metadata.json'), (@{
  executable = $exe; sha256 = $hash; warm = $Warm; suspended = $Suspended; cold = $Cold; rapid = $Rapid
  suspendWaitMs = $SuspendWaitMs; monitorIndex = $MonitorIndex; capture = 'DXGI desktop image, LastPresentTime in QPC ticks'
} | ConvertTo-Json), [Text.Encoding]::UTF8)
Write-Host "Benchmark artifacts: $output"
& $helper $exe $output $Warm $Suspended $Cold $Rapid $SuspendWaitMs $MonitorIndex
if ($LASTEXITCODE -ne 0) { throw "Benchmark failed. Partial artifacts are in '$output'." }

function Get-Percentiles([double[]]$Values) {
  $sorted = @($Values | Sort-Object)
  [pscustomobject]@{
    count = $sorted.Count
    p50_ms = $sorted[[int][Math]::Ceiling($sorted.Count * 0.50) - 1]
    p95_ms = $sorted[[int][Math]::Ceiling($sorted.Count * 0.95) - 1]
    p99_ms = $sorted[[int][Math]::Ceiling($sorted.Count * 0.99) - 1]
    max_ms = $sorted[-1]
  }
}
$samples = Import-Csv -LiteralPath (Join-Path $output 'samples.csv') | Where-Object phase -ne 'priming'
$culture = [Globalization.CultureInfo]::InvariantCulture
$summary = $samples | Group-Object phase | ForEach-Object {
  $row = Get-Percentiles @($_.Group | ForEach-Object { [double]::Parse($_.onset_ms, $culture) })
  $row | Add-Member phase $_.Name -PassThru
}
$summary | Select-Object phase,count,p50_ms,p95_ms,p99_ms,max_ms |
  Export-Csv -LiteralPath (Join-Path $output 'summary.csv') -NoTypeInformation

$onsetBySample = @{}
foreach ($sample in $samples) { $onsetBySample["$($sample.phase)/$($sample.iteration)"] = [long]$sample.onset_qpc }
$frequency = [long](Import-Csv -LiteralPath (Join-Path $output 'display.csv')).qpc_frequency
$intervals = Import-Csv -LiteralPath (Join-Path $output 'frames.csv') | Group-Object phase,iteration | ForEach-Object {
  $phase = $_.Group[0].phase
  $iteration = $_.Group[0].iteration
  $key = "$phase/$iteration"
  if ($onsetBySample.ContainsKey($key)) {
    $previous = $null
    foreach ($frame in $_.Group) {
      if ([long]$frame.qpc -ge $onsetBySample[$key] -and [int]$frame.updated_pixels -ge 20) {
        if ($null -ne $previous) {
          [pscustomobject]@{
            phase = $phase; iteration = $iteration
            interval_ms = [Math]::Round(1000.0 * ([long]$frame.qpc - $previous) / $frequency, 3)
            accumulated_frames = [int]$frame.accumulated_frames
          }
        }
        $previous = [long]$frame.qpc
      }
    }
  }
}
$intervals | Export-Csv -LiteralPath (Join-Path $output 'present-intervals.csv') -NoTypeInformation
$intervals | Group-Object phase | ForEach-Object {
  $row = Get-Percentiles @($_.Group.interval_ms)
  $row | Add-Member phase $_.Name -PassThru
} | Select-Object phase,count,p50_ms,p95_ms,p99_ms,max_ms |
  Export-Csv -LiteralPath (Join-Path $output 'present-interval-summary.csv') -NoTypeInformation
$summary | Format-Table -AutoSize
