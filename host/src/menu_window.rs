// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

//! The menu window: a transparent, top-most popup which covers the work area of the
//! monitor under the pointer. It hosts the menu web view, which stays loaded while the
//! window is hidden so that menus can be shown instantly. While hidden for a while, the
//! WebView2 can suspend the hidden renderer and reduce its resource use.

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::Once;

use webview2_com::TrySuspendCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{Interface, w};

use crate::log;
use crate::webview;

/// Geometry of the monitor on which a menu is opened.
#[derive(Clone, Copy, Debug)]
pub struct Placement {
    /// The work area in physical pixels.
    pub work_area: RECT,
    /// The pointer position in physical pixels.
    pub pointer: POINT,
    /// The DPI scale factor of the monitor (1.0 = 96 DPI).
    pub scale: f64,
}

impl Placement {
    pub fn pointer() -> POINT {
        let mut pointer = POINT::default();
        unsafe {
            let _ = GetCursorPos(&mut pointer);
        }
        pointer
    }

    /// Computes the placement for the monitor under the mouse pointer.
    pub fn at(pointer: POINT) -> Placement {
        unsafe {
            let monitor = MonitorFromPoint(pointer, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            let _ = GetMonitorInfoW(monitor, &mut info);
            let (mut dpi_x, mut dpi_y) = (96u32, 96u32);
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
            Placement {
                work_area: info.rcWork,
                pointer,
                scale: dpi_x as f64 / 96.0,
            }
        }
    }

    /// The size of the work area in CSS pixels for the given zoom factor.
    pub fn css_size(&self, zoom: f64) -> (f64, f64) {
        let factor = self.scale * zoom;
        (
            (self.work_area.right - self.work_area.left) as f64 / factor,
            (self.work_area.bottom - self.work_area.top) as f64 / factor,
        )
    }

    /// The pointer position relative to the work area in CSS pixels.
    pub fn css_pointer(&self, zoom: f64) -> (f64, f64) {
        let factor = self.scale * zoom;
        (
            (self.pointer.x - self.work_area.left) as f64 / factor,
            (self.pointer.y - self.work_area.top) as f64 / factor,
        )
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Suspension {
    #[default]
    Awake,
    Pending { wake_requested: bool },
    Suspended,
}

impl Suspension {
    fn request_wake(&mut self) -> bool {
        match *self {
            Self::Awake | Self::Pending { wake_requested: true } => false,
            Self::Pending { wake_requested: false } => {
                *self = Self::Pending { wake_requested: true };
                true
            }
            Self::Suspended => {
                *self = Self::Awake;
                true
            }
        }
    }

    fn complete(&mut self, suspended: bool) -> bool {
        let wake_requested = matches!(*self, Self::Pending { wake_requested: true });
        *self = if suspended && !wake_requested {
            Self::Suspended
        } else {
            Self::Awake
        };
        suspended && wake_requested
    }
}

pub struct MenuWindow {
    pub id: u64,
    pub hwnd: HWND,
    pub controller: RefCell<Option<ICoreWebView2Controller>>,
    pub webview: RefCell<Option<ICoreWebView2>>,
    /// True while a menu is shown (also during the fade-out animation).
    pub visible: Cell<bool>,
    /// Tracks `ICoreWebView2Controller::IsVisible`. Kept `true` across brief hidden
    /// intervals so warm opens reuse the live compositor surface, then cleared right
    /// before idle suspension.
    webview_visible: Cell<bool>,
    /// The window which was in the foreground when the menu was opened.
    pub previous_foreground: Cell<HWND>,
    suspension: Cell<Suspension>,
    /// Last applied work area and DPI scale bits so repeated opens on the same monitor avoid
    /// redundant resizes while still adapting to DPI changes.
    last_geometry: Cell<Option<(RECT, u64)>>,
}

static REGISTER_MENU_CLASS: Once = Once::new();

const CLASS_NAME: windows::core::PCWSTR = w!("KandoAirMenuWindow");

fn extended_style(keep_input_focus: bool) -> WINDOW_EX_STYLE {
    let mut style = WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOREDIRECTIONBITMAP;
    if keep_input_focus {
        style |= WS_EX_NOACTIVATE;
    }
    style
}

impl MenuWindow {
    /// Creates the (hidden) menu window. It starts at 1x1 so Chromium does not allocate a
    /// full-screen compositor surface until a menu is actually opened for the first time.
    pub fn create(wndproc: WNDPROC, keep_input_focus: bool, id: u64) -> windows::core::Result<MenuWindow> {
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let cursor = LoadCursorW(None, IDC_ARROW)?;
            REGISTER_MENU_CLASS.call_once(|| {
                let class = WNDCLASSEXW {
                    cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                    lpfnWndProc: wndproc,
                    hInstance: instance.into(),
                    hCursor: cursor,
                    lpszClassName: CLASS_NAME,
                    ..Default::default()
                };
                RegisterClassExW(&class);
            });

            let hwnd = CreateWindowExW(
                extended_style(keep_input_focus),
                CLASS_NAME,
                w!("KandoAir Menu"),
                WS_POPUP,
                0,
                0,
                1,
                1,
                None,
                None,
                Some(instance.into()),
                None,
            )?;

            Ok(MenuWindow {
                id,
                hwnd,
                controller: RefCell::new(None),
                webview: RefCell::new(None),
                visible: Cell::new(false),
                webview_visible: Cell::new(false),
                previous_foreground: Cell::new(HWND::default()),
                suspension: Cell::new(Suspension::Awake),
                last_geometry: Cell::new(None),
            })
        }
    }

    fn controller(&self) -> Option<ICoreWebView2Controller> {
        self.controller.borrow().clone()
    }

    fn webview3(&self) -> Option<ICoreWebView2_3> {
        let webview = self.webview.borrow().clone()?;
        webview.cast().ok()
    }

    /// Resizes the web view to the window.
    pub fn fit(&self) {
        if let Some(controller) = self.controller() {
            webview::fit_to_window(&controller, self.hwnd);
        }
    }

    fn geometry_matches(last: Option<(RECT, u64)>, work_area: RECT, scale: f64) -> bool {
        let scale_bits = scale.to_bits();
        last.is_some_and(|(prev, prev_scale)| {
            prev.left == work_area.left
                && prev.top == work_area.top
                && prev.right == work_area.right
                && prev.bottom == work_area.bottom
                && prev_scale == scale_bits
        })
    }

    /// Ensures the hidden or visible window covers `placement`'s work area and DPI before
    /// the renderer lays out the menu.
    pub fn prepare_bounds(&self, placement: &Placement) {
        let wa = placement.work_area;
        let last = self.last_geometry.get();
        if Self::geometry_matches(last, wa, placement.scale) {
            return;
        }
        let same_rect = last.is_some_and(|(prev, _)| {
            prev.left == wa.left
                && prev.top == wa.top
                && prev.right == wa.right
                && prev.bottom == wa.bottom
        });
        let positioned = unsafe {
            SetWindowPos(
                self.hwnd,
                Some(HWND_TOPMOST),
                wa.left,
                wa.top,
                wa.right - wa.left,
                wa.bottom - wa.top,
                SWP_NOACTIVATE,
            )
        };
        if positioned.is_ok() {
            self.last_geometry.set(Some((wa, placement.scale.to_bits())));
            // If only the monitor DPI scale changed while the physical work area stayed
            // identical (e.g. auto-hidden taskbar), SetWindowPos will not emit WM_SIZE/WM_MOVE.
            if same_rect {
                self.fit();
                self.parent_moved();
            }
        }
    }

    pub fn parent_moved(&self) {
        if let Some(controller) = self.controller() {
            unsafe {
                let _ = controller.NotifyParentWindowPositionChanged();
            }
        }
    }

    /// Updates `ICoreWebView2Controller::IsVisible` only when the state actually changes.
    pub fn set_webview_visible(&self, visible: bool) {
        if self.webview_visible.get() == visible {
            return;
        }
        if let Some(controller) = self.controller() {
            unsafe {
                let _ = controller.SetIsVisible(visible);
            }
            self.webview_visible.set(visible);
        }
    }

    /// Wakes a suspended renderer and ensures its WebView2 controller is visible so the
    /// compositor surface warms up in parallel with host-side preparation.
    pub fn wake(&self) -> bool {
        let resumed = self.resume();
        let became_visible = !self.webview_visible.get();
        self.set_webview_visible(true);
        resumed || became_visible
    }

    /// Moves the window over the work area, makes the web view visible and activates the
    /// window. The show-menu message should be posted to the page right before.
    pub fn show(&self, keep_input_focus: bool) {
        self.visible.set(true);
        self.set_webview_visible(true);
        let controller = self.controller();
        unsafe {
            let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW;
            if keep_input_focus {
                flags |= SWP_NOACTIVATE;
            }
            let _ = SetWindowPos(self.hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags);
            if !keep_input_focus {
                let _ = SetForegroundWindow(self.hwnd);
                let _ = SetFocus(Some(self.hwnd));
                if let Some(controller) = &controller {
                    let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
            }
        }
    }

    /// Hides the window and optionally returns the input focus to the window which was in
    /// the foreground when the menu was opened. The WebView2 controller stays visible for a
    /// brief warm window (`TIMER_MENU_RELEASE_SURFACE`) so immediate re-opens reuse its live
    /// compositor surface, then clears `IsVisible` ahead of `TrySuspend` so Chromium can
    /// reclaim compositor tiles and VRAM before freezing.
    pub fn hide(&self, restore_focus: bool) {
        self.visible.set(false);
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_HIDE);
            let previous = self.previous_foreground.get();
            if restore_focus && !previous.is_invalid() && IsWindow(Some(previous)).as_bool() {
                let _ = SetForegroundWindow(previous);
            }
        }
    }

    /// Clears `IsVisible` on a hidden menu window ahead of idle suspension so WebView2's
    /// compositor evicts offscreen tiles and VRAM before `TrySuspend` freezes the renderer.
    pub fn release_hidden_surface(&self) {
        if !self.visible.get() {
            self.set_webview_visible(false);
        }
    }

    pub fn set_zoom(&self, zoom: f64) {
        if let Some(controller) = self.controller() {
            unsafe {
                let _ = controller.SetZoomFactor(zoom);
            }
        }
    }

    pub fn set_keep_input_focus(&self, keep: bool) {
        unsafe {
            SetWindowLongPtrW(self.hwnd, GWL_EXSTYLE, extended_style(keep).0 as isize);
            let _ = SetWindowPos(
                self.hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    /// Requests suspension and waits for WebView2 to confirm that it accepted it.
    pub fn suspend(self: &Rc<Self>) {
        if self.visible.get() || self.suspension.get() != Suspension::Awake {
            return;
        }
        let Some(webview) = self.webview3() else { return };
        // WebView2 requires IsVisible == false before TrySuspend will accept suspension.
        self.set_webview_visible(false);
        let menu = Rc::downgrade(self);
        let handler = TrySuspendCompletedHandler::create(Box::new(move |result, suspended| {
            let suspended = result.is_ok() && suspended;
            let Some(menu) = menu.upgrade() else { return Ok(()) };
            let mut state = menu.suspension.get();
            let resume_again = state.complete(suspended);
            menu.suspension.set(state);
            log!("menu web view suspended: {suspended} ({result:?})");
            // A wake during TrySuspend may reach WebView2 before suspension takes effect.
            if resume_again && let Some(webview) = menu.webview3() {
                Self::resume_webview(&webview);
                if menu.visible.get() {
                    menu.set_webview_visible(true);
                }
            }
            Ok(())
        }));
        self.suspension.set(Suspension::Pending { wake_requested: false });
        if let Err(e) = unsafe { webview.TrySuspend(&handler) } {
            self.suspension.set(Suspension::Awake);
            log!("menu web view suspension failed: {e}");
        }
    }

    fn resume_webview(webview: &ICoreWebView2_3) {
        if let Err(e) = unsafe { webview.Resume() } {
            log!("menu web view resume failed: {e}");
        }
    }

    /// Resumes a suspended or suspending web view. Returns true if it requested a wake.
    pub fn resume(&self) -> bool {
        let mut state = self.suspension.get();
        if !state.request_wake() {
            return false;
        }
        self.suspension.set(state);
        if let Some(webview) = self.webview3() {
            Self::resume_webview(&webview);
        }
        true
    }

    /// Closes the web view and destroys the window.
    pub fn destroy(&self) {
        crate::icons::cancel_for_window(self.id);
        self.webview.borrow_mut().take();
        let controller = self.controller.borrow_mut().take();
        self.webview_visible.set(false);
        if let Some(controller) = controller {
            unsafe {
                let _ = controller.Close();
            }
        }
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wake_during_suspend_is_reissued_if_webview_accepts_suspend() {
        let mut state = Suspension::Pending { wake_requested: false };
        assert!(state.request_wake());
        assert!(!state.request_wake());
        assert!(state.complete(true));
        assert_eq!(state, Suspension::Awake);
    }

    #[test]
    fn denied_suspend_leaves_webview_awake() {
        let mut state = Suspension::Pending { wake_requested: false };
        assert!(!state.complete(false));
        assert_eq!(state, Suspension::Awake);
        assert!(!state.request_wake());
    }

    #[test]
    fn uhd_175_dpi_placement_converts_work_area_and_pointer_to_css_pixels() {
        // 3840x2160 monitor at 175% DPI (168 DPI) with 84px Windows 11 taskbar.
        let placement = Placement {
            work_area: RECT { left: 0, top: 0, right: 3840, bottom: 2076 },
            pointer: POINT { x: 1920, y: 1038 },
            scale: 168.0 / 96.0,
        };

        let (w1, h1) = placement.css_size(1.0);
        assert!((w1 - (3840.0 / 1.75)).abs() < 1e-6);
        assert!((h1 - (2076.0 / 1.75)).abs() < 1e-6);

        let (px1, py1) = placement.css_pointer(1.0);
        assert!((px1 - (1920.0 / 1.75)).abs() < 1e-6);
        assert!((py1 - (1038.0 / 1.75)).abs() < 1e-6);

        let (w_zoom, h_zoom) = placement.css_size(1.25);
        assert!((w_zoom - (3840.0 / 2.1875)).abs() < 1e-6);
        assert!((h_zoom - (2076.0 / 2.1875)).abs() < 1e-6);

        let (px_zoom, py_zoom) = placement.css_pointer(1.25);
        assert!((px_zoom - (1920.0 / 2.1875)).abs() < 1e-6);
        assert!((py_zoom - (1038.0 / 2.1875)).abs() < 1e-6);
    }

    #[test]
    fn secondary_high_dpi_monitor_with_negative_origin_offsets_css_pointer() {
        let placement = Placement {
            work_area: RECT { left: -3840, top: 0, right: 0, bottom: 2076 },
            pointer: POINT { x: -1920, y: 1038 },
            scale: 1.75,
        };
        let (w, h) = placement.css_size(1.0);
        let (px, py) = placement.css_pointer(1.0);
        assert!((w - (3840.0 / 1.75)).abs() < 1e-6);
        assert!((h - (2076.0 / 1.75)).abs() < 1e-6);
        assert!((px - (1920.0 / 1.75)).abs() < 1e-6);
        assert!((py - (1038.0 / 1.75)).abs() < 1e-6);
    }

    #[test]
    fn geometry_cache_invalidates_on_dpi_or_work_area_change() {
        let uhd = RECT { left: 0, top: 0, right: 3840, bottom: 2076 };
        let cached = Some((uhd, 1.75f64.to_bits()));
        assert!(MenuWindow::geometry_matches(cached, uhd, 1.75));
        assert!(!MenuWindow::geometry_matches(cached, uhd, 1.5));
        assert!(!MenuWindow::geometry_matches(
            cached,
            RECT { left: 0, top: 0, right: 3840, bottom: 2160 },
            1.75
        ));
        assert!(!MenuWindow::geometry_matches(None, uhd, 1.75));
    }
}
