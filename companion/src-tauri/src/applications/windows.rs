use super::{Application, Applications};
use crate::{model::Keyboard, output::OutputError};
use std::{
    collections::HashSet,
    path::Path,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, LPARAM, WPARAM},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    },
    UI::{
        Input::KeyboardAndMouse::{
            GetKeyboardLayout, MapVirtualKeyExW, HKL, MAPVK_VK_TO_VSC_EX, VK_BACK, VK_CONTROL,
            VK_DOWN, VK_END, VK_ESCAPE, VK_F5, VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT,
            VK_PRIOR, VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
        },
        WindowsAndMessaging::{
            EnumWindows, GetAncestor, GetForegroundWindow, GetGUIThreadInfo, GetWindowLongW,
            GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
            PostMessageW, GA_ROOT, GUITHREADINFO, GWL_EXSTYLE, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN,
            WM_SYSKEYUP, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        },
    },
};

pub(super) fn validate(id: &str) -> Result<(), String> {
    let path = Path::new(id);
    if !path.is_absolute()
        || id.chars().any(char::is_control)
        || id.encode_utf16().count() >= 32768
        || !path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err("Choose a valid Windows keyboard application".into());
    }
    Ok(())
}

fn process_path(pid: u32) -> Option<String> {
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return None;
    }
    let mut buffer = vec![0u16; 32768];
    let mut len = buffer.len() as u32;
    let success = unsafe {
        let result = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut len);
        CloseHandle(process);
        result
    };
    if success == 0 {
        return None;
    }
    let path = String::from_utf16(&buffer[..len as usize]).ok()?;
    validate(&path).ok()?;
    Some(path)
}

fn executable_name(path: &str) -> Option<&str> {
    Path::new(path).file_name()?.to_str()
}

#[derive(Clone, Copy)]
struct Window {
    hwnd: HWND,
    thread: u32,
    pid: u32,
}

impl Window {
    fn from_handle(hwnd: HWND) -> Option<Self> {
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0;
        let thread = unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        (thread != 0 && pid != 0).then_some(Self { hwnd, thread, pid })
    }

    fn still_exists(&self) -> bool {
        Self::from_handle(self.hwnd)
            .is_some_and(|window| window.pid == self.pid && window.thread == self.thread)
    }

    fn keyboard_receiver(self) -> Self {
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetGUIThreadInfo(self.thread, &mut info) } != 0 {
            if let Some(focused) = Self::from_handle(info.hwndFocus) {
                // Use the application's last focused child only within the chosen window.
                if focused.pid == self.pid
                    && unsafe { GetAncestor(focused.hwnd, GA_ROOT) } == self.hwnd
                {
                    return focused;
                }
            }
        }
        self
    }
}

fn application_windows() -> impl Iterator<Item = (Window, String)> {
    unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> i32 {
        let handles = unsafe { &mut *(param as *mut Vec<HWND>) };
        handles.push(hwnd);
        1
    }

    let mut handles = Vec::<HWND>::new();
    unsafe { EnumWindows(Some(collect), &mut handles as *mut _ as LPARAM) };
    handles.into_iter().filter_map(|hwnd| {
        let window = Window::from_handle(hwnd)?;
        if window.pid == std::process::id() {
            return None;
        }
        let styles = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
        if unsafe { IsWindowVisible(hwnd) } == 0
            || styles & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) != 0
            || (styles & WS_EX_APPWINDOW == 0 && unsafe { GetWindowTextLengthW(hwnd) } == 0)
        {
            return None;
        }
        let id = process_path(window.pid)?;
        window.still_exists().then_some((window, id))
    })
}

fn find_window(id: &str) -> Option<Window> {
    validate(id).ok()?;
    // Resolve the executable again for every cue, so a saved target survives relaunches.
    application_windows().find_map(|(window, path)| (path == id).then_some(window))
}

pub(super) fn output_applications() -> Applications {
    let mut seen = HashSet::new();
    let mut applications: Vec<_> = application_windows()
        .filter_map(|(window, id)| {
            if !seen.insert(id.clone()) {
                return None;
            }
            let mut buffer = [0u16; 512];
            let len =
                unsafe { GetWindowTextW(window.hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
            let title = String::from_utf16_lossy(&buffer[..len as usize]);
            let executable = executable_name(&id)?;
            let name = if title.is_empty() {
                executable.to_owned()
            } else {
                format!("{executable} — {title}")
            };
            Some(Application { id, name })
        })
        .collect();
    applications.sort_by_key(|app| app.name.to_lowercase());
    Applications {
        supported: true,
        applications,
    }
}

pub(super) fn target_label(target: &str) -> Option<String> {
    if target == "focused application" {
        let window = Window::from_handle(unsafe { GetForegroundWindow() })?;
        return Some(executable_name(&process_path(window.pid)?)?.to_owned());
    }
    executable_name(target).map(str::to_owned)
}

pub fn is_running(id: &str) -> bool {
    find_window(id).is_some()
}

fn virtual_key(name: &str) -> Result<u16, OutputError> {
    Ok(match name {
        "LeftArrow" => VK_LEFT,
        "RightArrow" => VK_RIGHT,
        "UpArrow" => VK_UP,
        "DownArrow" => VK_DOWN,
        "PageUp" => VK_PRIOR,
        "PageDown" => VK_NEXT,
        "Home" => VK_HOME,
        "End" => VK_END,
        "Return" => VK_RETURN,
        "Escape" => VK_ESCAPE,
        "Space" => VK_SPACE,
        "Tab" => VK_TAB,
        "Backspace" => VK_BACK,
        "F5" => VK_F5,
        "Control" => VK_CONTROL,
        "Alt" => VK_MENU,
        "Shift" => VK_SHIFT,
        "Meta" => VK_LWIN,
        "b" | "n" | "p" | "w" => u16::from(name.as_bytes()[0].to_ascii_uppercase()),
        _ => return Err("Unsupported Windows application keyboard key".into()),
    })
}

#[derive(Clone, Copy)]
struct KeyMessage {
    message: u32,
    key: WPARAM,
    flags: LPARAM,
}

fn key_messages(key: u16, scan_code: u32, alt: bool) -> (KeyMessage, KeyMessage) {
    // The low word is the repeat count, followed by the scan code and key-state flags.
    let mut flags = 1 | ((scan_code & 0xff) << 16);
    // Some keyboard layouts return a bare scan code for these navigation keys.
    if scan_code & 0xff00 != 0
        || matches!(
            key,
            VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN | VK_PRIOR | VK_NEXT | VK_HOME | VK_END | VK_LWIN
        )
    {
        flags |= 1 << 24;
    }
    if alt {
        flags |= 1 << 29;
    }
    let (down, up) = if alt {
        (WM_SYSKEYDOWN, WM_SYSKEYUP)
    } else {
        (WM_KEYDOWN, WM_KEYUP)
    };
    (
        KeyMessage {
            message: down,
            key: key as WPARAM,
            flags: flags as LPARAM,
        },
        KeyMessage {
            message: up,
            key: key as WPARAM,
            flags: (flags | (3 << 30)) as LPARAM,
        },
    )
}

fn keyboard_messages(
    mapping: &Keyboard,
    layout: HKL,
) -> Result<Vec<(KeyMessage, KeyMessage)>, OutputError> {
    let mut alt = false;
    mapping
        .modifiers
        .iter()
        .chain(std::iter::once(&mapping.key))
        .map(|name| {
            let key = virtual_key(name)?;
            alt |= key == VK_MENU;
            let scan_code = unsafe { MapVirtualKeyExW(u32::from(key), MAPVK_VK_TO_VSC_EX, layout) };
            if scan_code == 0 {
                return Err("Could not prepare Windows keyboard key".into());
            }
            Ok(key_messages(key, scan_code, alt))
        })
        .collect()
}

fn post(window: Window, event: KeyMessage) -> Result<(), OutputError> {
    if !window.still_exists() {
        return Err(OutputError::ApplicationClosed);
    }
    if unsafe { PostMessageW(window.hwnd, event.message, event.key, event.flags) } != 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    if !window.still_exists() {
        return Err(OutputError::ApplicationClosed);
    }
    Err(OutputError::Failed(format!(
        "Could not send keyboard message to the selected application: {error}"
    )))
}

fn send_to(receiver: Window, mapping: &Keyboard, deadline: Instant) -> Result<(), OutputError> {
    if !receiver.still_exists() {
        return Err(OutputError::ApplicationClosed);
    }
    let layout = unsafe { GetKeyboardLayout(receiver.thread) };
    let events = keyboard_messages(mapping, layout)?;
    if Instant::now() >= deadline {
        return Err("Click expired before keyboard output".into());
    }

    // Keep the same recipient for the entire cue, even if focus changes or a key fails.
    let mut pressed = Vec::new();
    let mut result = Ok(());
    for (down, up) in events {
        if let Err(error) = post(receiver, down) {
            result = Err(error);
            break;
        }
        pressed.push(up);
    }
    if result.is_ok() {
        std::thread::sleep(Duration::from_millis(20));
    }
    for up in pressed.into_iter().rev() {
        if let Err(error) = post(receiver, up) {
            if result.is_ok() {
                result = Err(error);
            }
        }
    }
    result
}

pub fn send(mapping: &Keyboard, deadline: Instant) -> Result<(), OutputError> {
    let window = find_window(&mapping.application).ok_or(OutputError::ApplicationClosed)?;
    send_to(window.keyboard_receiver(), mapping, deadline)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, PeekMessageW, HWND_MESSAGE, MSG, PM_REMOVE, WM_KEYFIRST,
        WM_KEYLAST,
    };

    #[test]
    fn native_page_key_messages_have_extended_and_release_flags() {
        let (down, up) = key_messages(VK_NEXT, 0x51, false);
        assert_eq!(down.message, WM_KEYDOWN);
        assert_eq!(up.message, WM_KEYUP);
        assert_eq!(down.key, VK_NEXT as WPARAM);
        assert_eq!(up.key, down.key);
        assert_eq!(down.flags as u32, 0x01510001);
        assert_eq!(up.flags as u32, 0xc1510001);

        let (down, up) = key_messages(VK_RIGHT, 0xe04d, true);
        assert_eq!(down.message, WM_SYSKEYDOWN);
        assert_eq!(up.message, WM_SYSKEYUP);
        assert_eq!(down.flags as u32, 0x214d0001);
        assert_eq!(up.flags as u32, 0xe14d0001);
    }

    struct MessageWindow(HWND);

    impl MessageWindow {
        fn new() -> Self {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let hwnd = unsafe {
                CreateWindowExW(
                    0,
                    class.as_ptr(),
                    std::ptr::null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                )
            };
            assert!(!hwnd.is_null());
            Self(hwnd)
        }

        fn messages(&self) -> Vec<(u32, WPARAM, u32)> {
            let mut messages = Vec::new();
            let mut message = MSG::default();
            while unsafe { PeekMessageW(&mut message, self.0, WM_KEYFIRST, WM_KEYLAST, PM_REMOVE) }
                != 0
            {
                messages.push((message.message, message.wParam, message.lParam as u32));
            }
            messages
        }
    }

    impl Drop for MessageWindow {
        fn drop(&mut self) {
            unsafe { DestroyWindow(self.0) };
        }
    }

    #[test]
    fn cue_posts_only_to_selected_background_window_and_releases_modifiers() {
        let target = MessageWindow::new();
        let other = MessageWindow::new();
        let mut mapping = crate::model::Settings::default().next.keyboard;
        mapping.modifiers = vec!["Shift".into()];
        let window = Window::from_handle(target.0).unwrap();
        assert!(matches!(
            send_to(window, &mapping, Instant::now()),
            Err(OutputError::Failed(_))
        ));
        assert!(target.messages().is_empty());
        send_to(window, &mapping, Instant::now() + Duration::from_secs(1)).unwrap();
        assert!(other.messages().is_empty());
        let messages = target.messages();
        let keys_and_directions: Vec<_> =
            messages.iter().map(|(msg, key, _)| (*msg, *key)).collect();
        assert_eq!(
            keys_and_directions,
            vec![
                (WM_KEYDOWN, VK_SHIFT as WPARAM),
                (WM_KEYDOWN, VK_NEXT as WPARAM),
                (WM_KEYUP, VK_NEXT as WPARAM),
                (WM_KEYUP, VK_SHIFT as WPARAM),
            ]
        );
        assert_eq!(messages[1].2 & (1 << 24), 1 << 24);
        drop(target);
        assert!(matches!(
            send_to(window, &mapping, Instant::now() + Duration::from_secs(1)),
            Err(OutputError::ApplicationClosed)
        ));
        assert!(other.messages().is_empty());
    }
}
