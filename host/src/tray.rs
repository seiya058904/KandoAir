// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

//! The notification-area icon, its context menu and balloon notifications. On Windows
//! 10 and 11, balloons are shown as toast notifications.

use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::log;

/// The callback message of the tray icon.
pub const WM_TRAY: u32 = WM_APP + 1;
const ICON_ID: u32 = 1;

pub enum MenuEntry {
    Item {
        id: u32,
        label: String,
        checked: bool,
    },
    Separator,
}

pub struct Tray {
    hwnd: HWND,
    icon: Option<HICON>,
    /// Whether the icon is currently added to the notification area.
    added: bool,
    /// True if the icon was only added to show a notification (tray icon disabled).
    temporary: bool,
    flavor: String,
    tooltip: String,
}

fn png_for_flavor(flavor: &str) -> &'static [u8] {
    match flavor {
        "light" => include_bytes!("../../assets/icons/trayLight.png"),
        "dark" => include_bytes!("../../assets/icons/trayDark.png"),
        "black" => include_bytes!("../../assets/icons/trayBlack.png"),
        "white" => include_bytes!("../../assets/icons/trayWhite.png"),
        _ => include_bytes!("../../assets/icons/trayColor.png"),
    }
}

/// Creates an icon from PNG data. The shell scales it to the notification area size.
fn icon_from_png(png: &[u8]) -> Option<HICON> {
    unsafe { CreateIconFromResourceEx(png, true, 0x0003_0000, 0, 0, LR_DEFAULTCOLOR).ok() }
}

fn copy_wide(target: &mut [u16], text: &str) {
    if target.is_empty() {
        return;
    }
    let max_units = target.len() - 1;
    let mut wide: Vec<u16> = text.encode_utf16().take(max_units).collect();
    // Avoid leaving an unpaired UTF-16 high surrogate at the truncation boundary.
    if wide
        .last()
        .is_some_and(|&unit| (0xD800..=0xDBFF).contains(&unit))
    {
        wide.pop();
    }
    target[..wide.len()].copy_from_slice(&wide);
    target[wide.len()] = 0;
}

impl Tray {
    pub fn new(hwnd: HWND, tooltip: &str) -> Tray {
        Tray {
            hwnd,
            icon: None,
            added: false,
            temporary: false,
            flavor: String::new(),
            tooltip: tooltip.to_string(),
        }
    }

    fn data(&self) -> NOTIFYICONDATAW {
        let mut data = NOTIFYICONDATAW {
            cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: self.hwnd,
            uID: ICON_ID,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP,
            uCallbackMessage: WM_TRAY,
            hIcon: self.icon.unwrap_or_default(),
            ..Default::default()
        };
        copy_wide(&mut data.szTip, &self.tooltip);
        data
    }

    fn add(&mut self) {
        if self.added {
            return;
        }
        let mut data = self.data();
        unsafe {
            if Shell_NotifyIconW(NIM_ADD, &data).as_bool() {
                data.Anonymous.uVersion = NOTIFYICON_VERSION_4;
                let _ = Shell_NotifyIconW(NIM_SETVERSION, &data);
                self.added = true;
            } else {
                log!("Shell_NotifyIconW(NIM_ADD) failed");
            }
        }
    }

    /// Shows the icon in the given flavor, or removes it for the flavor "none".
    pub fn set_flavor(&mut self, flavor: &str) {
        if flavor == self.flavor && (self.added || flavor == "none") {
            return;
        }
        self.flavor = flavor.to_string();
        if flavor == "none" {
            self.remove();
            return;
        }
        if let Some(old) = self.icon.take() {
            unsafe {
                let _ = DestroyIcon(old);
            }
        }
        self.icon = icon_from_png(png_for_flavor(flavor));
        self.temporary = false;
        if self.added {
            let data = self.data();
            unsafe {
                let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
            }
        } else {
            self.add();
        }
    }

    /// Re-adds the icon after Explorer restarted (or recovers from an early-boot failure).
    pub fn readd(&mut self) {
        let should_show = self.added || (!self.flavor.is_empty() && self.flavor != "none");
        self.added = false;
        if should_show {
            self.add();
        }
    }

    /// Shows a notification. If the tray icon is disabled, a temporary icon is added; the
    /// caller should call [`Tray::remove_temporary`] after a while.
    pub fn notify(&mut self, title: &str, message: &str, error: bool) -> bool {
        if !self.added {
            if self.icon.is_none() {
                self.icon = icon_from_png(png_for_flavor("color"));
            }
            self.add();
            self.temporary = self.added;
        }
        let mut data = self.data();
        data.uFlags = NIF_INFO;
        copy_wide(&mut data.szInfoTitle, title);
        copy_wide(&mut data.szInfo, message);
        data.dwInfoFlags = if error { NIIF_ERROR } else { NIIF_INFO };
        unsafe {
            if !Shell_NotifyIconW(NIM_MODIFY, &data).as_bool() {
                log!("notification failed: {title}: {message}");
            }
        }
        log!("notification: {title}: {message}");
        self.temporary
    }

    pub fn remove_temporary(&mut self) {
        if self.temporary {
            self.remove();
            self.temporary = false;
        }
    }

    pub fn remove(&mut self) {
        if self.added {
            let data = self.data();
            unsafe {
                let _ = Shell_NotifyIconW(NIM_DELETE, &data);
            }
            self.added = false;
        }
    }
}

/// Shows the context menu of the tray icon owned by `hwnd` at the pointer and returns the
/// chosen command (0 = none). It is not a method of [`Tray`] because the menu runs a modal
/// message loop, during which the tray must not be borrowed.
pub fn show_menu(hwnd: HWND, entries: &[MenuEntry]) -> u32 {
    unsafe {
        let Ok(menu) = CreatePopupMenu() else {
            return 0;
        };
        for entry in entries {
            match entry {
                MenuEntry::Item { id, label, checked } => {
                    let label = windows::core::HSTRING::from(label.as_str());
                    let mut flags = MF_STRING;
                    if *checked {
                        flags |= MF_CHECKED;
                    }
                    let _ = AppendMenuW(menu, flags, *id as usize, &label);
                }
                MenuEntry::Separator => {
                    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
                }
            }
        }
        let mut point = POINT::default();
        let _ = GetCursorPos(&mut point);
        // Required so that the menu closes when the user clicks elsewhere.
        let _ = SetForegroundWindow(hwnd);
        let command = TrackPopupMenuEx(
            menu,
            (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY).0,
            point.x,
            point.y,
            hwnd,
            None,
        );
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);
        command.0 as u32
    }
}

impl Drop for Tray {
    fn drop(&mut self) {
        self.remove();
        if let Some(icon) = self.icon.take() {
            unsafe {
                let _ = DestroyIcon(icon);
            }
        }
    }
}

/// Decodes the event of a tray callback message (NOTIFYICON_VERSION_4).
pub fn event_of(lparam: LPARAM) -> u32 {
    (lparam.0 as u32) & 0xFFFF
}

#[cfg(test)]
mod tests {
    use super::copy_wide;

    #[test]
    fn copy_wide_preserves_valid_utf16_at_truncation_boundary() {
        // '😀' takes two UTF-16 code units (surrogate pair).
        let mut buf = [0u16; 3]; // holds at most 2 units + NUL
        copy_wide(&mut buf, "a😀");
        assert_eq!(buf, ['a' as u16, 0, 0]);

        let mut exact = [0u16; 4]; // holds 3 units + NUL
        copy_wide(&mut exact, "a😀");
        assert_eq!(String::from_utf16(&exact[..3]).unwrap(), "a😀");
        assert_eq!(exact[3], 0);

        let mut empty = [];
        copy_wide(&mut empty, "hello");
    }
}
