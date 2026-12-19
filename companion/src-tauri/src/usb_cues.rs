// USB input is owned by the enabled channel, independently of the WebSocket or window.
use crate::{
    model::Credentials,
    relay::{dispatch, Job},
    Shared,
};
use serde_json::Value;
use std::{
    sync::{mpsc::SyncSender, Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::watch;

#[derive(Default)]
struct Frames {
    line: Vec<u8>,
    overflow: bool,
}
impl Frames {
    fn feed(&mut self, bytes: &[u8], mut handle: impl FnMut(Value)) {
        for &byte in bytes {
            if byte == b'\n' {
                if !self.overflow {
                    if let Some(body) = self.line.strip_prefix(b"CUE:") {
                        if let Ok(value) = serde_json::from_slice::<Value>(body) {
                            if value["v"] == 1 {
                                handle(value);
                            }
                        }
                    }
                }
                self.line.clear();
                self.overflow = false;
            } else if self.line.len() < 512 {
                self.line.push(byte);
            } else {
                self.overflow = true;
            }
        }
    }
}

fn tick(message: &Value) -> Option<u32> {
    message["ms"].as_u64()?.try_into().ok()
}

fn deadline(base: (u32, Instant), tick: u32, now: Instant) -> Option<Instant> {
    let delta = tick.wrapping_sub(base.0);
    if delta > 3500 {
        return None;
    }
    let issued = base.1 + Duration::from_millis(delta.into());
    if issued > now + Duration::from_millis(100) {
        return None;
    }
    Some(issued + Duration::from_millis(750))
}

fn listen(
    shared: &Arc<Mutex<Shared>>,
    output: &SyncSender<Job>,
    commands: &watch::Receiver<Option<Credentials>>,
    path: &str,
    settings_path: &std::path::Path,
) -> Result<(), String> {
    let mut port = crate::serial::receiver_port(path)?;
    stream(shared, output, commands, path, settings_path, &mut port)
}

fn stream(
    shared: &Arc<Mutex<Shared>>,
    output: &SyncSender<Job>,
    commands: &watch::Receiver<Option<Credentials>>,
    path: &str,
    settings_path: &std::path::Path,
    port: &mut impl std::io::Read,
) -> Result<(), String> {
    let mut frames = Frames::default();
    let mut base = None;
    let mut last_ready = Instant::now();
    let mut epoch = 0;
    while !commands.has_changed().unwrap_or(true) {
        let bytes = crate::serial::read_chunk(port).map_err(|_| "USB receiver disconnected")?;
        if last_ready.elapsed() > Duration::from_secs(4) {
            return Err("Waiting for USB to Companion on this port".into());
        }
        if commands.has_changed().unwrap_or(true) {
            break;
        }
        frames.feed(&bytes, |message| {
            let Some(ms) = tick(&message) else {
                return;
            };
            let now = Instant::now();
            match message["type"].as_str() {
                Some("ready") => {
                    let Some(id) = message["receiverId"]
                        .as_str()
                        .filter(|id| crate::model::is_hex(id, 12))
                    else {
                        return;
                    };
                    let mut s = shared.lock().unwrap();
                    if !s.settings.enabled
                        || s.settings.usb_port != path
                        || commands.has_changed().unwrap_or(true)
                    {
                        return;
                    }
                    last_ready = now;
                    if s.settings.usb_receiver_id.is_empty() {
                        let mut settings = s.settings.clone();
                        settings.usb_receiver_id = id.into();
                        if let Err(error) = crate::write_settings_at(&settings, settings_path) {
                            s.status.usb_status = error;
                            return;
                        }
                        s.settings = settings;
                    }
                    if s.settings.usb_receiver_id != id {
                        base = None;
                        s.status.usb_connected = false;
                        s.status.usb_status =
                            "Different USB receiver. Select None, then choose the new receiver."
                                .into();
                        return;
                    }
                    s.status.usb_connected = true;
                    s.status.usb_status = format!("USB Serial connected · {id}");
                    if s.startup_pending && s.status.waiting_for_application.is_none() {
                        s.apply_arming(true);
                    }
                    if !s.status.connected {
                        s.check_application(crate::applications::is_running);
                    }
                    epoch = s.epoch;
                    base = Some((ms, now));
                }
                Some("click") => {
                    let Some(base) = base else {
                        return;
                    };
                    dispatch(
                        shared,
                        output,
                        &message,
                        None,
                        deadline(base, ms, now),
                        Some(epoch),
                    );
                }
                _ => {}
            }
        });
        if !shared.lock().unwrap().settings.enabled {
            break;
        }
    }
    Ok(())
}

pub fn start(
    shared: Arc<Mutex<Shared>>,
    output: SyncSender<Job>,
    mut commands: watch::Receiver<Option<Credentials>>,
    settings_path: std::path::PathBuf,
) {
    tauri::async_runtime::spawn(async move {
        loop {
            let enabled = commands.borrow_and_update().is_some();
            let path = {
                let s = shared.lock().unwrap();
                if enabled && s.settings.enabled {
                    s.settings.usb_port.clone()
                } else {
                    String::new()
                }
            };
            if path.is_empty() {
                if commands.changed().await.is_err() {
                    break;
                }
                continue;
            }
            let (state, sender, control) = (shared.clone(), output.clone(), commands.clone());
            let config = settings_path.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                listen(&state, &sender, &control, &path, &config)
            })
            .await;
            {
                let mut s = shared.lock().unwrap();
                s.status.usb_connected = false;
                s.status.usb_status = match result {
                    Ok(Err(message)) if s.settings.enabled => message,
                    _ => String::new(),
                };
                if !s.status.connected && s.status.armed {
                    s.status.armed = false;
                    s.epoch += 1;
                    s.startup_pending = s.settings.enabled;
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(1)) => {},
                result = commands.changed() => if result.is_err() { break; }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serial_frames_survive_partial_reads_debug_noise_and_corruption() {
        let mut frames = Frames::default();
        let mut events = Vec::new();
        frames.feed(b"Booting\nUC:{\"v\":2,\"id\":1}\nCUE:bad\nCU", |v| {
            events.push(v)
        });
        frames.feed(b"E:{\"v\":1,\"type\":\"ready\",\"ms\":47}\r\n", |v| {
            events.push(v)
        });
        frames.feed(&[b'x'; 8000], |v| events.push(v));
        frames.feed(
            b"CUE:{\"v\":1}\nCUE:{\"v\":2}\nCUE:{\"v\":1,\"type\":\"click\",\"ms\":48}\n",
            |v| events.push(v),
        );
        assert_eq!(events.len(), 2);
        assert_eq!(tick(&events[0]), Some(47));
        assert_eq!(events[1]["type"], "click");
    }

    #[test]
    fn uptime_wrap_and_stale_frames() {
        let start = Instant::now();
        let base = (u32::MAX - 19, start);
        assert_eq!(
            deadline(base, 5, start + Duration::from_millis(30)),
            Some(start + Duration::from_millis(775))
        );
        assert!(
            deadline(base, 5, start + Duration::from_secs(1)).unwrap()
                < start + Duration::from_secs(1)
        );
        assert!(deadline(base, u32::MAX - 20, start).is_none());
        assert!(deadline(base, 1200, start).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn serial_pair_arms_without_cloud_and_discards_a_different_receiver() {
        use crate::model::{Settings, Status};
        use serialport::SerialPort;
        use std::io::Write;
        let (mut host, mut device) = serialport::TTYPort::pair().unwrap();
        host.set_timeout(Duration::from_millis(50)).unwrap();
        let mut settings = Settings {
            usb_port: "test".into(),
            enabled: true,
            ..Settings::default()
        };
        settings.previous.keyboard.enabled = false;
        settings.next.keyboard.enabled = false;
        let udp = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        udp.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
        settings.next.osc.enabled = true;
        settings.next.osc.port = udp.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            status: Status::default(),
            startup_pending: true,
            epoch: 0,
            history: Default::default(),
        }));
        let output = crate::relay::output_thread(shared.clone());
        let (stop, commands) = watch::channel(None);
        let state = shared.clone();
        let path =
            std::env::temp_dir().join(format!("clikka-port-test-{}.json", std::process::id()));
        let config = path.clone();
        let reader = std::thread::spawn(move || {
            stream(&state, &output, &commands, "test", &config, &mut host)
        });
        let ready = |id: &str| {
            format!(
                "CUE:{}\n",
                serde_json::json!({"v":1,"type":"ready","receiverId":id,"ms":20})
            )
        };
        let cue = |seq: u32| {
            format!(
                "CUE:{}\n",
                serde_json::json!({
                    "v":1, "type":"click","ms":21,"button":"next","transmitterId":"0123456789ab",
                    "transmitterName":"Lectern","idempotencyKey":format!("0123456789ab:00000002:{seq:08x}")
                })
            )
        };
        write!(device, "{}{}{}", cue(1), ready("000000000001"), cue(2)).unwrap();
        let mut packet = [0; 128];
        assert!(udp.recv(&mut packet).is_ok());
        write!(device, "{}{}", ready("000000000002"), cue(3)).unwrap();
        udp.set_read_timeout(Some(Duration::from_millis(150)))
            .unwrap();
        assert!(udp.recv(&mut packet).is_err());
        stop.send_replace(None);
        reader.join().unwrap().unwrap();
        let s = shared.lock().unwrap();
        assert_eq!(s.history.rows.len(), 1);
        assert_eq!(s.history.rows[0].method, "USB Serial");
        assert_eq!(s.history.rows[0].transmitter_name, "Lectern");
        assert!(!s.status.usb_connected);
        assert!(s.status.usb_status.contains("Different USB receiver"));
        let saved: Settings = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved.usb_receiver_id, "000000000001");
        std::fs::remove_file(path).unwrap();
    }
}
