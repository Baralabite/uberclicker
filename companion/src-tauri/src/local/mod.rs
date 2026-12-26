// Only the Clikka Desktop UI can grant or revoke local access. Persist the verifier,
// never the bearer key. No listener exists until the user opts in.
mod control;
mod http;

use crate::channels::{Channels, LOCAL};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    net::TcpListener,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::{oneshot, watch};

const ADDRESS: &str = "127.0.0.1:49725";
type Reply = Result<Value, String>;
type Pending = (String, oneshot::Sender<Reply>);
#[derive(Default)]
struct Server {
    shutdown: Option<watch::Sender<()>>,
    error: Option<String>,
}
pub(crate) struct Local {
    path: PathBuf,
    server: Mutex<Server>,
    log: Mutex<VecDeque<Value>>,
    pending: Mutex<Option<Pending>>,
}
impl Local {
    fn new(path: PathBuf) -> Self {
        Self {
            path,
            server: Default::default(),
            log: Default::default(),
            pending: Default::default(),
        }
    }
    fn record(&self, source: &str, operation: &str, status: u16, outcome: &str) {
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let mut log = self.log.lock().unwrap();
        log.push_front(json!({ "at":at, "source":source, "operation":operation, "status":status, "outcome":outcome }));
        log.truncate(100);
    }
}

fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Randomness unavailable")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn install<R: Runtime>(app: &AppHandle<R>, path: PathBuf) {
    app.manage(Local::new(path));
    let state = app.state::<Local>();
    if !state.path.exists() {
        return;
    }
    let mut server = state.server.lock().unwrap();
    let result = fs::read(&state.path)
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or_else(|| {
            "Local access settings unreadable. Disable and re-enable local access.".to_string()
        })
        .and_then(|digest| start(app, &mut server, digest, false, ADDRESS));
    server.error = result.err();
}

fn start<R: Runtime>(
    app: &AppHandle<R>,
    server: &mut Server,
    digest: [u8; 32],
    save: bool,
    address: &str,
) -> Result<std::net::SocketAddr, String> {
    if server.shutdown.is_some() {
        return Err("Disable the server before creating a new key.".into());
    }
    let listener = TcpListener::bind(address).map_err(|_| {
        format!("Cannot listen on {address}. Check whether another application is using that port.")
    })?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let bound = listener.local_addr().map_err(|e| e.to_string())?;
    if save {
        let state = app.state::<Local>();
        fs::create_dir_all(state.path.parent().unwrap())
            .and_then(|_| fs::write(&state.path, digest))
            .map_err(|_| "Could not save local access settings")?;
    }
    let (shutdown, stopped) = watch::channel(());
    server.shutdown = Some(shutdown);
    server.error = None;
    tauri::async_runtime::spawn(http::serve(app.clone(), listener, digest, stopped));
    Ok(bound)
}

#[tauri::command]
pub fn local_status(state: State<Local>) -> Value {
    let server = state.server.lock().unwrap();
    json!({ "enabled":server.shutdown.is_some(), "error":server.error, "log":*state.log.lock().unwrap() })
}

#[tauri::command]
pub fn local_enable(app: AppHandle, state: State<Local>) -> Reply {
    let secret = format!("clikka_local_{}{}", random_id()?, random_id()?);
    start(
        &app,
        &mut state.server.lock().unwrap(),
        Sha256::digest(secret.as_bytes()).into(),
        true,
        ADDRESS,
    )?;
    Ok(json!({"secret":secret}))
}

#[tauri::command]
pub fn local_disable(state: State<Local>, channels: State<Channels>) -> Result<(), String> {
    let mut server = state.server.lock().unwrap();
    server.shutdown.take();
    state.pending.lock().unwrap().take();
    if let Ok(client) = channels.get(LOCAL) {
        let mut s = client.shared.lock().unwrap();
        s.settings.enabled = false;
        s.set_armed(false)?;
    }
    server.error = fs::remove_file(&state.path)
        .err()
        .filter(|e| e.kind() != std::io::ErrorKind::NotFound)
        .map(|_| {
            "Stopped, but could not remove saved access. Retry before restarting Clikka Desktop."
                .to_string()
        });
    server.error.clone().map_or(Ok(()), Err)
}

// The renderer owns the Cue client, USB configuration sessions and account UI.
// A single outstanding request prevents overlapping edits and late responses.
async fn renderer<R: Runtime>(
    app: &AppHandle<R>,
    tool: &str,
    args: Value,
    started: std::time::Instant,
) -> Reply {
    let deadline = if tool == "send_remote_cue" { 750 } else { 3000 };
    let remaining = Duration::from_millis(deadline)
        .checked_sub(started.elapsed())
        .ok_or("Command expired")?;
    let id = random_id()?;
    let state = app.state::<Local>();
    let (tx, rx) = oneshot::channel();
    {
        let mut pending = state.pending.lock().unwrap();
        if pending
            .as_ref()
            .is_some_and(|(_, sender)| !sender.is_closed())
        {
            return Err("Another Clikka Desktop UI command is in progress".into());
        }
        *pending = Some((id.clone(), tx));
    }
    let expires = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
        + remaining.as_millis() as u64;
    app.emit_to(
        "main",
        "clikka-control",
        json!({ "id":id, "tool":tool, "args":args, "expires":expires }),
    )
    .map_err(|_| "Could not reach the Clikka Desktop window")?;
    tokio::time::timeout(Duration::from_secs(40), rx)
        .await
        .map_err(|_| "Clikka Desktop timed out. Check the result before retrying.")?
        .map_err(|_| "Command cancelled")?
}

#[tauri::command]
pub fn local_pending(id: String, state: State<Local>) -> bool {
    state
        .pending
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|(key, tx)| *key == id && !tx.is_closed())
}

#[tauri::command]
pub fn local_reply(id: String, result: Option<Value>, error: Option<String>, state: State<Local>) {
    let mut pending = state.pending.lock().unwrap();
    if pending.as_ref().is_some_and(|(key, _)| *key == id) {
        let (_, sender) = pending.take().unwrap();
        let _ = sender.send(match error {
            Some(message) => Err(message),
            None => Ok(result.unwrap_or(Value::Null)),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        model::{Settings, Status},
        Client, Shared,
    };
    use std::sync::Arc;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    #[tokio::test]
    async fn loopback_api_and_mcp_share_live_output_and_respect_pause() {
        let dir = std::env::temp_dir().join(format!("clikka-local-{}", random_id().unwrap()));
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        app.manage(Channels::load(
            dir.join("channels"),
            &Settings::default(),
            false,
            None,
        ));
        app.manage(Client {
            output: Default::default(),
            shared: Arc::new(Mutex::new(Shared {
                settings: Settings::default(),
                status: Status::default(),
                epoch: 0,
                startup_pending: false,
                history: Default::default(),
            })),
            commands: watch::channel(None).0,
            path: dir.join("settings.json"),
        });
        install(app.handle(), dir.join("digest"));
        assert_eq!(local_status(app.state())["enabled"], false);
        let key = format!("clikka_local_{}", random_id().unwrap());
        let digest: [u8; 32] = Sha256::digest(key.as_bytes()).into();
        let state = app.state::<Local>();
        let address = start(
            app.handle(),
            &mut state.server.lock().unwrap(),
            digest,
            true,
            "127.0.0.1:0",
        )
        .unwrap();
        let url = format!("http://{address}");
        assert_eq!(fs::read(&state.path).unwrap(), digest);
        assert_eq!(local_status(app.state())["enabled"], true);
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(4))
            .build()
            .unwrap();
        let post = |name: &str, args: Value| {
            client
                .post(format!("{url}/{name}"))
                .bearer_auth(&key)
                .json(&args)
        };
        let rpc = |name: &str, args: Value| {
            post(
                "mcp",
                json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":name,"arguments":args}}),
            )
        };
        let local = json!({"room":"local"});
        assert_eq!(
            client
                .get(format!("{url}/v1/tools"))
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        assert_eq!(
            post("v1/companion_status", json!({}))
                .header("Origin", "https://example.com")
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        assert_eq!(
            client
                .get(format!("{url}/v1/tools"))
                .header("Host", "wrong.example")
                .bearer_auth(&key)
                .send()
                .await
                .unwrap()
                .status(),
            403
        );
        let tools = client
            .get(format!("{url}/v1/tools"))
            .bearer_auth(&key)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        let list = post("mcp", json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(list["result"], tools);
        assert!(tools["tools"].as_array().unwrap().len() >= 30);
        let init=post("mcp",json!({"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-11-25"}})).send().await.unwrap().json::<Value>().await.unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "clikka-desktop");
        assert_eq!(
            post(
                "mcp",
                json!({"jsonrpc":"2.0","method":"notifications/initialized"})
            )
            .send()
            .await
            .unwrap()
            .status(),
            202
        );
        assert_eq!(
            post("v1/send_cue", json!({"room":"local","button":"bad"}))
                .send()
                .await
                .unwrap()
                .status(),
            400
        );
        let cue = json!({"room":"local","button":"next"});
        assert_eq!(
            post("v1/send_cue", cue.clone())
                .send()
                .await
                .unwrap()
                .status(),
            409
        );
        let udp = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        for name in ["proPresenter", "proclaim"] {
            let removed = json!({"room":"local","settings":{(name):{"enabled":true}}});
            assert_eq!(
                post("v1/update_channel", removed)
                    .send()
                    .await
                    .unwrap()
                    .status(),
                409
            );
        }
        let update = json!({"room":"local","settings":{"previous":{"keyboard":{"enabled":false}},"next":{"keyboard":{"enabled":false},"osc":{"enabled":true,"port":udp.local_addr().unwrap().port()}}}});
        assert_eq!(
            post("v1/update_channel", update.clone())
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        let view = rpc("get_channel", local.clone())
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(!view.contains("proPresenter"));
        assert!(!view.contains("proclaim"));
        let arm = rpc("set_output", json!({"room":"local","enabled":true}))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(arm["result"]["isError"], false);
        assert_eq!(
            post("v1/update_channel", update)
                .send()
                .await
                .unwrap()
                .status(),
            409
        );
        let sent = rpc("send_cue", cue.clone())
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(sent["result"]["isError"], false);
        let mut buf = [0; 64];
        tokio::time::timeout(Duration::from_secs(1), udp.recv(&mut buf))
            .await
            .unwrap()
            .unwrap();
        assert!(buf.starts_with(b"/next\0"));
        assert_eq!(
            post("v1/pause_all", json!({}))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        assert_eq!(
            rpc("send_cue", cue)
                .send()
                .await
                .unwrap()
                .json::<Value>()
                .await
                .unwrap()["result"]["isError"],
            true
        );
        let rows = post("v1/cue_log", local)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(rows[1]["method"], "MCP");
        assert_eq!(rows[1]["result"], "submitted");
        let log = local_status(app.state())["log"].to_string();
        assert!(!log.contains(&key) && !log.contains("private-value"));
        assert!(log.contains("MCP") && log.contains("API"));
        for _ in 0..110 {
            state.record("API", "test", 200, "ok");
        }
        assert_eq!(state.log.lock().unwrap().len(), 100);
        assert_eq!(
            post("v1/set_output", json!({"room":"local","enabled":true}))
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        local_disable(app.state(), app.state()).unwrap();
        assert!(!state.path.exists());
        assert_eq!(local_status(app.state())["enabled"], false);
        let output = app.state::<Channels>().get(LOCAL).unwrap();
        assert!(!output.shared.lock().unwrap().status.armed);
        fs::remove_dir_all(dir).unwrap();
    }
}
