//! Reachability from inside: for the services Signal follows, time what a browser in the
//! district does to reach them, step by step: resolve the name, connect, the TLS handshake,
//! and the first byte of an HTTP answer. Then say it in the status page's terms:
//! "Microsoft 365's status page is green, but it's slow from here (TLS 2.4 s)" or
//! "Zoom says it's down, but it works from here."
//!
//! Only the public hostnames listed for each service are contacted (the catalog's defaults or
//! the config's), on port 443, one `HEAD /` each, a few minutes apart with jitter and at most
//! two at a time: nothing that looks like a scan.

use super::http::millis;
use serde::Serialize;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::TlsConnector;
use tokio_rustls::rustls;

/// The public hostnames that stand for a service, where it has some that every district uses
/// (tenant-specific hosts such as a Jamf or Duo instance belong in the config).
pub fn default_hosts(service: &str) -> &'static [&'static str] {
    match service {
        "microsoft-365" => &["login.microsoftonline.com", "outlook.office365.com"],
        "google-workspace" => &["accounts.google.com", "mail.google.com"],
        "webex" => &["idbroker.webex.com"],
        "clever" => &["clever.com"],
        "i-ready" => &["login.i-ready.com"],
        "hmh" => &["www.hmhco.com"],
        "seesaw" => &["app.seesaw.me"],
        "finalsite" => &["www.finalsite.com"],
        "imagine-learning" => &["www.imaginelearning.com"],
        "adobe-cc" => &["auth.services.adobe.com"],
        "apple-services" => &["appleid.apple.com", "school.apple.com"],
        "apple-developer" => &["api.push.apple.com"],
        "openai" => &["chatgpt.com"],
        "dexcom" => &["clarity.dexcom.com"],
        "cloudflare" => &["www.cloudflare.com"],
        "tailscale" => &["controlplane.tailscale.com"],
        "dnsfilter" => &["app.dnsfilter.com"],
        "meraki" => &["dashboard.meraki.com"],
        "mimecast" => &["login.mimecast.com"],
        _ => &[],
    }
}

/// Step limits: past these a step is slow (attention).
pub const SLOW_DNS_MS: f64 = 500.0;
pub const SLOW_CONNECT_MS: f64 = 500.0;
pub const SLOW_TLS_MS: f64 = 1000.0;
pub const SLOW_FIRST_BYTE_MS: f64 = 2000.0;

/// One host's timings. A failed step names itself in `failed`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timing {
    pub host: String,
    pub dns_ms: Option<f64>,
    pub connect_ms: Option<f64>,
    pub tls_ms: Option<f64>,
    pub first_byte_ms: Option<f64>,
    pub status: Option<u16>,
    /// "DNS", "Connect", "TLS" or "HTTP", with why.
    pub failed: Option<(String, String)>,
}

impl Timing {
    /// The slowest step past its limit: ("TLS", 2400.0).
    pub fn slow(&self) -> Option<(&'static str, f64)> {
        [
            ("DNS", self.dns_ms, SLOW_DNS_MS),
            ("connect", self.connect_ms, SLOW_CONNECT_MS),
            ("TLS", self.tls_ms, SLOW_TLS_MS),
            ("first byte", self.first_byte_ms, SLOW_FIRST_BYTE_MS),
        ]
        .into_iter()
        .filter_map(|(name, value, limit)| {
            value.filter(|v| *v > limit).map(|v| (name, v, v / limit))
        })
        .max_by(|a, b| a.2.total_cmp(&b.2))
        .map(|(name, value, _)| (name, value))
    }
}

/// A TLS client with the system's roots (and extra roots, for tests).
pub fn connector(
    extra: Vec<rustls::pki_types::CertificateDer<'static>>,
) -> Result<TlsConnector, String> {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let verifier =
        rustls_platform_verifier::Verifier::new_with_extra_roots(extra, provider.clone())
            .map_err(|e| format!("TLS setup failed: {e}"))?;
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS setup failed: {e}"))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

fn ms(since: Instant) -> f64 {
    (since.elapsed().as_secs_f64() * 10_000.0).round() / 10.0
}

/// Times one host on `port` (443 in production), each step within `timeout`.
pub async fn time_host(host: &str, port: u16, tls: &TlsConnector, timeout: Duration) -> Timing {
    let mut t = Timing {
        host: host.to_string(),
        ..Timing::default()
    };
    let fail = |mut t: Timing, step: &str, why: String| {
        t.failed = Some((step.to_string(), why));
        t
    };
    let limit = |s: &str| format!("no answer within {}", millis(timeout.as_millis() as f64)) + s;
    // 1. DNS, through the system's resolver, as browsers do.
    let started = Instant::now();
    let addresses: Vec<SocketAddr> =
        match tokio::time::timeout(timeout, tokio::net::lookup_host((host, port))).await {
            Err(_) => return fail(t, "DNS", limit("")),
            Ok(Err(e)) => return fail(t, "DNS", format!("the name doesn't resolve ({e})")),
            Ok(Ok(found)) => found.collect(),
        };
    t.dns_ms = Some(ms(started));
    let Some(address) = addresses.first().copied() else {
        return fail(t, "DNS", "no addresses".into());
    };
    // 2. TCP.
    let started = Instant::now();
    let stream = match tokio::time::timeout(timeout, tokio::net::TcpStream::connect(address)).await
    {
        Err(_) => return fail(t, "Connect", limit("")),
        Ok(Err(e)) => return fail(t, "Connect", super::tcp::connect_failure(&e).to_lowercase()),
        Ok(Ok(s)) => s,
    };
    t.connect_ms = Some(ms(started));
    // 3. TLS.
    let Ok(name) = rustls::pki_types::ServerName::try_from(host.to_string()) else {
        return fail(t, "TLS", "not a valid TLS name".into());
    };
    let started = Instant::now();
    let mut stream = match tokio::time::timeout(timeout, tls.connect(name, stream)).await {
        Err(_) => return fail(t, "TLS", limit("")),
        Ok(Err(e)) => return fail(t, "TLS", format!("the handshake failed ({e})")),
        Ok(Ok(s)) => s,
    };
    t.tls_ms = Some(ms(started));
    // 4. First byte of an HTTP answer to HEAD /.
    let request = format!(
        "HEAD / HTTP/1.1\r\nHost: {host}\r\nUser-Agent: SignalReachability/1.0\r\nAccept: */*\r\nConnection: close\r\n\r\n"
    );
    let started = Instant::now();
    let exchange = async {
        stream.write_all(request.as_bytes()).await?;
        let mut head = [0u8; 64];
        let n = stream.read(&mut head).await?;
        Ok::<_, std::io::Error>(head[..n].to_vec())
    };
    match tokio::time::timeout(timeout, exchange).await {
        Err(_) => return fail(t, "HTTP", limit("")),
        Ok(Err(e)) => return fail(t, "HTTP", format!("the connection dropped ({e})")),
        Ok(Ok(head)) if head.is_empty() => return fail(t, "HTTP", "no answer".into()),
        Ok(Ok(head)) => {
            t.first_byte_ms = Some(ms(started));
            t.status = String::from_utf8_lossy(&head)
                .split_whitespace()
                .nth(1)
                .and_then(|s| s.parse().ok());
        }
    }
    let _ = stream.shutdown().await;
    t
}

/// How a service reaches us, in one word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reach {
    Works,
    Slow,
    Fails,
}

/// The service's reach from its hosts' timings: fails if any host fails, slow if any is slow.
pub fn reach(timings: &[Timing]) -> Reach {
    if timings.iter().any(|t| t.failed.is_some()) {
        Reach::Fails
    } else if timings.iter().any(|t| t.slow().is_some()) {
        Reach::Slow
    } else {
        Reach::Works
    }
}

/// "TLS 2.4 s" for the slowest step, or "TLS handshake failed" for a failure.
pub fn evidence(timings: &[Timing]) -> String {
    if let Some(t) = timings.iter().find(|t| t.failed.is_some()) {
        let (step, why) = t.failed.clone().unwrap_or_default();
        return format!("{step} to {}: {why}", t.host);
    }
    timings
        .iter()
        .filter_map(|t| t.slow())
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(step, v)| format!("{step} {}", millis(v)))
        .unwrap_or_default()
}

/// The sentence that puts a service's status page and our own measurement side by side.
/// `status` is the status page's state (operational, degraded, outage, maintenance, unknown).
/// Returns (health, sentence).
pub fn verdict(name: &str, status: &str, timings: &[Timing]) -> (super::state::Health, String) {
    use super::state::Health;
    let r = reach(timings);
    let why = evidence(timings);
    let troubled = matches!(status, "outage" | "degraded");
    let says = match status {
        "outage" => "says it's down",
        "degraded" => "says it's having trouble",
        _ => "",
    };
    match (r, troubled) {
        (Reach::Works, false) => (Health::Ok, format!("{name} works from here.")),
        (Reach::Works, true) => (
            Health::Ok,
            format!("{name} {says}, but it works from here."),
        ),
        (Reach::Slow, false) => (
            Health::Attention,
            format!("{name}'s status page is green, but it's slow from here ({why})."),
        ),
        (Reach::Slow, true) => (
            Health::Attention,
            format!("{name} {says}, and it's slow from here too ({why})."),
        ),
        (Reach::Fails, false) => (
            Health::Problem,
            format!("{name}'s status page is green, but it can't be reached from here ({why})."),
        ),
        (Reach::Fails, true) => (
            Health::Problem,
            format!("{name} {says}, and it fails from here too ({why})."),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local::state::Health;

    fn timing(tls: f64) -> Timing {
        Timing {
            host: "login.example.org".into(),
            dns_ms: Some(12.0),
            connect_ms: Some(20.0),
            tls_ms: Some(tls),
            first_byte_ms: Some(180.0),
            status: Some(200),
            failed: None,
        }
    }

    #[test]
    fn the_status_page_and_our_measurement_side_by_side() {
        assert_eq!(
            verdict("Microsoft 365", "operational", &[timing(2400.0)]),
            (
                Health::Attention,
                "Microsoft 365's status page is green, but it's slow from here (TLS 2.4 s).".into()
            )
        );
        assert_eq!(
            verdict("Zoom", "outage", &[timing(60.0)]),
            (
                Health::Ok,
                "Zoom says it's down, but it works from here.".into()
            )
        );
        let failed = Timing {
            failed: Some(("TLS".into(), "the handshake failed".into())),
            ..timing(0.0)
        };
        let (health, text) = verdict("Clever", "operational", &[timing(40.0), failed]);
        assert_eq!(health, Health::Problem);
        assert_eq!(
            text,
            "Clever's status page is green, but it can't be reached from here (TLS to login.example.org: the handshake failed)."
        );
        assert_eq!(verdict("Clever", "unknown", &[timing(40.0)]).0, Health::Ok);
    }

    #[test]
    fn every_default_host_is_a_public_service_name() {
        for id in ["microsoft-365", "google-workspace", "clever", "webex"] {
            assert!(!default_hosts(id).is_empty());
            for host in default_hosts(id) {
                assert!(host.contains('.') && !host.ends_with(".local"));
            }
        }
        assert!(
            default_hosts("jamf").is_empty(),
            "tenant-specific: config only"
        );
    }
}
