// Per-channel session history. Keep deduplication separate from visible log retention.
use crate::model::{is_hex, Seen};
use serde::Serialize;
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};
use tokio::sync::watch;

pub const LOG_LIMIT: usize = 500;
pub type Outcome = watch::Receiver<&'static str>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub number: u64,
    pub received_at: u64,
    pub button: String,
    pub transmitter_id: String,
    pub transmitter_name: String,
    pub method: &'static str,
    pub idempotency_key: String,
    pub action: String,
    pub result: &'static str,
}

struct Press {
    at: Instant,
    key: String,
    button: String,
    outcome: Outcome,
}

#[derive(Default)]
pub struct History {
    pub rows: VecDeque<Row>,
    pub revision: u64,
    pub cloud: Seen,
    recent: VecDeque<Press>,
}

pub fn hardware_key(key: &str, transmitter: &str) -> bool {
    is_hex(transmitter, 12) && lan_key(key, transmitter)
}

pub fn lan_key(key: &str, transmitter: &str) -> bool {
    let mut parts = key.split(':');
    crate::model::is_transmitter_id(transmitter)
        && transmitter.bytes().any(|byte| byte != b'0')
        && parts.next() == Some(transmitter)
        && (0..2).all(|_| {
            parts
                .next()
                .is_some_and(|n| is_hex(n, 8) && n != "00000000")
        })
        && parts.next().is_none()
}

impl History {
    pub fn contains(&self, key: &str) -> bool {
        self.recent
            .iter()
            .any(|p| p.key == key && p.at.elapsed() <= Duration::from_secs(30))
    }
    pub fn push(&mut self, row: Row) {
        if self.rows.len() >= LOG_LIMIT {
            self.rows.pop_back();
        }
        self.rows.push_front(row);
        self.revision += 1;
    }
    pub fn finish(&mut self, number: u64, result: &'static str, action: String) {
        if let Some(row) = self.rows.iter_mut().find(|r| r.number == number) {
            row.result = result;
            row.action = action;
            self.revision += 1;
        }
    }
    pub fn reserve(
        &mut self,
        key: &str,
        button: &str,
    ) -> Result<watch::Sender<&'static str>, (&'static str, Outcome)> {
        while self
            .recent
            .front()
            .is_some_and(|p| p.at.elapsed() > Duration::from_secs(30))
        {
            self.recent.pop_front();
        }
        if let Some(press) = self.recent.iter().find(|p| p.key == key) {
            return if press.button == button {
                Err(("duplicate", press.outcome.clone()))
            } else {
                Err(("conflict", watch::channel("rejected").1))
            };
        }
        if self.recent.len() >= 4096 {
            return Err(("busy", watch::channel("rejected").1));
        }
        let (sender, outcome) = watch::channel("pending");
        self.recent.push_back(Press {
            at: Instant::now(),
            key: key.into(),
            button: button.into(),
            outcome,
        });
        Ok(sender)
    }
}

fn csv_field(value: &str) -> String {
    // A quoted value can still be treated as a formula when opened in a spreadsheet.
    let prefix = if value.trim_start().starts_with(['=', '+', '-', '@']) {
        "'"
    } else {
        ""
    };
    format!("\"{prefix}{}\"", value.replace('"', "\"\""))
}

pub fn export(rows: &VecDeque<Row>, format: &str) -> Result<String, String> {
    match format {
        "json" => serde_json::to_string_pretty(rows).map_err(|e| e.to_string()),
        "csv" => {
            let mut csv = String::from("number,receivedAt,button,transmitterName,transmitterId,method,idempotencyKey,action,result\r\n");
            for r in rows {
                csv.push_str(&format!("{},{},", r.number, r.received_at));
                csv.push_str(
                    &[
                        r.button.as_str(),
                        &r.transmitter_name,
                        &r.transmitter_id,
                        r.method,
                        &r.idempotency_key,
                        &r.action,
                        r.result,
                    ]
                    .map(csv_field)
                    .join(","),
                );
                csv.push_str("\r\n");
            }
            Ok(csv)
        }
        _ => Err("Choose CSV or JSON".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exports_keep_both_arrivals_and_escape_spreadsheet_cells() {
        let row = Row {
            number: 1,
            received_at: 1800000000000,
            button: "previous".into(),
            transmitter_id: "aabbccddeeff".into(),
            transmitter_name: "=Stage, \"A\"".into(),
            method: "USB Serial",
            idempotency_key: "aabbccddeeff:00000002:0000000f".into(),
            action: "Page Up to Keynote".into(),
            result: "submitted",
        };
        let rows = VecDeque::from([
            Row {
                number: 2,
                method: "Cloud",
                action: "Duplicate · no output".into(),
                result: "duplicate",
                ..row.clone()
            },
            row,
        ]);
        let csv = export(&rows, "csv").unwrap();
        assert_eq!(csv.lines().count(), 3);
        assert_eq!(csv.matches(&rows[0].idempotency_key).count(), 2);
        assert!(csv.contains("\"'=Stage, \"\"A\"\"\""));
        let json: serde_json::Value =
            serde_json::from_str(&export(&rows, "json").unwrap()).unwrap();
        assert_eq!(json[0]["result"], "duplicate");
        assert_eq!(json[1]["transmitterName"], rows[1].transmitter_name);
        assert_eq!(json[1]["action"], "Page Up to Keynote");
        assert!(export(&rows, "../other").is_err());
    }
}
