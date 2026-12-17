<!--
SPDX-FileCopyrightText: KandoAir contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Windows performance audit

## v0.1.2 vs. v0.1.1

The reference is the v0.1.1 production build (`1a300036`). The comparison build is the
v0.1.2 portable package. Both ran back-to-back on the same machine, pinned WebView2
runtime, and isolated per-run config/data directories.

The test machine ran Windows 11 23H2 build `22631.4751` with a Ryzen 7 9700X (16 logical
CPUs), a Radeon RX 7900 XT, and WebView2 `150.0.4078.65`. During capture, the interactive
desktop exposed one `1920×1080` display at `320 Hz` and `100%` Windows scaling. High-DPI
`3840×2160` @ `175%` scaling geometry, pointer warping, maximized frame clamping, and
viewport layout were additionally verified through Rust/TypeScript unit tests and live
WebView2 CDP `Emulation.setDeviceMetricsOverride` (`deviceScaleFactor: 1.75`) regression
checks.

### Desktop presentation (`benchmark-menu.ps1`)

Parameters: `-Warm 25 -Suspended 5 -Cold 2 -Rapid 25` (58 hotkey openings per build
including one primer). All values are milliseconds (P50 / P95 / Max).

| First menu pixels | Trials per build | v0.1.1 (`1a300036`) | v0.1.2 | Delta |
| --- | ---: | ---: | ---: | ---: |
| Warm global hotkey | 25 | 19.181 / 22.504 / 22.633 | **17.594 / 19.307 / 19.425** | **-8.3% P50, -14.2% P95** |
| Consecutive open and dismiss | 25 | 19.818 / 21.664 / 25.149 | **18.118 / 21.306 / 21.321** | **-8.6% P50, -15.2% Max** |
| Global hotkey after suspend | 5 | 18.908 / 20.362 / 20.362 | 19.808 / 21.284 / 21.284 | +0.90 ms P50 (5 trials) |
| Launch with fresh WebView2 data | 2 | 383.809 / 386.678 / 386.678 | **378.102 / 380.663 / 380.663** | -5.71 ms P50 |

Both builds recorded `0` opaque startup surfaces, `0` dismiss assists, and `0` focus
restore assists across all 58 openings.

### Settled idle (`benchmark-tree.ps1`)

Parameters: `-Seconds 60 -SettleSeconds 25 -Interval 3 -ContextSwitches` (7 processes).

| Metric | v0.1.1 (`1a300036`) | v0.1.2 | Delta |
| --- | ---: | ---: | ---: |
| Time-weighted average private commit | 192.59 MiB | **189.68 MiB** | -2.91 MiB |
| Peak sampled private commit | 194.22 MiB | **190.06 MiB** | -4.16 MiB |
| Time-weighted average private resident memory | 16.43 MiB | **15.22 MiB** | **-7.4%** |
| Final private resident memory | 14.07 MiB | **11.64 MiB** | **-17.3%** |
| Job CPU time counter delta | 15.62 ms | **0 ms** | -15.62 ms |
| Process CPU cycles observed | 343.8 M | **296.9 M** | **-13.6%** |
| Context switches across paired thread samples | 4,883 | **4,831** | -1.1% |

### Settings cycling (`benchmark-tree.ps1`)

Parameters: `-SettingsCycles 6 -SettingsOpenSeconds 4 -SettingsClosedSeconds 6 -Seconds 80 -SettleSeconds 15 -Interval 2 -ContextSwitches`.

| Metric | v0.1.1 (`1a300036`) | v0.1.2 | Delta |
| --- | ---: | ---: | ---: |
| Cold Settings Cycle 1 open (CLI → visible HWND) | 475.8 ms | **388.0 ms** | **-18.5%** |
| CPU time for the full window | 640.62 ms | **343.75 ms** | **-46.3%** |
| Context switches across paired thread samples | 18,296 | **13,827** | **-24.4%** |
| `FOLDERID_AppsFolder` enumerations during 6 opens | 6 (~1,216 ms) | **0** (on-demand) | **-100%** |
| Menu renderer `created → ready` (startup) | 88.3 ms | **58.1 ms** | **-34.2%** |

### Two-stage hidden surface release (GPU / VRAM / RAM audit)

To verify that retaining `ICoreWebView2Controller::IsVisible(true)` briefly after hide
does not leak GPU memory, spin the GPU, or interfere with `TrySuspend`, a dedicated
Windows GPU performance-counter audit measured 5 full suspend cycles and 12 consecutive
rapid open/close cycles with the two-stage schedule (`1.0 s` `SetIsVisible(false)` →
`5.0 s` `TrySuspend`):

| Phase | v0.1.1 (`1a300036`) | v0.1.2 (1.0 s → 5.0 s) | Delta |
| --- | ---: | ---: | ---: |
| Initial idle before first open (Private / Dedicated VRAM) | 197.92 / 19.02 MB | **196.64 / 19.02 MB** | -1.28 / 0 MB |
| Settled after 5 s suspend, 5-cycle avg (Private / Dedicated VRAM) | 240.97 / 64.85 MB | **231.18 / 57.10 MB** | **-9.79 MB RAM / -7.75 MB VRAM** |
| After 12× rapid open/close + suspend (Private / Dedicated VRAM) | 257.42 / 69.52 MB | **243.87 / 53.77 MB** | **-13.55 MB RAM / -15.75 MB VRAM** |
| 12× rapid phase CPU delta | 46.9 ms | **15.6 ms** | **-66.7%** |
| Hidden GPU engine utilization (avg / max) | 0% / 0% | **0% / 0%** | No GPU spin |
| `TrySuspend` acceptance across cycles | 5 / 5 | **5 / 5** | 0 denied, 0 failed |

### Package footprint and live checks

| Uncompressed file or package | v0.1.1 (`1a300036`) | v0.1.2 | Delta |
| --- | ---: | ---: | ---: |
| Menu entry JavaScript (`resources/web/menu/index.js`) | 195,603 B | **71,073 B** | **-63.7%** |
| Settings entry JavaScript (`resources/web/settings/index.js`) | 1,076,954 B | **631,928 B** | **-41.3%** |
| Portable directory (`dist/KandoAir`) | 24.43 MiB | **24.11 MiB** | -0.32 MiB |
| Windows host executable (`KandoAir.exe`) | 1,421,824 B | 1,456,128 B | +34,304 B |

Both `menu/index.html` and `settings/index.html` embed an inline `data:image/svg+xml`
favicon, eliminating the previous `404` on `/favicon.ico`. Live CDP verification confirmed
`0` console errors and `0` failed network requests across both windows.

### Changes validated in v0.1.2

- **Two-stage hidden menu surface retention & pre-warm**: `MenuWindow::hide()` hides the
  HWND and clears DOM immediately, keeps the WebView2 compositor surface warm for `1.0 s`
  for immediate consecutive re-opens, then clears `IsVisible` so Chromium evicts offscreen
  VRAM tiles before `TrySuspend` runs at `5.0 s`. Hotkey openings also call `wake()`
  before computing menu placement/IPC, and `prepare_bounds()` skips redundant `SetWindowPos`
  calls when work area and DPI are unchanged while refreshing WebView2 on DPI-only changes.
- **Zero-blocking startup and on-demand Settings subsystems**: Installed app enumeration
  (`FOLDERID_AppsFolder` COM) is deferred until `AppPicker` or the System Icons theme opens.
  Settings splits `IntroDialog`, `AboutDialog`, `GeneralSettingsDialog`, and
  `MenuThemesDialog` into lazy chunks, replaces `react-markdown` and `lodash` with a
  zero-dependency React markdown helper, defers `simple-icons.css` (190 KiB) until a
  Simple Icon is actually rendered, and defers theme/sound/icon lists until needed.
- **Hot-path renderer & IPC efficiency**: Menu startup strips the Zod schema validator
  from the menu entry bundle (relying on Rust-validated IPC payloads), coalesces
  `pointermove` hover work to one `requestAnimationFrame`, skips unnecessary DOM reflows
  when animations are disabled, avoids redundant CSS transform writes, and batches
  `CenterText` measurement cleanly on frame 0.
- **Correctness & high-DPI hardening**: Fixed stray quick-select / `Enter` keyup triggers
  when the trigger shortcut was pressed before opening, fixed maximized borderless Settings
  window `WM_NCCALCSIZE` work-area clamping, guarded `WM_GETMINMAXINFO` minimum track size
  against small high-DPI screens, synchronized WebView2 bounds on `WM_DPICHANGED`, and
  restored `Popover` dynamic viewport re-clamping via `ResizeObserver`.

---

## Historical: v0.1.1 vs. `de3905df`

The reference is a production build of `de3905df`. The comparison build is the v0.1.1
portable package. Both use the pinned dependencies and the same system WebView2 runtime.
Each workload starts with an isolated config and WebView2 data directory.

The test machine ran Windows 11 23H2 build 22631 with a Ryzen 7 9700X, 16 logical CPUs,
a Radeon RX 7900 XT, and WebView2 150.0.4078.65. The interactive desktop exposed one
3840×2160 display at 160 Hz and 175% Windows scaling.

### Reproduce

Pass the path to a portable build with `resources/web` beside the executable. Use a
new output directory per run. Exit any existing KandoAir instance before starting.

```powershell
$exe = './dist/KandoAir/KandoAir.exe'
./scripts/benchmark-menu.ps1 -ExePath $exe -Warm 100 -Suspended 30 -Cold 10 -Rapid 100
./scripts/benchmark-tree.ps1 -ExePath $exe -Seconds 60 -SettleSeconds 25 -Interval 3 -ContextSwitches
./scripts/benchmark-tree.ps1 -ExePath $exe -SettingsCycles 20 -SettingsOpenSeconds 3 -SettingsClosedSeconds 5 -Seconds 300 -SettleSeconds 15 -Interval 3 -ContextSwitches
./scripts/measure.ps1 -Name KandoAir -Seconds 60 -Interval 2 -ContextSwitches -Json
```

- **Menu** uses the x64 MSVC toolchain and DXGI Desktop Duplication on an interactive
  desktop. A test window owns the foreground before hotkey injection. QPC measures from
  `SendInput` to the first composed desktop update that contains enough menu pixels in
  the center ROI. Full-surface changes are reported separately. CSVs retain raw frame
  timestamps, focus, capture coalescing, and nearest-rank percentiles. Fresh-profile runs
  measure process launch through the first menu pixels with the OS page cache already warm.
- **Warm and rapid** both exercise global hotkeys and normal Escape dismissal. The rapid
  phase starts the next iteration after the previous window has dismissed. **Suspended**
  waits past the idle deadline. Check the WebView2 suspend confirmations in the app logs.
  Changed-ROI compositor intervals describe early animation cadence at the tested refresh
  rate. The collector does not expose GPU or JavaScript execution time per frame.
- **Process tree** launches the app inside a private Windows Job Object before the host
  runs. The Job Object totals include CPU time from member processes that exit between
  samples. The real `--settings` and `WM_CLOSE` paths exercise creation and teardown.
  The attach-only command rediscovers descendants and retains handles to read exit CPU
  totals. Its JSON identifies incomplete coverage for processes that were never observed
  or whose accounting handles were unavailable.
- **Private Bytes** is private committed memory. **Private Working Set** is the private
  subset resident in RAM. Report both in MiB. The total working set can count shared pages
  in more than one process. Memory peaks are sampled peaks. The thread switch counter
  only spans intervals with matching thread identities. Windows denied access to the
  WPR CPU profile (`0xc5585011`) in this session, so the audit has no kernel wake-up trace.

### Desktop presentation results (v0.1.1)

All values are milliseconds. Each cell lists P50 / P95 / P99.

| First menu pixels | Trials per build | Reference | v0.1.1 |
| --- | ---: | ---: | ---: |
| Warm global hotkey | 100 | 29.129 / 36.394 / 38.161 | 28.157 / 32.113 / 35.618 |
| Consecutive open and dismiss | 100 | 29.968 / 32.312 / 40.103 | 29.889 / 31.326 / 35.092 |
| Global hotkey after suspend | 30 | 34.188 / 39.515 / 42.684 | 27.800 / 32.361 / 34.611 |
| Launch with fresh WebView2 data | 10 | 436.327 / 468.608 / 468.608 | 425.384 / 488.989 / 488.989 |

Warm P95 improved **11.8%** and suspended P95 improved **18.1%**. The cold median
improved by 10.9 ms. Its P95 and P99 are both the maximum of ten samples and rose by
20.4 ms. The opaque startup surface was observed in 9 of 10 original fresh-profile
trials, lasting 91–104 ms before the menu appeared. It was absent in all 10 v0.1.1
trials. Each build completed 231 hotkey openings including one primer with natural
focus acquisition, Escape dismissal, and focus restoration. The logs confirmed
30 successful suspensions and 11 clean stops per build.

| Intervals between changed compositor frames | Reference | v0.1.1 |
| --- | ---: | ---: |
| Warm | 6.125 / 7.902 / 9.176 | 6.147 / 7.072 / 8.272 |
| Consecutive open and dismiss | 6.151 / 7.266 / 8.637 | 6.147 / 6.889 / 7.531 |
| After suspend | 6.143 / 7.150 / 9.033 | 6.154 / 6.951 / 9.723 |

### Settled idle (v0.1.1)

Each build ran for 60 seconds after a 25-second settle. All seven processes remained
present, and the profiler acquired all seven accounting handles.

| Metric | Reference | v0.1.1 |
| --- | ---: | ---: |
| Time-weighted average private commit | 193.23 MiB | 194.08 MiB |
| Time-weighted average private resident memory | 14.91 MiB | 26.92 MiB |
| Final private resident memory | 13.31 MiB | 12.22 MiB |
| Time-weighted average summed working set | 43.17 MiB | 86.95 MiB |
| Job CPU time counter delta | 0 ms | 0 ms |
| Process CPU cycles observed | 240.3 M | 332.3 M |
| Context switches across paired thread samples | 2,009 | 1,582 |

Private commit stayed within 1 MiB. The candidate's resident average and CPU cycle
count rose, while paired thread switches fell. The reported CPU time counter recorded
no increment in this window. Cycle counts and context switches still recorded activity.

### Settings cycling and recovery (v0.1.1)

Each build ran 20 Settings opens and closes and an idle tail in one 300-second
sampling window. The Settings latency is the CLI request to a visible Settings HWND.

| Metric | Reference | v0.1.1 |
| --- | ---: | ---: |
| CPU time for the full window | 1,796.88 ms | 1,578.12 ms |
| Time-weighted average private commit | 288.44 MiB | 283.20 MiB |
| Peak sampled private commit | 572.52 MiB | 577.78 MiB |
| Median private commit while Settings was visible | 568.88 MiB | 561.40 MiB |
| Median private commit in the final idle minute | 197.71 MiB | 192.50 MiB |
| Median private resident memory in the final idle minute | 17.64 MiB | 18.45 MiB |
| Time-weighted average summed working set | 157.89 MiB | 168.63 MiB |
| Settings open P50 / P95 | 328.07 / 403.29 ms | 368.76 / 399.97 ms |

Both runs finished at seven processes after a sampled peak of thirteen. Neither retained
a Settings process in the last minute. Job accounting recorded 127 members per run.
Two memory samples per run had different ancestry and Job Object counts during process
transitions. The Windows Job Object still provides the CPU totals. The candidate's
median Settings open was about 41 ms slower in this run, while P95 remained close.

The host went from 219 to 318 handles in both runs. The count rose on the first Settings
open and stabilized at 318 during the idle tail. Host private commit rose from 2.76 to
6.59 MiB in the reference and from 2.81 to 5.58 MiB in v0.1.1. Five minutes covers
repeated teardown and short-term retention. Mixed-DPI displays, physical IME composition,
and overnight residency require separate runs.

An independent process fixture started four children. The sampler observed one child
and retained its exit CPU time. Windows Job Object accounting captured all four,
reporting 234.38 ms against the 109.38 ms accounted for by observable identities.

### Package and runtime checks (v0.1.1)

| Uncompressed file or package | Reference | v0.1.1 |
| --- | ---: | ---: |
| Menu entry JavaScript | 531,443 B | 195,603 B |
| Settings entry JavaScript | 2,164,195 B | 1,076,954 B |
| Portable directory | 24.78 MiB | 24.43 MiB |
| Windows host executable | 1,408,000 B | 1,421,824 B |

The menu entry shrank by 63.2% and the Settings entry by 50.2%. The Settings icon
search data remains in the package and is fetched on demand. The real Settings
renderer restored a saved 318 px sidebar and light color scheme, rendered the
shared Simple Icons font, and loaded the chooser data on opening the picker.
Its console had no uncaught script errors. The virtual host still returns a
404 for Chromium's implicit favicon request.

### Changes validated in v0.1.1

- The hidden menu suspends independently of Settings. Suspend state follows WebView2's
  completion callback and handles a wake arriving during suspension. The host no longer
  forces its working set out of RAM or applies conflicting WebView2 memory modes.
- Menu selection compiles shortcuts and conditions when configuration changes, preserving
  condition specificity, ordered cycling, and keyboard-layout-sensitive shortcuts. The
  host samples the pointer once for matching and placement, sends typed IPC directly,
  and no longer logs every hotkey or uses two animation callbacks as a paint marker.
- Menu opens initially create the visible node depth. Descendants are built as needed
  on navigation. Clicks hit-test their release coordinates and canceled pointer gestures
  clear their state. Menu generation IDs discard delayed operations from a previous
  opening. Window IDs keep old Settings replies out of the newly opened renderer.
- Settings loads its sidebar layout during bootstrap and defers built-in icon search
  metadata until the picker opens. Both pages share one stylesheet for Simple Icons and
  use the existing complete WOFF2. Installed app enumeration runs outside the cache lock,
  so closing Settings can invalidate the cache without waiting for COM enumeration.
- The menu requests transparent controller initialization where the installed runtime
  supports it. The previous post-creation transparency path remains available at older
  runtime versions.

[Job Object accounting](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)
and [early WebView2 background color](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2controlleroptions3)
describe the Windows APIs used by this work.
