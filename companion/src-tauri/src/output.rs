use crate::model::{Bitfocus, Mapping, Osc};
use enigo::{Direction, Enigo, Key, Keyboard};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};

pub static OUTPUT: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Debug)]
pub enum OutputError {
    ApplicationClosed,
    Failed(String),
}

impl From<&str> for OutputError {
    fn from(message: &str) -> Self {
        Self::Failed(message.into())
    }
}

pub fn key(name: &str) -> Result<Key, String> {
    Ok(match name {
        "LeftArrow" => Key::LeftArrow,
        "RightArrow" => Key::RightArrow,
        "UpArrow" => Key::UpArrow,
        "DownArrow" => Key::DownArrow,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "Home" => Key::Home,
        "End" => Key::End,
        "Return" => Key::Return,
        "Escape" => Key::Escape,
        "Space" => Key::Space,
        "Tab" => Key::Tab,
        "Backspace" => Key::Backspace,
        "F5" => Key::F5,
        "Control" => Key::Control,
        "Alt" => Key::Alt,
        "Shift" => Key::Shift,
        "Meta" => Key::Meta,
        "b" | "n" | "p" | "w" => Key::Unicode(name.chars().next().unwrap()),
        _ => return Err("Unsupported keyboard key".into()),
    })
}
pub fn is_keyed_osc(address: &str) -> bool {
    matches!(address, "/clikka/next/key" | "/clikka/previous/key")
}
fn append_osc_string(bytes: &mut Vec<u8>, value: &str) {
    bytes.extend_from_slice(value.as_bytes());
    bytes.push(0);
    while bytes.len() % 4 != 0 {
        bytes.push(0);
    }
}
pub fn osc_packet(osc: &Osc, press_key: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    append_osc_string(&mut bytes, &osc.address);
    if is_keyed_osc(&osc.address) {
        bytes.extend_from_slice(b",s\0\0");
        append_osc_string(&mut bytes, press_key);
    } else {
        bytes.extend_from_slice(b",i\0\0");
        bytes.extend_from_slice(&osc.value.to_be_bytes());
    }
    bytes
}
pub fn send_bitfocus(
    config: &Bitfocus,
    button: &str,
    press_key: &str,
    transmitter_id: &str,
    transmitter_name: &str,
) -> Result<(), OutputError> {
    let address = match button {
        "previous" => "/clikka/previous/key",
        "next" => "/clikka/next/key",
        _ => return Err("Invalid Bitfocus cue".into()),
    };
    let host = if config.host == "localhost" {
        IpAddr::V4(Ipv4Addr::LOCALHOST)
    } else {
        config.host.parse().map_err(|_| "Invalid Bitfocus host")?
    };
    let identified = crate::model::is_transmitter_id(transmitter_id)
        && crate::model::is_transmitter_name(transmitter_name);
    let mut packet = Vec::new();
    append_osc_string(&mut packet, address);
    append_osc_string(&mut packet, if identified { ",sss" } else { ",s" });
    append_osc_string(&mut packet, press_key);
    if identified {
        append_osc_string(&mut packet, transmitter_id);
        append_osc_string(&mut packet, transmitter_name);
    }
    send_osc(host, config.port, packet)
        .map_err(|_| "Bitfocus cue could not be sent".into())
}
#[cfg(test)]
pub fn send(mapping: &Mapping, keyboard: &mut Option<Enigo>) -> Result<(), OutputError> {
    send_before(
        mapping,
        keyboard,
        std::time::Instant::now() + std::time::Duration::from_millis(750),
        "",
    )
}
pub fn send_before(
    mapping: &Mapping,
    keyboard: &mut Option<Enigo>,
    deadline: std::time::Instant,
    press_key: &str,
) -> Result<(), OutputError> {
    let mut failure = None;
    if mapping.keyboard.enabled && !mapping.keyboard.application.is_empty() {
        if let Err(error) = crate::applications::send(&mapping.keyboard, deadline) {
            failure = Some(error);
        }
    } else if mapping.keyboard.enabled {
        let enigo = keyboard
            .as_mut()
            .ok_or("Keyboard permission is not ready. Pause and enable output again.")?;
        let mut pressed = Vec::new();
        let result = (|| {
            for modifier in &mapping.keyboard.modifiers {
                let k = key(modifier)?;
                enigo
                    .key(k, Direction::Press)
                    .map_err(|_| "Could not press keyboard modifier")?;
                pressed.push(k);
            }
            let k = key(&mapping.keyboard.key)?;
            enigo
                .key(k, Direction::Press)
                .map_err(|_| "Could not press key")?;
            pressed.push(k);
            std::thread::sleep(std::time::Duration::from_millis(20));
            Ok::<(), String>(())
        })();
        // Release every pressed key even when a later press or an earlier release fails.
        for k in pressed.into_iter().rev() {
            if enigo.key(k, Direction::Release).is_err() {
                failure =
                    Some("Key release failed. Pause output and check keyboard permissions.".into());
            }
        }
        if let Err(e) = result {
            failure = Some(OutputError::Failed(e));
        }
    }
    if mapping.osc.enabled {
        let ip = if mapping.osc.host == "localhost" {
            IpAddr::V4(Ipv4Addr::LOCALHOST)
        } else {
            mapping
                .osc
                .host
                .parse::<IpAddr>()
                .map_err(|_| "Invalid OSC address")?
        };
        if send_osc(ip, mapping.osc.port, osc_packet(&mapping.osc, press_key)).is_err() {
            failure = Some("OSC packet could not be sent".into());
        }
    }
    failure.map_or(Ok(()), Err)
}

#[tauri::command]
pub fn send_osc(host: IpAddr, port: u16, bytes: Vec<u8>) -> Result<(), String> {
    if port == 0 || !(8..=204).contains(&bytes.len()) || bytes.len() % 4 != 0 || bytes[0] != b'/' {
        return Err("Invalid OSC destination or message".into());
    }
    let address = SocketAddr::new(host, port);
    let bind = if address.is_ipv4() {
        "0.0.0.0:0"
    } else {
        "[::]:0"
    };
    UdpSocket::bind(bind)
        .and_then(|socket| {
            socket.set_write_timeout(Some(std::time::Duration::from_millis(100)))?;
            socket.send_to(&bytes, address)
        })
        .map(|_| ())
        .map_err(|_| "OSC packet could not be sent".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn osc_reaches_real_udp_listener() {
        let receiver = UdpSocket::bind("127.0.0.1:0").unwrap();
        receiver
            .set_read_timeout(Some(std::time::Duration::from_secs(1)))
            .unwrap();
        let mut mapping = crate::model::Settings::default().next;
        mapping.keyboard.enabled = false;
        mapping.osc.enabled = true;
        mapping.osc.port = receiver.local_addr().unwrap().port();
        mapping.osc.value = -7;
        send(&mapping, &mut None).unwrap();
        let mut bytes = [0; 128];
        let n = receiver.recv(&mut bytes).unwrap();
        assert_eq!(&bytes[..n], b"/next\0\0\0,i\0\0\xff\xff\xff\xf9");
    }
}
