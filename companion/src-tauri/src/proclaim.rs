use crate::output::OutputError;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, time::Instant};

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub enabled: bool,
    pub host: String,
    pub password: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            host: "127.0.0.1".into(),
            password: String::new(),
        }
    }
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if self.host != "localhost" && self.host.parse::<IpAddr>().is_err() {
            return Err("Proclaim host must be localhost or an IP address".into());
        }
        if self.password.len() > 256 {
            return Err("Proclaim network password is too long".into());
        }
        Ok(())
    }
}

pub fn send(config: &Config, button: &str, deadline: Instant) -> Result<(), OutputError> {
    let host = if config.host.contains(':') {
        format!("[{}]", config.host)
    } else {
        config.host.clone()
    };
    send_to(config, &format!("http://{host}:52195"), button, deadline)
}

fn send_to(
    config: &Config,
    base: &str,
    button: &str,
    deadline: Instant,
) -> Result<(), OutputError> {
    let command = match button {
        "previous" => "PreviousSlide",
        "next" => "NextSlide",
        _ => return Err("Invalid Proclaim cue".into()),
    };
    let remaining = || {
        deadline
            .checked_duration_since(Instant::now())
            .filter(|duration| !duration.is_zero())
            .ok_or(OutputError::from("Click expired before Proclaim output"))
    };
    let client = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(remaining()?)
        .build()
        .map_err(|_| "Could not create Proclaim connection")?;
    let mut request = client
        .get(format!("{base}/appCommand/perform"))
        .query(&[("appCommandName", command)]);
    if !config.password.is_empty() {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Auth {
            proclaim_auth_token: String,
        }
        let error =
            "Could not authenticate to Proclaim. Check its Remote settings and network password.";
        let response = client
            .post(format!("{base}/appCommand/authenticate"))
            .json(&serde_json::json!({ "Password": config.password }))
            .timeout(remaining()?)
            .send()
            .map_err(|_| error)?;
        if !response.status().is_success() {
            return Err(error.into());
        }
        let auth: Auth = response.json().map_err(|_| error)?;
        if auth.proclaim_auth_token.is_empty() {
            return Err(error.into());
        }
        request = request.header("ProclaimAuthToken", auth.proclaim_auth_token);
    }
    let response = request
        .timeout(remaining()?)
        .send()
        .map_err(|_| "Proclaim did not confirm the cue. Check its Remote settings.")?;
    if !response.status().is_success() {
        return Err(
            "Proclaim rejected the cue. Check its Remote settings and network password.".into(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        time::Duration,
    };

    #[test]
    fn sends_both_slide_commands_to_proclaims_local_api() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for command in ["PreviousSlide", "NextSlide"] {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(1)))
                    .unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert_eq!(
                    line,
                    format!("GET /appCommand/perform?appCommandName={command} HTTP/1.1\r\n")
                );
                loop {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                }
                stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .unwrap();
            }
        });
        for button in ["previous", "next"] {
            send_to(
                &Config::default(),
                &base,
                button,
                Instant::now() + Duration::from_secs(2),
            )
            .unwrap();
        }
        server.join().unwrap();
    }

    #[test]
    fn remote_proclaim_authenticates_before_sending_the_cue() {
        use std::io::Read;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(1)))
                .unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                headers.push_str(&line);
            }
            assert!(headers.starts_with("POST /appCommand/authenticate HTTP/1.1\r\n"));
            let content_length: usize = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse().unwrap())
                })
                .unwrap();
            let mut body = vec![0; content_length];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
                serde_json::json!({ "Password": "test-control" })
            );
            let token = r#"{"proclaimAuthToken":"test-token"}"#;
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", token.len(), token).unwrap();
            drop(stream);

            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(1)))
                .unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                headers.push_str(&line);
            }
            assert!(headers
                .starts_with("GET /appCommand/perform?appCommandName=NextSlide HTTP/1.1\r\n"));
            assert!(headers
                .to_ascii_lowercase()
                .contains("proclaimauthtoken: test-token\r\n"));
            stream
                .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
                .unwrap();
        });
        let config = Config {
            password: "test-control".into(),
            ..Config::default()
        };
        send_to(
            &config,
            &base,
            "next",
            Instant::now() + Duration::from_secs(2),
        )
        .unwrap();
        server.join().unwrap();
    }
}
