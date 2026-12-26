use crate::{
    model::{is_hex, is_transmitter_name, Credentials, LanRemote, Settings, Status, API},
    Client, Shared, View,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::State;
use tokio::sync::watch;

pub const LOCAL: &str = "local";
pub fn is_lan(room: &str) -> bool {
    room.strip_prefix("lan-").is_some_and(|id| is_hex(id, 32))
}
pub struct Channels {
    clients: Mutex<HashMap<String, Arc<Client>>>,
    directory: PathBuf,
    pub(crate) discovery: Arc<crate::lan::Discovery>,
}
fn entry(room: &str) -> Result<crate::storage::CredentialEntry, String> {
    crate::storage::entry(&format!("channel-{room}"))
}
impl Channels {
    pub fn load(
        directory: PathBuf,
        legacy: &Settings,
        legacy_requires_enable: bool,
        credentials: Option<Credentials>,
    ) -> Self {
        let channels = Self {
            clients: Mutex::new(HashMap::new()),
            directory,
            discovery: Default::default(),
        };
        if let Some(c) = credentials {
            let path = channels.directory.join(format!("{}.json", c.room));
            if !path.exists() {
                if let Ok(client) = channels.get(&c.room) {
                    let mut settings = legacy.clone();
                    settings.enabled = legacy.output_on_startup && !legacy_requires_enable;
                    let saved = serde_json::to_string(&c)
                        .ok()
                        .and_then(|json| entry(&c.room).ok()?.set_password(&json).ok());
                    if saved.is_none() {
                        settings.enabled = false;
                    }
                    let result = crate::write_settings(&settings, &client);
                    let mut state = client.shared.lock().unwrap();
                    state.settings = settings;
                    if let Err(error) = result {
                        state.status.error = error;
                    } else if saved.is_none() {
                        state.status.error =
                            "Mappings migrated. Enable this channel to reconnect.".into();
                    }
                }
            }
        }
        if let Ok(files) = fs::read_dir(&channels.directory) {
            for file in files.flatten() {
                let path = file.path();
                if path.extension().and_then(|s| s.to_str()) != Some("json") {
                    continue;
                }
                let Some(room) = path.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                if room == LOCAL { continue; }
                let Ok(client) = channels.get(room) else {
                    continue;
                };
                let mut s = client.shared.lock().unwrap();
                if !legacy.output_on_startup {
                    s.settings.enabled = false;
                }
                if !s.settings.enabled {
                    continue;
                }
                if is_lan(room) {
                    s.startup_pending = true;
                    continue;
                }
                let saved = (|| {
                    let text = entry(room)?.get_password().map_err(|_| {
                        "Unlock your credential store, then enable this channel again"
                    })?;
                    let c: Credentials = serde_json::from_str(&text)
                        .map_err(|_| "Saved channel credentials are invalid")?;
                    c.validate()?;
                    if c.room != room {
                        return Err("Saved credentials belong to another channel".into());
                    }
                    Ok::<_, String>(c)
                })();
                match saved {
                    Ok(c) => {
                        s.startup_pending = true;
                        client.commands.send_replace(Some(c));
                    }
                    Err(e) => {
                        s.settings.enabled = false;
                        s.status.error = e;
                    }
                }
            }
        }
        channels
    }
    pub(crate) fn known(&self, room: &str) -> bool {
        room == LOCAL || self.clients.lock().unwrap().contains_key(room)
    }

    pub(crate) fn get(&self, room: &str) -> Result<Arc<Client>, String> {
        if room != LOCAL && !is_hex(room, 32) && !is_lan(room) {
            return Err("Invalid channel".into());
        }
        let mut clients = self.clients.lock().unwrap();
        if let Some(client) = clients.get(room) {
            return Ok(client.clone());
        }
        let path = self.directory.join(format!("{room}.json"));
        let mut settings = match fs::read(&path) {
            Ok(bytes) => {
                let (settings, _) = Settings::from_saved(&bytes)
                    .map_err(|_| "Saved channel settings are invalid")?;
                settings.validate()?;
                settings
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && !is_lan(room) => Settings::default(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("Unknown LAN channel".into()),
            Err(_) => return Err("Could not read channel settings".into()),
        };
        if room == LOCAL { settings.enabled = false; }
        if is_lan(room) && (!is_transmitter_name(&settings.lan_name) || !settings.usb_port.is_empty()) {
            return Err("Invalid LAN channel settings".into());
        }
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            status: Status {
                room: room.into(),
                ..Status::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let (commands, receiver) = watch::channel(None);
        let client = Arc::new(Client {
            output: Default::default(),
            shared: shared.clone(),
            commands,
            path,
        });
        if room == LOCAL {
            // Standalone outputs have no relay task to watch for a returning keyboard target.
            let weak = Arc::downgrade(&shared);
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    let Some(shared) = weak.upgrade() else { break };
                    shared.lock().unwrap().check_application(crate::applications::is_running);
                }
            });
        } else if is_lan(room) {
            tauri::async_runtime::spawn(crate::lan::run(Arc::downgrade(&client), self.discovery.clone()));
        } else {
            tauri::async_runtime::spawn(crate::relay::run(
                shared, receiver, client.path.clone(), client.output().clone(),
            ));
        }
        clients.insert(room.into(), client.clone());
        Ok(client)
    }
    pub fn pause_all(&self) -> Result<(), String> {
        let mut failure = None;
        for client in self.clients.lock().unwrap().values() {
            let mut s = client.shared.lock().unwrap();
            stop_channel(&mut s, client);
            if let Err(error) = crate::write_settings(&s.settings, client) {
                failure = Some(error);
            }
        }
        failure.map_or(Ok(()), Err)
    }
}
fn stop_channel(s: &mut Shared, client: &Client) {
    s.settings.enabled = false;
    s.status.armed = false;
    s.status.connected = false;
    s.status.usb_connected = false;
    s.status.usb_status.clear();
    s.status.lan_connected.clear();
    s.status.waiting_for_application = None;
    s.startup_pending = false;
    s.epoch += 1;
    client.commands.send_replace(None);
}
#[tauri::command]
pub fn channel_view(room: String, channels: State<Channels>) -> Result<View, String> {
    let client = channels.get(&room)?;
    let s = client.shared.lock().unwrap();
    Ok(View {
        settings: s.settings.clone(),
        status: s.status.clone(),
        api: API,
        log_revision: s.history.revision,
    })
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    enabled: bool,
    status: Status,
}
#[tauri::command]
pub fn channel_activity(channels: State<Channels>) -> HashMap<String, Activity> {
    channels
        .clients
        .lock()
        .unwrap()
        .iter()
        .map(|(room, client)| {
            let s = client.shared.lock().unwrap();
            (
                room.clone(),
                Activity {
                    enabled: s.settings.enabled,
                    status: s.status.clone(),
                },
            )
        })
        .collect()
}
#[tauri::command]
pub fn channel_save(
    room: String,
    settings: Settings,
    channels: State<Channels>,
) -> Result<(), String> {
    let client = channels.get(&room)?;
    if (room == LOCAL || is_lan(&room)) && !settings.usb_port.is_empty() {
        return Err("Assign USB receivers to a Cloud Channel".into());
    }
    let clients = channels.clients.lock().unwrap();
    if is_lan(&room) && !clients.get(&room).is_some_and(|existing| Arc::ptr_eq(existing, &client)) {
        return Err("LAN channel was removed".into());
    }
    if !settings.usb_port.is_empty()
        && clients.iter().any(|(other, c)| {
            other != &room && c.shared.lock().unwrap().settings.usb_port == settings.usb_port
        })
    {
        return Err(
            "This USB receiver is assigned to another channel. Remove it there first.".into(),
        );
    }
    save(&client, settings)
}
fn save(client: &Client, mut settings: Settings) -> Result<(), String> {
    settings.validate()?;
    let mut s = client.shared.lock().unwrap();
    if s.settings.enabled || s.status.armed || s.startup_pending {
        return Err("Disable output before changing settings".into());
    }
    settings.enabled = false;
    // Channel metadata is managed independently of output mappings.
    settings.lan_name = s.settings.lan_name.clone();
    settings.lan_remotes = s.settings.lan_remotes.clone();
    settings.usb_receiver_id = if settings.usb_port == s.settings.usb_port {
        s.settings.usb_receiver_id.clone()
    } else {
        String::new()
    };
    crate::write_settings(&settings, client)?;
    s.settings = settings;
    s.epoch += 1;
    Ok(())
}
#[tauri::command]
pub async fn channel_enable(
    room: String,
    enabled: bool,
    channels: State<'_, Channels>,
) -> Result<(), String> {
    let client = channels.get(&room)?;
    if room == LOCAL {
        let mut s = client.shared.lock().unwrap();
        s.set_armed(enabled)?;
        s.settings.enabled = enabled;
        return Ok(());
    }
    if is_lan(&room) {
        if enabled { channels.discovery.start()?; }
        let clients = channels.clients.lock().unwrap();
        if !clients.get(&room).is_some_and(|existing| Arc::ptr_eq(existing, &client)) {
            return Err("LAN channel was removed".into());
        }
        let mut s = client.shared.lock().unwrap();
        if enabled && s.settings.lan_remotes.is_empty() {
            return Err("Add at least one LAN remote before enabling output".into());
        }
        let mut settings = s.settings.clone();
        settings.enabled = enabled;
        crate::write_settings(&settings, &client)?;
        stop_channel(&mut s, &client);
        s.settings = settings;
        s.startup_pending = enabled;
        s.status.error.clear();
        return Ok(());
    }
    let epoch = {
        let mut s = client.shared.lock().unwrap();
        // Stop the current session before starting a new one.
        let was_enabled = s.settings.enabled;
        stop_channel(&mut s, &client);
        if !enabled {
            s.status.error.clear();
            return crate::write_settings(&s.settings, &client);
        }
        if was_enabled {
            crate::write_settings(&s.settings, &client)?;
        }
        s.epoch
    };
    tauri::async_runtime::spawn_blocking(move || {
        let value = crate::account::request(
            &format!("/api/rooms/{room}/listener"),
            Some(serde_json::json!({})),
        )?;
        let c: Credentials =
            serde_json::from_value(value).map_err(|_| "Invalid channel credentials")?;
        c.validate()?;
        if c.room != room {
            return Err("Credentials belong to another channel".into());
        }
        let mut s = client.shared.lock().unwrap();
        if s.epoch != epoch {
            return Err("Channel changed while connecting. Try again.".into());
        }
        entry(&room)?
            .set_password(&serde_json::to_string(&c).map_err(|_| "Could not encode credentials")?)
            .map_err(|_| "Could not save credentials in your operating system credential store")?;
        let mut settings = s.settings.clone();
        settings.enabled = true;
        crate::write_settings(&settings, &client)?;
        s.settings = settings;
        s.startup_pending = true;
        s.status.armed = false;
        s.status.connected = false;
        s.status.error.clear();
        client.commands.send_replace(Some(c));
        Ok(())
    })
    .await
    .map_err(|_| "Channel connection interrupted".to_string())?
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanChannel {
    room: String,
    name: String,
    remotes: Vec<LanRemote>,
    enabled: bool,
    connected: Vec<String>,
}

#[tauri::command]
pub fn lan_channels(channels: State<Channels>) -> Vec<LanChannel> {
    let clients = channels.clients.lock().unwrap();
    let mut list: Vec<_> = clients.iter().filter(|(room, _)| is_lan(room)).map(|(room, client)| {
        let s = client.shared.lock().unwrap();
        LanChannel { room: room.clone(), name: s.settings.lan_name.clone(), remotes: s.settings.lan_remotes.clone(),
            enabled: s.settings.enabled, connected: s.status.lan_connected.clone() }
    }).collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    list
}

#[tauri::command]
pub fn lan_discover(channels: State<Channels>) -> Result<Vec<crate::lan::Discovered>, String> {
    channels.discovery.start()?;
    Ok(channels.discovery.list())
}

#[tauri::command]
pub fn lan_create(name: String, channels: State<Channels>) -> Result<String, String> {
    let name = name.trim();
    if !is_transmitter_name(name) { return Err("Enter a LAN channel name of up to 80 UTF-8 bytes".into()); }
    let mut id = [0u8; 16];
    getrandom::fill(&mut id).map_err(|_| "Could not create LAN channel ID")?;
    let room = format!("lan-{}", id.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let settings = Settings { lan_name: name.into(), ..Settings::default() };
    crate::write_settings_at(&settings, &channels.directory.join(format!("{room}.json")))?;
    channels.get(&room)?;
    Ok(room)
}

#[tauri::command]
pub fn lan_update(room: String, name: String, remotes: Vec<LanRemote>, channels: State<Channels>) -> Result<(), String> {
    if !is_lan(&room) { return Err("Invalid LAN channel".into()); }
    let client = channels.get(&room)?;
    let clients = channels.clients.lock().unwrap();
    if !clients.get(&room).is_some_and(|existing| Arc::ptr_eq(existing, &client)) {
        return Err("LAN channel was removed".into());
    }
    let mut state = client.shared.lock().unwrap();
    if state.settings.enabled || state.status.armed { return Err("Disable output before changing LAN remotes".into()); }
    let mut settings = state.settings.clone();
    settings.lan_name = name.trim().into();
    settings.lan_remotes = remotes;
    if !is_transmitter_name(&settings.lan_name) { return Err("Enter a LAN channel name".into()); }
    settings.validate()?;
    crate::write_settings(&settings, &client)?;
    state.settings = settings;
    state.epoch += 1;
    Ok(())
}

#[tauri::command]
pub fn lan_delete(room: String, stop_output: Option<bool>, channels: State<Channels>) -> Result<(), String> {
    remove_lan_channel(&channels, &room, stop_output.unwrap_or(false))
}

fn remove_lan_channel(channels: &Channels, room: &str, stop_output: bool) -> Result<(), String> {
    if !is_lan(room) { return Err("Invalid LAN channel".into()); }
    let mut clients = channels.clients.lock().unwrap();
    let client = clients.get(room).ok_or("Unknown LAN channel")?.clone();
    let mut state = client.shared.lock().unwrap();
    if !stop_output && (state.settings.enabled || state.status.armed) {
        return Err("Disable output before removing a LAN channel".into());
    }
    // Keep output running if deleting the saved settings fails.
    fs::remove_file(&client.path).map_err(|e| format!("Could not remove LAN channel: {e}"))?;
    stop_channel(&mut state, &client);
    clients.remove(room);
    Ok(())
}

#[tauri::command]
pub fn pause_channels(channels: State<Channels>) -> Result<(), String> {
    channels.pause_all()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lan_channel_assignments_load_without_cloud_credentials() {
        let directory = std::env::temp_dir().join(format!("clikka-lan-channels-{}", std::process::id()));
        let room = format!("lan-{}", "b".repeat(32));
        let path = directory.join(format!("{room}.json"));
        let mut settings = Settings { lan_name: "Main stage".into(), ..Settings::default() };
        settings.lan_remotes.push(LanRemote {
            transmitter_id: "aabbccddeeff".into(), transmitter_name: "M5".into(),
        });
        crate::write_settings_at(&settings, &path).unwrap();
        let channels = Channels::load(directory.clone(), &Settings::default(), false, None);
        let client = channels.get(&room).unwrap();
        assert!(channels.get(&format!("lan-{}", "a".repeat(32))).is_err());
        let mut mappings = Settings::default();
        mappings.next.osc.port = 9001;
        save(&client, mappings).unwrap();
        let restored: Settings = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(restored.lan_name, "Main stage");
        assert_eq!(restored.lan_remotes, settings.lan_remotes);
        assert_eq!(restored.next.osc.port, 9001);

        client.shared.lock().unwrap().settings.enabled = true;
        assert!(remove_lan_channel(&channels, &room, false).is_err());
        assert!(path.exists());
        assert!(client.shared.lock().unwrap().settings.enabled);
        remove_lan_channel(&channels, &room, true).unwrap();
        assert!(!client.shared.lock().unwrap().settings.enabled);
        assert!(!path.exists());
        assert!(channels.get(&room).is_err());
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn channel_mappings_are_isolated_persisted_and_protected_while_enabled() {
        let directory =
            std::env::temp_dir().join(format!("clikka-channels-{}", std::process::id()));
        let channels = Channels::load(directory.clone(), &Settings::default(), false, None);
        assert!(channels.get("../settings").is_err());
        let a = channels.get(&"a".repeat(32)).unwrap();
        let b = channels.get(&"b".repeat(32)).unwrap();
        let mut settings = Settings::default();
        settings.next.osc.port = 9001;
        save(&a, settings.clone()).unwrap();
        assert_eq!(b.shared.lock().unwrap().settings.next.osc.port, 8000);
        let restored: Settings = serde_json::from_slice(&fs::read(&a.path).unwrap()).unwrap();
        assert_eq!(restored.next.osc.port, 9001);
        a.shared.lock().unwrap().settings.enabled = true;
        settings.next.osc.port = 9002;
        assert!(save(&a, settings.clone()).is_err());
        a.shared.lock().unwrap().settings.enabled = false;
        settings.next.osc.port = 0;
        assert!(save(&a, settings).is_err());
        assert_eq!(a.shared.lock().unwrap().settings.next.osc.port, 9001);
        let old_epoch = {
            let mut state = a.shared.lock().unwrap();
            state.settings.enabled = true;
            state.status.connected = true;
            state.status.waiting_for_application = Some("org.clikka.target".into());
            state.epoch
        };
        channels.pause_all().unwrap();
        let mut state = a.shared.lock().unwrap();
        assert!(state.epoch > old_epoch);
        assert!(state.status.waiting_for_application.is_none());
        state.connected();
        state.check_application(|_| true);
        assert!(!state.status.armed);
        assert!(
            !serde_json::from_slice::<Settings>(&fs::read(&a.path).unwrap())
                .unwrap()
                .enabled
        );
        fs::remove_dir_all(directory).unwrap();
    }
}

#[tauri::command]
pub fn channel_log(
    room: String,
    channels: State<Channels>,
) -> Result<std::collections::VecDeque<crate::cues::Row>, String> {
    Ok(channels
        .get(&room)?
        .shared
        .lock()
        .unwrap()
        .history
        .rows
        .clone())
}

#[tauri::command]
pub fn export_channel_log<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    room: String,
    format: String,
    channels: State<Channels>,
) -> Result<String, String> {
    use std::io::Write;
    use tauri::Manager;
    let rows = channel_log(room.clone(), channels)?;
    let contents = crate::cues::export(&rows, &format)?;
    let directory = app.path().download_dir().map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let path = directory.join(format!("Clikka-{}-{now}.{format}", &room[..room.len().min(8)]));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("Could not create log in Downloads: {e}"))?;
    file.write_all(contents.as_bytes())
        .map_err(|e| format!("Could not export log: {e}"))?;
    Ok(path.display().to_string())
}
