# SPDX-FileCopyrightText: KandoAir contributors
# SPDX-License-Identifier: MIT

<#
.SYNOPSIS
  Launches an isolated KandoAir build and measures the Windows process tree.
.DESCRIPTION
  Starts the host suspended, assigns it to a private Windows Job Object, then resumes it.
  The job retains CPU accounting for children that start and exit between memory samples.
  Settings cycles use the real --settings entry point and the normal WM_CLOSE path.
.EXAMPLE
  ./scripts/benchmark-tree.ps1 -ExePath ./dist/KandoAir/KandoAir.exe -SettingsCycles 3
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ExePath,
  [string]$OutputDirectory,
  [ValidateRange(0, 10000)][int]$SettingsCycles = 0,
  [ValidateRange(1, 90)][int]$SettingsOpenSeconds = 6,
  [ValidateRange(1, 90)][int]$SettingsClosedSeconds = 8,
  [ValidateRange(3, 86400)][int]$Seconds = 60,
  [ValidateRange(0.1, 60)][double]$Interval = 2,
  [ValidateRange(0, 600)][int]$SettleSeconds = 25,
  [switch]$ContextSwitches
)

$ErrorActionPreference = 'Stop'
$minimumSeconds = 8 + $SettingsCycles * ($SettingsOpenSeconds + $SettingsClosedSeconds)
if ($SettingsCycles -gt 0 -and $Seconds -lt $minimumSeconds) {
  throw "Set -Seconds to at least $minimumSeconds for this settings workload."
}
$exe = (Get-Item -LiteralPath $ExePath).FullName
if (Get-Process -Name KandoAir -ErrorAction SilentlyContinue) {
  throw 'Close the running KandoAir instance before starting the benchmark.'
}
if (-not $OutputDirectory) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
  $OutputDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) "dist/performance/tree-$stamp"
}
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw "Output directory already exists: $output" }
$profile = Join-Path $output 'profile'
New-Item -ItemType Directory -Path $profile | Out-Null

if (-not ('KandoAir.Performance.BenchLaunch' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace KandoAir.Performance {
    public static class BenchLaunch {
        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfo {
            public uint Size;
            public IntPtr Reserved, Desktop, Title;
            public uint X, Y, XSize, YSize, XChars, YChars, FillAttribute, Flags;
            public ushort ShowWindow, ReservedSize;
            public IntPtr ReservedData, StdInput, StdOutput, StdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInfo {
            public IntPtr Process, Thread;
            public int ProcessId, ThreadId;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern SafeWaitHandle CreateJobObject(IntPtr attributes, string name);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcess(string application, StringBuilder commandLine,
            IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags,
            IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo process);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(SafeWaitHandle job, SafeWaitHandle process);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(SafeWaitHandle thread);

        [DllImport("kernel32.dll")]
        private static extern bool TerminateProcess(SafeWaitHandle process, uint code);

        [DllImport("kernel32.dll")]
        public static extern bool TerminateJobObject(SafeWaitHandle job, uint code);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string className, string title);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

        public static Process Start(string path, string arguments, SafeWaitHandle job) {
            var command = new StringBuilder("\"" + path + "\" " + arguments);
            var startup = new StartupInfo { Size = (uint)Marshal.SizeOf(typeof(StartupInfo)) };
            ProcessInfo info;
            if (!CreateProcess(path, command, IntPtr.Zero, IntPtr.Zero, false, 4,
                IntPtr.Zero, null, ref startup, out info)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            using (var process = new SafeWaitHandle(info.Process, true))
            using (var thread = new SafeWaitHandle(info.Thread, true)) {
                if (!AssignProcessToJobObject(job, process) || ResumeThread(thread) == uint.MaxValue) {
                    int error = Marshal.GetLastWin32Error();
                    TerminateProcess(process, 1);
                    throw new Win32Exception(error);
                }
                return Process.GetProcessById(info.ProcessId);
            }
        }

        private static IntPtr OwnedWindow(string className, int expectedPid) {
            var window = FindWindow(className, null);
            int pid;
            return window != IntPtr.Zero && GetWindowThreadProcessId(window, out pid) != 0 &&
                pid == expectedPid ? window : IntPtr.Zero;
        }

        public static bool Visible(string className, int pid) {
            var window = OwnedWindow(className, pid);
            return window != IntPtr.Zero && IsWindowVisible(window);
        }

        public static bool Close(string className, int pid) {
            var window = OwnedWindow(className, pid);
            return window != IntPtr.Zero && PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
        }
    }
}
'@
}

$arguments = '--config-dir "{0}"' -f $profile
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $profile 'config.json'), '{"locale":"en","showIntroductionDialog":false}', $utf8)
$jobName = 'Local\KandoAir.Benchmark.' + [guid]::NewGuid().ToString('N')
$launch = [KandoAir.Performance.BenchLaunch]
$job = $launch::CreateJobObject([IntPtr]::Zero, $jobName)
if ($job.IsInvalid) { throw 'Could not create the benchmark Job Object.' }
$app = $null
$worker = $null

try {
  $app = $launch::Start($exe, $arguments, $job)
  $log = Join-Path $profile 'local/logs/kandoair.log'
  $ready = $false
  for ($attempt = 0; $attempt -lt 120; ++$attempt) {
    if ($app.HasExited) { throw "KandoAir exited during startup ($($app.ExitCode))." }
    if ((Test-Path -LiteralPath $log) -and (Select-String -LiteralPath $log -SimpleMatch 'menu page ready' -Quiet)) {
      $ready = $true
      break
    }
    Start-Sleep -Milliseconds 250
  }
  if (-not $ready) { throw 'Timed out waiting for the menu renderer.' }
  Start-Sleep -Seconds $SettleSeconds

  if ($SettingsCycles -gt 0) {
    $worker = [PowerShell]::Create()
    $null = $worker.AddScript({
      param($exe, $pidOfApp, $count, $openSeconds, $closedSeconds, $eventLog)

      $ErrorActionPreference = 'Stop'
      $class = 'KandoAirSettingsWindow'
      $launch = [KandoAir.Performance.BenchLaunch]
      # Give PerfProc time to collect the first settled menu-only sample.
      Start-Sleep -Seconds 6
      for ($i = 1; $i -le $count; ++$i) {
        $start = [datetime]::UtcNow
        $request = Start-Process -FilePath $exe -ArgumentList '--settings' -WindowStyle Hidden -PassThru
        try {
          if (-not $request.WaitForExit(8000) -or $request.ExitCode -ne 0) {
            throw 'Settings request did not reach the running application.'
          }
        } finally {
          $request.Dispose()
        }
        $timeout = [Diagnostics.Stopwatch]::StartNew()
        while (-not $launch::Visible($class, $pidOfApp)) {
          if ($timeout.Elapsed.TotalSeconds -gt 12) { throw "Settings open timed out at cycle $i." }
          Start-Sleep -Milliseconds 20
        }
        $shown = [datetime]::UtcNow
        Start-Sleep -Seconds $openSeconds
        $closed = [datetime]::UtcNow
        if (-not $launch::Close($class, $pidOfApp)) { throw "Settings close failed at cycle $i." }
        [pscustomobject]@{
          Cycle = $i; RequestedUtc = $start.ToString('o'); ShownUtc = $shown.ToString('o')
          CloseRequestedUtc = $closed.ToString('o')
        } |
          ConvertTo-Json -Compress | Add-Content -Encoding UTF8 -LiteralPath $eventLog
        Start-Sleep -Seconds $closedSeconds
      }
    }).AddArgument($exe).AddArgument($app.Id).AddArgument($SettingsCycles).
      AddArgument($SettingsOpenSeconds).AddArgument($SettingsClosedSeconds).
      AddArgument((Join-Path $output 'settings-events.jsonl'))
    $async = $worker.BeginInvoke()
  }

  $measure = @{
    RootProcessId = $app.Id; JobName = $jobName; Seconds = $Seconds; Interval = $Interval
    ContextSwitches = $ContextSwitches; Json = $true
  }
  $report = & (Join-Path $PSScriptRoot 'measure.ps1') @measure
  $report | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $output 'tree.json')
  if ($worker) {
    $null = $worker.EndInvoke($async)
    if ($worker.HadErrors) { throw $worker.Streams.Error[0] }
  }
  $result = $report | ConvertFrom-Json
  if ($result.Samples[0].ProcessCount -ne $result.Samples[0].JobActiveProcesses -or
      $result.ProcessCount -ne $result.Samples[-1].JobActiveProcesses) {
    throw 'Endpoint ancestry and Job Object process counts disagree. Check tree.json before using these results.'
  }
  if ($worker) {
    $events = @(Get-Content -LiteralPath (Join-Path $output 'settings-events.jsonl') | ConvertFrom-Json)
    if ($events.Count -ne $SettingsCycles -or
        [datetime]$events[0].RequestedUtc -lt [datetime]$result.Samples[0].TimestampUtc -or
        [datetime]$events[-1].CloseRequestedUtc -ge [datetime]$result.Samples[-1].TimestampUtc) {
      throw 'Sampling did not cover all Settings cycles. Check timestamps and increase -Seconds.'
    }
  }
  $result | Select-Object -Property * -ExcludeProperty Samples | Format-List
} finally {
  if ($worker) {
    $worker.Stop()
    $worker.Dispose()
  }
  if ($app) {
    if (-not $app.HasExited -and
        (-not $launch::Close('KandoAirHostWindow', $app.Id) -or -not $app.WaitForExit(12000))) {
      $null = $launch::TerminateJobObject($job, 1)
      Write-Warning 'The benchmark-owned app did not exit normally and was stopped.'
    }
    $app.Dispose()
  }
  $job.Dispose()
}
