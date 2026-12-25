use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    net::{IpAddr, Ipv4Addr},
    time::{Duration, Instant},
};

pub const API: &str = "https://api.clikka.org";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Credentials {
    pub v: u8,
    pub room: String,
    pub tx_token: String,
    pub client_token: String,
}
pub fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub fn is_transmitter_id(value: &str) -> bool {
    is_hex(value, 12) || is_hex(value, 32)
}
pub fn is_transmitter_name(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 80 && !value.chars().any(|c| c.is_ascii_control())
}
impl Credentials {
    pub fn validate(&self) -> Result<(), String> {
        if self.v != 1
            || !is_hex(&self.room, 32)
            || (!self.tx_token.is_empty() && !is_hex(&self.tx_token, 64))
            || !is_hex(&self.client_token, 64)
        {
            return Err("Invalid cloud credentials".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Keyboard {
    pub enabled: bool,
    pub key: String,
    pub modifiers: Vec<String>,
    #[serde(default)]
    pub application: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Osc {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub address: String,
    pub value: i32,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mapping {
    pub keyboard: Keyboard,
    pub osc: Osc,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bitfocus {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
}
impl Default for Bitfocus {
    fn default() -> Self {
        Self {
            enabled: false,
            host: "127.0.0.1".into(),
            port: 8000,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanRemote {
    pub transmitter_id: String,
    pub transmitter_name: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub lan_name: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lan_remotes: Vec<LanRemote>,
    #[serde(default)]
    pub usb_port: String,
    #[serde(default)]
    pub usb_receiver_id: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub bitfocus: Bitfocus,
    #[serde(default = "default_output_on_startup")]
    pub output_on_startup: bool,
    pub previous: Mapping,
    pub next: Mapping,
}
fn default_output_on_startup() -> bool {
    true
}
impl Default for Settings {
    fn default() -> Self {
        let mapping = |key: &str, address: &str| Mapping {
            keyboard: Keyboard {
                enabled: true,
                key: key.into(),
                modifiers: vec![],
                application: String::new(),
            },
            osc: Osc {
                enabled: false,
                host: "127.0.0.1".into(),
                port: 8000,
                address: address.into(),
                value: 1,
            },
        };
        Self {
            lan_name: String::new(),
            lan_remotes: Vec::new(),
            enabled: false,
            usb_port: String::new(),
            usb_receiver_id: String::new(),
            output_on_startup: true,
            bitfocus: Default::default(),
            previous: mapping("PageUp", "/previous"),
            next: mapping("PageDown", "/next"),
        }
    }
}
impl Settings {
    pub fn from_saved(bytes: &[u8]) -> Result<(Self, bool), serde_json::Error> {
        let mut value: serde_json::Value = serde_json::from_slice(bytes)?;
        let was_testing = value
            .as_object_mut()
            .and_then(|object| object.remove("testMode"))
            .map(serde_json::from_value::<bool>)
            .transpose()?
            .unwrap_or(false);
        let mut requires_enable = was_testing;
        if let Some(object) = value.as_object_mut() {
            for name in ["proPresenter", "proclaim"] {
                requires_enable |= object
                    .remove(name)
                    .is_some_and(|config| config["enabled"].as_bool() == Some(true));
            }
        }
        let mut settings: Self = serde_json::from_value(value)?;
        // Review the remaining mappings before resuming a retired output.
        if requires_enable {
            settings.enabled = false;
        }
        Ok((settings, requires_enable))
    }

    pub fn validate(&self) -> Result<(), String> {
        if (!self.lan_name.is_empty() && !is_transmitter_name(&self.lan_name))
            || self.lan_remotes.len() > 32
            || self.lan_remotes.iter().enumerate().any(|(index, remote)| {
                !is_transmitter_id(&remote.transmitter_id) || !is_transmitter_name(&remote.transmitter_name)
                    || self.lan_remotes[..index].iter().any(|other| other.transmitter_id == remote.transmitter_id)
            })
        {
            return Err("Invalid LAN channel name or remote list".into());
        }
        if !self.usb_receiver_id.is_empty() && !is_hex(&self.usb_receiver_id, 12) {
            return Err("Invalid USB receiver ID".into());
        }
        if self.usb_port.len() > 512 || self.usb_port.chars().any(char::is_control) {
            return Err("Invalid USB port".into());
        }
        if (self.bitfocus.host != "localhost" && self.bitfocus.host.parse::<Ipv4Addr>().is_err())
            || self.bitfocus.port == 0
        {
            return Err("Bitfocus needs localhost or an IPv4 address and a port from 1–65535".into());
        }
        for m in [&self.previous, &self.next] {
            crate::output::key(&m.keyboard.key)?;
            crate::applications::validate(&m.keyboard.application)?;
            if m.keyboard.modifiers.len() > 4
                || m.keyboard
                    .modifiers
                    .iter()
                    .any(|k| !["Control", "Alt", "Shift", "Meta"].contains(&k.as_str()))
            {
                return Err("Invalid keyboard modifiers".into());
            }
            let mut modifiers = m.keyboard.modifiers.clone();
            modifiers.sort();
            modifiers.dedup();
            if modifiers.len() != m.keyboard.modifiers.len() {
                return Err("Duplicate keyboard modifier".into());
            }
            if m.osc.host != "localhost" && m.osc.host.parse::<IpAddr>().is_err() {
                return Err("OSC host must be localhost or an IP address".into());
            }
            if m.osc.port == 0
                || !m.osc.address.starts_with('/')
                || m.osc.address.len() > 64
                || !m
                    .osc
                    .address
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"/_-".contains(&b))
            {
                return Err("OSC needs a port from 1–65535 and an address such as /next".into());
            }
        }
        Ok(())
    }
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lan_connected: Vec<String>,
    pub usb_connected: bool,
    pub usb_status: String,
    pub connected: bool,
    pub armed: bool,
    pub waiting_for_application: Option<String>,
    pub room: String,
    pub received: u64,
    pub last_event: String,
    pub error: String,
    pub relay_rtt_ms: Option<u64>,
    pub last_transmitter: String,
    pub last_transmitter_name: String,
    pub last_cue: Option<Cue>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub button: String,
    pub received_at: u64,
    pub transmitter_id: String,
    pub transmitter_name: String,
}

pub struct Clock {
    pub server_ms: i64,
    pub local: Instant,
    pub synced: bool,
}
impl Default for Clock {
    fn default() -> Self {
        Self {
            server_ms: 0,
            local: Instant::now(),
            synced: false,
        }
    }
}
impl Clock {
    pub fn sync(&mut self, server_ms: i64, started: Instant) -> bool {
        let rtt = started.elapsed();
        if rtt > Duration::from_millis(500) {
            self.synced = false;
            return false;
        }
        self.server_ms = server_ms + rtt.as_millis() as i64 / 2;
        self.local = Instant::now();
        self.synced = true;
        true
    }
    pub fn deadline(&self, sent: i64, expires: i64) -> Option<Instant> {
        if !self.synced || expires.checked_sub(sent)? != 750 {
            return None;
        }
        let now = self
            .server_ms
            .checked_add(self.local.elapsed().as_millis() as i64)?;
        let remaining = expires.checked_sub(now)?;
        if sent > now + 100 || remaining <= 0 || remaining > 850 {
            return None;
        }
        Some(Instant::now() + Duration::from_millis(remaining as u64))
    }
}
#[derive(Default)]
pub struct Seen(VecDeque<String>);
impl Seen {
    pub fn accept(&mut self, id: &str) -> bool {
        let Some((session, seq)) = id.split_once(':') else {
            return false;
        };
        if !is_hex(session, 32)
            || seq.parse::<u32>().map_or(true, |n| n == 0)
            || self.0.iter().any(|old| old == id)
        {
            return false;
        }
        self.0.push_back(id.into());
        if self.0.len() > 256 {
            self.0.pop_front();
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_preference_defaults_on_and_preserves_existing_mappings() {
        let mut settings = Settings::default();
        assert!(settings.output_on_startup);
        assert_eq!(settings.previous.keyboard.key, "PageUp");
        assert_eq!(settings.next.keyboard.key, "PageDown");
        settings.next.osc.port = 9000;
        let mut legacy = serde_json::to_value(&settings).unwrap();
        legacy.as_object_mut().unwrap().remove("outputOnStartup");
        legacy.as_object_mut().unwrap().remove("enabled");
        legacy.as_object_mut().unwrap().remove("bitfocus");
        for button in ["previous", "next"] {
            legacy[button]["keyboard"]
                .as_object_mut()
                .unwrap()
                .remove("application");
        }
        let restored: Settings = serde_json::from_value(legacy).unwrap();
        assert!(restored.output_on_startup);
        assert!(!restored.enabled);
        assert!(!restored.bitfocus.enabled);
        assert!(restored.next.keyboard.application.is_empty());
        assert_eq!(restored.next.osc.port, 9000);
        settings.output_on_startup = false;
        let restored: Settings =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(!restored.output_on_startup);
    }
    #[test]
    fn saved_settings_remove_test_mode_without_enabling_former_test_listeners() {
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.next.osc.port = 9000;
        for was_testing in [false, true] {
            let mut legacy = serde_json::to_value(&settings).unwrap();
            legacy["testMode"] = serde_json::json!(was_testing);
            let (restored, migrated_test) =
                Settings::from_saved(&serde_json::to_vec(&legacy).unwrap()).unwrap();
            assert_eq!(migrated_test, was_testing);
            assert_eq!(restored.enabled, !was_testing);
            assert!(restored.output_on_startup);
            assert_eq!(restored.next.osc.port, 9000);
            assert!(serde_json::to_value(restored)
                .unwrap()
                .get("testMode")
                .is_none());
        }
    }
    #[test]
    fn saved_retired_outputs_are_removed_and_channels_using_them_are_paused() {
        let mut settings = Settings::default();
        settings.enabled = true;
        settings.next.osc.enabled = true;
        settings.next.osc.port = 9000;
        for pro_presenter_enabled in [false, true] {
            for proclaim_enabled in [false, true] {
                let mut legacy = serde_json::to_value(&settings).unwrap();
                legacy["proPresenter"] = serde_json::json!({"enabled": pro_presenter_enabled, "assignments": []});
                legacy["proclaim"] = serde_json::json!({"enabled": proclaim_enabled, "host": "127.0.0.1", "password": "old-password"});
                assert!(serde_json::from_value::<Settings>(legacy.clone()).is_err());
                let (restored, requires_enable) =
                    Settings::from_saved(&serde_json::to_vec(&legacy).unwrap()).unwrap();
                assert_eq!(requires_enable, pro_presenter_enabled || proclaim_enabled);
                assert_eq!(restored.enabled, !requires_enable);
                assert!(restored.next.osc.enabled);
                assert_eq!(restored.next.osc.port, 9000);
                let saved = serde_json::to_value(restored).unwrap();
                assert!(saved.get("proPresenter").is_none());
                assert!(saved.get("proclaim").is_none());
            }
        }
    }
    #[test]
    fn reject_stale_future_and_duplicates() {
        let mut clock = Clock::default();
        assert!(clock.deadline(1000, 1750).is_none());
        assert!(clock.sync(1000, Instant::now()));
        assert!(clock.deadline(1000, 1750).is_some());
        assert!(clock.deadline(0, 750).is_none());
        assert!(clock.deadline(2000, 2750).is_none());
        assert!(clock.deadline(i64::MIN, i64::MAX).is_none());
        let mut seen = Seen::default();
        let id = format!("{}:1", "a".repeat(32));
        assert!(seen.accept(&id));
        assert!(!seen.accept(&id));
        // A rebooted TX restarts at one in its new relay session.
        let restarted = format!("{}:1", "b".repeat(32));
        assert!(seen.accept(&restarted));
        assert!(!seen.accept(&restarted));
        assert!(!seen.accept(&id));
        assert!(!seen.accept("bad"));
    }
    #[test]
    fn mappings_validate_before_save() {
        let mut s = Settings::default();
        assert!(s.validate().is_ok());
        s.next.osc.address = "/next\0/injected".into();
        assert!(s.validate().is_err());
        s = Settings::default();
        s.next.keyboard.key = "RunShellCommand".into();
        assert!(s.validate().is_err());
        s = Settings::default();
        s.next.osc.host = "example.com".into();
        assert!(s.validate().is_err());
    }
}
