//! `ups` checks: a UPS read over SNMPv3 (authPriv only) with the standard UPS-MIB (RFC 1628).
//! On battery means the utility power is out at that building, which is the one sentence that
//! matters; the battery's charge, minutes left and the load fill in the facts.
//!
//! SNMP is done by the `async-snmp` crate with its pure-Rust (RustCrypto) SHA and AES; Signal
//! does no SNMP cryptography of its own. Passphrases come from the environment variables the
//! check names, read at each poll, never from the config file.

use super::config::UpsProbe;
use super::state::{Detail, Health, Outcome};
use async_snmp::{AuthProtocol, Client, Oid, PrivProtocol, Retry, Value, oid};
use std::net::SocketAddr;
use std::time::{Duration, Instant};

pub fn auth_protocol(name: &str) -> Option<AuthProtocol> {
    Some(match name {
        "sha" | "sha1" => AuthProtocol::Sha1,
        "sha224" => AuthProtocol::Sha224,
        "sha256" => AuthProtocol::Sha256,
        "sha384" => AuthProtocol::Sha384,
        "sha512" => AuthProtocol::Sha512,
        _ => return None,
    })
}

pub fn priv_protocol(name: &str) -> Option<PrivProtocol> {
    Some(match name {
        "aes" | "aes128" => PrivProtocol::Aes128,
        "aes192" => PrivProtocol::Aes192Blumenthal,
        "aes256" => PrivProtocol::Aes256Blumenthal,
        _ => return None,
    })
}

// UPS-MIB (RFC 1628), scalars under upsMIB 1.3.6.1.2.1.33.
fn battery_status() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 2, 1, 0)
}
fn seconds_on_battery() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 2, 2, 0)
}
fn minutes_remaining() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 2, 3, 0)
}
fn charge_remaining() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 2, 4, 0)
}
fn output_source() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 4, 1, 0)
}
/// upsOutputPercentLoad for output line 1.
fn output_load() -> Oid {
    oid!(1, 3, 6, 1, 2, 1, 33, 1, 4, 4, 1, 5, 1)
}

pub fn oids() -> Vec<Oid> {
    vec![
        battery_status(),
        seconds_on_battery(),
        minutes_remaining(),
        charge_remaining(),
        output_source(),
        output_load(),
    ]
}

/// What the UPS reported. Missing objects are None.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reading {
    /// unknown(1), batteryNormal(2), batteryLow(3), batteryDepleted(4)
    pub battery_status: Option<i64>,
    pub seconds_on_battery: Option<i64>,
    pub minutes_remaining: Option<i64>,
    pub charge: Option<i64>,
    /// other(1), none(2), normal(3), bypass(4), battery(5), booster(6), reducer(7)
    pub source: Option<i64>,
    pub load: Option<i64>,
}

fn number(value: &Value) -> Option<i64> {
    value.as_f64().map(|v| v as i64)
}

/// "42 min", "1 h 05 min".
fn minutes(m: i64) -> String {
    if m < 60 {
        format!("{m} min")
    } else {
        format!("{} h {:02} min", m / 60, m % 60)
    }
}

/// The plain-language state of a UPS from its reading.
pub fn judge(name: &str, probe: &UpsProbe, r: &Reading, ms: f64) -> Outcome {
    let place = &probe.place;
    let left = match (r.minutes_remaining, r.charge) {
        (Some(m), Some(c)) => format!("{} of battery left ({c}%)", minutes(m)),
        (Some(m), None) => format!("{} of battery left", minutes(m)),
        (None, Some(c)) => format!("battery at {c}%"),
        _ => "battery level unknown".into(),
    };
    let mut details = Vec::new();
    let source = match r.source {
        Some(3) => "Utility power",
        Some(5) => "Battery",
        Some(4) => "Bypass",
        Some(2) => "Off",
        Some(6) => "Boosting low voltage",
        Some(7) => "Reducing high voltage",
        _ => "Unknown",
    };
    details.push(Detail::new("Power", source).tone(match r.source {
        Some(5) | Some(2) => Health::Problem,
        Some(4) => Health::Attention,
        _ => Health::Ok,
    }));
    if let Some(m) = r.minutes_remaining {
        details.push(Detail::new("Runtime", minutes(m)));
    }
    if let Some(c) = r.charge {
        details.push(Detail::new("Charge", format!("{c}%")));
    }
    if let Some(l) = r.load {
        details.push(Detail::new("Load", format!("{l}%")));
    }
    let low = r.battery_status.is_some_and(|s| s >= 3)
        || r.minutes_remaining
            .is_some_and(|m| m <= i64::from(probe.low_minutes));
    let (health, reason, headline) = match r.source {
        Some(5) => {
            let since = r
                .seconds_on_battery
                .filter(|s| *s > 0)
                .map(|s| format!(", on battery for {}", minutes((s + 59) / 60)))
                .unwrap_or_default();
            (
                Health::Problem,
                format!("Utility power is out at the {place}: {left}{since}."),
                Some(if low {
                    format!("The {place} is on battery power, and it's running low.")
                } else {
                    format!("The {place} is on battery power.")
                }),
            )
        }
        Some(2) => (
            Health::Problem,
            format!("The UPS at the {place} has turned its output off."),
            Some(format!("The UPS at the {place} is off.")),
        ),
        _ if low => (
            Health::Problem,
            format!("The UPS battery at the {place} is low: {left}."),
            Some(format!("The UPS battery at the {place} is low.")),
        ),
        Some(4) => (
            Health::Attention,
            format!(
                "The UPS at the {place} is on bypass: equipment runs on utility power with no battery behind it."
            ),
            Some(format!("The UPS at the {place} is on bypass.")),
        ),
        _ if r.load.is_some_and(|l| l >= i64::from(probe.load_warn)) => (
            Health::Attention,
            format!(
                "The UPS at the {place} is {}% loaded, near its limit; {left}.",
                r.load.unwrap_or_default()
            ),
            Some(format!("The UPS at the {place} is nearly full.")),
        ),
        Some(3) | Some(6) | Some(7) => (Health::Ok, format!("On utility power; {left}."), None),
        _ => (
            Health::Attention,
            format!("{name} answered but doesn't report its power source."),
            None,
        ),
    };
    let mut outcome = Outcome::new(health, reason).latency(ms);
    outcome.headline = headline;
    outcome.details = details;
    outcome
}

fn target(host: &str) -> async_snmp::Target {
    match host.parse::<SocketAddr>() {
        Ok(addr) => addr.into(),
        Err(_) => (host.to_string(), 161u16).into(),
    }
}

pub async fn run(
    name: &str,
    probe: &UpsProbe,
    env: &(dyn Fn(&str) -> Option<String> + Send + Sync),
    timeout: Duration,
) -> Outcome {
    let (Some(auth), Some(privacy)) = (env(&probe.auth_env), env(&probe.priv_env)) else {
        return Outcome::new(
            Health::Unknown,
            format!(
                "SNMP credentials aren't set: put them in {} and {} in the server's environment.",
                probe.auth_env, probe.priv_env
            ),
        );
    };
    let (Some(a), Some(p)) = (
        auth_protocol(&probe.auth_protocol),
        priv_protocol(&probe.priv_protocol),
    ) else {
        return Outcome::new(Health::Unknown, "Unsupported SNMP protocols.");
    };
    let silent = format!("{name} isn't answering.");
    let usm = match async_snmp::UsmConfig::new(probe.user.clone()).auth_priv(
        a,
        auth.as_bytes(),
        p,
        privacy.as_bytes(),
    ) {
        Ok(usm) => usm,
        Err(_) => {
            return Outcome::new(
                Health::Unknown,
                "The SNMP passphrases are too short (8 characters at least).",
            );
        }
    };
    let started = Instant::now();
    let work = async {
        let client = Client::builder(target(&probe.host), usm)
            .request_timeout(timeout)
            .retry(Retry::fixed(1, Duration::ZERO).expect("one retry"))
            .connect()
            .await?;
        client.get_many(&oids()).await
    };
    let response = match tokio::time::timeout(timeout * 2, work).await {
        Err(_) => return Outcome::new(Health::Problem, "No SNMP answer.").headline(silent),
        Ok(Err(e)) => {
            use async_snmp::ErrorKind::*;
            let reason = match e.kind() {
                Timeout | Network => {
                    "No SNMP answer: the UPS's network card may be down.".to_string()
                }
                Auth | Report => {
                    "The UPS refused Signal's SNMPv3 credentials (user, passphrases or protocols)."
                        .to_string()
                }
                _ => format!("SNMP failed: {e}."),
            };
            return Outcome::new(Health::Problem, reason).headline(silent);
        }
        Ok(Ok(r)) => r,
    };
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let mut reading = Reading::default();
    for vb in &response.varbinds {
        let value = number(&vb.value);
        if vb.oid == battery_status() {
            reading.battery_status = value;
        } else if vb.oid == seconds_on_battery() {
            reading.seconds_on_battery = value;
        } else if vb.oid == minutes_remaining() {
            reading.minutes_remaining = value;
        } else if vb.oid == charge_remaining() {
            reading.charge = value;
        } else if vb.oid == output_source() {
            reading.source = value;
        } else if vb.oid == output_load() {
            reading.load = value;
        }
    }
    judge(name, probe, &reading, ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn probe() -> UpsProbe {
        UpsProbe {
            host: "192.0.2.20".into(),
            place: "Bristol building".into(),
            user: "signal".into(),
            auth_protocol: "sha".into(),
            auth_env: "A".into(),
            priv_protocol: "aes".into(),
            priv_env: "P".into(),
            low_minutes: 10,
            load_warn: 80,
        }
    }

    #[test]
    fn on_battery_means_the_power_is_out_at_that_building() {
        let r = Reading {
            battery_status: Some(2),
            seconds_on_battery: Some(185),
            minutes_remaining: Some(42),
            charge: Some(87),
            source: Some(5),
            load: Some(31),
        };
        let o = judge("Bristol UPS", &probe(), &r, 12.0);
        assert_eq!(o.health, Health::Problem);
        assert_eq!(
            o.headline.as_deref(),
            Some("The Bristol building is on battery power.")
        );
        assert_eq!(
            o.reason,
            "Utility power is out at the Bristol building: 42 min of battery left (87%), on battery for 4 min."
        );
        let low = Reading {
            minutes_remaining: Some(6),
            ..r
        };
        assert!(
            judge("x", &probe(), &low, 1.0)
                .headline
                .unwrap()
                .contains("running low")
        );
    }

    #[test]
    fn normal_bypass_and_heavy_load() {
        let normal = Reading {
            battery_status: Some(2),
            minutes_remaining: Some(95),
            charge: Some(100),
            source: Some(3),
            load: Some(40),
            ..Reading::default()
        };
        let o = judge("x", &probe(), &normal, 1.0);
        assert_eq!(o.health, Health::Ok);
        assert_eq!(
            o.reason,
            "On utility power; 1 h 35 min of battery left (100%)."
        );
        let bypass = Reading {
            source: Some(4),
            ..normal.clone()
        };
        assert_eq!(judge("x", &probe(), &bypass, 1.0).health, Health::Attention);
        let heavy = Reading {
            load: Some(91),
            ..normal
        };
        assert_eq!(judge("x", &probe(), &heavy, 1.0).health, Health::Attention);
    }
}
