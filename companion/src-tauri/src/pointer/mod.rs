mod input;
pub mod video;

use crate::{channels::Channels, model::is_hex};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct Point {
    x: f64,
    y: f64,
}
impl Point {
    fn valid(self) -> bool {
        (0.0..=1.0).contains(&self.x) && (0.0..=1.0).contains(&self.y)
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Shape {
    Dot,
    Ring,
    Spotlight,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Style {
    shape: Shape,
    rgb: [u8; 3],
    // Radius as a percentage of the shorter output dimension.
    radius: f64,
    dim: u8,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    Phone(String),
    Serial(String),
    Preview,
}

#[derive(Deserialize)]
pub struct Options {
    source: Source,
    style: Style,
    displays: Vec<String>,
    capture: bool,
    ndi: bool,
    decklink: Option<video::DeckLink>,
}

#[derive(Default)]
struct Feed {
    stopped: AtomicBool,
    latest: Mutex<Option<(Point, Instant)>>,
    status: Mutex<String>,
    errors: Mutex<Vec<String>>,
}
impl Feed {
    fn running(&self) -> bool {
        !self.stopped.load(Ordering::Relaxed)
    }
    fn status(&self, message: &str) {
        *self.status.lock().unwrap() = message.into();
    }
    fn set(&self, point: Option<Point>) {
        *self.latest.lock().unwrap() = point.map(|p| (p, Instant::now()));
    }
    fn point(&self) -> Option<Point> {
        self.latest
            .lock()
            .unwrap()
            .filter(|(_, at)| at.elapsed() < Duration::from_millis(600))
            .map(|(p, _)| p)
    }
}

struct Session {
    feed: Arc<Feed>,
    windows: Vec<WebviewWindow>,
    preview: bool,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.feed.stopped.store(true, Ordering::Relaxed);
        for window in &self.windows {
            let _ = window.destroy();
        }
    }
}

#[derive(Default)]
pub struct Pointer(Mutex<Option<Session>>);

#[derive(Serialize)]
pub struct Display {
    id: String,
    name: String,
}
fn display(m: &tauri::Monitor) -> Display {
    let (pos, size) = (m.position(), m.size());
    let name = m.name().map(String::as_str).unwrap_or("Display");
    Display {
        id: format!("{name}:{}:{},{}x{}", pos.x, pos.y, size.width, size.height),
        name: format!("{name} · {} × {}", size.width, size.height),
    }
}
#[tauri::command]
pub fn pointer_displays(app: AppHandle) -> Result<Vec<Display>, String> {
    app.available_monitors()
        .map(|monitors| monitors.iter().map(display).collect())
        .map_err(|e| e.to_string())
}

fn open_window(
    app: &AppHandle,
    label: &str,
    monitor: Option<&tauri::Monitor>,
) -> tauri::Result<WebviewWindow> {
    let overlay = monitor.is_some();
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("pointer.html".into()))
        .title("Clikka Pointer")
        .inner_size(960., 540.)
        .visible(false)
        .focused(false)
        .focusable(!overlay)
        .transparent(true)
        .decorations(!overlay)
        .shadow(false)
        .always_on_top(overlay)
        .visible_on_all_workspaces(overlay)
        .skip_taskbar(overlay)
        .build()?;
    let setup = || -> tauri::Result<()> {
        if let Some(m) = monitor {
            window.set_ignore_cursor_events(true)?;
            #[cfg(target_os = "macos")]
            window.with_webview(|view| {
                use objc2_app_kit::{NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior};
                // Tauri runs this callback on the main thread with a live NSWindow.
                let native = unsafe { &*view.ns_window().cast::<NSWindow>() };
                native.setCollectionBehavior(
                    native.collectionBehavior() | NSWindowCollectionBehavior::FullScreenAuxiliary,
                );
                native.setLevel(NSStatusWindowLevel);
            })?;
            window.set_position(*m.position())?;
            window.set_size(*m.size())?;
        }
        window.show()
    };
    if let Err(e) = setup() {
        let _ = window.destroy();
        return Err(e);
    }
    Ok(window)
}

#[derive(Clone, Serialize)]
struct Drawing {
    point: Option<Point>,
    style: Style,
}

fn draw(app: AppHandle, feed: Arc<Feed>, style: Style) {
    let mut previous = None;
    let mut last = Instant::now();
    while feed.running() {
        let point = feed.point();
        if previous != point || (point.is_some() && last.elapsed() >= Duration::from_millis(150)) {
            let _ = app.emit("clikka-pointer", Drawing { point, style });
            previous = point;
            last = Instant::now();
        }
        std::thread::sleep(Duration::from_millis(16));
    }
}

#[tauri::command]
pub async fn pointer_start(
    app: AppHandle,
    pointer: State<'_, Pointer>,
    channels: State<'_, Channels>,
    options: Options,
) -> Result<(), String> {
    let mut active = pointer.0.lock().unwrap();
    if active.is_some() {
        return Err("Stop the current pointer first.".into());
    }
    let Options {
        source,
        displays,
        capture,
        style,
        ndi,
        decklink,
    } = options;
    if !(0.5..=40.).contains(&style.radius) || style.dim > 95 || style.dim < 10 {
        return Err("Invalid pointer size or dimming.".into());
    }
    if displays.is_empty() && !capture && !ndi && decklink.is_none() {
        return Err("Select at least one output.".into());
    }
    let feed = Arc::new(Feed::default());
    let mut session = Session {
        feed: feed.clone(),
        windows: vec![],
        preview: matches!(source, Source::Preview),
    };
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    for id in displays {
        let (index, monitor) = monitors
            .iter()
            .enumerate()
            .find(|(_, m)| display(m).id == id)
            .ok_or("Display changed. Refresh outputs and select it again.")?;
        session.windows.push(
            open_window(&app, &format!("pointer-{index}"), Some(monitor))
                .map_err(|e| e.to_string())?,
        );
    }
    if capture {
        session
            .windows
            .push(open_window(&app, "pointer-capture", None).map_err(|e| e.to_string())?);
    }
    let input = feed.clone();
    match source {
        Source::Phone(id) => {
            let discovery = channels.discovery.clone();
            discovery.start()?;
            if !is_hex(&id, 32)
                || !discovery
                    .list()
                    .iter()
                    .any(|d| d.pointer && d.identity.transmitter_id == id)
            {
                return Err("Select a phone in LAN mode.".into());
            }
            std::thread::spawn(move || input::phone(input, discovery, id));
        }
        Source::Serial(path) => {
            let port = crate::serial::receiver_port(&path)?;
            std::thread::spawn(move || input::serial(input, port));
        }
        Source::Preview => feed.status("Hold and drag in the preview to point"),
    }
    if let Some(card) = decklink {
        video::decklink(feed.clone(), style, card)?;
    }
    if ndi {
        video::ndi(feed.clone(), style)?;
    }
    std::thread::spawn(move || draw(app, feed, style));
    *active = Some(session);
    Ok(())
}

#[tauri::command]
pub async fn pointer_stop(pointer: State<'_, Pointer>) -> Result<(), String> {
    let session = pointer.0.lock().unwrap().take();
    drop(session);
    Ok(())
}

#[tauri::command]
pub async fn pointer_status(
    pointer: State<'_, Pointer>,
) -> Result<Option<(String, Vec<String>)>, String> {
    let guard = pointer.0.lock().unwrap();
    let Some(session) = guard.as_ref() else {
        return Ok(None);
    };
    let mut errors = session.feed.errors.lock().unwrap().clone();
    if session.windows.iter().any(|w| w.is_visible().is_err()) {
        errors.push("Output window closed. Stop and restart to reopen it.".into());
    }
    let status = session.feed.status.lock().unwrap().clone();
    Ok(Some((status, errors)))
}

#[tauri::command]
pub async fn pointer_preview(
    pointer: State<'_, Pointer>,
    point: Option<Point>,
) -> Result<(), String> {
    if let Some(session) = pointer.0.lock().unwrap().as_ref().filter(|s| s.preview) {
        session.feed.set(point.filter(|p| p.valid()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lost_release_expires() {
        let feed = Feed::default();
        *feed.latest.lock().unwrap() = Some((
            Point { x: 0.4, y: 0.6 },
            Instant::now() - Duration::from_secs(1),
        ));
        assert_eq!(feed.point(), None);
    }
}
