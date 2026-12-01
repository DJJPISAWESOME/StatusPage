//! Local monitoring end to end against real local servers: HTTP and HTTPS (a CA and a
//! certificate made in the test), TCP, a tiny DNS stub over UDP and TLS, an SNMPv3 UPS agent
//! and a dnsdist metrics page. Nothing here touches the Internet.

mod common;

use async_snmp::agent::Agent;
use async_snmp::handler::{
    BoxFuture, GetNextResult, GetResult, HandlerResult, MibHandler, RequestContext,
};
use async_snmp::{AuthProtocol, AuthoritativeEngine, ListenerSource, Oid, PrivProtocol, Value};
use axum::Router;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::get;
use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair, KeyUsagePurpose};
use serde_json::Value as Json;
use signal_server::config::Secrets;
use signal_server::history::Store;
use signal_server::local::config::{CheckConfig, Span, build_checks};
use signal_server::local::{Env, Monitor};
use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UdpSocket};
use tokio_rustls::rustls;

fn no_env() -> Env {
    Arc::new(|_| None)
}

fn env(pairs: &[(&str, &str)]) -> Env {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    Arc::new(move |name| map.get(name).cloned())
}

fn monitor(checks: Vec<CheckConfig>, env: Env) -> Monitor {
    Monitor::new(build_checks(&checks).unwrap(), Store::in_memory(), env)
}

/// Polls twice (a state needs two polls to be confirmed) and returns the one check's report.
async fn twice(m: &Monitor) -> Json {
    m.poll_all().await;
    m.poll_all().await;
    m.report()["groups"][0]["checks"][0].clone()
}

fn check(name: &str, kind: &str) -> CheckConfig {
    CheckConfig {
        name: name.into(),
        kind: kind.into(),
        group: Some("Apps".into()),
        timeout: Some(Span::Text("2s".into())),
        ..CheckConfig::default()
    }
}

// --- Servers -----------------------------------------------------------------------------

async fn web() -> SocketAddr {
    let app = Router::new()
        .route("/login", get(|| async { "<h1>Sign in to Aspen</h1>" }))
        .route(
            "/broken",
            get(|| async { (StatusCode::SERVICE_UNAVAILABLE, "Maintenance") }),
        )
        .route(
            "/metrics",
            get(|headers: HeaderMap| async move {
                if headers.get("x-api-key").and_then(|v| v.to_str().ok()) != Some("test-key") {
                    return (StatusCode::UNAUTHORIZED, String::new());
                }
                (
                    StatusCode::OK,
                    include_str!("fixtures/dnsdist-metrics.txt").to_string(),
                )
            }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    address
}

/// A test CA and a server certificate for 127.0.0.1 and localhost, valid for `days`.
struct Pki {
    ca_pem: PathBuf,
    config: Arc<rustls::ServerConfig>,
}

fn pki(days: i64, tag: &str) -> Pki {
    let mut ca = CertificateParams::new(Vec::<String>::new()).unwrap();
    ca.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    ca.key_usages = vec![
        KeyUsagePurpose::KeyCertSign,
        KeyUsagePurpose::DigitalSignature,
    ];
    ca.distinguished_name
        .push(rcgen::DnType::CommonName, "Signal test CA");
    let ca_key = KeyPair::generate().unwrap();
    let ca_cert = ca.self_signed(&ca_key).unwrap();
    let issuer = Issuer::new(ca, ca_key);
    let mut leaf = CertificateParams::new(vec!["127.0.0.1".into(), "localhost".into()]).unwrap();
    let end = chrono::Utc::now() + chrono::Duration::days(days) + chrono::Duration::hours(12);
    use chrono::Datelike;
    leaf.not_after = rcgen::date_time_ymd(end.year(), end.month() as u8, end.day() as u8);
    let leaf_key = KeyPair::generate().unwrap();
    let leaf_cert = leaf.signed_by(&leaf_key, &issuer).unwrap();
    let dir = std::env::temp_dir().join(format!("signal-local-test-{}-{tag}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let ca_pem = dir.join("ca.pem");
    std::fs::write(&ca_pem, ca_cert.pem()).unwrap();
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![leaf_cert.der().clone()],
            rustls::pki_types::PrivatePkcs8KeyDer::from(leaf_key.serialize_der()).into(),
        )
        .unwrap();
    Pki {
        ca_pem,
        config: Arc::new(config),
    }
}

/// A TLS server that answers every HTTP request with a small page.
async fn https(config: Arc<rustls::ServerConfig>) -> SocketAddr {
    let acceptor = tokio_rustls::TlsAcceptor::from(config);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(tcp).await else {
                    return;
                };
                let mut request = Vec::new();
                let mut buf = [0u8; 1024];
                while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                    match tls.read(&mut buf).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => request.extend_from_slice(&buf[..n]),
                    }
                }
                let body = "Welcome to the staff portal";
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = tls.write_all(response.as_bytes()).await;
                let _ = tls.shutdown().await;
            });
        }
    });
    address
}

/// The answer a little resolver gives: by name, A records, NXDOMAIN or SERVFAIL.
fn dns_answer(query: &[u8]) -> Option<Vec<u8>> {
    let mut at = 12;
    let mut labels = Vec::new();
    while *query.get(at)? != 0 {
        let len = query[at] as usize;
        labels.push(String::from_utf8_lossy(query.get(at + 1..at + 1 + len)?).into_owned());
        at += 1 + len;
    }
    let question_end = at + 5;
    let name = labels.join(".");
    let (rcode, address): (u8, Option<[u8; 4]>) = match name.as_str() {
        "www.example.org" => (0, Some([192, 0, 2, 10])),
        "sinkholed.example.org" => (0, Some([0, 0, 0, 0])),
        "blocked.example.org" => (3, None),
        "dnssec-failed.example.org" => (2, None),
        _ => (3, None),
    };
    let mut out = query.get(..question_end)?.to_vec();
    out[2] = 0x81;
    out[3] = 0x80 | rcode;
    out[7] = address.is_some() as u8;
    if let Some(a) = address {
        out.extend([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]);
        out.extend(a);
    }
    Some(out)
}

async fn dns_udp() -> SocketAddr {
    let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let address = socket.local_addr().unwrap();
    tokio::spawn(async move {
        let mut buf = [0u8; 512];
        loop {
            let (n, from) = socket.recv_from(&mut buf).await.unwrap();
            if let Some(answer) = dns_answer(&buf[..n]) {
                socket.send_to(&answer, from).await.unwrap();
            }
        }
    });
    address
}

async fn dns_tls(config: Arc<rustls::ServerConfig>) -> SocketAddr {
    let acceptor = tokio_rustls::TlsAcceptor::from(config);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(tcp).await else {
                    return;
                };
                let mut len = [0u8; 2];
                if tls.read_exact(&mut len).await.is_err() {
                    return;
                }
                let mut query = vec![0u8; u16::from_be_bytes(len) as usize];
                if tls.read_exact(&mut query).await.is_err() {
                    return;
                }
                if let Some(answer) = dns_answer(&query) {
                    let mut framed = (answer.len() as u16).to_be_bytes().to_vec();
                    framed.extend(answer);
                    let _ = tls.write_all(&framed).await;
                }
            });
        }
    });
    address
}

// --- HTTP ----------------------------------------------------------------------------------

#[tokio::test]
async fn http_checks_the_status_and_the_page() {
    let web = web().await;
    let mut ok = check("Aspen", "http");
    ok.url = Some(format!("http://{web}/login"));
    ok.body_contains = Some("Sign in".into());
    let report = twice(&monitor(vec![ok.clone()], no_env())).await;
    assert_eq!(report["state"], "ok", "{report}");
    assert!(
        report["reason"]
            .as_str()
            .unwrap()
            .starts_with("Answered HTTP 200")
    );
    assert!(report["latencyMs"].as_f64().unwrap() > 0.0);
    assert_eq!(report["samples"].as_array().unwrap().len(), 2);

    let mut missing = ok.clone();
    missing.body_contains = Some("Welcome back".into());
    let report = twice(&monitor(vec![missing], no_env())).await;
    assert_eq!(report["state"], "problem");
    assert_eq!(report["headline"], "Aspen isn't loading properly.");

    let mut broken = ok;
    broken.url = Some(format!("http://{web}/broken"));
    broken.body_contains = None;
    let m = monitor(vec![broken], no_env());
    m.poll_all().await;
    let first = m.report()["groups"][0]["checks"][0].clone();
    assert_eq!(
        first["state"], "unknown",
        "one bad poll is not yet a problem"
    );
    m.poll_all().await;
    let report = m.report()["groups"][0]["checks"][0].clone();
    assert_eq!(report["state"], "problem");
    assert_eq!(
        report["headline"],
        "Aspen is down from inside the district."
    );
    assert!(
        report["reason"]
            .as_str()
            .unwrap()
            .starts_with("Answered HTTP 503")
    );
    assert_eq!(report["recent"][0]["state"], "problem");
}

#[tokio::test]
async fn https_reads_the_certificate_and_refuses_an_untrusted_one() {
    let soon = pki(9, "soon");
    let server = https(soon.config.clone()).await;
    let mut portal = check("Staff portal", "http");
    portal.url = Some(format!("https://127.0.0.1:{}/", server.port()));
    portal.ca_file = Some(soon.ca_pem.clone());
    let report = twice(&monitor(vec![portal.clone()], no_env())).await;
    assert_eq!(report["state"], "attention", "{report}");
    let days = report["certDaysLeft"].as_i64().unwrap();
    assert!((8..=10).contains(&days), "{days}");
    assert!(
        report["headline"]
            .as_str()
            .unwrap()
            .starts_with("Staff portal's certificate expires in")
    );

    let later = pki(200, "later");
    let server = https(later.config.clone()).await;
    portal.url = Some(format!("https://127.0.0.1:{}/", server.port()));
    portal.ca_file = Some(later.ca_pem.clone());
    portal.body_contains = Some("staff portal".into());
    let report = twice(&monitor(vec![portal.clone()], no_env())).await;
    assert_eq!(report["state"], "ok", "{report}");

    portal.ca_file = None;
    let report = twice(&monitor(vec![portal], no_env())).await;
    assert_eq!(report["state"], "problem");
    assert_eq!(
        report["reason"],
        "Its certificate isn't trusted (unknown issuer)."
    );
}

// --- TCP -----------------------------------------------------------------------------------

#[tokio::test]
async fn tcp_connects_or_says_why_not() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let open = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let _ = listener.accept().await;
        }
    });
    let mut core = check("Core switch", "tcp");
    core.address = Some(open.to_string());
    let report = twice(&monitor(vec![core.clone()], no_env())).await;
    assert_eq!(report["state"], "ok");
    assert!(
        report["reason"]
            .as_str()
            .unwrap()
            .starts_with("Connected to")
    );

    let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = closed.local_addr().unwrap();
    drop(closed);
    core.address = Some(address.to_string());
    let report = twice(&monitor(vec![core], no_env())).await;
    assert_eq!(report["state"], "problem");
    assert_eq!(report["reason"], "The connection was refused.");
}

// --- DNS -----------------------------------------------------------------------------------

fn dns(name: &str, server: SocketAddr, query: &str, expect: &str) -> CheckConfig {
    let mut c = check(name, "dns");
    c.server = Some(server.to_string());
    c.query = Some(query.into());
    c.expect = Some(expect.into());
    c
}

#[tokio::test]
async fn dns_proves_resolution_blocking_and_validation() {
    let server = dns_udp().await;
    let m = monitor(
        vec![
            dns("Outside name", server, "www.example.org", "answer"),
            dns("Blocklist", server, "blocked.example.org", "nxdomain"),
            dns("Sinkhole", server, "sinkholed.example.org", "blocked"),
            dns("DNSSEC", server, "dnssec-failed.example.org", "servfail"),
            dns("Leaky blocklist", server, "www.example.org", "nxdomain"),
            dns("Validation off", server, "www.example.org", "servfail"),
        ],
        no_env(),
    );
    m.poll_all().await;
    m.poll_all().await;
    let report = m.report();
    let checks = report["groups"][0]["checks"].as_array().unwrap();
    let state = |i: usize| checks[i]["state"].as_str().unwrap().to_string();
    assert_eq!(
        (0..6).map(state).collect::<Vec<_>>(),
        ["ok", "ok", "ok", "ok", "problem", "problem"],
        "{report}"
    );
    assert_eq!(checks[4]["headline"], "The DNS blocklist isn't blocking.");
    assert_eq!(checks[5]["headline"], "DNSSEC validation is off.");
    assert_eq!(
        checks[3]["reason"],
        "Validation is on: the broken name dnssec-failed.example.org fails as it should."
    );
}

#[tokio::test]
async fn dns_over_tls_with_an_internal_ca() {
    let pki = pki(300, "dot");
    let server = dns_tls(pki.config.clone()).await;
    let mut dot = dns("Resolver over TLS", server, "www.example.org", "answer");
    dot.transport = Some("tls".into());
    dot.tls_name = Some("localhost".into());
    dot.ca_file = Some(pki.ca_pem.clone());
    let report = twice(&monitor(vec![dot.clone()], no_env())).await;
    assert_eq!(report["state"], "ok", "{report}");
    dot.ca_file = None;
    let report = twice(&monitor(vec![dot], no_env())).await;
    assert_eq!(report["state"], "problem");
    assert!(
        report["reason"].as_str().unwrap().contains("certificate"),
        "{report}"
    );
}

#[tokio::test]
async fn a_silent_resolver_is_the_cause_for_its_dns_probes() {
    let silent = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let address = silent.local_addr().unwrap();
    let web = web().await;
    let mut resolver = check("Resolvers", "dnsdist");
    resolver.group = Some("Core".into());
    resolver.url = Some(format!("http://{web}/nothing-here"));
    let mut probe = dns("Outside name", address, "www.example.org", "answer");
    probe.depends_on = Some("Resolvers".into());
    probe.timeout = Some(Span::Text("300ms".into()));
    let m = monitor(vec![resolver, probe], no_env());
    m.poll_all().await;
    m.poll_all().await;
    let report = m.report();
    let causes = report["rootCauses"].as_array().unwrap();
    assert_eq!(causes.len(), 1, "{report}");
    assert_eq!(causes[0]["name"], "Resolvers");
    assert_eq!(causes[0]["affects"], serde_json::json!(["Outside name"]));
    assert_eq!(
        report["groups"][1]["checks"][0]["reason"],
        "Unreachable because Resolvers is down."
    );
    drop(silent);
}

// --- dnsdist -------------------------------------------------------------------------------

#[tokio::test]
async fn dnsdist_reads_its_metrics_with_the_api_key_from_the_environment() {
    let web = web().await;
    let mut resolvers = check("Resolvers", "dnsdist");
    resolvers.url = Some(format!("http://{web}/metrics"));
    resolvers.api_key_env = Some("SIGNAL_DNSDIST_KEY".into());
    resolvers.upstreams = Some(
        [
            ("quad9-a".to_string(), "Quad9".to_string()),
            ("quad9-b".to_string(), "Quad9".to_string()),
            ("cloudflare-a".to_string(), "Cloudflare".to_string()),
        ]
        .into(),
    );
    let report = twice(&monitor(
        vec![resolvers.clone()],
        env(&[("SIGNAL_DNSDIST_KEY", "test-key")]),
    ))
    .await;
    assert_eq!(report["state"], "ok", "{report}");
    let labels: Vec<&str> = report["details"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["label"].as_str().unwrap())
        .collect();
    assert!(labels.starts_with(&["Cloudflare", "Quad9"]), "{labels:?}");
    assert_eq!(report["sampleUnit"], "queries/s");

    let report = twice(&monitor(
        vec![resolvers.clone()],
        env(&[("SIGNAL_DNSDIST_KEY", "wrong")]),
    ))
    .await;
    assert_eq!(report["state"], "problem");
    assert_eq!(
        report["reason"],
        "dnsdist refused Signal's API key (HTTP 401)."
    );

    let report = twice(&monitor(vec![resolvers], no_env())).await;
    assert_eq!(report["state"], "unknown");
    assert!(
        report["reason"]
            .as_str()
            .unwrap()
            .contains("SIGNAL_DNSDIST_KEY")
    );
}

// --- UPS over SNMPv3 -----------------------------------------------------------------------

/// UPS-MIB scalars for a UPS that is on battery.
struct OnBattery;

fn ups_values() -> Vec<(Oid, Value)> {
    let o = |s: &str| Oid::parse(s).unwrap();
    vec![
        (o("1.3.6.1.2.1.33.1.2.1.0"), Value::Integer(2)),
        (o("1.3.6.1.2.1.33.1.2.2.0"), Value::Integer(240)),
        (o("1.3.6.1.2.1.33.1.2.3.0"), Value::Integer(38)),
        (o("1.3.6.1.2.1.33.1.2.4.0"), Value::Integer(81)),
        (o("1.3.6.1.2.1.33.1.4.1.0"), Value::Integer(5)),
        (o("1.3.6.1.2.1.33.1.4.4.1.5.1"), Value::Integer(34)),
    ]
}

impl MibHandler for OnBattery {
    fn get<'a>(
        &'a self,
        _ctx: &'a RequestContext,
        oid: &'a Oid,
    ) -> BoxFuture<'a, HandlerResult<GetResult>> {
        Box::pin(async move {
            Ok(ups_values()
                .into_iter()
                .find(|(o, _)| o == oid)
                .map_or(GetResult::NoSuchInstance, |(_, v)| GetResult::Value(v)))
        })
    }
    fn get_next<'a>(
        &'a self,
        _ctx: &'a RequestContext,
        _oid: &'a Oid,
    ) -> BoxFuture<'a, HandlerResult<GetNextResult>> {
        Box::pin(async move { Ok(GetNextResult::EndOfMibView) })
    }
}

#[tokio::test]
async fn ups_over_snmpv3_auth_priv_says_the_building_is_on_battery() {
    let engine =
        AuthoritativeEngine::install(b"signal-ups-test".to_vec(), |_| Ok::<_, Infallible>(()))
            .unwrap();
    let agent = Agent::builder()
        .authoritative_engine(engine)
        .allow_all_access()
        .usm_user("signal", |u| {
            u.auth_priv(
                AuthProtocol::Sha256,
                b"auth-passphrase-1",
                PrivProtocol::Aes128,
                b"priv-passphrase-1",
            )
        })
        .unwrap()
        .listener(ListenerSource::udp("127.0.0.1:0"))
        .handler(Oid::parse("1.3.6.1.2.1.33").unwrap(), Arc::new(OnBattery))
        .spawn()
        .await
        .unwrap();
    let address = agent.bound_addresses()[0].local_addr;
    let mut ups = check("Bristol UPS", "ups");
    ups.group = Some("Building".into());
    ups.host = Some(address.to_string());
    ups.place = Some("Bristol building".into());
    ups.user = Some("signal".into());
    ups.auth_protocol = Some("sha256".into());
    ups.auth_env = Some("SIGNAL_SNMP_AUTH".into());
    ups.priv_env = Some("SIGNAL_SNMP_PRIV".into());
    let secrets = env(&[
        ("SIGNAL_SNMP_AUTH", "auth-passphrase-1"),
        ("SIGNAL_SNMP_PRIV", "priv-passphrase-1"),
    ]);
    let report = twice(&monitor(vec![ups.clone()], secrets)).await;
    assert_eq!(report["state"], "problem", "{report}");
    assert_eq!(
        report["headline"],
        "The Bristol building is on battery power."
    );
    assert_eq!(
        report["reason"],
        "Utility power is out at the Bristol building: 38 min of battery left (81%), on battery for 4 min."
    );

    let wrong = env(&[
        ("SIGNAL_SNMP_AUTH", "not-the-passphrase"),
        ("SIGNAL_SNMP_PRIV", "priv-passphrase-1"),
    ]);
    let report = twice(&monitor(vec![ups.clone()], wrong)).await;
    assert_eq!(report["state"], "problem");
    assert_eq!(report["headline"], "Bristol UPS isn't answering.");

    let report = twice(&monitor(vec![ups], no_env())).await;
    assert_eq!(report["state"], "unknown");
    assert!(
        report["reason"]
            .as_str()
            .unwrap()
            .contains("SIGNAL_SNMP_AUTH")
    );
}

// --- The route -----------------------------------------------------------------------------

#[tokio::test]
async fn the_route_says_not_configured_or_reports_groups() {
    let upstreams: common::Upstreams = Arc::new(|_, _, _| None);
    let server = common::start(common::config(), Secrets::default(), upstreams.clone()).await;
    let (status, body) = server.get_json("/api/local").await;
    assert_eq!(status, 200);
    assert_eq!(body, serde_json::json!({ "configured": false }));

    let web = web().await;
    let mut config = common::config();
    let mut aspen = check("Aspen", "http");
    aspen.url = Some(format!("http://{web}/login"));
    config.checks = vec![aspen];
    let server = common::start(config, Secrets::default(), upstreams).await;
    server.app.local.poll_all().await;
    let (status, body) = server.get_json("/api/local").await;
    assert_eq!(status, 200);
    assert_eq!(body["configured"], true);
    assert_eq!(body["groups"][0]["name"], "Apps");
    assert_eq!(body["groups"][0]["checks"][0]["state"], "ok");
    assert_eq!(body["summary"]["ok"], 1);
}

// --- Reach and routes ([reach], [paths]) ---------------------------------------------------

use signal_server::local::config::{PathTarget, PathsConfig, ReachConfig};
use signal_server::local::path::Sample;
use signal_server::local::routes::{Routes, Target};

fn routes(reach: ReachConfig, paths: PathsConfig, store: Store) -> Routes {
    let monitor = Arc::new(Monitor::new(Vec::new(), store.clone(), no_env()));
    let http = signal_server::http::Upstream::with_rewrite(Arc::new(|u: &str| u.to_string()));
    Routes::new(reach, paths, vec![64500], http, store, monitor)
}

#[tokio::test]
async fn reach_sets_our_measurement_beside_the_status_page() {
    use tokio_rustls::rustls::pki_types::CertificateDer;
    use tokio_rustls::rustls::pki_types::pem::PemObject;
    let pki = pki(300, "reach");
    let server = https(pki.config.clone()).await;
    let roots: Vec<CertificateDer<'static>> = CertificateDer::pem_file_iter(&pki.ca_pem)
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let reach = ReachConfig {
        enabled: true,
        services: vec!["microsoft-365".into()],
        hosts: [("microsoft-365".to_string(), vec!["localhost".to_string()])].into(),
        ..ReachConfig::default()
    };
    let r = routes(reach, PathsConfig::default(), Store::in_memory())
        .with_test_tls(server.port(), roots);
    r.time_all().await;
    let statuses: HashMap<String, String> =
        [("microsoft-365".to_string(), "outage".to_string())].into();
    let checks = r.reach_checks(&statuses);
    assert_eq!(checks.len(), 1);
    assert_eq!(checks[0]["state"], "ok", "{}", checks[0]);
    assert_eq!(checks[0]["group"], "From here");
    assert_eq!(
        checks[0]["reason"],
        "Microsoft 365 says it's down, but it works from here."
    );
    let host = &checks[0]["hosts"][0];
    for step in ["dnsMs", "connectMs", "tlsMs", "firstByteMs"] {
        assert!(host[step].as_f64().is_some(), "{step}: {host}");
    }
    assert_eq!(host["status"], 200);
}

fn sample(at: i64, cities: &[&str], asns: &[u32], hops: usize, rtt: f64) -> Sample {
    Sample {
        at_ms: at,
        hop_count: hops,
        asns: asns.to_vec(),
        upstream: asns.iter().copied().find(|a| *a != 64500),
        cities: cities.iter().map(|c| c.to_string()).collect(),
        rtt_ms: Some(rtt),
        reached: true,
        names: [(64501, "OpenCape".to_string()), (2914, "NTT".to_string())].into(),
    }
}

fn resolver_paths() -> PathsConfig {
    PathsConfig {
        enabled: true,
        services: Vec::new(),
        resolvers: false,
        targets: vec![PathTarget {
            name: "Resolver B".into(),
            host: "203.0.113.53".into(),
            resolver: true,
        }],
        ..PathsConfig::default()
    }
}

#[tokio::test]
async fn a_persistent_detour_is_reported_once_and_its_end_too() {
    let store = Store::in_memory();
    let r = routes(ReachConfig::default(), resolver_paths(), store.clone());
    let target = Target {
        name: "Resolver B".into(),
        subject: "DNS to Resolver B".into(),
        host: "203.0.113.53".into(),
        resolver: true,
    };
    let now = signal_server::time::now_ms();
    let at = |i: i64| now - (20 - i) * 900_000;
    let usual = |i: i64| {
        sample(
            at(i),
            &["Boston", "New York"],
            &[64500, 64501, 64511],
            6,
            10.0,
        )
    };
    let detour = |i: i64| {
        sample(
            at(i),
            &["Boston", "Chicago", "New York"],
            &[64500, 64501, 2914, 64511],
            8,
            32.0,
        )
    };
    for i in 0..4 {
        r.consider(&target, &usual(i), &[]).await;
    }
    r.consider(&target, &detour(4), &[]).await;
    assert!(
        store.route_events("Resolver B", 5).unwrap().is_empty(),
        "one trace is not enough"
    );
    r.consider(&target, &detour(5), &[]).await;
    let (paths, causes) = r.paths_report();
    let upstream = &paths["targets"][0];
    assert_eq!(upstream["state"], "attention", "{upstream}");
    assert_eq!(
        upstream["active"]["text"],
        "DNS to Resolver B is taking the long way: through Chicago via NTT (+22 ms)."
    );
    assert_eq!(upstream["active"]["since"], signal_server::time::iso(at(4)));
    assert_eq!(causes.len(), 1);
    assert_eq!(causes[0]["headline"], upstream["active"]["text"]);
    assert_eq!(
        upstream["baseline"]["cities"],
        serde_json::json!(["Boston", "New York"])
    );
    r.consider(&target, &usual(6), &[]).await;
    r.consider(&target, &usual(7), &[]).await;
    let events = store.route_events("Resolver B", 5).unwrap();
    assert_eq!(events.len(), 2);
    assert!(events[0].recovered);
    assert_eq!(
        events[0].what,
        "is back to the usual route through New York"
    );
    let (paths, causes) = r.paths_report();
    assert_eq!(paths["targets"][0]["state"], "ok");
    assert!(causes.is_empty());
}

fn loopback() -> PathsConfig {
    PathsConfig {
        enabled: true,
        services: Vec::new(),
        resolvers: false,
        targets: vec![PathTarget {
            name: "Loopback".into(),
            host: "127.0.0.1".into(),
            resolver: false,
        }],
        ..PathsConfig::default()
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_real_trace_to_loopback_is_stored_and_learning() {
    let r = routes(ReachConfig::default(), loopback(), Store::in_memory());
    r.trace_all().await;
    let (paths, _) = r.paths_report();
    let t = &paths["targets"][0];
    assert_eq!(paths["supported"], true);
    assert_eq!(t["state"], "learning", "{t}");
    assert_eq!(t["hopCount"], 1);
    assert_eq!(t["reached"], true);
    assert_eq!(t["hops"][0]["address"], "127.0.0.1");
}

#[tokio::test]
async fn the_route_reports_paths_when_enabled() {
    let upstreams: common::Upstreams = Arc::new(|_, _, _| None);
    let mut config = common::config();
    config.paths = loopback();
    let server = common::start(config, Secrets::default(), upstreams).await;
    let (status, body) = server.get_json("/api/local").await;
    assert_eq!(status, 200);
    assert_eq!(body["configured"], true, "{body}");
    assert_eq!(body["paths"]["targets"][0]["name"], "Loopback");
    assert_eq!(body["paths"]["targets"][0]["state"], "unknown");
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_resolver_removed_from_dnsdist_is_retired_quietly() {
    let store = Store::in_memory();
    let mut paths = loopback();
    paths.targets.clear();
    let r = routes(ReachConfig::default(), paths, store.clone());
    let upstream = Target {
        name: "Resolver B".into(),
        subject: "DNS to Resolver B".into(),
        host: "127.0.0.1".into(),
        resolver: true,
    };
    r.trace_target(&upstream).await;
    // dnsdist no longer lists it: retired, noted once, never reported as down.
    r.retire(&[]);
    r.retire(&[]);
    let (paths, causes) = r.paths_report();
    assert!(paths["targets"].as_array().unwrap().is_empty(), "{paths}");
    assert!(causes.is_empty());
    assert_eq!(
        paths["retired"],
        serde_json::json!([{
            "name": "Resolver B",
            "at": paths["retired"][0]["at"],
            "text": "Resolver B was removed from the resolvers."
        }])
    );
    let events = store.route_events("Resolver B", 5).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].kind, "retired");
}
