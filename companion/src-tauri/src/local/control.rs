use super::{random_id, renderer, Local, Reply};
use crate::{
    channels::{self, Channels, LOCAL},
    model::{is_hex, Settings},
    Client,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::LazyLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Tool {
    pub name: String,
    description: String,
    #[serde(default)]
    read_only: bool,
    args: BTreeMap<String, Value>,
}
pub(super) static TOOLS: LazyLock<Vec<Tool>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../contracts/companion-tools.json")).unwrap()
});

impl Tool {
    pub fn schema(&self) -> Value {
        let properties: BTreeMap<_, _> = self
            .args
            .iter()
            .map(|(key, kind)| {
                let schema = match kind.as_str() {
                    Some("array") => json!({"type":"array","items":{"type":"string"}}),
                    Some(t) => json!({"type":t}),
                    None => json!({"type":"string","enum":kind}),
                };
                (key, schema)
            })
            .collect();
        json!({"name":self.name,"description":self.description,
            "inputSchema":{"type":"object","properties":properties,"required":self.args.keys().collect::<Vec<_>>(),"additionalProperties":false},
            "annotations":{"readOnlyHint":self.read_only,"destructiveHint":!self.read_only,"idempotentHint":self.read_only}})
    }
    pub fn accepts(&self, args: &Value) -> bool {
        args.as_object()
            .is_some_and(|obj| obj.len() == self.args.len())
            && self.args.iter().all(|(key, kind)| {
                let v = &args[key];
                match kind.as_str() {
                    Some("string") => v.is_string(),
                    Some("boolean") => v.is_boolean(),
                    Some("object") => v.is_object(),
                    Some("array") => v.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
                    _ => kind.as_array().is_some_and(|a| a.contains(v)),
                }
            })
    }
}

fn merge(target: &mut Value, patch: &Value) {
    if let (Some(fields), Some(values)) = (target.as_object_mut(), patch.as_object()) {
        for (key, value) in values {
            merge(fields.entry(key.clone()).or_insert(Value::Null), value);
        }
    } else {
        *target = patch.clone();
    }
}

fn settings_update(settings: &Settings, patch: &Value) -> Result<Settings, String> {
    if ["enabled", "usbReceiverId", "outputOnStartup"]
        .iter()
        .any(|key| patch.get(key).is_some())
    {
        return Err(
            "Use set_output or set_startup. USB receiver identity is managed by Companion.".into(),
        );
    }
    let mut value = json!(settings);
    merge(&mut value, patch);
    // A saved Proclaim password must never follow a request to a new destination.
    if value["proclaim"].is_object()
        && value["proclaim"]["host"] != settings.proclaim.host
        && patch["proclaim"].get("password").is_none()
    {
        value["proclaim"]["password"] = json!("");
    }
    serde_json::from_value(value)
        .map_err(|_| "Invalid mappings. Read get_channel for the settings layout.".into())
}

pub(super) async fn run<R: Runtime>(
    app: &AppHandle<R>,
    tool: &str,
    args: Value,
    source: &'static str,
    started: Instant,
) -> Reply {
    let channels = app.state::<Channels>();
    let client = app.state::<Client>();
    let ok = json!({"ok":true});
    let room = args["room"].as_str().unwrap_or_default().to_owned();
    let enabled = args["enabled"].as_bool().unwrap_or_default();
    if args.get("room").is_some() && room != LOCAL {
        if !is_hex(&room, 32) {
            return Err("Invalid channel ID".into());
        }
        if !channels.known(&room) && !matches!(tool, "rename_channel" | "revoke_channel") {
            let account = crate::account::account_request("/api/account".into(), None).await?;
            if !account["rooms"]
                .as_array()
                .is_some_and(|rooms| rooms.iter().any(|r| r["id"] == room && r["revoked"] == 0))
            {
                return Err("Unknown channel".into());
            }
        }
    }
    match tool {
        "companion_status" => {
            channels.get(LOCAL)?;
            let visible = app
                .get_webview_window("main")
                .and_then(|w| w.is_visible().ok());
            Ok(
                json!({"version":env!("CARGO_PKG_VERSION"),"visible":visible,"outputs":channels::channel_activity(channels)}),
            )
        }
        "get_channel" => {
            let mut view = json!(channels::channel_view(room, channels)?);
            view["settings"]["proclaim"]
                .as_object_mut()
                .unwrap()
                .remove("password");
            Ok(view)
        }
        "update_channel" => {
            let settings = channels::channel_view(room.clone(), channels.clone())?.settings;
            let next = settings_update(&settings, &args["settings"])?;
            channels::channel_save(room, next, channels)?;
            Ok(ok)
        }
        "set_output" => {
            channels::channel_enable(room, enabled, channels).await?;
            Ok(ok)
        }
        "pause_all" => {
            channels.pause_all()?;
            Ok(ok)
        }
        "send_cue" => {
            let c = channels.get(&room)?;
            let id = random_id()? + ":1";
            let message = json!({"button":args["button"],"transmitterId":"636c696b6b612d6c6f63616c00000001","transmitterName":format!("Local {source}")});
            let deadline = started + Duration::from_millis(750);
            let mut outcome = crate::relay::dispatch_from(
                &c.shared,
                c.output(),
                &message,
                Some(&id),
                Some(deadline),
                None,
                source,
            );
            let status =
                tokio::time::timeout_at(deadline.into(), outcome.wait_for(|v| *v != "pending"))
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .map(|v| *v)
                    .unwrap_or("unknown");
            Ok(json!({"status":status,"button":args["button"]}))
        }
        "cue_log" => Ok(json!(channels::channel_log(room, channels)?)),
        "export_cue_log" => Ok(
            json!({"path":channels::export_channel_log(app.clone(),room,args["format"].as_str().unwrap().into(),channels)?}),
        ),
        "integration_log" => Ok(json!(*app.state::<Local>().log.lock().unwrap())),
        "list_applications" => Ok(json!(crate::applications::output_applications())),
        "list_presentations" => {
            let config = channels::channel_view(room, channels)?
                .settings
                .pro_presenter;
            Ok(json!(
                crate::propresenter::propresenter_presentations(config).await?
            ))
        }
        "get_startup" => {
            let start = app.autolaunch().is_enabled().map_err(|e| e.to_string())?;
            Ok(
                json!({"startOnBoot":start,"outputOnStartup":crate::view(client).settings.output_on_startup}),
            )
        }
        "set_startup" => {
            if args["setting"] == "startOnBoot" {
                crate::change_autostart(enabled, app)?;
            } else {
                crate::set_output_on_startup(enabled, client)?;
            }
            Ok(ok)
        }
        "window" => {
            let window = app.get_webview_window("main").ok_or("Window unavailable")?;
            if args["action"] == "show" {
                window.show().and_then(|_| window.set_focus())
            } else {
                window.hide()
            }
            .map_err(|e| e.to_string())?;
            Ok(ok)
        }
        _ => renderer(app, tool, args, started).await,
    }
}
