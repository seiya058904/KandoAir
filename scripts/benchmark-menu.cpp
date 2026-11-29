// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <dwmapi.h>
#include <dxgi1_2.h>
#include <imm.h>
#include <wrl/client.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using Microsoft::WRL::ComPtr;
using std::int64_t;
using std::uint32_t;
using Path = std::filesystem::path;

constexpr auto HostClass = L"KandoAirHostWindow";
constexpr auto MenuClass = L"KandoAirMenuWindow";
constexpr auto BackdropClass = L"KandoAirBenchmarkBackdrop";
constexpr int BackdropRed = 19;
constexpr int BackdropGreen = 88;
constexpr int BackdropBlue = 123;
constexpr COLORREF BackdropColor = RGB(BackdropRed, BackdropGreen, BackdropBlue);
constexpr uint32_t BackdropPixel = (BackdropRed << 16) | (BackdropGreen << 8) | BackdropBlue;
constexpr int CaptureRadius = 240;
constexpr int SampleStride = 3;
constexpr int PixelThreshold = 20;
constexpr int MinChangedPixels = 20;
constexpr int FullSurfacePixels = 24000;

int64_t Qpc() {
  LARGE_INTEGER value{};
  QueryPerformanceCounter(&value);
  return value.QuadPart;
}

int64_t Frequency() {
  LARGE_INTEGER value{};
  QueryPerformanceFrequency(&value);
  return value.QuadPart;
}

void Check(HRESULT result, const char* operation) {
  if (FAILED(result)) {
    char message[128]{};
    sprintf_s(message, "%s failed (0x%08lX)", operation, static_cast<unsigned long>(result));
    throw std::runtime_error(message);
  }
}

void Pump() {
  MSG message{};
  while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
}

DWORD Owner(HWND window) {
  DWORD pid = 0;
  GetWindowThreadProcessId(window, &pid);
  return pid;
}

HWND OwnedWindow(PCWSTR name, DWORD pid) {
  HWND window = FindWindowW(name, nullptr);
  return window && Owner(window) == pid ? window : nullptr;
}

HWND ForegroundRoot() {
  HWND active = GetForegroundWindow();
  return active ? GetAncestor(active, GA_ROOT) : nullptr;
}

void Activate(HWND window) {
  SetForegroundWindow(window);
  // A console-initiated benchmark can be on the interactive desktop without owning its
  // foreground queue. Attach only to activate this verified window and detach before input.
  const DWORD foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
  const DWORD ourThread = GetCurrentThreadId();
  if (ForegroundRoot() != window && foregroundThread && foregroundThread != ourThread &&
      AttachThreadInput(ourThread, foregroundThread, TRUE)) {
    BringWindowToTop(window);
    SetForegroundWindow(window);
    AttachThreadInput(ourThread, foregroundThread, FALSE);
  }
}

class Fixture {
 public:
  explicit Fixture(int monitorIndex) {
    std::vector<RECT> workAreas;
    EnumDisplayMonitors(nullptr, nullptr, CollectMonitor, reinterpret_cast<LPARAM>(&workAreas));
    if (monitorIndex < 0 || static_cast<size_t>(monitorIndex) >= workAreas.size()) {
      throw std::runtime_error("The requested display index is unavailable.");
    }
    const RECT area = workAreas[monitorIndex];
    center_ = {(area.left + area.right) / 2, (area.top + area.bottom) / 2};
    if (area.right - area.left < 2 * CaptureRadius || area.bottom - area.top < 2 * CaptureRadius) {
      throw std::runtime_error("Display work area is smaller than the capture region.");
    }

    GetCursorPos(&oldCursor_);
    const HBRUSH brush = CreateSolidBrush(BackdropColor);
    if (!brush) throw std::runtime_error("Could not allocate the benchmark backdrop brush.");
    WNDCLASSW wc{};
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hbrBackground = brush;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = BackdropClass;
    if (!RegisterClassW(&wc)) {
      DeleteObject(brush);
      throw std::runtime_error("Could not register the benchmark window.");
    }
    window_ = CreateWindowExW(WS_EX_APPWINDOW, BackdropClass, L"KandoAir Menu Benchmark",
                              WS_POPUP, area.left, area.top, area.right - area.left,
                              area.bottom - area.top, nullptr, nullptr, wc.hInstance, nullptr);
    if (!window_) throw std::runtime_error("Could not create the benchmark window.");
    ShowWindow(window_, SW_SHOW);
    Activate(window_);
    Pump();
    if (ForegroundRoot() != window_) {
      throw std::runtime_error("The benchmark window did not take foreground. No keys were sent.");
    }
    if (!SetCursorPos(center_.x, center_.y)) throw std::runtime_error("Could not position the cursor.");
  }

  ~Fixture() {
    POINT current{};
    if (GetCursorPos(&current) && current.x == center_.x && current.y == center_.y) {
      SetCursorPos(oldCursor_.x, oldCursor_.y);
    }
    DestroyWindow(window_);
    UnregisterClassW(BackdropClass, GetModuleHandleW(nullptr));
  }

  POINT Center() const { return center_; }
  UINT Dpi() const { return GetDpiForWindow(window_); }
  bool HasForeground() const { return ForegroundRoot() == window_; }
  void Redraw() const { RedrawWindow(window_, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW); }

  void Reactivate() const {
    CheckCursor();
    if (!HasForeground()) Activate(window_);
    CheckForeground(0, false);
  }

  void CheckForeground(DWORD menuPid, bool allowMenu, bool allowTransition = false) const {
    CheckCursor();
    const HWND active = ForegroundRoot();
    if (active == window_ && IsWindow(window_) && Owner(active) == GetCurrentProcessId()) return;
    if (allowMenu && active && active == OwnedWindow(MenuClass, menuPid)) return;
    if (allowTransition && !active) return;
    throw std::runtime_error("Unexpected foreground window. No further keys were sent.");
  }

  int64_t OpenMenu(DWORD pid) const {
    const std::array<WORD, 4> keys{VK_CONTROL, VK_MENU, VK_SHIFT, VK_F10};
    std::array<INPUT, 8> input{};
    for (size_t i = 0; i < keys.size(); ++i) {
      input[i].type = INPUT_KEYBOARD;
      input[i].ki.wVk = keys[i];
      input[7 - i] = input[i];
      input[7 - i].ki.dwFlags = KEYEVENTF_KEYUP;
      if (GetAsyncKeyState(keys[i]) & 0x8000) {
        throw std::runtime_error("A benchmark key is already held. No further keys were sent.");
      }
    }
    CheckForeground(0, false);
    if (!OwnedWindow(HostClass, pid)) throw std::runtime_error("The owned host is unavailable. No keys were sent.");
    const auto qpc = Qpc();
    if (SendInput(static_cast<UINT>(input.size()), input.data(), sizeof(INPUT)) != input.size()) {
      throw std::runtime_error("SendInput did not accept the whole hotkey.");
    }
    return qpc;
  }

  bool DismissMenu(DWORD pid) const {
    const HWND menu = OwnedWindow(MenuClass, pid);
    const bool hadFocus = ForegroundRoot() == menu;
    if (menu && IsWindowVisible(menu) && !hadFocus) {
      CheckForeground(0, false);
      Activate(menu);
    }
    if (!menu || !IsWindowVisible(menu) || ForegroundRoot() != menu || (GetAsyncKeyState(VK_ESCAPE) & 0x8000)) {
      throw std::runtime_error("The owned menu was not foreground for dismissal. Escape was not sent.");
    }
    std::array<INPUT, 2> input{};
    input[0].type = INPUT_KEYBOARD;
    input[0].ki.wVk = VK_ESCAPE;
    input[1] = input[0];
    input[1].ki.dwFlags = KEYEVENTF_KEYUP;
    if (SendInput(static_cast<UINT>(input.size()), input.data(), sizeof(INPUT)) != input.size()) {
      throw std::runtime_error("SendInput could not dismiss the menu.");
    }
    return hadFocus;
  }

 private:
  HWND window_{};
  POINT center_{};
  POINT oldCursor_{};

  void CheckCursor() const {
    POINT cursor{};
    if (!GetCursorPos(&cursor) || cursor.x != center_.x || cursor.y != center_.y) {
      throw std::runtime_error("Pointer moved during the benchmark. No further keys were sent.");
    }
  }

  static BOOL CALLBACK CollectMonitor(HMONITOR monitor, HDC, LPRECT, LPARAM context) {
    MONITORINFO info{sizeof(MONITORINFO), {}, {}, 0};
    if (GetMonitorInfoW(monitor, &info)) {
      auto& areas = *reinterpret_cast<std::vector<RECT>*>(context);
      if (info.dwFlags & MONITORINFOF_PRIMARY) areas.insert(areas.begin(), info.rcWork);
      else areas.push_back(info.rcWork);
    }
    return TRUE;
  }
};

struct Frame {
  int64_t qpc;
  UINT accumulated;
  int changedFromBackdrop;
  int changedFromPrevious;
  int differentFromCorner;
  uint32_t cornerRgb;
};

int ColorDistance(uint32_t a, uint32_t b) {
  int distance = 0;
  for (int shift : {0, 8, 16}) {
    distance = std::max(distance, std::abs(static_cast<int>((a >> shift) & 255) -
                                           static_cast<int>((b >> shift) & 255)));
  }
  return distance;
}

class DesktopCapture {
 public:
  explicit DesktopCapture(POINT point) {
    ComPtr<IDXGIFactory1> factory;
    Check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "CreateDXGIFactory1");
    for (UINT adapterIndex = 0; ; ++adapterIndex) {
      ComPtr<IDXGIAdapter1> adapter;
      HRESULT result = factory->EnumAdapters1(adapterIndex, &adapter);
      if (result == DXGI_ERROR_NOT_FOUND) break;
      Check(result, "EnumAdapters1");
      for (UINT outputIndex = 0; ; ++outputIndex) {
        ComPtr<IDXGIOutput> output;
        result = adapter->EnumOutputs(outputIndex, &output);
        if (result == DXGI_ERROR_NOT_FOUND) break;
        Check(result, "EnumOutputs");
        DXGI_OUTPUT_DESC desc{};
        Check(output->GetDesc(&desc), "GetDesc");
        RECT area = desc.DesktopCoordinates;
        if (!desc.AttachedToDesktop || !PtInRect(&area, point)) continue;
        if (desc.Rotation != DXGI_MODE_ROTATION_IDENTITY) {
          throw std::runtime_error("The capture helper requires an unrotated display.");
        }
        const UINT x = static_cast<UINT>(point.x - area.left - CaptureRadius);
        const UINT y = static_cast<UINT>(point.y - area.top - CaptureRadius);
        box_ = {x, y, 0, x + 2 * CaptureRadius, y + 2 * CaptureRadius, 1};
        Initialize(adapter.Get(), output.Get());
        fprintf(stderr, "Capture display %ls, desktop (%ld,%ld)-(%ld,%ld), ROI center (%ld,%ld)\n",
                 desc.DeviceName, area.left, area.top, area.right, area.bottom, point.x, point.y);
        return;
      }
    }
    throw std::runtime_error("No DXGI output owns the benchmark window.");
  }

  std::optional<Frame> Next(UINT timeoutMs) {
    DXGI_OUTDUPL_FRAME_INFO info{};
    ComPtr<IDXGIResource> desktop;
    HRESULT result = source_->AcquireNextFrame(timeoutMs, &info, &desktop);
    if (result == DXGI_ERROR_WAIT_TIMEOUT) return std::nullopt;
    Check(result, "AcquireNextFrame");
    if (info.LastPresentTime.QuadPart == 0) {
      Check(source_->ReleaseFrame(), "ReleaseFrame");
      return std::nullopt;  // A cursor-only update has no desktop image timestamp.
    }

    ComPtr<ID3D11Texture2D> texture;
    Check(desktop.As(&texture), "QueryInterface(ID3D11Texture2D)");
    context_->CopySubresourceRegion(staging_.Get(), 0, 0, 0, 0, texture.Get(), 0, &box_);
    D3D11_MAPPED_SUBRESOURCE pixels{};
    Check(context_->Map(staging_.Get(), 0, D3D11_MAP_READ, 0, &pixels), "Map(capture region)");
    const auto* base = static_cast<const unsigned char*>(pixels.pData);
    const uint32_t corner = *reinterpret_cast<const uint32_t*>(base) & 0x00FFFFFF;
    Frame frame{info.LastPresentTime.QuadPart, info.AccumulatedFrames, 0, 0, 0, corner};
    size_t offset = 0;
    for (int y = 0; y < CaptureRadius * 2; y += SampleStride) {
      const auto* row = reinterpret_cast<const uint32_t*>(base + y * pixels.RowPitch);
      for (int x = 0; x < CaptureRadius * 2; x += SampleStride) {
        // Exclude the cursor, including a cursor drawn directly into the desktop surface.
        if (std::abs(x - CaptureRadius) <= 35 && std::abs(y - CaptureRadius) <= 35) continue;
        const uint32_t pixel = row[x];
        frame.changedFromBackdrop += ColorDistance(pixel, BackdropPixel) > PixelThreshold;
        frame.changedFromPrevious += ColorDistance(pixel, previous_[offset]) > 4;
        frame.differentFromCorner += ColorDistance(pixel, corner) > 4;
        previous_[offset++] = pixel;
      }
    }
    context_->Unmap(staging_.Get(), 0);
    Check(source_->ReleaseFrame(), "ReleaseFrame");
    return frame;
  }

 private:
  D3D11_BOX box_{};
  ComPtr<ID3D11DeviceContext> context_;
  ComPtr<IDXGIOutputDuplication> source_;
  ComPtr<ID3D11Texture2D> staging_;
  std::array<uint32_t, (CaptureRadius * 2 / SampleStride) * (CaptureRadius * 2 / SampleStride)> previous_{};

  void Initialize(IDXGIAdapter1* adapter, IDXGIOutput* output) {
    ComPtr<IDXGIOutput1> duplicable;
    Check(output->QueryInterface(IID_PPV_ARGS(&duplicable)), "QueryInterface(IDXGIOutput1)");
    ComPtr<ID3D11Device> device;
    Check(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, D3D11_CREATE_DEVICE_SINGLETHREADED,
                            nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &context_), "D3D11CreateDevice");
    Check(duplicable->DuplicateOutput(device.Get(), &source_), "DuplicateOutput");
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = desc.Height = CaptureRadius * 2;
    desc.ArraySize = desc.MipLevels = desc.SampleDesc.Count = 1;
    desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    desc.Usage = D3D11_USAGE_STAGING;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    Check(device->CreateTexture2D(&desc, nullptr, &staging_), "CreateTexture2D");
  }
};

class App {
 public:
  App(const Path& exe, const Path& profile, bool launchMenu) {
    if (FindWindowW(HostClass, nullptr)) throw std::runtime_error("Another KandoAir is already running.");
    std::wstring args = L"\"" + exe.wstring() + L"\" --config-dir \"" + profile.wstring() + L"\"";
    if (launchMenu) args += L" --menu \"KandoAir benchmark menu\"";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    start_ = Qpc();
    if (!CreateProcessW(exe.c_str(), args.data(), nullptr, nullptr, FALSE, 0, nullptr,
                        exe.parent_path().c_str(), &startup, &process_)) {
      throw std::runtime_error("Could not start the selected KandoAir executable.");
    }
    CloseHandle(process_.hThread);
    AllowSetForegroundWindow(process_.dwProcessId);
  }

  ~App() {
    if (WaitForSingleObject(process_.hProcess, 0) == WAIT_TIMEOUT) {
      if (HWND host = OwnedWindow(HostClass, Pid())) PostMessageW(host, WM_CLOSE, 0, 0);
      if (WaitForSingleObject(process_.hProcess, 8000) == WAIT_TIMEOUT) {
        fputs("Benchmark host did not exit gracefully. Stopping the owned test process.\n", stderr);
        TerminateProcess(process_.hProcess, 1);
        WaitForSingleObject(process_.hProcess, 2000);
      }
    }
    CloseHandle(process_.hProcess);
  }

  DWORD Pid() const { return process_.dwProcessId; }
  int64_t Start() const { return start_; }

  void CheckRunning() const {
    if (WaitForSingleObject(process_.hProcess, 0) != WAIT_TIMEOUT) {
      throw std::runtime_error("The benchmark KandoAir process exited early.");
    }
  }

 private:
  PROCESS_INFORMATION process_{};
  int64_t start_{};
};

class Benchmark {
 public:
  Benchmark(const Path& output, int monitorIndex)
      : fixture_(monitorIndex), capture_(fixture_.Center()), samples_(output / "samples.csv"),
        frames_(output / "frames.csv") {
    if (!samples_ || !frames_) throw std::runtime_error("Could not open benchmark CSV files.");
    std::ofstream display(output / "display.csv");
    display << "dpi,qpc_frequency,roi_width,roi_height,channel_threshold,min_changed_points,sample_stride\n";
    display << fixture_.Dpi() << ',' << frequency_ << ',' << 2 * CaptureRadius << ',' << 2 * CaptureRadius << ','
            << PixelThreshold << ',' << MinChangedPixels << ',' << SampleStride << '\n';
    samples_ << "phase,iteration,pid,trigger_qpc,onset_qpc,onset_ms,initial_surface_ms,blank_surface_seen,"
                "foreground_at_onset,dismissed_without_assist,restored_without_assist,capture_frames,coalesced_frames\n";
    frames_ << "phase,iteration,pid,qpc,from_trigger_ms,changed_pixels,updated_pixels,accumulated_frames,"
               "corner_rgb,different_from_corner,menu_visible,menu_foreground\n";
    ConfirmBackdrop();
  }

  void ConfirmBackdrop() {
    fixture_.Reactivate();
    fixture_.Redraw();
    DwmFlush();
    for (const auto deadline = Qpc() + 2 * frequency_; Qpc() < deadline;) {
      Pump();
      fixture_.CheckForeground(0, false);
      const auto frame = capture_.Next(40);
      if (frame && frame->changedFromBackdrop < MinChangedPixels) return;
    }
    throw std::runtime_error("The desktop capture did not see an unobstructed benchmark backdrop.");
  }

  void Run(const App& app, const char* phase, int iteration, int delayMs, bool start) {
    WaitWithForeground(app.Pid(), delayMs);
    app.CheckRunning();
    if (!start) capture_.Next(0);  // Flush any display updates accumulated before the trigger.
    const auto trigger = start ? app.Start() : fixture_.OpenMenu(app.Pid());
    const auto deadline = trigger + frequency_ * (start ? 20 : 3);
    int64_t onset = 0;
    int64_t initialSurface = 0;
    bool foregroundAtOnset = false;
    bool blankSurface = false;
    int frameCount = 0;
    UINT coalesced = 0;
    while (Qpc() < deadline && (!onset || Qpc() < onset + frequency_ / 5)) {
      Pump();
      app.CheckRunning();
      fixture_.CheckForeground(app.Pid(), true, true);
      const auto frame = capture_.Next(25);
      if (!frame || frame->qpc < trigger) continue;
      const HWND menu = OwnedWindow(MenuClass, app.Pid());
      const bool menuVisible = menu && IsWindowVisible(menu);
      const bool menuForeground = menu && ForegroundRoot() == menu;
      ++frameCount;
      if (frame->accumulated > 1) coalesced += frame->accumulated - 1;
      frames_ << phase << ',' << iteration << ',' << app.Pid() << ',' << frame->qpc << ','
              << std::fixed << std::setprecision(3) << Milliseconds(frame->qpc - trigger) << ','
              << frame->changedFromBackdrop << ',' << frame->changedFromPrevious << ',' << frame->accumulated << ','
              << std::hex << std::setw(6) << std::setfill('0') << frame->cornerRgb << std::dec << ','
              << frame->differentFromCorner << ',' << menuVisible << ',' << menuForeground << '\n';
      if (onset || !menuVisible || frame->changedFromBackdrop < MinChangedPixels) continue;
      if (!initialSurface) initialSurface = frame->qpc;
      // The normal fixture menu retains backdrop within the ROI. An opaque full-surface
      // flash is a window transition, regardless of when the renderer acknowledges show.
      if (frame->changedFromBackdrop >= FullSurfacePixels) {
        blankSurface = true;
        continue;
      }
      onset = frame->qpc;
      foregroundAtOnset = menuForeground;
    }
    frames_.flush();
    if (!onset) throw std::runtime_error(std::string("Timed out waiting for menu pixels in phase ") + phase + '.');
    std::optional<bool> dismissedWithoutAssist;
    std::optional<bool> restoredWithoutAssist;
    if (!start) {
      dismissedWithoutAssist = fixture_.DismissMenu(app.Pid());
      restoredWithoutAssist = WaitForDismissal(app.Pid());
    }
    samples_ << phase << ',' << iteration << ',' << app.Pid() << ',' << trigger << ',' << onset << ','
             << std::fixed << std::setprecision(3) << Milliseconds(onset - trigger) << ','
             << Milliseconds(initialSurface - trigger) << ',' << blankSurface << ',' << foregroundAtOnset << ',';
    if (dismissedWithoutAssist.has_value()) samples_ << *dismissedWithoutAssist;
    samples_ << ',';
    if (restoredWithoutAssist.has_value()) samples_ << *restoredWithoutAssist;
    samples_ << ',' << frameCount << ',' << coalesced << '\n';
    samples_.flush();
  }

 private:
  int64_t frequency_ = Frequency();
  Fixture fixture_;
  DesktopCapture capture_;
  std::ofstream samples_;
  std::ofstream frames_;

  double Milliseconds(int64_t elapsed) const {
    return 1000.0 * static_cast<double>(elapsed) / static_cast<double>(frequency_);
  }

  void WaitWithForeground(DWORD pid, int delayMs) const {
    if (delayMs == 0) return;
    const auto deadline = Qpc() + frequency_ * delayMs / 1000;
    while (Qpc() < deadline) {
      Pump();
      fixture_.CheckForeground(pid, false);
      const auto remaining = static_cast<DWORD>(std::clamp(Milliseconds(deadline - Qpc()), 0.0, 100.0));
      if (remaining > 0) {
        MsgWaitForMultipleObjectsEx(0, nullptr, remaining, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
      }
    }
  }

  bool WaitForDismissal(DWORD pid) {
    const auto deadline = Qpc() + 3 * frequency_;
    do {
      Pump();
      const HWND menu = OwnedWindow(MenuClass, pid);
      if (menu && !IsWindowVisible(menu)) {
        for (const auto focusDeadline = Qpc() + frequency_ / 10;
             !fixture_.HasForeground() && Qpc() < focusDeadline;) {
          MsgWaitForMultipleObjectsEx(0, nullptr, 10, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
          Pump();
        }
        const bool restored = fixture_.HasForeground();
        ConfirmBackdrop();
        return restored;
      }
      // Dismissal can transiently activate a different system window. No input is sent
      // while the menu is hiding, and the next trigger requires the verified backdrop.
      capture_.Next(15);
    } while (Qpc() < deadline);
    throw std::runtime_error("The owned menu failed to hide, restore the backdrop, and return foreground.");
  }
};
}  // namespace

int wmain(int argc, wchar_t** argv) {
  try {
    if (argc != 8 && argc != 9) throw std::runtime_error("Use benchmark-menu.ps1 to invoke the capture helper.");
    if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {
      throw std::runtime_error("Could not enable per-monitor physical pixel coordinates.");
    }
    ImmDisableIME(static_cast<DWORD>(-1));
    const Path exe = argv[1];
    const Path output = argv[2];
    const int warm = std::stoi(argv[3]);
    const int suspended = std::stoi(argv[4]);
    const int cold = std::stoi(argv[5]);
    const int rapid = std::stoi(argv[6]);
    const int waitMs = std::stoi(argv[7]);
    const int monitorIndex = argc == 9 ? std::stoi(argv[8]) : 0;
    Benchmark benchmark(output, monitorIndex);
    for (int iteration = 1; iteration <= cold; ++iteration) {
      {
        const App app(exe, output / (L"profile-" + std::to_wstring(iteration)), true);
        benchmark.Run(app, "fresh-profile", iteration, 0, true);
      }
      benchmark.ConfirmBackdrop();
    }
    if (warm || rapid || suspended) {
      const App app(exe, output / "profile-hotkeys", false);
      benchmark.Run(app, "priming", 1, 1000, false);
      for (int i = 1; i <= warm; ++i) benchmark.Run(app, "warm", i, 160, false);
      for (int i = 1; i <= rapid; ++i) benchmark.Run(app, "rapid", i, 0, false);
      for (int i = 1; i <= suspended; ++i) benchmark.Run(app, "suspended", i, waitMs, false);
    }
    return 0;
  } catch (const std::exception& exception) {
    fprintf(stderr, "%s\n", exception.what());
    return 1;
  }
}
