use crate::{
    model::{is_transmitter_id, is_transmitter_name, LanRemote},
    Client, Shared,
};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddrV4},
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};
use tokio::{io::AsyncReadExt, net::TcpStream, task::JoinHandle};

const SERVICE: &str = "_clikka._tcp.local.";
const FRAME_LIMIT: usize = 512;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Discovered {
    #[serde(flatten)]
    pub(crate) identity: LanRemote,
    pub pointer: bool,
    pub(crate) addresses: Vec<Ipv4Addr>,
    pub(crate) port: u16,
    #[serde(skip)]
    fullname: String,
}

#[derive(Default)]
pub struct Discovery {
    daemon: Mutex<Option<ServiceDaemon>>,
    remotes: Arc<Mutex<HashMap<String, Discovered>>>,
}

impl Discovery {
    pub fn start(&self) -> Result<(), String> {
        let mut daemon = self.daemon.lock().unwrap();
        if daemon.is_some() {
            return Ok(());
        }
        let service =
            ServiceDaemon::new().map_err(|e| format!("LAN discovery unavailable: {e}"))?;
        let events = service
            .browse(SERVICE)
            .map_err(|e| format!("Could not browse LAN remotes: {e}"))?;
        let remotes = self.remotes.clone();
        std::thread::spawn(move || {
            while let Ok(event) = events.recv() {
                match event {
                    ServiceEvent::ServiceResolved(info) => {
                        let (Some(id), Some(name)) = (
                            info.get_property_val_str("id"),
                            info.get_property_val_str("name"),
                        ) else {
                            continue;
                        };
                        if info.get_property_val_str("v") != Some("1")
                            || !is_transmitter_id(id)
                            || !is_transmitter_name(name)
                            || info.get_port() == 0
                        {
                            continue;
                        }
                        let mut addresses: Vec<_> = info.get_addresses_v4().into_iter().collect();
                        addresses.sort();
                        if addresses.is_empty() {
                            continue;
                        }
                        let mut list = remotes.lock().unwrap();
                        if list.len() >= 128 && !list.contains_key(id) {
                            continue;
                        }
                        list.insert(
                            id.into(),
                            Discovered {
                                identity: LanRemote {
                                    transmitter_id: id.into(),
                                    transmitter_name: name.into(),
                                },
                                pointer: info.get_property_val_str("pointer") == Some("1") && id.len() == 32,
                                addresses,
                                port: info.get_port(),
                                fullname: info.get_fullname().into(),
                            },
                        );
                    }
                    ServiceEvent::ServiceRemoved(_, fullname) => {
                        remotes
                            .lock()
                            .unwrap()
                            .retain(|_, remote| remote.fullname != fullname);
                    }
                    _ => {}
                }
            }
        });
        *daemon = Some(service);
        Ok(())
    }

    pub fn list(&self) -> Vec<Discovered> {
        let mut list: Vec<_> = self.remotes.lock().unwrap().values().cloned().collect();
        list.sort_by(|a, b| {
            a.identity
                .transmitter_name
                .cmp(&b.identity.transmitter_name)
        });
        list
    }
}
impl Drop for Discovery {
    fn drop(&mut self) {
        if let Some(daemon) = self.daemon.get_mut().unwrap().take() {
            let _ = daemon.shutdown();
        }
    }
}

struct Peer {
    address: Discovered,
    task: JoinHandle<()>,
}
impl Drop for Peer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn disconnected(shared: &mut Shared, id: &str) {
    shared.status.lan_connected.retain(|remote| remote != id);
    if shared.status.lan_connected.is_empty() && shared.status.connected {
        shared.status.connected = false;
        shared.status.armed = false;
        shared.startup_pending = shared.settings.enabled;
        shared.epoch += 1;
    }
}

pub async fn run(client: Weak<Client>, discovery: Arc<Discovery>) {
    let mut peers: HashMap<String, Peer> = HashMap::new();
    loop {
        let Some(client) = client.upgrade() else {
            break;
        };
        let (enabled, selected) = {
            let mut state = client.shared.lock().unwrap();
            state.check_application(crate::applications::is_running);
            (
                state.settings.enabled
                    && (state.startup_pending
                        || state.status.armed
                        || state.status.waiting_for_application.is_some()),
                state.settings.lan_remotes.clone(),
            )
        };
        if enabled {
            if let Err(error) = discovery.start() {
                client.shared.lock().unwrap().status.error = error;
            }
        }
        let devices = discovery.remotes.lock().unwrap().clone();
        peers.retain(|id, peer| {
            let keep = enabled
                && !peer.task.is_finished()
                && selected.iter().any(|remote| &remote.transmitter_id == id)
                && devices.get(id).is_some_and(|device| {
                    device.addresses == peer.address.addresses && device.port == peer.address.port
                });
            if !keep {
                disconnected(&mut client.shared.lock().unwrap(), id);
            }
            keep
        });
        if enabled {
            for remote in selected {
                let id = remote.transmitter_id;
                if peers.contains_key(&id) {
                    continue;
                }
                let Some(device) = devices.get(&id).cloned() else {
                    continue;
                };
                let shared = client.shared.clone();
                let output = client.output().clone();
                let endpoint = device.clone();
                let task = tokio::spawn(async move {
                    receive(shared, output, endpoint).await;
                });
                peers.insert(
                    id,
                    Peer {
                        address: device,
                        task,
                    },
                );
            }
        }
        drop(client);
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

fn valid_frame(message: &Value, id: &str) -> bool {
    message["v"] == 1
        && message["transmitterId"] == id
        && message["transmitterName"]
            .as_str()
            .is_some_and(is_transmitter_name)
        && match message["type"].as_str() {
            Some("hello") => true,
            Some("cue") => {
                matches!(message["button"].as_str(), Some("previous" | "next"))
                    && message["idempotencyKey"]
                        .as_str()
                        .is_some_and(|key| crate::cues::lan_key(key, id))
            }
            _ => false,
        }
}
async fn receive(
    shared: Arc<Mutex<Shared>>,
    output: std::sync::mpsc::SyncSender<crate::relay::Job>,
    device: Discovered,
) {
    let id = device.identity.transmitter_id;
    for address in device.addresses {
        if let Ok(Ok(stream)) = tokio::time::timeout(
            Duration::from_secs(2),
            TcpStream::connect(SocketAddrV4::new(address, device.port)),
        )
        .await
        {
            stream_frames(&shared, &output, &id, stream).await;
            break;
        }
    }
    disconnected(&mut shared.lock().unwrap(), &id);
}

async fn stream_frames(
    shared: &Arc<Mutex<Shared>>,
    output: &std::sync::mpsc::SyncSender<crate::relay::Job>,
    id: &str,
    mut stream: TcpStream,
) {
    let _ = stream.set_nodelay(true);
    let mut bytes = [0; 1024];
    let mut line = Vec::with_capacity(FRAME_LIMIT);
    let mut ready = false;
    loop {
        let Ok(Ok(count)) =
            tokio::time::timeout(Duration::from_secs(15), stream.read(&mut bytes)).await
        else {
            return;
        };
        if count == 0 {
            return;
        }
        for &byte in &bytes[..count] {
            if byte != b'\n' {
                if line.len() >= FRAME_LIMIT {
                    return;
                }
                line.push(byte);
                continue;
            }
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                return;
            };
            line.clear();
            if !valid_frame(&message, id) {
                return;
            }
            let epoch = {
                let mut state = shared.lock().unwrap();
                if !state.settings.enabled
                    || !state
                        .settings
                        .lan_remotes
                        .iter()
                        .any(|remote| remote.transmitter_id == id)
                {
                    return;
                }
                if message["type"] == "hello" {
                    if !state.status.lan_connected.iter().any(|remote| remote == id) {
                        state.status.lan_connected.push(id.into());
                    }
                    if !state.status.connected {
                        state.connected();
                    }
                    ready = true;
                    continue;
                }
                if !ready {
                    return;
                }
                state.epoch
            };
            crate::relay::dispatch_from(
                shared,
                output,
                &message,
                None,
                Some(Instant::now() + Duration::from_millis(750)),
                Some(epoch),
                "LAN",
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{model::Settings, relay};
    use serde_json::json;
    use tokio::{
        io::AsyncWriteExt,
        net::{TcpListener, UdpSocket},
    };

    #[tokio::test]
    async fn selected_phone_hello_arms_and_repeated_cues_reach_real_osc_once() {
        let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let id = "a".repeat(32);
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.lan_name = "Stage".into();
        settings.lan_remotes = vec![LanRemote {
            transmitter_id: id.clone(),
            transmitter_name: "Phone".into(),
        }];
        settings.previous.keyboard.enabled = false;
        settings.next.keyboard.enabled = false;
        settings.next.osc.enabled = true;
        settings.next.osc.port = udp.local_addr().unwrap().port();
        let shared = Arc::new(Mutex::new(Shared {
            settings,
            status: Default::default(),
            epoch: 0,
            startup_pending: true,
            history: Default::default(),
        }));
        let output = relay::output_thread(shared.clone());
        let mut sender = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (receiver, _) = listener.accept().await.unwrap();
        let state = shared.clone();
        let expected = id.clone();
        let task = tokio::spawn(async move {
            stream_frames(&state, &output, &expected, receiver).await;
        });
        let hello = json!({"v":1,"type":"hello","transmitterId":id,"transmitterName":"Phone"});
        let cue = json!({"v":1,"type":"cue","transmitterId":id,"transmitterName":"Phone","button":"next",
            "idempotencyKey":format!("{id}:00000001:00000002")});
        let line = format!("{hello}\n{cue}\n{cue}\n");
        sender.write_all(&line.as_bytes()[..20]).await.unwrap();
        sender.write_all(&line.as_bytes()[20..]).await.unwrap();
        let mut bytes = [0; 128];
        let count = tokio::time::timeout(Duration::from_secs(2), udp.recv(&mut bytes))
            .await
            .unwrap()
            .unwrap();
        assert!(bytes[..count].starts_with(b"/next\0"));
        assert!(
            tokio::time::timeout(Duration::from_millis(100), udp.recv(&mut bytes))
                .await
                .is_err()
        );
        let status = shared.lock().unwrap();
        assert!(status.status.armed);
        assert_eq!(status.status.lan_connected, vec![id]);
        assert_eq!(status.history.rows.len(), 2);
        assert!(status
            .history
            .rows
            .iter()
            .any(|row| row.result == "duplicate" && row.method == "LAN"));
        drop(status);
        drop(sender);
        task.await.unwrap();
    }

    #[test]
    fn discovers_remote_by_txt_identity_and_srv_port() {
        let discovery = Discovery::default();
        discovery.start().unwrap();
        let publisher = ServiceDaemon::new().unwrap();
        let id = "112233445566";
        let service = mdns_sd::ServiceInfo::new(
            SERVICE,
            &format!("Clikka-{id}"),
            &format!("Clikka-{id}.local."),
            "",
            45972,
            &[("v", "1"), ("id", id), ("name", "Discovery test")][..],
        )
        .unwrap()
        .enable_addr_auto();
        publisher.register(service).unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(remote) = discovery
                .list()
                .into_iter()
                .find(|remote| remote.identity.transmitter_id == id)
            {
                assert_eq!(remote.identity.transmitter_name, "Discovery test");
                assert_eq!(remote.port, 45972);
                assert!(!remote.addresses.is_empty());
                break;
            }
            assert!(
                Instant::now() < until,
                "LAN advertisement was not discovered"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = publisher.shutdown();
    }

    #[test]
    fn accepts_only_matching_identity_and_valid_key() {
        let hello =
            json!({"v":1,"type":"hello","transmitterId":"aabbccddeeff","transmitterName":"M5"});
        assert!(valid_frame(&hello, "aabbccddeeff"));
        assert!(!valid_frame(&hello, "112233445566"));
        let mut cue = hello;
        cue["type"] = json!("cue");
        cue["button"] = json!("previous");
        cue["idempotencyKey"] = json!("aabbccddeeff:00000001:00000002");
        assert!(valid_frame(&cue, "aabbccddeeff"));
        cue["idempotencyKey"] = json!("aabbccddeeff:00000000:00000002");
        assert!(!valid_frame(&cue, "aabbccddeeff"));
    }
}
