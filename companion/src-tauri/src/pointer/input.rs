use super::{Feed, Point};
use crate::lan::Discovery;
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{SocketAddrV4, TcpStream},
    sync::Arc,
    time::{Duration, Instant},
};

fn sample(message: &Value) -> Option<Option<Point>> {
    if message["v"] != 1 || message["type"] != "pointer" {
        return None;
    }
    if !message["active"].as_bool()? {
        return Some(None);
    }
    let point = Point {
        x: message["x"].as_f64()?,
        y: message["y"].as_f64()?,
    };
    point.valid().then_some(Some(point))
}

// Both transports use bounded, newline-delimited JSON. Ignore boot logs and
// unrelated serial frames. A LAN stream must first identify the selected phone.
fn read_stream(feed: &Feed, reader: &mut impl Read, phone: Option<&str>) {
    let mut line = Vec::new();
    let mut ready = false;
    let mut last = Instant::now();
    while feed.running() && (phone.is_none() || last.elapsed() < Duration::from_secs(15)) {
        let Ok(bytes) = crate::serial::read_chunk(reader) else {
            break;
        };
        for byte in bytes {
            if byte != b'\n' {
                if line.len() <= 512 {
                    line.push(byte);
                }
                continue;
            }
            let body = if phone.is_some() {
                Some(line.as_slice())
            } else {
                line.strip_prefix(b"POINTER:")
            };
            let message = body
                .filter(|_| line.len() <= 512)
                .and_then(|body| serde_json::from_slice::<Value>(body).ok());
            line.clear();
            let Some(message) = message else {
                if phone.is_some() {
                    return;
                }
                continue;
            };
            if let Some(id) = phone {
                if message["v"] != 1 || message["transmitterId"] != id {
                    return;
                }
                if message["type"] == "hello" {
                    if !message["transmitterName"]
                        .as_str()
                        .is_some_and(crate::model::is_transmitter_name)
                    {
                        return;
                    }
                    feed.status("Phone connected");
                    ready = true;
                    last = Instant::now();
                    continue;
                }
                if !ready {
                    return;
                }
                // A cue can cross the subscription request in flight. Never dispatch it.
                if message["type"] == "cue" {
                    continue;
                }
            }
            if let Some(point) = sample(&message) {
                if phone.is_none() && !ready {
                    feed.status("USB pointer connected");
                    ready = true;
                }
                last = Instant::now();
                feed.set(point);
            } else if phone.is_some() {
                return;
            }
        }
    }
}

pub(super) fn phone(feed: Arc<Feed>, discovery: Arc<Discovery>, id: String) {
    while feed.running() {
        feed.status("Waiting for phone on LAN…");
        if let Some(device) = discovery
            .list()
            .into_iter()
            .find(|d| d.pointer && d.identity.transmitter_id == id)
        {
            for address in device.addresses {
                if !feed.running() {
                    return;
                }
                let addr = SocketAddrV4::new(address, device.port);
                let Ok(mut socket) =
                    TcpStream::connect_timeout(&addr.into(), Duration::from_secs(1))
                else {
                    continue;
                };
                if socket
                    .set_read_timeout(Some(Duration::from_millis(100)))
                    .is_err()
                    || socket.write_all(b"P").is_err()
                {
                    continue;
                }
                read_stream(&feed, &mut socket, Some(&id));
                feed.set(None);
                feed.status("Phone disconnected · Reconnecting…");
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(750));
    }
}

pub(super) fn serial(feed: Arc<Feed>, mut port: Box<dyn serialport::SerialPort>) {
    feed.status("USB open · Waiting for pointer frames");
    read_stream(&feed, &mut port, None);
    feed.set(None);
    feed.status("USB disconnected · Stop and reconnect");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_selected_phone_after_hello_can_point() {
        let hello = r#"{"v":1,"type":"hello","transmitterId":"abc","transmitterName":"Phone"}"#;
        let point =
            r#"{"v":1,"type":"pointer","transmitterId":"abc","active":true,"x":0.25,"y":1}"#;
        let feed = Feed::default();
        for (stream, id) in [
            (format!("{point}\n"), "abc"),
            (format!("{hello}\n{point}\n"), "other"),
            (
                format!("{hello}\n{}\n", point.replace("0.25", "-0.2")),
                "abc",
            ),
        ] {
            read_stream(&feed, &mut stream.as_bytes(), Some(id));
            assert_eq!(feed.point(), None);
        }
        read_stream(
            &feed,
            &mut format!("{hello}\n{point}\n").as_bytes(),
            Some("abc"),
        );
        assert_eq!(feed.point(), Some(Point { x: 0.25, y: 1.0 }));
    }

    #[test]
    fn serial_ignores_noise_and_recovers_after_long_lines() {
        let feed = Feed::default();
        let frame = r#"POINTER:{"v":1,"type":"pointer","active":true,"x":0,"y":0.8}"#;
        let stream = format!("{}\nBooting\n{frame}\r\n", "x".repeat(3000));
        read_stream(&feed, &mut stream.as_bytes(), None);
        assert_eq!(feed.point(), Some(Point { x: 0., y: 0.8 }));
        read_stream(
            &feed,
            &mut &b"POINTER:{\"v\":1,\"type\":\"pointer\",\"active\":false}\n"[..],
            None,
        );
        assert_eq!(feed.point(), None);
    }
}
