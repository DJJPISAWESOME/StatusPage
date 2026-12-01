//! `dns` checks: one real query to a chosen resolver, over UDP or DNS over TLS, and what the
//! answer proves. Three expectations cover what a district cares about:
//!
//! - `answer`: an outside name resolves (the resolver works);
//! - `nxdomain` / `blocked`: a blocklisted name does not (the filter works);
//! - `servfail`: a deliberately DNSSEC-broken canary fails (validation is on).
//!
//! The message format is the small part of RFC 1035 a stub needs: one question out, the
//! header, and A/AAAA answers back.

use super::config::{DnsProbe, DnsTransport, Expect};
use super::http::millis;
use super::state::{Detail, Health, Outcome};
use std::net::IpAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::TlsConnector;
use tokio_rustls::rustls;

pub const NOERROR: u8 = 0;
pub const SERVFAIL: u8 = 2;
pub const NXDOMAIN: u8 = 3;
pub const REFUSED: u8 = 5;

/// A parsed answer: the response code, how many answers, and any addresses among them.
#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub rcode: u8,
    pub answers: u16,
    pub addresses: Vec<IpAddr>,
}

pub fn rcode_name(rcode: u8) -> String {
    match rcode {
        0 => "NOERROR".into(),
        1 => "FORMERR".into(),
        2 => "SERVFAIL".into(),
        3 => "NXDOMAIN".into(),
        4 => "NOTIMP".into(),
        5 => "REFUSED".into(),
        n => format!("RCODE {n}"),
    }
}

/// One query with recursion desired.
pub fn query(id: u16, name: &str, record: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(32 + name.len());
    out.extend(id.to_be_bytes());
    out.extend([0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in name.trim_end_matches('.').split('.') {
        out.push(label.len() as u8);
        out.extend(label.as_bytes());
    }
    out.push(0);
    out.extend(record.to_be_bytes());
    out.extend(1u16.to_be_bytes());
    out
}

/// Skips a (possibly compressed) name; returns the offset after it.
fn skip_name(message: &[u8], mut at: usize) -> Option<usize> {
    for _ in 0..128 {
        let len = *message.get(at)?;
        match len {
            0 => return Some(at + 1),
            l if l & 0xc0 == 0xc0 => return Some(at + 2),
            l if l < 64 => at += 1 + l as usize,
            _ => return None,
        }
    }
    None
}

/// Parses a response to query `id`. None when it is not one.
pub fn parse(message: &[u8], id: u16) -> Option<Answer> {
    if message.len() < 12 || u16::from_be_bytes([message[0], message[1]]) != id {
        return None;
    }
    if message[2] & 0x80 == 0 {
        return None; // not a response
    }
    let rcode = message[3] & 0x0f;
    let questions = u16::from_be_bytes([message[4], message[5]]);
    let answers = u16::from_be_bytes([message[6], message[7]]);
    let mut at = 12;
    for _ in 0..questions {
        at = skip_name(message, at)? + 4;
    }
    let mut addresses = Vec::new();
    for _ in 0..answers {
        at = skip_name(message, at)?;
        let head = message.get(at..at + 10)?;
        let kind = u16::from_be_bytes([head[0], head[1]]);
        let len = u16::from_be_bytes([head[8], head[9]]) as usize;
        let data = message.get(at + 10..at + 10 + len)?;
        match (kind, len) {
            (1, 4) => addresses.push(IpAddr::from(<[u8; 4]>::try_from(data).ok()?)),
            (28, 16) => addresses.push(IpAddr::from(<[u8; 16]>::try_from(data).ok()?)),
            _ => {}
        }
        at += 10 + len;
    }
    Some(Answer {
        rcode,
        answers,
        addresses,
    })
}

/// A TLS client for DNS over TLS: the system's roots plus the check's own CA, if any.
pub fn tls_connector(probe: &DnsProbe) -> Result<TlsConnector, String> {
    use rustls::pki_types::CertificateDer;
    use rustls::pki_types::pem::PemObject;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let extra: Vec<CertificateDer<'static>> = match &probe.ca_file {
        Some(path) => CertificateDer::pem_file_iter(path)
            .map_err(|e| format!("Cannot read {}: {e}", path.display()))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Invalid certificates in {}: {e}", path.display()))?,
        None => Vec::new(),
    };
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

fn new_id() -> u16 {
    let bytes = uuid::Uuid::new_v4();
    let b = bytes.as_bytes();
    u16::from_be_bytes([b[0], b[1]])
}

async fn over_udp(probe: &DnsProbe, message: &[u8], id: u16) -> Result<Answer, String> {
    let bind = if probe.server.is_ipv4() {
        "0.0.0.0:0"
    } else {
        "[::]:0"
    };
    let socket = tokio::net::UdpSocket::bind(bind)
        .await
        .map_err(|e| format!("Cannot open a socket: {e}"))?;
    socket
        .connect(probe.server)
        .await
        .map_err(|e| super::tcp::connect_failure(&e))?;
    socket
        .send(message)
        .await
        .map_err(|e| super::tcp::connect_failure(&e))?;
    let mut buffer = vec![0u8; 4096];
    loop {
        let n = socket
            .recv(&mut buffer)
            .await
            .map_err(|e| super::tcp::connect_failure(&e))?;
        // Anything that isn't the answer to this query (a stray or spoofed packet) is ignored.
        if let Some(answer) = parse(&buffer[..n], id) {
            return Ok(answer);
        }
    }
}

async fn over_tls(
    probe: &DnsProbe,
    connector: &TlsConnector,
    message: &[u8],
    id: u16,
) -> Result<Answer, String> {
    let name = match &probe.tls_name {
        Some(n) => rustls::pki_types::ServerName::try_from(n.clone())
            .map_err(|_| format!("{n:?} is not a valid TLS name."))?,
        None => rustls::pki_types::ServerName::IpAddress(probe.server.ip().into()),
    };
    let tcp = tokio::net::TcpStream::connect(probe.server)
        .await
        .map_err(|e| super::tcp::connect_failure(&e))?;
    let mut stream = connector.connect(name, tcp).await.map_err(|e| {
        let text = e.to_string().to_ascii_lowercase();
        if text.contains("certificate") || text.contains("unknownissuer") {
            format!("Its DNS-over-TLS certificate was refused ({e}).")
        } else {
            format!("The TLS handshake failed ({e}).")
        }
    })?;
    let mut framed = (message.len() as u16).to_be_bytes().to_vec();
    framed.extend_from_slice(message);
    let io = |e: std::io::Error| format!("The connection dropped ({e}).");
    stream.write_all(&framed).await.map_err(io)?;
    let mut length = [0u8; 2];
    stream.read_exact(&mut length).await.map_err(io)?;
    let mut answer = vec![0u8; u16::from_be_bytes(length) as usize];
    stream.read_exact(&mut answer).await.map_err(io)?;
    parse(&answer, id).ok_or_else(|| "The resolver sent something that isn't a DNS answer.".into())
}

pub async fn run(
    name: &str,
    probe: &DnsProbe,
    connector: Option<&TlsConnector>,
    timeout: Duration,
) -> Outcome {
    let id = new_id();
    let message = query(id, &probe.query, probe.record);
    let started = Instant::now();
    let exchange = async {
        match (probe.transport, connector) {
            (DnsTransport::Tls, Some(c)) => over_tls(probe, c, &message, id).await,
            (DnsTransport::Tls, None) => Err("DNS over TLS isn't set up.".into()),
            _ => over_udp(probe, &message, id).await,
        }
    };
    let via = if probe.transport == DnsTransport::Tls {
        " over TLS"
    } else {
        ""
    };
    let answer = match tokio::time::timeout(timeout, exchange).await {
        Err(_) => {
            return Outcome::new(
                Health::Problem,
                format!(
                    "{} didn't answer{via} within {}.",
                    probe.server,
                    millis(timeout.as_millis() as f64)
                ),
            )
            .headline(format!("{name} isn't answering."));
        }
        Ok(Err(reason)) => {
            return Outcome::new(Health::Problem, reason)
                .headline(format!("{name} isn't answering."));
        }
        Ok(Ok(answer)) => answer,
    };
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    judge(name, probe, &answer, ms)
}

/// What an answer means for the check's expectation.
pub fn judge(name: &str, probe: &DnsProbe, answer: &Answer, ms: f64) -> Outcome {
    let q = &probe.query;
    let code = rcode_name(answer.rcode);
    let sinkholed =
        !answer.addresses.is_empty() && answer.addresses.iter().all(|a| a.is_unspecified());
    let (health, reason, headline) = match probe.expect {
        Expect::Answer => match answer.rcode {
            NOERROR if answer.answers > 0 => (
                Health::Ok,
                format!(
                    "{q} resolved ({} {}) in {}.",
                    answer.answers,
                    if answer.answers == 1 {
                        "record"
                    } else {
                        "records"
                    },
                    millis(ms)
                ),
                None,
            ),
            NOERROR => (
                Health::Problem,
                format!("{q} came back with no {} records.", probe.record_name),
                Some(format!("{name} is failing.")),
            ),
            NXDOMAIN => (
                Health::Problem,
                format!("The resolver says {q} doesn't exist (NXDOMAIN)."),
                Some(format!("{name} is failing.")),
            ),
            _ => (
                Health::Problem,
                format!("The resolver couldn't look up {q} ({code})."),
                Some(format!("{name} is failing.")),
            ),
        },
        Expect::Nxdomain | Expect::Blocked => {
            let blocked = answer.rcode == NXDOMAIN
                || (probe.expect == Expect::Blocked && (answer.rcode == REFUSED || sinkholed));
            if blocked {
                (
                    Health::Ok,
                    format!("{q} is blocked as it should be ({code}) in {}.", millis(ms)),
                    None,
                )
            } else if answer.rcode == NOERROR {
                (
                    Health::Problem,
                    format!("{q} resolved, so the blocklist isn't blocking it."),
                    Some("The DNS blocklist isn't blocking.".into()),
                )
            } else {
                (
                    Health::Problem,
                    format!("The resolver failed instead of blocking {q} ({code})."),
                    Some(format!("{name} is failing.")),
                )
            }
        }
        Expect::Servfail => match answer.rcode {
            SERVFAIL => (
                Health::Ok,
                format!("Validation is on: the broken name {q} fails as it should."),
                None,
            ),
            NOERROR | NXDOMAIN => (
                Health::Problem,
                format!(
                    "{q} has broken DNSSEC signatures but answered {code}, so the resolver isn't validating."
                ),
                Some("DNSSEC validation is off.".into()),
            ),
            _ => (
                Health::Attention,
                format!("Expected SERVFAIL for {q} but got {code}."),
                Some(format!("{name} answered oddly.")),
            ),
        },
    };
    let (health, reason, headline) = if health == Health::Ok && ms >= probe.latency.crit_ms as f64 {
        (
            Health::Problem,
            format!("Lookups take {}.", millis(ms)),
            Some(format!("{name} is very slow.")),
        )
    } else if health == Health::Ok && ms >= probe.latency.warn_ms as f64 {
        (
            Health::Attention,
            format!("Lookups take {}.", millis(ms)),
            Some(format!("{name} is slow.")),
        )
    } else {
        (health, reason, headline)
    };
    let mut outcome = Outcome::new(health, reason).latency(ms);
    outcome.headline = headline;
    outcome.details.push(Detail::new("Answer", code));
    outcome.details.push(Detail::new("Time", millis(ms)));
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local::config::Latency;

    pub fn response(id: u16, rcode: u8, addresses: &[[u8; 4]]) -> Vec<u8> {
        let q = query(id, "www.example.org", 1);
        let mut out = q.clone();
        out[2] = 0x81;
        out[3] = 0x80 | rcode;
        out[7] = addresses.len() as u8;
        for a in addresses {
            out.extend([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]);
            out.extend(a);
        }
        out
    }

    fn probe(expect: Expect) -> DnsProbe {
        DnsProbe {
            server: "192.0.2.53:53".parse().unwrap(),
            query: "www.example.org".into(),
            record: 1,
            record_name: "A".into(),
            expect,
            transport: DnsTransport::Udp,
            tls_name: None,
            ca_file: None,
            latency: Latency {
                warn_ms: 150,
                crit_ms: 1000,
            },
        }
    }

    #[test]
    fn queries_and_answers_round_trip() {
        let q = query(0x1234, "www.example.org.", 28);
        assert_eq!(&q[..2], &[0x12, 0x34]);
        assert_eq!(&q[q.len() - 4..], &[0, 28, 0, 1]);
        let a = parse(&response(7, 0, &[[192, 0, 2, 10]]), 7).unwrap();
        assert_eq!(a.rcode, NOERROR);
        assert_eq!(a.addresses, vec!["192.0.2.10".parse::<IpAddr>().unwrap()]);
        assert_eq!(parse(&response(7, 0, &[]), 8), None, "wrong id");
        assert_eq!(parse(&q, 0x1234), None, "a query is not an answer");
    }

    #[test]
    fn each_expectation_reads_the_answer_its_own_way() {
        let ok = |e, rcode, addrs: &[[u8; 4]]| {
            judge(
                "Resolver",
                &probe(e),
                &parse(&response(1, rcode, addrs), 1).unwrap(),
                20.0,
            )
        };
        assert_eq!(ok(Expect::Answer, 0, &[[192, 0, 2, 1]]).health, Health::Ok);
        assert_eq!(ok(Expect::Answer, SERVFAIL, &[]).health, Health::Problem);
        assert_eq!(ok(Expect::Nxdomain, NXDOMAIN, &[]).health, Health::Ok);
        let leak = ok(Expect::Nxdomain, 0, &[[192, 0, 2, 1]]);
        assert_eq!(leak.health, Health::Problem);
        assert_eq!(
            leak.headline.as_deref(),
            Some("The DNS blocklist isn't blocking.")
        );
        assert_eq!(ok(Expect::Blocked, 0, &[[0, 0, 0, 0]]).health, Health::Ok);
        assert_eq!(
            ok(Expect::Nxdomain, 0, &[[0, 0, 0, 0]]).health,
            Health::Problem
        );
        assert_eq!(ok(Expect::Servfail, SERVFAIL, &[]).health, Health::Ok);
        let off = ok(Expect::Servfail, 0, &[[192, 0, 2, 1]]);
        assert_eq!(off.headline.as_deref(), Some("DNSSEC validation is off."));
        let slow = judge(
            "Resolver",
            &probe(Expect::Answer),
            &parse(&response(1, 0, &[[192, 0, 2, 1]]), 1).unwrap(),
            400.0,
        );
        assert_eq!(slow.health, Health::Attention);
    }
}
