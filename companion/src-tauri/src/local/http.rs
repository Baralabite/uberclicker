use super::{
    control::{self, TOOLS},
    Local,
};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response,
};
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    convert::Infallible,
    sync::Arc,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::{watch, Semaphore};

type ResponseBody = Response<Full<Bytes>>;
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

pub(super) async fn serve<R: Runtime>(
    app: AppHandle<R>,
    listener: std::net::TcpListener,
    digest: [u8; 32],
    mut stop: watch::Receiver<()>,
) {
    let address = listener.local_addr().unwrap();
    let listener =
        tokio::net::TcpListener::from_std(listener).expect("Nonblocking loopback listener");
    let limit = Arc::new(Semaphore::new(16));
    loop {
        let connection = tokio::select! {
            biased;
            _ = stop.changed() => break,
            stream = listener.accept() => stream,
        };
        let Ok((socket, _)) = connection else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let Ok(permit) = limit.clone().try_acquire_owned() else {
            continue;
        };
        let app = app.clone();
        let mut cancelled = stop.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let service = service_fn(move |req| {
                let app = app.clone();
                async move { Ok::<_, Infallible>(request(&app, req, digest, address).await) }
            });
            let connection = http1::Builder::new()
                .keep_alive(false)
                .max_buf_size(32768)
                .serve_connection(TokioIo::new(socket), service);
            tokio::select! {
                biased;
                _ = cancelled.changed() => (),
                _ = tokio::time::timeout(Duration::from_secs(50),connection) => (),
            }
        });
    }
}

fn reply(status: u16, body: Value) -> ResponseBody {
    let bytes = if body.is_null() {
        Bytes::new()
    } else {
        Bytes::from(body.to_string())
    };
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Full::new(bytes))
        .unwrap()
}
fn error(status: u16, message: &str) -> ResponseBody {
    reply(status, json!({"error":message}))
}
fn rpc_error(id: &Value, code: i32, message: &str) -> ResponseBody {
    reply(
        200,
        json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}}),
    )
}
fn rpc_result(id: &Value, result: Value) -> ResponseBody {
    reply(200, json!({"jsonrpc":"2.0","id":id,"result":result}))
}

async fn request<R: Runtime>(
    app: &AppHandle<R>,
    req: Request<Incoming>,
    digest: [u8; 32],
    address: std::net::SocketAddr,
) -> ResponseBody {
    let started = Instant::now();
    let (parts, body) = req.into_parts();
    let headers = &parts.headers;
    let header = |key: &str| headers.get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    // Non-browser clients only. Even a valid key must target the loopback host directly.
    if header("host") != address.to_string() || headers.contains_key("origin") {
        return error(403, "Only direct local clients are allowed");
    }
    let source = if parts.uri.path() == "/mcp" {
        "MCP"
    } else {
        "API"
    };
    let state = app.state::<Local>();
    let auth = header("authorization")
        .strip_prefix("Bearer ")
        .unwrap_or("");
    if !auth.starts_with("clikka_local_")
        || !bool::from(Sha256::digest(auth.as_bytes()).as_slice().ct_eq(&digest))
    {
        state.record(source, "Authorization", 401, "denied");
        let mut response = error(401, "Local Clikka Desktop key required");
        response
            .headers_mut()
            .insert("www-authenticate", "Bearer".parse().unwrap());
        return response;
    }
    let mut trace = Trace {
        started,
        source,
        operation: "Request",
        outcome: "",
    };
    let response = dispatch(app, parts, body, &mut trace).await;
    let status = response.status();
    if trace.outcome.is_empty() {
        trace.outcome = if status.is_success() { "ok" } else { "error" };
    }
    state.record(source, trace.operation, status.as_u16(), trace.outcome);
    response
}

struct Trace {
    started: Instant,
    source: &'static str,
    operation: &'static str,
    outcome: &'static str,
}

fn tools() -> Value {
    json!({"tools":TOOLS.iter().map(|t| t.schema()).collect::<Vec<_>>()})
}

async fn dispatch<R: Runtime>(
    app: &AppHandle<R>,
    parts: hyper::http::request::Parts,
    body: Incoming,
    trace: &mut Trace,
) -> ResponseBody {
    let source = trace.source;
    let headers = &parts.headers;
    let header = |key: &str| headers.get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    if source == "MCP" {
        trace.outcome = "error";
    }
    let path = parts.uri.path();
    if parts.method == "GET" && path == "/v1/tools" {
        trace.operation = "tools/list";
        return reply(200, tools());
    }
    if parts.method != "POST" {
        if source == "MCP" && parts.method == "GET" {
            trace.operation = "Stream probe";
            trace.outcome = "unsupported";
        }
        let mut response = error(405, "Use POST");
        response
            .headers_mut()
            .insert("allow", "POST".parse().unwrap());
        return response;
    }
    if !header("content-type")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .eq_ignore_ascii_case("application/json")
    {
        return error(415, "Use application/json");
    }
    let bytes =
        match tokio::time::timeout(Duration::from_secs(5), Limited::new(body, 131072).collect())
            .await
        {
            Ok(Ok(data)) => data.to_bytes(),
            Ok(Err(_)) => return error(413, "Maximum request size is 128 KiB"),
            Err(_) => return error(408, "Body timed out"),
        };
    let Ok(data) = serde_json::from_slice::<Value>(&bytes) else {
        return if source == "MCP" {
            rpc_error(&Value::Null, -32700, "Invalid JSON")
        } else {
            error(400, "Invalid JSON")
        };
    };
    let id = &data["id"];
    let (name, args) = if source == "MCP" {
        if headers.contains_key("mcp-protocol-version")
            && !VERSIONS.contains(&header("mcp-protocol-version"))
        {
            return error(400, "Unsupported MCP protocol version");
        }
        if data["jsonrpc"] != "2.0"
            || !data["method"].is_string()
            || data.get("params").is_some_and(|p| !p.is_object())
        {
            return rpc_error(&Value::Null, -32600, "Invalid request");
        }
        let method = data["method"].as_str().unwrap();
        let params = &data["params"];
        if data.get("id").is_none() && method.starts_with("notifications/") {
            trace.operation = "Notification";
            trace.outcome = "ok";
            return reply(202, Value::Null);
        }
        if !id.is_string() && !id.is_i64() {
            return rpc_error(&Value::Null, -32600, "Request ID required");
        }
        match method {
            "initialize" => {
                trace.operation = "initialize";
                let Some(version) = params["protocolVersion"].as_str() else {
                    return rpc_error(id, -32602, "Missing protocolVersion");
                };
                trace.outcome = "ok";
                let version = if VERSIONS.contains(&version) {
                    version
                } else {
                    VERSIONS[0]
                };
                return rpc_result(
                    id,
                    json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"clikka-desktop","version":env!("CARGO_PKG_VERSION")}}),
                );
            }
            "ping" => {
                trace.operation = "ping";
                trace.outcome = "ok";
                return rpc_result(id, json!({}));
            }
            "tools/list" => {
                trace.operation = "tools/list";
                trace.outcome = "ok";
                return rpc_result(id, tools());
            }
            "tools/call" => (
                params["name"].as_str().unwrap_or(""),
                params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({})),
            ),
            _ => {
                trace.outcome = "error";
                return rpc_error(id, -32601, "Method not found");
            }
        }
    } else {
        (path.strip_prefix("/v1/").unwrap_or(""), data.clone())
    };
    let Some(tool) = TOOLS.iter().find(|t| t.name == name) else {
        trace.outcome = "error";
        return if source == "MCP" {
            rpc_error(id, -32602, "Unknown tool")
        } else {
            error(404, "Unknown operation")
        };
    };
    trace.operation = &tool.name;
    if !tool.accepts(&args) {
        trace.outcome = "error";
        return if source == "MCP" {
            rpc_error(id, -32602, "Invalid tool arguments")
        } else {
            error(400, "Invalid arguments. See GET /v1/tools")
        };
    }
    trace.outcome = "ok";
    let result = control::run(app, &tool.name, args, source, trace.started).await;
    let (status, value) = match result {
        Ok(value) => {
            let status = match value["status"].as_str() {
                Some("rejected") => {
                    trace.outcome = "rejected";
                    409
                }
                Some("unknown") => {
                    trace.outcome = "unknown";
                    202
                }
                Some("submitted") => {
                    trace.outcome = "submitted";
                    200
                }
                _ => 200,
            };
            (status, value)
        }
        Err(message) => {
            trace.outcome = "error";
            (409, json!({"error":message}))
        }
    };
    if source == "MCP" {
        rpc_result(
            id,
            json!({"isError":status!=200,"content":[{"type":"text","text":value.to_string()}]}),
        )
    } else {
        reply(status, value)
    }
}
