<!--
SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
SPDX-FileCopyrightText: KandoAir contributors
SPDX-License-Identifier: CC-BY-4.0
-->

<p align="center">
  <a href="https://github.com/seiya058904/KandoAir/releases/latest">
    <img src="docs/readme-cover.svg" width="100%" alt="KandoAir — An eight-way pie menu opens around the pointer." />
  </a>
</p>

<!-- project:start -->
# KandoAir

A lightweight, Windows-only pie menu based on Kando 3.0.1. A native Rust Win32 host and the system WebView2 power the radial menu, themes, and settings editor.

**[Download v0.1.2](https://github.com/seiya058904/KandoAir/releases/latest)** · [Source](https://github.com/seiya058904/KandoAir)
<!-- project:end -->

[Why KandoAir](#why-kandoair) · [Features](#features) · [Download](#download) · [CLI & config](#usage) · [How it works](#how-it-works) · [Credits](#credits)

Windows 10/11 (x64) · 1.39 MiB native Rust host · System WebView2 · ~24.1 MiB portable · 30 languages · [MIT](LICENSE.md) / REUSE

![KandoAir radial pie menu in action](docs/img/kando.gif)

Unzip and run `KandoAir.exe`. The hidden menu's WebView2 can suspend while idle — including while the isolated Settings window is open — and Settings releases its own browser processes when closed.

> [!NOTE]
> KandoAir is an unofficial, Windows-only derivative based on **[Kando 3.0.1](https://github.com/kando-menu/kando)** by Simon Schneegans. It is not affiliated with or endorsed by the Kando project.

<a id="why-kandoair"></a>
## Why KandoAir

Upstream Kando ships **Electron (Node.js + bundled Chromium)** to run across Windows, macOS, and Linux. KandoAir pairs a **native Rust Win32 host** with the **Windows system WebView2** runtime, cutting cross-platform layers and extras so the menu stays compact on Windows.

Portable unpacked footprint is about **24.1 MiB**. The Windows benchmark measures process-tree private commit, private resident memory, and hotkey-to-first-pixel latency from the desktop; see [docs/performance.md](docs/performance.md) for numbers and reproduction steps.

| Area | Kando 3.0.1 | KandoAir |
| :--- | :--- | :--- |
| Runtime | Electron (Node.js + bundled Chromium) | Native Rust host (`windows` + `webview2-com`) + system WebView2 |
| Platforms | Windows, macOS, Linux | Windows 10/11 (x64) only |
| Actions | Multi-step workflows (14 types) | 9 single-step native actions |
| Removed extras | Achievements, WebSocket API, auto-updater, gamepad/pen backends | Removed — no gamification, local WebSocket server, or update polling |
| Preserved core | Pie menu, marking/turbo mode, themes, sound themes, conditions, 30 locales | Preserved, including import of Kando 3.x `menus.json` backups |

- **Choose KandoAir** if you run Windows 10/11 and want a portable radial launcher with a suspended tray menu and isolated settings processes.
- **Choose upstream Kando** if you need macOS/Linux support, gamepad/stylus input, multi-step chained workflows, achievements, or the WebSocket API.

<a id="features"></a>
## Features

- **Native Rust Win32 host (1.39 MiB, no Node.js).** Tray icon, global hotkeys, window detection, icon extraction, and action execution all run directly on Win32 APIs.
- **Suspend-on-hide & isolated Settings.** The hidden menu suspends after an idle delay and wakes on demand; Settings runs in its own WebView2 process group and exits cleanly on close.
- **9 single-step native actions.** Launch App, Open File/Folder, Open URL, Simulate Hotkey, Run Command, Set Clipboard, Execute Macro, Focus Window, and Open Menu.
- **Marking, turbo & quick-select.** Click items, drag straight through submenus in marking mode, hold a modifier for turbo mode, or press quick-select keys (`Backspace` goes back, `Esc` closes).
- **Themes & sound effects.** Five bundled themes (`Default`, `Clean Circle`, `Neon Lights`, `Purity`, `Rainbow Labels`), custom themes, light/dark color presets, and bundled/custom Web Audio sound themes.
- **App conditions & CJK-safe fallback.** Bind menus to apps, window titles, or screen regions. When a CJK IME claims `Ctrl+Space`, KandoAir falls back to `Ctrl+Alt+Space`.
- **30 languages & Kando 3.x import.** All 30 translations and the interactive tutorial are included; imported workflows map to their first supported native action.
- **Portable & scriptable.** Place `portableMode.json` next to `KandoAir.exe` to keep configuration self-contained, or drive a running instance via `--settings` and `--menu "<name>"`.

<a id="download"></a>
## Download & quick start

| Release v0.1.2 (Windows x64) | Asset |
| :--- | :--- |
| Portable archive | [KandoAir-v0.1.2-win-x64.zip](https://github.com/seiya058904/KandoAir/releases/download/v0.1.2/KandoAir-v0.1.2-win-x64.zip) |
| Integrity checksums | [SHA256SUMS.txt](https://github.com/seiya058904/KandoAir/releases/download/v0.1.2/SHA256SUMS.txt) |

All releases: [github.com/seiya058904/KandoAir/releases/latest](https://github.com/seiya058904/KandoAir/releases/latest)

**Requirements:** Windows 10 or 11 (x64, tested on Windows 11 23H2+) and [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (pre-installed on Windows 11).

1. Extract `KandoAir-v0.1.2-win-x64.zip` into any folder and run `KandoAir.exe`.
2. Press `Ctrl+Space` (or `Ctrl+Alt+Space` if a CJK IME uses `Ctrl+Space`) to open the example pie menu.
3. Right-click the tray icon to open **Settings**, pause shortcuts, or quit.

<details>
<summary>Unsigned binary &amp; SHA-256 verification</summary>

`KandoAir.exe` is not code-signed, so Windows SmartScreen may show a prompt on first launch. Verify the archive against `SHA256SUMS.txt` from the official release page:

```powershell
Get-FileHash .\KandoAir-v0.1.2-win-x64.zip -Algorithm SHA256
```

</details>

<a id="usage"></a>
## CLI & config

Commands forward automatically to an already running instance:

- `KandoAir.exe --settings` — open the Settings window.
- `KandoAir.exe --menu "<name>"` — open the named menu.
- `KandoAir.exe --config-dir <dir>` — use a custom configuration directory.

Default config lives in `%APPDATA%\KandoAir` (`config.json`, `menus.json`); caches and logs live in `%LOCALAPPDATA%\KandoAir`. For portable mode, drop `portableMode.json` beside `KandoAir.exe` with `{ "configDirectory": "<dir>" }`. To migrate from Kando 3.x, use **Import menu** in Settings or restore a `menus.json` backup.

<a id="how-it-works"></a>
## How it works

- **Single-threaded Win32 UI loop + worker threads.** `host/` (`windows` + `webview2-com`, no async runtime) runs the tray icon, global hotkeys, and window lifecycle on one message loop and offloads blocking work to worker threads.
- **Virtual hosts (no local HTTP server).** The frontend loads directly from `app.kandoair.example` (`resources/web`), `user.kandoair.example` (config dir), and `sys.kandoair.example` (system/app icons and local images).
- **Separate WebView2 lifetimes.** The hidden menu suspends independently while Settings is open, and Settings destroys its browser processes on close.

<details>
<summary>Build from source &amp; run checks</summary>

Requires Node.js 22.18.0+, Rust (MSVC toolchain), and Visual Studio Build Tools with the Windows SDK.

```powershell
npm ci
npm run build          # builds dist\KandoAir (web frontend + release host)
```

Development:

```powershell
npm run watch:web                        # rebuilds dist\web on changes
$env:KANDOAIR_WEB_DIR = "$PWD\dist\web"  # use the development frontend
$env:KANDOAIR_DEBUG_PORT = "9222"        # optional: WebView2 remote debugging (CDP)
cargo run --manifest-path host/Cargo.toml -- --config-dir "$env:TEMP\kandoair-dev"
```

Checks and benchmarks:

```powershell
npm run lint; npm run tscheck; npm test
cargo test --manifest-path host/Cargo.toml
cargo clippy --manifest-path host/Cargo.toml --all-targets -- -D warnings
./scripts/measure.ps1 -Name KandoAir -Seconds 60
./scripts/benchmark-tree.ps1 -ExePath ./dist/KandoAir/KandoAir.exe -SettingsCycles 3
./scripts/benchmark-menu.ps1 -ExePath ./dist/KandoAir/KandoAir.exe
```

</details>

<a id="credits"></a>
## Credits & license

KandoAir builds on the work of [Simon Schneegans](https://github.com/Schneegans) and the [Kando](https://github.com/kando-menu/kando) contributors, following the [REUSE specification](https://reuse.software/):

- Source code: **MIT License** ([LICENSE.md](LICENSE.md)).
- Documentation and assets: licensed as annotated in each file or `REUSE.toml`, with texts under [`LICENSES`](LICENSES).
- Kando icons: **CC-BY-4.0** (Simon Schneegans, Bingies24).
