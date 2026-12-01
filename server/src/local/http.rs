//! `http` checks: a web page as people inside the network reach it. Used for SaaS with no
//! status page (a student information system's login page) and internal web apps. It checks
//! the status, optionally a piece of text on the page, the time taken and, over https, how long
//! the certificate has left. Redirects are not followed (a login page answering 302 is fine
//! by default), and no proxy is used: the point is the path from inside the building.

use super::config::HttpProbe;
use super::state::{Detail, Health, Outcome};
use crate::time::DAY;
use std::time::{Duration, Instant};

const BODY_LIMIT: usize = 1024 * 1024;

/// Builds the client for one check (its own CA, if it names one).
pub fn client(probe: &HttpProbe, timeout: Duration) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .tls_info(true)
        .timeout(timeout)
        .connect_timeout(timeout)
        .pool_max_idle_per_host(0)
        .user_agent("SignalLocalCheck/1.0");
    if let Some(path) = &probe.ca_file {
        let pem =
            std::fs::read(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
        let certs = reqwest::Certificate::from_pem_bundle(&pem)
            .map_err(|e| format!("Invalid certificates in {}: {e}", path.display()))?;
        builder = builder.tls_certs_merge(certs);
    }
    builder.build().map_err(|e| e.to_string())
}

/// "320 ms", "2.4 s".
pub fn millis(ms: f64) -> String {
    if ms < 1000.0 {
        format!("{} ms", ms.round())
    } else {
        format!("{:.1} s", ms / 1000.0)
    }
}

/// Why a request failed, in plain words.
pub fn failure(error: &reqwest::Error, timeout: Duration) -> String {
    let mut chain = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(s) = source {
        chain.push_str(": ");
        chain.push_str(&s.to_string());
        source = s.source();
    }
    let lower = chain.to_ascii_lowercase();
    if error.is_timeout() || lower.contains("timed out") {
        format!("No answer within {}.", millis(timeout.as_millis() as f64))
    } else if lower.contains("expired") {
        "Its certificate has expired.".into()
    } else if lower.contains("unknownissuer") || lower.contains("unknown issuer") {
        "Its certificate isn't trusted (unknown issuer).".into()
    } else if lower.contains("notvalidforname") || lower.contains("not valid for name") {
        "Its certificate doesn't match the address.".into()
    } else if lower.contains("certificate") {
        "Its certificate was refused.".into()
    } else if lower.contains("connection refused") {
        "The connection was refused.".into()
    } else if lower.contains("dns error") || lower.contains("failed to lookup") {
        "Its name doesn't resolve.".into()
    } else if lower.contains("unreachable") {
        "The network path to it is down.".into()
    } else {
        "It can't be reached.".into()
    }
}

pub async fn run(
    name: &str,
    probe: &HttpProbe,
    client: &reqwest::Client,
    timeout: Duration,
) -> Outcome {
    let down = format!("{name} is down from inside the district.");
    let started = Instant::now();
    let response = match client.get(probe.url.clone()).send().await {
        Ok(r) => r,
        Err(e) => return Outcome::new(Health::Problem, failure(&e, timeout)).headline(down),
    };
    let status = response.status().as_u16();
    let cert_days = response
        .extensions()
        .get::<reqwest::tls::TlsInfo>()
        .and_then(|info| info.peer_certificate())
        .and_then(not_after)
        .map(|end| (end - crate::time::now_ms()).div_euclid(DAY));
    let body = if probe.body_contains.is_some() {
        read_limited(response).await
    } else {
        // Headers are enough; drop the body without reading it.
        Ok(String::new())
    };
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    let mut outcome = Outcome::new(Health::Ok, "").latency(ms);
    outcome.cert_days_left = cert_days;
    outcome
        .details
        .push(Detail::new("Answer", format!("HTTP {status}")));
    outcome.details.push(Detail::new("Time", millis(ms)));
    if let Some(days) = cert_days {
        outcome
            .details
            .push(Detail::new("Certificate", days_left(days)));
    }
    let expected = if probe.expect_status.is_empty() {
        (200..400).contains(&status)
    } else {
        probe.expect_status.contains(&status)
    };
    if !expected {
        outcome.health = Health::Problem;
        outcome.reason = format!("Answered HTTP {status} in {}.", millis(ms));
        outcome.headline = Some(down);
        return outcome;
    }
    match (&probe.body_contains, body) {
        (Some(_), Err(e)) => {
            outcome.health = Health::Problem;
            outcome.reason = e;
            outcome.headline = Some(down);
            return outcome;
        }
        (Some(text), Ok(body)) if !body.contains(text.as_str()) => {
            outcome.health = Health::Problem;
            outcome.reason = format!("The page loaded (HTTP {status}) but “{text}” wasn't on it.");
            outcome.headline = Some(format!("{name} isn't loading properly."));
            return outcome;
        }
        _ => {}
    }
    let slow = |crit: bool| {
        format!(
            "Answered in {}, {} the {} limit of {}.",
            millis(ms),
            if crit { "over" } else { "past" },
            if crit { "problem" } else { "warning" },
            millis(if crit {
                probe.latency.crit_ms
            } else {
                probe.latency.warn_ms
            } as f64)
        )
    };
    let mut worst = (
        Health::Ok,
        format!("Answered HTTP {status} in {}.", millis(ms)),
        None,
    );
    if ms >= probe.latency.crit_ms as f64 {
        worst = (
            Health::Problem,
            slow(true),
            Some(format!("{name} is very slow from inside the district.")),
        );
    } else if ms >= probe.latency.warn_ms as f64 {
        worst = (
            Health::Attention,
            slow(false),
            Some(format!("{name} is slow from inside the district.")),
        );
    }
    if let Some(days) = cert_days {
        let cert = if days < 0 || days <= probe.cert_crit_days {
            Some(Health::Problem)
        } else if days <= probe.cert_warn_days {
            Some(Health::Attention)
        } else {
            None
        };
        if let Some(level) = cert
            && level > worst.0
        {
            worst = (
                level,
                format!(
                    "Its certificate {}. Renew it before then.",
                    if days < 0 {
                        "has expired".to_string()
                    } else {
                        format!("expires {}", in_days(days))
                    }
                ),
                Some(format!(
                    "{name}'s certificate expires {}.",
                    in_days(days.max(0))
                )),
            );
        }
    }
    outcome.health = worst.0;
    outcome.reason = worst.1;
    outcome.headline = worst.2;
    outcome
}

fn in_days(days: i64) -> String {
    match days {
        0 => "today".into(),
        1 => "tomorrow".into(),
        n => format!("in {n} days"),
    }
}

fn days_left(days: i64) -> String {
    match days {
        d if d < 0 => "Expired".into(),
        1 => "1 day left".into(),
        d => format!("{d} days left"),
    }
}

async fn read_limited(response: reqwest::Response) -> Result<String, String> {
    use futures_util::StreamExt;
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "The page stopped loading part way.".to_string())?;
        body.extend_from_slice(&chunk);
        if body.len() >= BODY_LIMIT {
            body.truncate(BODY_LIMIT);
            break;
        }
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

// --- The certificate's end date, read from its DER encoding ---------------------------------
//
// Certificate ::= SEQUENCE { tbsCertificate, ... }
// TBSCertificate ::= SEQUENCE { [0] version OPTIONAL, serialNumber, signature, issuer,
//                               validity SEQUENCE { notBefore Time, notAfter Time }, ... }
// Only lengths are walked; nothing is trusted from it beyond the date (rustls verified the
// chain before this runs).

/// One DER element: (tag, content, rest).
fn element(input: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = input.split_first()?;
    let (&first, rest) = rest.split_first()?;
    let (len, rest) = if first < 0x80 {
        (first as usize, rest)
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 || rest.len() < n {
            return None;
        }
        let len = rest[..n]
            .iter()
            .fold(0usize, |acc, b| (acc << 8) | *b as usize);
        (len, &rest[n..])
    };
    (rest.len() >= len).then(|| (tag, &rest[..len], &rest[len..]))
}

/// The certificate's notAfter, in ms since the epoch.
pub fn not_after(der: &[u8]) -> Option<i64> {
    let (0x30, cert, _) = element(der)? else {
        return None;
    };
    let (0x30, tbs, _) = element(cert)? else {
        return None;
    };
    let mut rest = tbs;
    let (tag, _, next) = element(rest)?;
    if tag == 0xa0 {
        rest = next; // version
    }
    for _ in 0..3 {
        rest = element(rest)?.2; // serial, signature, issuer
    }
    let (0x30, validity, _) = element(rest)? else {
        return None;
    };
    let (_, _, after) = element(validity)?;
    let (tag, time, _) = element(after)?;
    let text = std::str::from_utf8(time).ok()?;
    let full = match tag {
        0x17 if text.len() == 13 => {
            // UTCTime YYMMDDHHMMSSZ: 50–99 are 19xx.
            let yy: i32 = text[..2].parse().ok()?;
            format!("{}{}", if yy >= 50 { 19 } else { 20 }, text)
        }
        0x18 if text.len() == 15 => text.to_string(),
        _ => return None,
    };
    chrono::NaiveDateTime::parse_from_str(&full[..14], "%Y%m%d%H%M%S")
        .ok()
        .map(|t| t.and_utc().timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal DER certificate shell around a validity block.
    fn shell(validity: &[u8], with_version: bool) -> Vec<u8> {
        fn wrap(tag: u8, content: &[u8]) -> Vec<u8> {
            let mut out = vec![tag];
            if content.len() < 128 {
                out.push(content.len() as u8);
            } else {
                out.extend([0x82, (content.len() >> 8) as u8, content.len() as u8]);
            }
            out.extend_from_slice(content);
            out
        }
        let mut tbs = Vec::new();
        if with_version {
            tbs.extend(wrap(0xa0, &wrap(0x02, &[2])));
        }
        tbs.extend(wrap(0x02, &[1, 2, 3]));
        tbs.extend(wrap(0x30, &[0x06, 0x01, 0x2a]));
        tbs.extend(wrap(0x30, &[0u8; 200]));
        tbs.extend(wrap(0x30, validity));
        tbs.extend(wrap(0x30, &[]));
        wrap(0x30, &wrap(0x30, &tbs))
    }

    #[test]
    fn reads_utc_and_generalized_end_dates() {
        let mut v = vec![0x17, 13];
        v.extend(b"260101000000Z");
        v.extend([0x17, 13]);
        v.extend(b"271231235959Z");
        let end = not_after(&shell(&v, true)).unwrap();
        assert_eq!(crate::time::iso(end), "2027-12-31T23:59:59.000Z");
        let mut g = vec![0x17, 13];
        g.extend(b"260101000000Z");
        g.extend([0x18, 15]);
        g.extend(b"20500101000000Z");
        let end = not_after(&shell(&g, false)).unwrap();
        assert_eq!(crate::time::iso(end), "2050-01-01T00:00:00.000Z");
        assert_eq!(not_after(&[0x30, 0x05, 1]), None);
    }

    #[test]
    fn speaks_in_people_units() {
        assert_eq!(millis(412.4), "412 ms");
        assert_eq!(millis(2380.0), "2.4 s");
        assert_eq!(in_days(1), "tomorrow");
        assert_eq!(days_left(9), "9 days left");
    }
}
