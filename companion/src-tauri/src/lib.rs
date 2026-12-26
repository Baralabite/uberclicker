mod account;
mod applications;
mod channels;
mod lan;
mod cues;
mod usb_cues;
mod firmware;
mod local;
mod model;
mod output;
mod pointer;
mod relay;
mod serial;
mod storage;
#[cfg(test)]
mod startup_tests;

use model::{Credentials, Settings, Status, API};
use serde::Serialize;
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager, State,
};
use tauri_plugin_autostart::ManagerExt;
use tokio::sync::watch;

pub struct Shared {
    pub settings: Settings,
    pub status: Status,
    pub epoch: u64,
    pub startup_pending: bool,
    pub history: cues::History,
}
impl Shared {
    fn set_armed(&mut self, armed: bool) -> Result<(), String> {
        self.startup_pending = false;
        self.status.waiting_for_application = None;
        if armed
            && self.status.room != channels::LOCAL
            && !self.status.connected
            && !self.status.usb_connected
        {
            return Err("Wait for a Cloud, LAN or USB connection before enabling output".into());
        }
        if armed
            && (self.settings.previous.keyboard.enabled || self.settings.next.keyboard.enabled)
        {
            enigo::Enigo::new(&enigo::Settings::default()).map_err(|error| {
                #[cfg(target_os = "macos")]
                if matches!(error, enigo::NewConError::NoPermission) {
                    return "Allow this copy of Clikka Desktop in System Settings → Privacy & Security → Accessibility, then enable output again.".to_string();
                }
                format!("Keyboard output is unavailable. {error}")
            })?;
        }
        self.status.armed = armed;
        self.status.error.clear();
        self.epoch += 1;
        Ok(())
    }

    fn apply_arming(&mut self, armed: bool) {
        if let Err(error) = self.set_armed(armed) {
            self.settings.enabled = false;
            self.status.error = error;
        }
    }

    fn connected(&mut self) {
        self.status.connected = true;
        self.status.error.clear();
        if self.startup_pending && self.status.waiting_for_application.is_none() {
            self.apply_arming(self.settings.enabled || self.settings.output_on_startup);
        }
    }

    fn check_application(&mut self, is_running: impl FnOnce(&str) -> bool) {
        if self.settings.enabled
            && (self.status.room == channels::LOCAL || self.status.connected || self.status.usb_connected)
            && self
                .status
                .waiting_for_application
                .as_deref()
                .is_some_and(is_running)
        {
            self.apply_arming(true);
        }
    }
}
pub struct Client {
    output: std::sync::OnceLock<std::sync::mpsc::SyncSender<relay::Job>>,
    pub shared: Arc<Mutex<Shared>>,
    pub commands: watch::Sender<Option<Credentials>>,
    pub path: PathBuf,
}
impl Client {
    fn output(&self) -> &std::sync::mpsc::SyncSender<relay::Job> {
        self.output.get_or_init(|| relay::output_thread(self.shared.clone()))
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    settings: Settings,
    status: Status,
    api: &'static str,
    log_revision: u64,
}
fn saved_credentials() -> Result<Option<Credentials>, String> {
    match storage::entry("cloud")?.get_password() {
        Ok(text) => {
            let c: Credentials =
                serde_json::from_str(&text).map_err(|_| "Saved cloud credentials are invalid")?;
            c.validate()?;
            Ok(Some(c))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Unlock your operating system credential store and reconnect".into()),
    }
}
#[tauri::command]
fn view(client: State<Client>) -> View {
    let s = client.shared.lock().unwrap();
    View {
        settings: s.settings.clone(),
        status: s.status.clone(),
        api: API,
        log_revision: s.history.revision,
    }
}
fn write_settings(settings: &Settings, client: &Client) -> Result<(), String> {
    write_settings_at(settings, &client.path)
}
fn write_settings_at(settings: &Settings, path: &std::path::Path) -> Result<(), String> {
    fs::create_dir_all(path.parent().unwrap())
        .map_err(|_| "Could not create settings folder")?;
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|_| "Could not encode settings")?;
    fs::write(path.with_extension("tmp"), bytes).map_err(|_| "Could not write settings")?;
    fs::rename(path.with_extension("tmp"), path)
        .map_err(|_| "Could not save settings")?;
    Ok(())
}
#[tauri::command]
fn set_output_on_startup(enabled: bool, client: State<Client>) -> Result<(), String> {
    let mut s = client.shared.lock().unwrap();
    let mut settings = s.settings.clone();
    settings.output_on_startup = enabled;
    write_settings(&settings, &client)?;
    s.settings = settings;
    if !enabled {
        s.startup_pending = false;
    }
    Ok(())
}
#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("Could not read Start on boot: {e}"))
}
#[tauri::command]
fn set_start_on_boot(enabled: bool, app: tauri::AppHandle) -> Result<bool, String> {
    change_autostart(enabled, &app)
}
fn change_autostart<R: tauri::Runtime>(enabled: bool, app: &tauri::AppHandle<R>) -> Result<bool, String> {
    let manager = app.autolaunch();
    // Avoid trying to remove a Windows registry entry that does not exist.
    if manager
        .is_enabled()
        .map_err(|e| format!("Could not read Start on boot: {e}"))?
        != enabled
    {
        if enabled {
            manager.enable()
        } else {
            manager.disable()
        }
        .map_err(|e| format!("Could not change Start on boot: {e}"))?;
    }
    manager.is_enabled().map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let config = app.path().app_config_dir()?;
            if let Err(error) = storage::migrate(&config) {
                eprintln!("Could not migrate Clikka Desktop storage: {error}");
            }
            let path = config.join("settings.json");
            let (settings, legacy_requires_enable) = fs::read(&path)
                .ok()
                .and_then(|bytes| Settings::from_saved(&bytes).ok())
                .filter(|(s, _)| s.validate().is_ok())
                .unwrap_or_default();
            let credentials = saved_credentials();
            app.manage(channels::Channels::load(
                path.parent().unwrap().join("channels"),
                &settings,
                legacy_requires_enable,
                credentials.as_ref().ok().cloned().flatten(),
            ));
            let status = Status {
                room: credentials
                    .as_ref()
                    .ok()
                    .and_then(|c| c.as_ref())
                    .map(|c| c.room.clone())
                    .unwrap_or_default(),
                error: credentials.as_ref().err().cloned().unwrap_or_default(),
                ..Status::default()
            };
            let shared = Arc::new(Mutex::new(Shared {
                history: Default::default(),
                startup_pending: false,
                settings,
                status,
                epoch: 0,
            }));
            let (commands, _) = watch::channel(None);
            app.manage(Client {
                output: Default::default(),
                shared: shared.clone(),
                commands,
                path,
            });
            app.manage(pointer::Pointer::default());
            app.manage(serial::SerialState::default());
            local::install(app.handle(), config.join("local-control.sha256"));
            let name = &app.package_info().name;
            let show = MenuItem::with_id(app, "show", format!("Open {name}"), true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause output", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &pause, &quit])?;
            #[cfg(target_os = "macos")]
            let tray_icon = tauri::include_image!("icons/tray-icon.png");
            #[cfg(not(target_os = "macos"))]
            let tray_icon = {
                let mut pixels = vec![0u8; 32 * 32 * 4];
                for y in 5..27 {
                    for x in 5..27 {
                        if x < 14 || x > 18 {
                            let i = (y * 32 + x) * 4;
                            pixels[i..i + 4].copy_from_slice(&[30, 74, 125, 255]);
                        }
                    }
                }
                tauri::image::Image::new_owned(pixels, 32, 32)
            };
            TrayIconBuilder::new()
                .icon(tray_icon)
                .icon_as_template(cfg!(target_os = "macos"))
                .tooltip(name)
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "pause" => {
                        let _ = app.state::<channels::Channels>().pause_all();
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = pointer::pointer_stop(app.state()).await;
                        });
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            pointer::pointer_start,
            pointer::pointer_stop,
            pointer::pointer_status,
            pointer::pointer_displays,
            pointer::pointer_preview,
            pointer::video::pointer_decklinks,
            local::local_status,
            local::local_enable,
            local::local_disable,
            local::local_pending,
            local::local_reply,
            output::send_osc,
            channels::channel_view,
            channels::channel_log,
            channels::export_channel_log,
            channels::channel_activity,
            channels::lan_channels,
            channels::lan_create,
            channels::lan_update,
            channels::lan_delete,
            channels::lan_discover,
            channels::channel_save,
            channels::channel_enable,
            channels::pause_channels,
            applications::output_applications,
            account::account_request,
            account::account_open_external,
            view,
            set_output_on_startup,
            autostart_enabled,
            set_start_on_boot,
            serial::serial_ports,
            serial::serial_open,
            serial::serial_read,
            serial::serial_write,
            serial::serial_signals,
            firmware::firmware_download,
            serial::serial_close
        ])
        .run(tauri::generate_context!())
        .expect("Could not start Clikka Desktop");
}
