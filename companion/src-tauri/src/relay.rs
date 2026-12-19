use crate::{
    model::{Clock, Credentials, Cue, Mapping, API},
    output::OutputError,
    Shared,
};
use enigo::Enigo;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{oneshot, watch};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, Message},
};

pub(crate) struct Job {
    epoch: u64,
    deadline: Instant,
    button: &'static str,
    transmitter_id: String,
    transmitter_name: String,
    mapping: Mapping,
    pro_presenter: Option<(crate::propresenter::Config, String, String)>,
    reply: oneshot::Sender<(&'static str, String)>,
}
impl Job {
    fn keyboard_target(&self) -> Option<&str> {
        let keyboard = &self.mapping.keyboard;
        if self.pro_presenter.is_some() || !keyboard.enabled {
            None
        } else if keyboard.application.is_empty() {
            Some("focused application")
        } else {
            Some(&keyboard.application)
        }
    }
}

fn prepare_cue(
    state: &mut Shared,
    button: &str,
    transmitter: &str,
    transmitter_name: &str,
    deadline: Option<Instant>,
    reply: oneshot::Sender<(&'static str, String)>,
) -> Option<Job> {
    let Some(deadline) = deadline.filter(|_| state.status.armed) else {
        return None;
    };
    state.status.last_transmitter = transmitter.into();
    state.status.last_transmitter_name = transmitter_name.into();
    state.status.last_cue = Some(Cue {
        transmitter_id: transmitter.into(),
        transmitter_name: transmitter_name.into(),
        button: button.into(),
        received_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    });
    let mapping = if button == "previous" {
        state.settings.previous.clone()
    } else {
        state.settings.next.clone()
    };
    let pro_presenter = state.settings.pro_presenter.enabled.then(|| {
        (
            state.settings.pro_presenter.clone(),
            transmitter.into(),
            button.into(),
        )
    });
    let button = if button == "previous" {
        "previous"
    } else {
        "next"
    };
    Some(Job {
        epoch: state.epoch,
        deadline,
        button,
        transmitter_id: transmitter.into(),
        transmitter_name: transmitter_name.into(),
        mapping,
        pro_presenter,
        reply,
    })
}

fn describe(job: &Job, settings: &crate::model::Settings) -> String {
    if job.pro_presenter.is_some() {
        return format!("{} to ProPresenter", job.button);
    }
    let mut actions = Vec::new();
    if let Some(target) = job.keyboard_target() {
        let keyboard = &job.mapping.keyboard;
        let mut keys = keyboard.modifiers.clone();
        keys.push(
            match keyboard.key.as_str() {
                "PageUp" => "Page Up",
                "PageDown" => "Page Down",
                "LeftArrow" => "Left Arrow",
                "RightArrow" => "Right Arrow",
                "UpArrow" => "Up Arrow",
                "DownArrow" => "Down Arrow",
                key => key,
            }
            .to_owned(),
        );
        actions.push(format!(
            "{} to {}",
            keys.join("+"),
            crate::applications::target_label(target)
        ));
    }
    let osc = &job.mapping.osc;
    if osc.enabled {
        actions.push(format!(
            "OSC {} {} to {}:{}",
            osc.address, osc.value, osc.host, osc.port
        ));
    }
    if settings.bitfocus.enabled {
        actions.push(format!(
            "Bitfocus to {}:{}",
            settings.bitfocus.host, settings.bitfocus.port
        ));
    }
    if settings.proclaim.enabled {
        actions.push(format!("{} to Proclaim", job.button));
    }
    if actions.is_empty() {
        return "No output mapped".into();
    }
    actions.join(" · ")
}

// A single critical section reserves the key and submits the job for either transport.
// Clones of the result receiver let a later Cloud arrival acknowledge a USB-first press.
pub(crate) fn dispatch(
    shared: &Arc<Mutex<Shared>>,
    output: &mpsc::SyncSender<Job>,
    message: &Value,
    cloud_id: Option<&str>,
    deadline: Option<Instant>,
    usb_epoch: Option<u64>,
) -> crate::cues::Outcome {
    let method = if cloud_id.is_some() { "Cloud" } else { "USB Serial" };
    dispatch_from(shared, output, message, cloud_id, deadline, usb_epoch, method)
}

pub(crate) fn dispatch_from(
    shared: &Arc<Mutex<Shared>>,
    output: &mpsc::SyncSender<Job>,
    message: &Value,
    cloud_id: Option<&str>,
    deadline: Option<Instant>,
    usb_epoch: Option<u64>,
    method: &'static str,
) -> crate::cues::Outcome {
    let rejection = || watch::channel("rejected").1;
    let button = message["button"].as_str().unwrap_or("");
    let transmitter = message["transmitterId"]
        .as_str()
        .filter(|id| crate::model::is_transmitter_id(id))
        .unwrap_or("");
    let name = message["transmitterName"]
        .as_str()
        .filter(|n| crate::model::is_transmitter_name(n))
        .unwrap_or("");
    let key = match message.get("idempotencyKey") {
        None => cloud_id.unwrap_or(""),
        Some(v) => v.as_str().unwrap_or(""),
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let mut s = shared.lock().unwrap();
    s.status.received += 1;
    let number = s.status.received;
    let mut row = crate::cues::Row {
        number,
        received_at: now,
        button: button.into(),
        transmitter_id: transmitter.into(),
        transmitter_name: name.into(),
        method,
        idempotency_key: key.into(),
        action: String::new(),
        result: "rejected",
    };
    let problem = if !matches!(button, "previous" | "next")
        || key.is_empty()
        || (Some(key) != cloud_id && !crate::cues::hardware_key(key, transmitter))
    {
        Some("Invalid cue or key")
    } else if !s.status.armed || usb_epoch.is_some_and(|e| e != s.epoch || !s.status.usb_connected)
    {
        Some("Output paused")
    } else if !deadline.is_some_and(|d| Instant::now() < d) {
        Some("Expired")
    } else {
        None
    };
    if let Some(reason) = problem {
        row.action = reason.into();
        s.history.push(row);
        return rejection();
    }
    let new_transport = cloud_id.is_none_or(|id| s.history.cloud.accept(id));
    if !new_transport && !s.history.contains(key) {
        row.action = "Invalid or repeated relay ID".into();
        s.history.push(row);
        return rejection();
    }
    let sender = match s.history.reserve(key, button) {
        Ok(sender) => sender,
        Err((result, outcome)) => {
            row.result = result;
            row.action = match result {
                "duplicate" => "Duplicate · no output",
                "conflict" => "Conflicting button · no output",
                _ => "Busy · no output",
            }
            .into();
            s.history.push(row);
            return outcome;
        }
    };
    let outcome = sender.subscribe();
    let (reply, done) = oneshot::channel();
    let Some(job) = prepare_cue(&mut s, button, transmitter, name, deadline, reply) else {
        row.action = "Rejected".into();
        s.status.last_event = row.action.clone();
        s.history.push(row);
        sender.send_replace("rejected");
        return outcome;
    };
    let description = describe(&job, &s.settings);
    if output.try_send(job).is_err() {
        row.action = "Output queue busy".into();
        s.history.push(row);
        sender.send_replace("rejected");
        return outcome;
    }
    row.action = "Pending".into();
    row.result = "pending";
    s.history.push(row);
    let shared = shared.clone();
    // Complete even if the socket disconnects before its acknowledgement.
    tauri::async_runtime::spawn(async move {
        let (status, error) = done.await.unwrap_or(("unknown", String::new()));
        let action = match status {
            "submitted" => description,
            "rejected" => format!("Rejected · {description}"),
            _ => format!("Unconfirmed · {description}"),
        };
        let mut s = shared.lock().unwrap();
        s.history.finish(number, status, action.clone());
        s.status.last_event = action;
        if !error.is_empty() {
            s.status.error = error;
        }
        sender.send_replace(status);
    });
    outcome
}

pub(crate) fn output_thread(shared: Arc<Mutex<Shared>>) -> mpsc::SyncSender<Job> {
    let (sender, receiver) = mpsc::sync_channel::<Job>(8);
    std::thread::spawn(move || {
        let mut keyboard = None;
        for job in receiver {
            let _output_guard = crate::output::OUTPUT.lock().unwrap();
            let mut state = shared.lock().unwrap();
            if !state.status.armed
                || state.epoch != job.epoch
                || Instant::now() >= job.deadline
            {
                let _ = job.reply.send(("rejected", String::new()));
                continue;
            }
            if let Some((config, transmitter, button)) = job.pro_presenter {
                let (outcome, error) =
                    crate::propresenter::send(&config, &transmitter, &button, job.deadline);
                if outcome == "unknown" {
                    state.status.armed = false;
                    state.settings.enabled = false;
                    state.epoch += 1;
                }
                let _ = job.reply.send((outcome, error));
                continue;
            }
            if job.mapping.keyboard.enabled
                && job.mapping.keyboard.application.is_empty()
                && keyboard.is_none()
            {
                match Enigo::new(&enigo::Settings::default()) {
                    Ok(input) => keyboard = Some(input),
                    Err(_) => {
                        state.status.armed = false;
                        state.settings.enabled = false;
                        state.epoch += 1;
                        let _ = job.reply.send(("rejected", "Keyboard unavailable. Check OS input permissions, then enable output again.".into()));
                        continue;
                    }
                }
            }
            // Permissions/initialization may take time. Recheck freshness immediately before output.
            if Instant::now() >= job.deadline {
                let _ = job.reply.send(("rejected", String::new()));
                continue;
            }
            let result = (|| {
                crate::output::send_before(&job.mapping, &mut keyboard, job.deadline)?;
                if state.settings.bitfocus.enabled {
                    if Instant::now() >= job.deadline {
                        return Err("Click expired before Bitfocus output".into());
                    }
                    crate::output::send_bitfocus(
                        &state.settings.bitfocus,
                        job.button,
                        &job.transmitter_id,
                        &job.transmitter_name,
                    )?;
                }
                if state.settings.proclaim.enabled {
                    crate::proclaim::send(&state.settings.proclaim, job.button, job.deadline)?;
                }
                Ok(())
            })();
            match result {
                Ok(()) => {
                    let _ = job.reply.send(("submitted", String::new()));
                }
                Err(OutputError::ApplicationClosed) => {
                    // Keep the user's enablement, but discard this cue and any queued jobs.
                    state.status.armed = false;
                    state.status.waiting_for_application = Some(job.mapping.keyboard.application);
                    state.epoch += 1;
                    let _ = job.reply.send(("unknown", String::new()));
                }
                Err(OutputError::Failed(error)) => {
                    state.status.armed = false;
                    state.settings.enabled = false;
                    state.epoch += 1;
                    keyboard = None;
                    let _ = job.reply.send(("unknown", error));
                }
            }
        }
    });
    sender
}

pub async fn run(
    shared: Arc<Mutex<Shared>>,
    mut commands: watch::Receiver<Option<Credentials>>,
    settings_path: std::path::PathBuf,
    output: mpsc::SyncSender<Job>,
) {
    crate::usb_cues::start(
        shared.clone(),
        output.clone(),
        commands.clone(),
        settings_path,
    );
    let mut backoff = 1;
    loop {
        let credentials = commands.borrow_and_update().clone();
        let Some(credentials) = credentials else {
            if commands.changed().await.is_err() {
                return;
            }
            continue;
        };
        let changed = tokio::select! {
            result = connection(shared.clone(), &credentials, &output) => {
                if let Err(e) = result { shared.lock().unwrap().status.error = e; }
                false
            },
            result = commands.changed() => { if result.is_err() { return; } true }
        };
        {
            let mut s = shared.lock().unwrap();
            s.status.connected = false;
            if !s.status.usb_connected {
                s.status.armed = false;
                s.startup_pending = s.settings.enabled;
                if s.settings.enabled {
                    s.epoch += 1;
                }
            }
        }
        if changed {
            backoff = 1;
            continue;
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(backoff)) => {},
            result = commands.changed() => { if result.is_err() { return; } backoff = 1; continue; }
        }
        backoff = (backoff * 2).min(30);
    }
}

async fn connection(
    shared: Arc<Mutex<Shared>>,
    credentials: &Credentials,
    output: &mpsc::SyncSender<Job>,
) -> Result<(), String> {
    let url = format!(
        "{}/v1/rooms/{}/client",
        API.replace("https://", "wss://"),
        credentials.room
    );
    let mut request = url
        .into_client_request()
        .map_err(|_| "Invalid cloud address")?;
    request.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&format!("Bearer {}", credentials.client_token))
            .map_err(|_| "Invalid cloud credentials")?,
    );
    let (socket, _) = tokio::time::timeout(Duration::from_secs(15), connect_async(request))
        .await
        .map_err(|_| "Cloud connection timed out")?
        .map_err(|_| "Cloud connection failed. Check your network and reconnect.")?;
    let (mut writer, mut reader) = socket.split();
    let mut clock = Clock::default();
    let mut sync: Option<(u64, Instant)> = None;
    let mut heartbeat = tokio::time::interval(Duration::from_secs(20));
    let mut state_poll = tokio::time::interval(Duration::from_millis(50));
    let mut application_poll = tokio::time::interval(Duration::from_secs(1));
    let mut last_message = Instant::now();
    let mut last_sync = Instant::now();
    let mut nonce = 0u64;
    let mut advertised_armed = false;
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_message.elapsed() > Duration::from_secs(60) { return Err("Cloud connection stopped responding".into()); }
                writer.send(Message::Text("ping".into())).await.map_err(|_| "Cloud disconnected")?;
            },
            _ = application_poll.tick() => {
                shared.lock().unwrap().check_application(crate::applications::is_running);
            },
            _ = state_poll.tick() => {
                let armed = { let s = shared.lock().unwrap(); s.status.connected && s.status.armed };
                if armed != advertised_armed {
                    writer.send(Message::Text(json!({"v":1,"type":"arm","armed":armed}).to_string().into())).await.map_err(|_| "Cloud disconnected")?;
                    advertised_armed = armed;
                }
            },
            incoming = reader.next() => {
                let message = incoming.ok_or("Cloud disconnected")?.map_err(|_| "Cloud disconnected")?;
                last_message = Instant::now();
                let text = match message { Message::Text(t) => t, Message::Ping(p) => { writer.send(Message::Pong(p)).await.map_err(|_| "Cloud disconnected")?; continue; }, Message::Close(_) => return Err("Cloud disconnected".into()), _ => continue };
                if text == "pong" { continue; }
                if text.len() > 1024 { return Err("Cloud returned an oversized message".into()); }
                let message: Value = serde_json::from_str(&text).map_err(|_| "Cloud returned invalid data")?;
                if message["v"] != 1 { return Err("Cloud protocol is unsupported".into()); }
                match message["type"].as_str() {
                    Some("ready") => {
                        nonce += 1; sync = Some((nonce, Instant::now())); last_sync = Instant::now();
                        writer.send(Message::Text(json!({"v":1,"type":"sync","nonce":nonce}).to_string().into())).await.map_err(|_| "Cloud disconnected")?;
                    },
                    Some("sync") => {
                        if let Some((expected, start)) = sync {
                            if message["nonce"].as_u64() == Some(expected) {
                                let now = message["now"].as_i64().ok_or("Cloud returned an invalid clock")?;
                                if !clock.sync(now, start) { return Err("Cloud round trip exceeded 500 ms. Reconnecting before accepting clicks.".into()); }
                                sync = None;
                                let mut s = shared.lock().unwrap(); s.connected(); s.status.relay_rtt_ms = Some(start.elapsed().as_millis() as u64);
                            }
                        }
                    },
                    Some("click") => {
                        let id = message["id"].as_str().ok_or("Cloud returned an invalid click")?.to_string();
                        let button = message["button"].as_str().ok_or("Cloud returned an invalid button")?;
                        if button != "previous" && button != "next" { return Err("Cloud returned an invalid button".into()); }
                        // No periodic idle requests: resync on the first real click after a long gap.
                        if last_sync.elapsed() > Duration::from_secs(300) {
                            nonce += 1; let start = Instant::now();
                            writer.send(Message::Text(json!({"v":1,"type":"sync","nonce":nonce}).to_string().into())).await.map_err(|_| "Cloud disconnected")?;
                            let server_now = tokio::time::timeout(Duration::from_millis(500), async {
                                while let Some(reply) = reader.next().await {
                                    let reply = reply.map_err(|_| "Cloud disconnected")?;
                                    if let Message::Text(text) = reply {
                                        if text == "pong" { continue; }
                                        if text.len() > 1024 { return Err("Cloud returned an oversized message"); }
                                        let data: Value = serde_json::from_str(&text).map_err(|_| "Invalid cloud clock reply")?;
                                        if data["v"] == 1 && data["type"] == "sync" && data["nonce"].as_u64() == Some(nonce) {
                                            return data["now"].as_i64().ok_or("Invalid cloud clock");
                                        }
                                        if data["type"] == "click" { return Err("Concurrent clicks during clock synchronization"); }
                                    } else if matches!(reply, Message::Close(_)) { return Err("Cloud disconnected"); }
                                }
                                Err("Cloud disconnected")
                            }).await.map_err(|_| "Clock synchronization timed out")??;
                            if !clock.sync(server_now, start) { return Err("Cloud clock could not be synchronized".into()); }
                            last_sync = Instant::now();
                        }
                        let deadline = message["sentAt"].as_i64().zip(message["expiresAt"].as_i64()).and_then(|(sent, expires)| clock.deadline(sent, expires));
                        let mut result = dispatch(&shared, output, &message, Some(&id), deadline, None);
                        let outcome = result.wait_for(|status| *status != "pending").await.map(|v| *v).unwrap_or("unknown");
                        writer.send(Message::Text(json!({"v":1,"type":"ack","id":id,"status":outcome}).to_string().into())).await.map_err(|_| "Acknowledgement could not be sent")?;
                    },
                    _ => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Settings, Status};
    #[tokio::test]
    async fn both_orders_share_one_output_and_acknowledgement_per_press() {
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener
            .set_read_timeout(Some(Duration::from_millis(100)))
            .unwrap();
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.next.keyboard.enabled = false;
        settings.next.osc.enabled = true;
        settings.next.osc.port = listener.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            epoch: 3,
            startup_pending: false,
            history: Default::default(),
            status: Status {
                armed: true,
                usb_connected: true,
                ..Default::default()
            },
        }));
        let output = output_thread(shared.clone());
        for seq in 1..=2 {
            let id = format!("{}:{seq}", "c".repeat(32));
            let message = json!({
                "button": "next", "transmitterId": "aabbccddeeff", "transmitterName": "Stage A",
                "idempotencyKey": format!("aabbccddeeff:12345678:{seq:08x}"),
            });
            let deadline = Instant::now() + Duration::from_millis(750);
            let usb = || dispatch(&shared, &output, &message, None, Some(deadline), Some(3));
            let cloud = || dispatch(&shared, &output, &message, Some(&id), Some(deadline), None);
            let (mut first, mut second) = if seq == 1 {
                (usb(), cloud())
            } else {
                (cloud(), usb())
            };
            for result in [&mut first, &mut second] {
                assert_eq!(
                    *result.wait_for(|s| *s != "pending").await.unwrap(),
                    "submitted"
                );
            }
            let state = shared.lock().unwrap();
            let rows = &state.history.rows;
            assert_eq!(rows.len(), seq * 2);
            assert_eq!(rows[0].result, "duplicate");
            assert_eq!(rows[1].result, "submitted");
            assert!(rows[1].action.starts_with("OSC /next"));
            assert_eq!(rows[0].idempotency_key, rows[1].idempotency_key);
            assert_ne!(rows[0].method, rows[1].method);
            assert_eq!(rows[0].transmitter_name, "Stage A");
            let cue = state.status.last_cue.as_ref().unwrap();
            assert_eq!(cue.button, "next");
            assert_eq!(cue.transmitter_id, "aabbccddeeff");
            assert!(cue.received_at > 0);
        }
        let mut data = [0; 128];
        assert!(listener.recv(&mut data).is_ok());
        assert!(listener.recv(&mut data).is_ok());
        assert!(listener.recv(&mut data).is_err());
    }

    #[tokio::test]
    async fn usb_requires_matching_hardware_identity_and_a_fresh_enabled_session() {
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.previous.keyboard.enabled = false;
        settings.next.keyboard.enabled = false;
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            epoch: 4,
            startup_pending: false,
            history: Default::default(),
            status: Status {
                armed: true,
                usb_connected: true,
                ..Default::default()
            },
        }));
        let output = output_thread(shared.clone());
        let mut msg = json!({"button":"previous","transmitterId":"aabbccddeeff"});
        let fresh = Some(Instant::now() + Duration::from_millis(750));
        dispatch(&shared, &output, &msg, None, fresh, Some(4));
        msg["idempotencyKey"] = json!("123456789012:abcdabcd:00000001");
        dispatch(&shared, &output, &msg, None, fresh, Some(4));
        msg["idempotencyKey"] = json!("aabbccddeeff:abcdabcd:00000001");
        dispatch(&shared, &output, &msg, None, fresh, Some(3));
        dispatch(&shared, &output, &msg, None, None, Some(4));
        let mut accepted = dispatch(&shared, &output, &msg, None, fresh, Some(4));
        assert_eq!(
            *accepted
                .wait_for(|status| *status != "pending")
                .await
                .unwrap(),
            "submitted"
        );
        msg["button"] = json!("next");
        dispatch(&shared, &output, &msg, None, fresh, Some(4));
        let s = shared.lock().unwrap();
        assert_eq!(
            s.history.rows.iter().map(|r| r.result).collect::<Vec<_>>(),
            [
                "conflict",
                "submitted",
                "rejected",
                "rejected",
                "rejected",
                "rejected"
            ]
        );
    }

    #[tokio::test]
    async fn paused_channel_blocks_queued_output() {
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut settings = Settings::default();
        settings.next.keyboard.enabled = false;
        settings.next.osc.enabled = true;
        settings.next.osc.port = listener.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings: settings.clone(),
            status: Status {
                connected: true,
                armed: false,
                ..Default::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let (reply, done) = oneshot::channel();
        output_thread(shared)
            .send(Job {
                epoch: 0,
                deadline: Instant::now() + Duration::from_millis(750),
                button: "next",
                transmitter_id: String::new(),
                transmitter_name: String::new(),
                mapping: settings.next,
                pro_presenter: None,
                reply,
            })
            .unwrap();
        assert_eq!(done.await.unwrap().0, "rejected");
        assert_eq!(
            listener.recv(&mut [0; 64]).unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }
    #[tokio::test]
    async fn missing_application_pauses_output_without_using_the_focused_keyboard() {
        let mut settings = Settings::default();
        settings.enabled = true;
        let target = if cfg!(target_os = "windows") {
            r"C:\ClikkaMissingTestTarget\missing.exe"
        } else {
            "org.clikka.missing-test-target"
        };
        settings.next.keyboard.application = target.into();
        let shared = Arc::new(Mutex::new(Shared {
            settings: settings.clone(),
            status: Status {
                armed: true,
                ..Default::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let (reply, done) = oneshot::channel();
        let job = Job {
            epoch: 0,
            deadline: Instant::now() + Duration::from_millis(750),
            button: "next",
            transmitter_id: String::new(),
            transmitter_name: String::new(),
            mapping: settings.next,
            pro_presenter: None,
            reply,
        };
        assert_eq!(job.keyboard_target(), Some(target));
        output_thread(shared.clone()).send(job).unwrap();
        let (outcome, error) = done.await.unwrap();
        assert_eq!(outcome, "unknown");
        let state = shared.lock().unwrap();
        assert!(!state.status.armed);
        assert_eq!(state.epoch, 1);
        if cfg!(any(target_os = "macos", target_os = "windows")) {
            assert!(error.is_empty());
            assert!(state.settings.enabled);
            assert_eq!(
                state.status.waiting_for_application.as_deref(),
                Some(target)
            );
        } else {
            assert!(error.contains("unavailable on this platform"));
            assert!(!state.settings.enabled);
            assert!(state.status.waiting_for_application.is_none());
        }
    }

    #[tokio::test]
    async fn osc_failure_still_disables_output_when_the_app_is_missing() {
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.next.keyboard.application = "org.clikka.missing-test-target".into();
        settings.next.osc.enabled = true;
        settings.next.osc.port = 0;
        let shared = Arc::new(Mutex::new(Shared {
            settings: settings.clone(),
            status: Status {
                armed: true,
                ..Default::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let (reply, done) = oneshot::channel();
        output_thread(shared.clone())
            .send(Job {
                epoch: 0,
                deadline: Instant::now() + Duration::from_millis(750),
                button: "next",
                transmitter_id: String::new(),
                transmitter_name: String::new(),
                mapping: settings.next,
                pro_presenter: None,
                reply,
            })
            .unwrap();
        assert_eq!(done.await.unwrap().1, "OSC packet could not be sent");
        let state = shared.lock().unwrap();
        assert!(!state.settings.enabled);
        assert!(!state.status.armed);
        assert!(state.status.waiting_for_application.is_none());
    }

    #[tokio::test]
    async fn independent_channels_use_their_own_outputs_and_reject_old_epochs() {
        for port_offset in 0..2 {
            let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let mut settings = Settings::default();
            settings.next.keyboard.enabled = false;
            settings.next.osc.enabled = true;
            settings.next.osc.port = listener.local_addr().unwrap().port();
            settings.next.osc.value = 10 + port_offset;
            let shared = Arc::new(Mutex::new(Shared {
                settings: settings.clone(),
                status: Status {
                    armed: true,
                    ..Default::default()
                },
                epoch: 2,
                history: Default::default(),
                startup_pending: false,
            }));
            let output = output_thread(shared);
            for (epoch, expected) in [(1, "rejected"), (2, "submitted")] {
                let (reply, done) = oneshot::channel();
                output
                    .send(Job {
                        epoch,
                        deadline: Instant::now() + Duration::from_millis(750),
                        button: "next",
                        transmitter_id: String::new(),
                        transmitter_name: String::new(),
                        mapping: settings.next.clone(),
                        pro_presenter: None,
                        reply,
                    })
                    .unwrap();
                assert_eq!(done.await.unwrap().0, expected);
                let mut bytes = [0; 128];
                if expected == "submitted" {
                    listener.set_nonblocking(false).unwrap();
                    listener
                        .set_read_timeout(Some(Duration::from_secs(1)))
                        .unwrap();
                    let length = listener.recv(&mut bytes).unwrap();
                    assert_eq!(
                        &bytes[..length],
                        crate::output::osc_packet(&settings.next.osc)
                    );
                } else {
                    assert_eq!(
                        listener.recv(&mut bytes).unwrap_err().kind(),
                        std::io::ErrorKind::WouldBlock
                    );
                }
            }
        }
    }
    #[tokio::test]
    async fn forwards_both_directions_to_the_bitfocus_module() {
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener
            .set_read_timeout(Some(Duration::from_secs(1)))
            .unwrap();
        let mut settings = Settings::default();
        settings.previous.keyboard.enabled = false;
        settings.next.keyboard.enabled = false;
        settings.bitfocus.enabled = true;
        settings.bitfocus.port = listener.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            status: Status {
                armed: true,
                ..Default::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let output = output_thread(shared.clone());
        for (_sequence, button, transmitter_id, transmitter_name, address) in [
            (
                1,
                "next",
                "",
                "",
                b"/clikka/next\0\0\0\0,i\0\0\0\0\0\x01".as_slice(),
            ),
            (
                2,
                "previous",
                "aabbccddeeff",
                "M5 one",
                b"/clikka/previous\0\0\0\0,iss\0\0\0\0\0\0\0\x01aabbccddeeff\0\0\0\0M5 one\0\0"
                    .as_slice(),
            ),
        ] {
            let (reply, done) = oneshot::channel();
            let deadline = Instant::now() + Duration::from_millis(750);
            let job = prepare_cue(
                &mut shared.lock().unwrap(),
                button,
                transmitter_id,
                transmitter_name,
                Some(deadline),
                reply,
            );
            output.send(job.unwrap()).unwrap();
            assert_eq!(done.await.unwrap().0, "submitted");
            let mut bytes = [0; 64];
            let length = listener.recv(&mut bytes).unwrap();
            assert_eq!(&bytes[..length], address);
        }
    }
    #[tokio::test]
    async fn restricted_clicks_never_fall_back_to_keyboard_or_osc() {
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut settings = Settings::default();
        settings.pro_presenter.enabled = true;
        settings.next.osc.enabled = true;
        settings.next.osc.port = listener.local_addr().unwrap().port();
        settings.bitfocus.enabled = true;
        settings.bitfocus.port = listener.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings: settings.clone(),
            status: Status {
                armed: true,
                ..Default::default()
            },
            epoch: 0,
            history: Default::default(),
            startup_pending: false,
        }));
        let output = output_thread(shared.clone());
        let (reply, done) = oneshot::channel();
        output
            .send(Job {
                epoch: 0,
                deadline: Instant::now() + Duration::from_millis(750),
                button: "next",
                transmitter_id: String::new(),
                transmitter_name: String::new(),
                mapping: settings.next,
                pro_presenter: Some((settings.pro_presenter, "aabbccddeeff".into(), "next".into())),
                reply,
            })
            .unwrap();
        let (outcome, error) = done.await.unwrap();
        assert_eq!(outcome, "rejected");
        assert!(error.contains("no assigned"));
        assert!(shared.lock().unwrap().status.armed);
        assert_eq!(
            listener.recv(&mut [0; 64]).unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }
}
