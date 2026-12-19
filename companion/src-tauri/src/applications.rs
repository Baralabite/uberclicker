#[cfg(not(target_os = "windows"))]
use crate::output::OutputError;
use serde::Serialize;

#[cfg(target_os = "windows")]
mod windows;

#[derive(Serialize)]
pub struct Application {
    id: String,
    name: String,
}
#[derive(Serialize)]
pub struct Applications {
    supported: bool,
    applications: Vec<Application>,
}

pub fn validate(id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        windows::validate(id)
    }
    #[cfg(target_os = "macos")]
    {
        if id.len() > 255
            || !id.contains('.')
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
        {
            return Err("Choose a valid keyboard application".into());
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Err("Application-specific keyboard output is currently available on macOS and Windows. Choose System on this computer.".into())
    }
}
#[tauri::command]
pub fn output_applications() -> Applications {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};
        let mut applications: Vec<Application> = NSWorkspace::sharedWorkspace()
            .runningApplications()
            .iter()
            .filter(|app| {
                app.activationPolicy() == NSApplicationActivationPolicy::Regular
                    && app.processIdentifier() != std::process::id() as i32
            })
            .filter_map(|app| {
                Some(Application {
                    id: app.bundleIdentifier()?.to_string(),
                    name: app.localizedName()?.to_string(),
                })
            })
            .collect();
        applications.sort_by_key(|app| app.name.to_lowercase());
        applications.dedup_by(|a, b| a.id == b.id);
        Applications {
            supported: true,
            applications,
        }
    }
    #[cfg(target_os = "windows")]
    {
        windows::output_applications()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Applications {
            supported: false,
            applications: vec![],
        }
    }
}

#[cfg(target_os = "macos")]
fn keyboard_events(
    mapping: &crate::model::Keyboard,
    pid: i32,
) -> Result<[core_graphics::event::CGEvent; 2], OutputError> {
    use core_graphics::{
        event::{CGEvent, CGEventFlags, EventField},
        event_source::{CGEventSource, CGEventSourceStateID},
    };
    if pid <= 0 {
        return Err(OutputError::ApplicationClosed);
    }
    let code = match mapping.key.as_str() {
        "LeftArrow" => 123,
        "RightArrow" => 124,
        "DownArrow" => 125,
        "UpArrow" => 126,
        "PageUp" => 116,
        "PageDown" => 121,
        "Home" => 115,
        "End" => 119,
        "Return" => 36,
        "Escape" => 53,
        "Space" => 49,
        "Tab" => 48,
        "Backspace" => 51,
        "F5" => 96,
        "b" => 11,
        "n" => 45,
        "p" => 35,
        "w" => 13,
        _ => return Err("Unsupported application keyboard key".into()),
    };
    let mut flags = CGEventFlags::empty();
    for modifier in &mapping.modifiers {
        flags |= match modifier.as_str() {
            "Control" => CGEventFlags::CGEventFlagControl,
            "Alt" => CGEventFlags::CGEventFlagAlternate,
            "Shift" => CGEventFlags::CGEventFlagShift,
            "Meta" => CGEventFlags::CGEventFlagCommand,
            _ => return Err("Unsupported keyboard modifier".into()),
        };
    }
    let source = CGEventSource::new(CGEventSourceStateID::Private)
        .map_err(|_| "Keyboard event source unavailable")?;
    let down = CGEvent::new_keyboard_event(source.clone(), code, true)
        .map_err(|_| "Could not prepare key press")?;
    let up = CGEvent::new_keyboard_event(source, code, false)
        .map_err(|_| "Could not prepare key release")?;
    for event in [&down, &up] {
        // Keep the native keypad/function flags that macOS supplies for arrows.
        event.set_flags(event.get_flags() | flags);
        event.set_integer_value_field(EventField::EVENT_TARGET_UNIX_PROCESS_ID, pid.into());
        if mapping.key.len() == 1 {
            event.set_string(&mapping.key);
        }
    }
    Ok([down, up])
}

#[cfg(target_os = "macos")]
fn running_application(
    id: &str,
) -> Option<objc2::rc::Retained<objc2_app_kit::NSRunningApplication>> {
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::NSString;
    // Both the output thread and the relay poll run outside the main AppKit loop.
    objc2::rc::autoreleasepool(|_| {
        NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(id))
            .iter()
            .find(|app| !app.isTerminated() && app.processIdentifier() > 0)
    })
}

pub fn target_label(target: &str) -> String {
    #[cfg(target_os = "windows")]
    if let Some(name) = windows::target_label(target) {
        return name;
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWorkspace;
        let name = objc2::rc::autoreleasepool(|_| {
            let app = if target == "focused application" {
                NSWorkspace::sharedWorkspace().frontmostApplication()
            } else {
                running_application(target)
            };
            app.and_then(|app| app.localizedName())
                .map(|n| n.to_string())
        });
        if let Some(name) = name {
            return name;
        }
    }
    target.to_owned()
}

#[cfg(target_os = "macos")]
pub fn is_running(id: &str) -> bool {
    running_application(id).is_some()
}

#[cfg(target_os = "windows")]
pub use windows::{is_running, send};

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn is_running(_: &str) -> bool {
    false
}

#[cfg(target_os = "macos")]
pub fn send(
    mapping: &crate::model::Keyboard,
    deadline: std::time::Instant,
) -> Result<(), OutputError> {
    let app = running_application(&mapping.application).ok_or(OutputError::ApplicationClosed)?;
    let pid = app.processIdentifier();
    let [down, up] = keyboard_events(mapping, pid)?;
    if app.isTerminated() {
        return Err(OutputError::ApplicationClosed);
    }
    if std::time::Instant::now() >= deadline {
        return Err("Click expired before keyboard output".into());
    }
    // Post directly to the chosen process; never fall back to the focused application.
    down.post_to_pid(pid);
    std::thread::sleep(std::time::Duration::from_millis(20));
    up.post_to_pid(pid);
    Ok(())
}
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn send(_: &crate::model::Keyboard, _: std::time::Instant) -> Result<(), OutputError> {
    Err("Application-specific keyboard output is unavailable on this platform".into())
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    #[test]
    fn both_arrow_events_keep_the_target_and_native_key_flags() {
        use core_graphics::event::{CGEventFlags, EventField};
        let mut settings = crate::model::Settings::default();
        settings.previous.keyboard.key = "LeftArrow".into();
        settings.next.keyboard.key = "RightArrow".into();
        for (mut key, code) in [
            (settings.previous.keyboard, 123),
            (settings.next.keyboard, 124),
        ] {
            key.modifiers.push("Shift".into());
            assert!(super::keyboard_events(&key, 0).is_err());
            for event in super::keyboard_events(&key, 1234).unwrap() {
                assert_eq!(
                    event.get_integer_value_field(EventField::EVENT_TARGET_UNIX_PROCESS_ID),
                    1234
                );
                assert_eq!(
                    event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE),
                    code
                );
                assert!(event.get_flags().contains(
                    CGEventFlags::CGEventFlagNumericPad | CGEventFlags::CGEventFlagShift
                ));
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn default_page_keys_use_the_native_page_key_codes() {
        use core_graphics::event::EventField;
        let settings = crate::model::Settings::default();
        for (key, code) in [
            (settings.previous.keyboard, 116),
            (settings.next.keyboard, 121),
        ] {
            for event in super::keyboard_events(&key, 1234).unwrap() {
                assert_eq!(
                    event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE),
                    code
                );
            }
        }
    }

    #[test]
    fn target_is_an_identifier_not_a_command() {
        assert!(super::validate("").is_ok());
        for invalid in [
            "app; echo injected",
            "../../Applications",
            "com.apple.Test\n",
            "NoBundleId",
        ] {
            assert!(super::validate(invalid).is_err());
        }
        assert_eq!(
            super::validate("com.apple.Keynote").is_ok(),
            cfg!(target_os = "macos")
        );
        assert_eq!(
            super::validate(r"C:\Program Files\Microsoft Office\POWERPNT.EXE").is_ok(),
            cfg!(target_os = "windows")
        );
    }
}
