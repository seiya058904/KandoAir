# SPDX-FileCopyrightText: KandoAir contributors
# SPDX-License-Identifier: MIT

<#
.SYNOPSIS
  Samples live process-tree memory, CPU time and optional thread context switches.

.DESCRIPTION
  Resolves root identities once, then discovers descendants at every sample. CPU includes
  children born within the window and the final CPU time of observed children that exit
  between samples when their accounting handles are available. Processes that both start
  and exit between samples are outside the coverage of this attach-mode collector.

  Memory is sampled in bytes from the unlocalized Windows PerfProc counters. Private Bytes
  measures private commit and Private Working Set measures private pages resident in RAM.
  With -RootProcessId and -JobName from a controlled launch, CPU time comes from Windows
  job accounting, which includes processes whose entire lives fall between samples.

.EXAMPLE
  ./scripts/measure.ps1 -Name KandoAir -Seconds 60 -Interval 1 -ContextSwitches -Json
#>
[CmdletBinding(DefaultParameterSetName = 'ByName')]
param(
  [Parameter(Mandatory, ParameterSetName = 'ByName')][string]$Name,
  [Parameter(Mandatory, ParameterSetName = 'ById')][ValidateRange(1, [int]::MaxValue)][int]$RootProcessId,
  [Parameter(ParameterSetName = 'ById')][string]$JobName,
  [ValidateRange(0.1, 86400)][double]$Seconds = 60,
  [ValidateRange(0.1, 86400)][double]$Interval = 5,
  [switch]$ContextSwitches,
  [switch]$Json
)

$ErrorActionPreference = 'Stop'

if (-not ('KandoAir.Performance.ProcessAccounting' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace KandoAir.Performance {
    public struct ProcessTimes {
        public long Birth;
        public long Exit;
        public long Cpu;
        public ulong Cycles;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JobTotals {
        public long UserTime;
        public long KernelTime;
        private long periodUserTime;
        private long periodKernelTime;
        private uint pageFaultCount;
        public uint TotalProcesses;
        public uint ActiveProcesses;
        private uint terminatedForLimit;
    }

    public static class ProcessAccounting {
        [DllImport("kernel32.dll")]
        private static extern SafeWaitHandle OpenProcess(uint access, bool inherit, uint id);

        [DllImport("kernel32.dll")]
        private static extern uint WaitForSingleObject(SafeWaitHandle handle, uint timeout);

        [DllImport("kernel32.dll")]
        private static extern bool GetProcessTimes(SafeWaitHandle handle,
            out long birth, out long exit, out long kernel, out long user);

        [DllImport("kernel32.dll")]
        private static extern bool QueryProcessCycleTime(SafeWaitHandle handle, out ulong cycles);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeWaitHandle OpenJobObject(uint access, bool inherit, string name);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool QueryInformationJobObject(SafeWaitHandle job, int kind,
            out JobTotals info, uint size, IntPtr returnedLength);

        public static SafeWaitHandle OpenJob(string name) {
            var job = OpenJobObject(4, false, name); // JOB_OBJECT_QUERY
            if (job.IsInvalid) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
            return job;
        }

        public static JobTotals ReadJob(SafeWaitHandle job) {
            JobTotals info;
            if (!QueryInformationJobObject(job, 1, out info, (uint)Marshal.SizeOf(typeof(JobTotals)), IntPtr.Zero)) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
            return info;
        }

        public static SafeWaitHandle Open(uint id) {
            const uint queryLimitedInformation = 0x1000;
            const uint synchronize = 0x100000;
            return OpenProcess(queryLimitedInformation | synchronize, false, id);
        }

        public static ProcessTimes Read(SafeWaitHandle handle) {
            long birth, exit, kernel, user;
            // Check the exit first: a signaled handle guarantees a final CPU total.
            bool exited = WaitForSingleObject(handle, 0) == 0;
            if (!GetProcessTimes(handle, out birth, out exit, out kernel, out user)) {
                return new ProcessTimes();
            }
            ulong cycles;
            QueryProcessCycleTime(handle, out cycles);
            return new ProcessTimes { Birth = birth, Exit = exited ? exit : 0, Cpu = kernel + user, Cycles = cycles };
        }
    }
}
'@
}

function Get-ProcessRows {
  $properties = 'IDProcess', 'CreatingProcessID', 'Name', 'ElapsedTime', 'PercentProcessorTime',
    'PrivateBytes', 'WorkingSetPrivate', 'WorkingSet', 'HandleCount', 'ThreadCount',
    'Timestamp_Sys100NS', 'Timestamp_PerfTime', 'Frequency_PerfTime'
  Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property $properties -Filter 'IDProcess > 0'
}

function Add-TrackedProcess($row, [bool]$initialSample) {
  $id = [uint32]$row.IDProcess
  $birth = [long]$row.ElapsedTime
  $cpu = [long]$row.PercentProcessorTime
  $handle = [KandoAir.Performance.ProcessAccounting]::Open($id)
  $times = if (-not $handle.IsInvalid) { [KandoAir.Performance.ProcessAccounting]::Read($handle) }
  if ($null -eq $times -or $times.Birth -ne $birth) {
    # The row may have disappeared before OpenProcess, or the caller lacks query access.
    $handle.Dispose()
    $handle = $null
    $times = $null
  }
  $entry = [pscustomobject]@{
    Id = $id
    Birth = $birth
    ParentId = [uint32]$row.CreatingProcessID
    Name = [string]$row.Name
    Handle = $handle
    HasExitAccounting = $null -ne $handle
    CpuStart = $(if ($initialSample -or $birth -lt $startFileTime) { $cpu } else { 0L })
    CpuLast = $cpu
    CyclesStart = $(if ($times -and ($initialSample -or $birth -lt $startFileTime)) { $times.Cycles } else { 0L })
    CyclesLast = $(if ($times) { $times.Cycles } else { 0L })
    LastSeen = [long]$row.Timestamp_Sys100NS
    ExitTime = 0L
  }
  $tracked.Add($entry)
  if (-not $byId.ContainsKey($id)) { $byId[$id] = [System.Collections.Generic.List[object]]::new() }
  $byId[$id].Add($entry)
  $entry
}

function Get-LiveTree($rows, [bool]$initialSample) {
  $rowById = @{}
  foreach ($row in $rows) { $rowById[[uint32]$row.IDProcess] = $row }
  $current = @{}
  $timestamp = [long]$rows[0].Timestamp_Sys100NS

  foreach ($entry in $tracked) {
    $row = $rowById[$entry.Id]
    $times = if ($entry.Handle) { [KandoAir.Performance.ProcessAccounting]::Read($entry.Handle) }
    if (-not $initialSample -and $times -and ($times.Exit -eq 0 -or $times.Exit -le $timestamp)) {
      $entry.CyclesLast = [math]::Max([uint64]$entry.CyclesLast, $times.Cycles)
    }
    if ($row -and [long]$row.ElapsedTime -eq $entry.Birth) {
      $entry.CpuLast = [long]$row.PercentProcessorTime
      $entry.LastSeen = $timestamp
      $current[$entry.Id] = $row
      continue
    }
    if ($entry.Handle) {
      if ($times.Exit -gt 0 -and $times.Exit -le $timestamp) {
        $entry.ExitTime = $times.Exit
        $entry.CpuLast = [math]::Max($entry.CpuLast, $times.Cpu)
        $entry.Handle.Dispose()
        $entry.Handle = $null
      }
    } elseif ($entry.ExitTime -eq 0) {
      # Avoid attributing any subsequently reused PID to a parent without a verified life span.
      $entry.ExitTime = $entry.LastSeen
    }
  }

  do {
    $found = $false
    foreach ($row in $rows) {
      $id = [uint32]$row.IDProcess
      $parentId = [uint32]$row.CreatingProcessID
      if ($current.ContainsKey($id) -or -not $byId.ContainsKey($parentId)) { continue }
      $birth = [long]$row.ElapsedTime
      $liveParent = $rowById[$parentId]
      foreach ($parent in $byId[$parentId]) {
        if ($parent.Birth -gt $birth -or ($parent.ExitTime -gt 0 -and $parent.ExitTime -lt $birth)) { continue }
        if ($liveParent -and [long]$liveParent.ElapsedTime -ne $parent.Birth -and
            [long]$liveParent.ElapsedTime -le $birth) { continue }
        $null = Add-TrackedProcess $row $initialSample
        $current[$id] = $row
        $found = $true
        break
      }
    }
  } while ($found)

  return ,$current
}

function Get-ThreadSnapshot($processes) {
  $result = @{}
  if ($processes.Count -gt 0) {
    $filter = ($processes.Keys | ForEach-Object { "IDProcess = $_" }) -join ' OR '
    $properties = 'IDProcess', 'IDThread', 'ElapsedTime', 'ContextSwitchesPersec'
    foreach ($thread in Get-CimInstance Win32_PerfRawData_PerfProc_Thread -Property $properties -Filter $filter) {
      $process = $processes[[uint32]$thread.IDProcess]
      if ($process) {
        $key = "$($thread.IDProcess):$($process.ElapsedTime):$($thread.IDThread):$($thread.ElapsedTime)"
        $result[$key] = [long]$thread.ContextSwitchesPersec
      }
    }
  }
  return ,$result
}

function ConvertTo-MiB([double]$bytes) { [math]::Round($bytes / 1MB, 2) }

function Get-TimeWeightedAverage($samples, [string]$metric) {
  $integral = 0.0
  for ($i = 1; $i -lt $samples.Count; ++$i) {
    $earlier = $samples[$i - 1]
    $later = $samples[$i]
    $integral += ($later.Seconds - $earlier.Seconds) * ($earlier.$metric + $later.$metric) / 2
  }
  $integral / $samples[$samples.Count - 1].Seconds
}

$tracked = [System.Collections.Generic.List[object]]::new()
$byId = @{}
$samples = [System.Collections.Generic.List[object]]::new()
$threadSwitches = 0L
$threadIntervals = 0
$unpairedThreadStarts = 0
$unpairedThreadEnds = 0
$job = $null

try {
  if ($JobName) { $job = [KandoAir.Performance.ProcessAccounting]::OpenJob($JobName) }
  $rows = @(Get-ProcessRows)
  if ($rows.Count -eq 0 -or -not $rows[0].CimInstanceProperties['WorkingSetPrivate']) {
    throw 'Windows PerfProc process counters with WorkingSetPrivate are required.'
  }
  $startFileTime = [long]$rows[0].Timestamp_Sys100NS
  $startPerfTime = [long]$rows[0].Timestamp_PerfTime
  $perfFrequency = [long]$rows[0].Frequency_PerfTime
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  if ($PSCmdlet.ParameterSetName -eq 'ById') {
    $roots = @($rows | Where-Object { $_.IDProcess -eq $RootProcessId })
    if ($roots.Count -eq 0) { throw "No running process with PID $RootProcessId found." }
    $Name = $roots[0].Name
  } else {
    $Name = $Name -replace '\.exe$', ''
    $matching = @($rows | Where-Object { ($_.Name -replace '#\d+$', '') -ieq $Name })
    $matchingIds = @($matching | ForEach-Object { $_.IDProcess })
    $roots = @($matching | Where-Object { $_.CreatingProcessID -notin $matchingIds })
    if ($roots.Count -eq 0) { throw "No running process named '$Name.exe' found." }
  }
  foreach ($root in $roots) { $null = Add-TrackedProcess $root $true }

  $initial = $true
  $scheduled = 0.0
  $previousThreads = @{}
  while ($true) {
    $current = Get-LiveTree $rows $initial
    $elapsed = ([long]$rows[0].Timestamp_PerfTime - $startPerfTime) / $perfFrequency
    $processes = @(
      foreach ($row in $current.Values | Sort-Object IDProcess) {
        [pscustomobject]@{
          Id = [uint32]$row.IDProcess
          ParentId = [uint32]$row.CreatingProcessID
          BirthFileTime = [long]$row.ElapsedTime
          Name = [string]$row.Name
          PrivateBytes = [long]$row.PrivateBytes
          PrivateWorkingSet = [long]$row.WorkingSetPrivate
          WorkingSet = [long]$row.WorkingSet
          Handles = [int]$row.HandleCount
          Threads = [int]$row.ThreadCount
        }
      }
    )
    $sample = [pscustomobject]@{
      Seconds = $elapsed
      TimestampUtc = [datetime]::FromFileTimeUtc([long]$rows[0].Timestamp_Sys100NS).ToString('o')
      ProcessCount = $processes.Count
      PrivateBytes = [long](($processes | Measure-Object PrivateBytes -Sum).Sum)
      PrivateWorkingSet = [long](($processes | Measure-Object PrivateWorkingSet -Sum).Sum)
      WorkingSet = [long](($processes | Measure-Object WorkingSet -Sum).Sum)
      CpuMs = (($tracked | ForEach-Object { [math]::Max(0L, $_.CpuLast - $_.CpuStart) } |
        Measure-Object -Sum).Sum) / 1e4
      CpuCycles = [uint64](($tracked | ForEach-Object { $_.CyclesLast - $_.CyclesStart } |
        Measure-Object -Sum).Sum)
      Processes = $processes
    }
    if ($job) {
      $jobTotals = [KandoAir.Performance.ProcessAccounting]::ReadJob($job)
      $jobCpu = $jobTotals.KernelTime + $jobTotals.UserTime
      if ($initial) { $jobCpuStart = $jobCpu }
      $sample | Add-Member -NotePropertyMembers @{
        JobCpuMs = ($jobCpu - $jobCpuStart) / 1e4
        JobTotalProcesses = $jobTotals.TotalProcesses
        JobActiveProcesses = $jobTotals.ActiveProcesses
      }
    }
    $samples.Add($sample)
    if ($ContextSwitches) {
      $threads = Get-ThreadSnapshot $current
      if (-not $initial) {
        foreach ($key in $threads.Keys) {
          if ($previousThreads.ContainsKey($key)) {
            # PerfProc exposes the low 32 bits of the cumulative counter.
            $threadSwitches += ($threads[$key] - $previousThreads[$key] + 4294967296L) % 4294967296L
            ++$threadIntervals
          } else {
            ++$unpairedThreadStarts
          }
        }
        foreach ($key in $previousThreads.Keys) {
          if (-not $threads.ContainsKey($key)) { ++$unpairedThreadEnds }
        }
      }
      $previousThreads = $threads
    }
    if ($scheduled -ge $Seconds -and $elapsed -gt 0) { break }

    # Use deadlines rather than sleeping after an expensive query. Always take an end sample.
    $now = $watch.Elapsed.TotalSeconds
    $scheduled = [math]::Min($Seconds, [math]::Max($scheduled + $Interval, [math]::Ceiling($now / $Interval) * $Interval))
    $remaining = $scheduled - $now
    if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int][math]::Ceiling($remaining * 1000)) }
    $rows = @(Get-ProcessRows)
    $initial = $false
  }

  $last = $samples[$samples.Count - 1]
  $cpuMs = if ($job) { $last.JobCpuMs } else { $last.CpuMs }
  $coverage = 'Observed process identities. Entire lifetimes between samples are not measured.'
  $jobProcessCount = $null
  $jobMismatches = $null
  if ($job) {
    $coverage = 'Windows Job Object CPU time, including exited member processes.'
    $jobProcessCount = $samples[0].JobActiveProcesses + $last.JobTotalProcesses - $samples[0].JobTotalProcesses
    $jobMismatches = @($samples | Where-Object { $_.JobActiveProcesses -ne $_.ProcessCount }).Count
  }
  $result = [pscustomobject]@{
    Name = $Name
    RootProcessIds = @($roots | ForEach-Object { $_.IDProcess })
    ProcessCount = $last.ProcessCount
    PeakProcessCount = ($samples | Measure-Object ProcessCount -Maximum).Maximum
    ProcessesObserved = $tracked.Count
    ObservedExits = @($tracked | Where-Object { $_.ExitTime -gt 0 }).Count
    FinalCpuUnavailable = @($tracked | Where-Object { $_.ExitTime -gt 0 -and -not $_.HasExitAccounting }).Count
    SampleCount = $samples.Count
    AvgPrivateWorkingSetMB = ConvertTo-MiB (Get-TimeWeightedAverage $samples 'PrivateWorkingSet')
    AvgPrivateBytesMB = ConvertTo-MiB (Get-TimeWeightedAverage $samples 'PrivateBytes')
    PeakPrivateBytesMB = ConvertTo-MiB (($samples | Measure-Object PrivateBytes -Maximum).Maximum)
    LastPrivateWorkingSetMB = ConvertTo-MiB $last.PrivateWorkingSet
    LastPrivateBytesMB = ConvertTo-MiB $last.PrivateBytes
    AvgWorkingSetMB = ConvertTo-MiB (Get-TimeWeightedAverage $samples 'WorkingSet')
    CpuPercentOfAllCores = [math]::Round($cpuMs / ($last.Seconds * 1000 * [Environment]::ProcessorCount) * 100, 4)
    CpuMsTotal = [math]::Round($cpuMs, 2)
    CpuCyclesObserved = $last.CpuCycles
    ProcessesWithoutAccountingHandle = @($tracked | Where-Object { -not $_.HasExitAccounting }).Count
    Seconds = [math]::Round($last.Seconds, 3)
    CpuCoverage = $coverage
    JobProcessesDuringWindow = $jobProcessCount
    JobMembershipCountMismatches = $jobMismatches
    ContextSwitchesObserved = $(if ($ContextSwitches) { $threadSwitches })
    PairedThreadIntervals = $(if ($ContextSwitches) { $threadIntervals })
    UnpairedThreadStarts = $(if ($ContextSwitches) { $unpairedThreadStarts })
    UnpairedThreadEnds = $(if ($ContextSwitches) { $unpairedThreadEnds })
  }
  if ($Json) {
    $result | Add-Member -NotePropertyName 'Samples' -NotePropertyValue $samples.ToArray()
    $result | ConvertTo-Json -Depth 7
  } else {
    $result | Format-List
    $last.Processes | Sort-Object PrivateWorkingSet -Descending |
      Select-Object Id, ParentId, Name, Handles, Threads,
        @{ n = 'PrivateWS_MiB'; e = { ConvertTo-MiB $_.PrivateWorkingSet } },
        @{ n = 'PrivateBytes_MiB'; e = { ConvertTo-MiB $_.PrivateBytes } } |
      Format-Table -AutoSize
  }
} finally {
  if ($job) { $job.Dispose() }
  foreach ($entry in $tracked) {
    if ($entry.Handle) { $entry.Handle.Dispose() }
  }
}
