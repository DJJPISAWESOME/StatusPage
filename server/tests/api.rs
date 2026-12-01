//! The main routes end to end: real router, real HTTP, mocked upstreams.

mod common;

use common::{Answer, config, json, start, xml};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use signal_server::config::Secrets;
use signal_server::http::security::sign;
use std::sync::Arc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

const SECRET: &str = "test-secret-with-at-least-32-characters";

fn statuspage(indicator: &str) -> Value {
    json!({
        "status": {"indicator": indicator},
        "components": [{"id": "a", "name": "API", "status": "operational"}],
        "incidents": [],
        "scheduled_maintenances": []
    })
}

/// Upstreams for a typical healthy day.
fn healthy(host: &str, path: &str, query: &str) -> Option<Answer> {
    let now = chrono::Utc::now();
    match (host, path) {
        (_, "/api/v2/summary.json") => json(statuspage("none")),
        ("api.open-meteo.com", "/v1/forecast") if query.contains("models=") => json(json!({
            "hourly": {
                "time": [1_800_000_000],
                "temperature_2m_ecmwf_aifs025_single": [61.0],
                "precipitation_ecmwf_aifs025_single": [0.1],
                "temperature_2m_ncep_aigfs025": [62.0]
            },
            "hourly_units": {"temperature_2m_ecmwf_aifs025_single": "°F"},
            "timezone": "America/New_York"
        })),
        ("api.open-meteo.com", "/v1/forecast") => json(json!({
            "current": {"temperature_2m": 64.0},
            "hourly": {"time": []},
            "daily": {"time": []},
            "timezone": "America/New_York"
        })),
        ("api.open-meteo.com", p) if p.ends_with("meta.json") => json(json!({
            "last_run_initialisation_time": 1_800_000_000,
            "last_run_availability_time": 1_800_000_500
        })),
        ("www.cisa.gov", _) => json(json!({"catalogVersion": "test", "vulnerabilities": [
            {"cveID": "CVE-2026-1111", "vendorProject": "Google", "product": "Chromium V8",
             "vulnerabilityName": "Chromium V8 Type Confusion", "dateAdded": &signal_server::time::iso(signal_server::time::now_ms())[..10],
             "dueDate": "2026-12-15", "knownRansomwareCampaignUse": "Unknown"},
            {"cveID": "CVE-2026-2222", "vendorProject": "Drupal", "product": "Core",
             "vulnerabilityName": "Drupal Core", "dateAdded": &signal_server::time::iso(signal_server::time::now_ms())[..10],
             "dueDate": "2026-12-15", "knownRansomwareCampaignUse": "Known"}
        ]})),
        ("api.weather.gov", _) => json(json!({"features": [
            {"id": "x", "properties": {"status": "Actual", "event": "Wind Advisory", "severity": "Moderate", "headline": "Wind", "description": "Gusty", "expires": "2026-12-01T00:00:00Z", "instruction": null}},
            {"id": "y", "properties": {"status": "Test"}}
        ]})),
        ("air-quality-api.open-meteo.com", _) => json(json!({"current": {"us_aqi": 30, "pm2_5": 4.1, "ozone": 50}})),
        ("www.ribroadcasters.com", _) => Some((
            200,
            "text/html",
            r#"<TABLE><TR><TD>UPDATED MONDAY, NOV 30 AT 6:09 PM</TD></TR><TR><TD CLASS="orgname" COLSPAN=2>SCHOOLS</TD></TR><TR><TD>Warren</TD><TD><FONT CLASS="orgname">Bristol Warren Regional Schools</FONT>: <FONT CLASS="status">Closed</FONT></TD></TR></TABLE>"#.into(),
        )),
        ("outagemap.rienergy.com", p) if p.ends_with("Tabular") => json(json!({"data": [
            {"nm": "Bristol", "mun": [{"nm": "Warren", "nc": 5}, {"nm": "Bristol", "nc": 7}]}
        ]})),
        ("outagemap.rienergy.com", p) if p.ends_with("Pins") => json(json!([
            {"mun": "WARREN", "cty": "BRISTOL", "a": "41.73", "o": "-71.28", "nc": 5}
        ])),
        ("www.apple.com", _) => json(json!({"services": [{"serviceName": "Mail", "events": []}]})),
        ("developer.apple.com", "/news/releases/rss/releases.rss") => xml(&format!(
            "<rss><channel><item><title>Apple releases iOS 26.2</title><link>https://example.test/ios</link><pubDate>{}</pubDate></item></channel></rss>",
            now.to_rfc2822()
        )),
        ("stat.ripe.net", "/data/as-overview/data.json") => {
            let asn: u32 = query.trim_start_matches("resource=AS").parse().unwrap_or(0);
            json(json!({"status": "ok", "data": {"holder": format!("Network {asn}"), "announced": asn != 402280}}))
        }
        ("stat.ripe.net", "/data/asn-neighbours/data.json") => json(json!({"status": "ok", "data": {
            "neighbours": [{"asn": 174, "type": "left"}, {"asn": 64999, "type": "right"}],
            "query_endtime": now.format("%Y-%m-%dT%H:%M:%S").to_string()
        }})),
        ("stat.ripe.net", "/data/network-info/data.json") => {
            json(json!({"status": "ok", "data": {"asns": ["64500"], "prefix": "203.0.113.0/24"}}))
        }
        ("stat.ripe.net", "/data/rir-stats-country/data.json") => {
            json(json!({"status": "ok", "data": {"located_resources": [{"location": "US"}]}}))
        }
        ("stat.ripe.net", "/data/looking-glass/data.json") => json(json!({"status": "ok", "data": {"rrcs": [
            {"peers": [{"as_path": "3356 174 64500", "prefix": "203.0.113.0/24"}, {"as_path": "1299 174 64500", "prefix": "203.0.113.0/24"}]}
        ]}})),
        ("stat.ripe.net", "/data/whois/data.json") => json(json!({"status": "ok", "data": {"records": [[
            {"key": "ASNumber", "value": "402280"}, {"key": "ASName", "value": "BWRSD"}, {"key": "source", "value": "ARIN"}
        ]]}})),
        ("stat.ripe.net", "/data/rpki-roas/data.json") => json(json!({"status": "ok", "data": {"roas": []}})),
        ("stat.ripe.net", "/data/announced-prefixes/data.json") => json(json!({"status": "ok", "data": {"prefixes": []}})),
        _ => None,
    }
}

async fn server() -> common::Server {
    start(config(), Secrets::default(), Arc::new(healthy)).await
}

#[tokio::test]
async fn static_files_carry_the_security_headers() {
    let s = server().await;
    let page = s.get("/").await;
    assert_eq!(page.status(), 200);
    let csp = page.headers()["content-security-policy"].to_str().unwrap();
    assert!(csp.contains("default-src 'self'"));
    assert_eq!(page.headers()["x-frame-options"], "DENY");
    assert!(page.text().await.unwrap().contains("<html"));

    let module = s
        .client
        .head(s.url("/assets/index-test.js"))
        .send()
        .await
        .unwrap();
    assert_eq!(module.status(), 200);
    assert!(
        module.headers()["content-type"]
            .to_str()
            .unwrap()
            .contains("javascript")
    );
    // The earlier UI's hot-swap route is gone: old pages get a 404 and reload.
    assert_eq!(s.get("/v/abc123/app.js").await.status(), 404);
    assert_eq!(s.get("/_headers").await.status(), 404);
    assert_eq!(s.get("/_routes.json").await.status(), 404);
    assert_eq!(s.get("/no-such-file.js").await.status(), 404);

    // The version the web build wrote, as Cloudflare serves it.
    let (status, version) = s.get_json("/version.json").await;
    assert_eq!(status, 200);
    assert_eq!(version["version"], "0123456789abcdef");
}

#[tokio::test]
async fn api_requests_are_same_origin_get_requests() {
    let s = server().await;
    let response = s.get("/api/ping").await;
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    let body: Value = response.json().await.unwrap();
    assert!(body["time"].as_i64().unwrap() > 1_700_000_000_000);

    let post = s.client.post(s.url("/api/ping")).send().await.unwrap();
    assert_eq!(post.status(), 405);
    let cross = s
        .client
        .get(s.url("/api/location"))
        .header("Origin", "https://evil.test")
        .send()
        .await
        .unwrap();
    assert_eq!(cross.status(), 403);
    let same = s
        .client
        .get(s.url("/api/location"))
        .header("Origin", s.origin())
        .send()
        .await
        .unwrap();
    assert_eq!(same.status(), 200);
    let site = s
        .client
        .get(s.url("/api/ping"))
        .header("Sec-Fetch-Site", "cross-site")
        .send()
        .await
        .unwrap();
    assert_eq!(site.status(), 403);
    let (status, body) = s.get_json("/api/proxy?url=https://evil.test").await;
    assert_eq!((status, body), (404, json!({"error": "Not found"})));
}

#[tokio::test]
async fn location_is_the_configured_home() {
    let s = server().await;
    let (_, body) = s.get_json("/api/location").await;
    assert_eq!(body["label"], "Providence, RI");
    assert_eq!(body["latitude"], 41.82);
    assert_eq!(body["timezone"], "America/New_York");
}

#[tokio::test]
async fn the_rate_limit_answers_429_with_retry_after() {
    let mut cfg = config();
    cfg.server.rate_limit_per_minute = 2;
    let s = start(cfg, Secrets::default(), Arc::new(healthy)).await;
    assert_eq!(s.get("/api/ping").await.status(), 200);
    assert_eq!(s.get("/api/ping").await.status(), 200);
    let limited = s.get("/api/ping").await;
    assert_eq!(limited.status(), 429);
    assert_eq!(limited.headers()["retry-after"], "60");
}

#[tokio::test]
async fn status_snapshot_and_history_after_a_collection() {
    let s = server().await;
    s.app.hub.refresh(None, true).await.unwrap();
    let (status, snapshot) = s.get_json("/api/status").await;
    assert_eq!(status, 200);
    assert_eq!(snapshot["type"], "snapshot");
    assert!(snapshot["updatedAt"].is_string());
    let services = snapshot["services"].as_array().unwrap();
    assert_eq!(services.len(), 34);
    let find = |id: &str| services.iter().find(|x| x["id"] == id).unwrap().clone();
    let cloudflare = find("cloudflare");
    assert_eq!(cloudflare["status"], "operational");
    assert_eq!(cloudflare["sourceType"], "statuspage");
    assert_eq!(cloudflare["componentSupport"], true);
    assert_eq!(cloudflare["mode"], "scheduled");
    assert_eq!(cloudflare["components"][0]["name"], "API");
    assert!(cloudflare.get("url").is_none());
    assert_eq!(find("apple-services")["status"], "operational");
    // An upstream answering 404 is unknown with a plain explanation, never operational.
    let aws = find("aws");
    assert_eq!(aws["status"], "unknown");
    assert_eq!(aws["httpStatus"], 404);
    assert!(aws["error"].as_str().unwrap().contains("no longer serves"));

    let (status, history) = s.get_json("/api/history?days=1").await;
    assert_eq!(status, 200);
    assert_eq!(history["retentionDays"], 30);
    assert!(!history["rows"].as_array().unwrap().is_empty());
    assert!(
        history["totals"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["status"] == "operational")
    );
    let (status, filtered) = s
        .get_json("/api/history?service=cloudflare&days=7&status=operational")
        .await;
    assert_eq!(status, 200);
    assert!(
        filtered["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["service_id"] == "cloudflare")
    );
    for bad in [
        "days=2",
        "service=nope",
        "status=fine",
        "before=-1",
        "before=x",
    ] {
        assert_eq!(
            s.get_json(&format!("/api/history?{bad}")).await.0,
            400,
            "{bad}"
        );
    }
}

#[tokio::test]
async fn live_connections_get_snapshots_and_pongs() {
    let s = server().await;
    let mut request = format!("ws://{}/api/live", s.address)
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("Origin", s.origin().parse().unwrap());
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let first = socket.next().await.unwrap().unwrap();
    let snapshot: Value = serde_json::from_str(first.to_text().unwrap()).unwrap();
    assert_eq!(snapshot["type"], "snapshot");
    assert_eq!(snapshot["services"].as_array().unwrap().len(), 34);

    socket.send(Message::Text("ping".into())).await.unwrap();
    // A collection may publish a snapshot first; skip to the pong.
    loop {
        let message = socket.next().await.unwrap().unwrap();
        if message.to_text().unwrap() == "pong" {
            break;
        }
    }
    s.app.hub.refresh(None, true).await.unwrap();
    let mut updated = false;
    for _ in 0..3 {
        let message = socket.next().await.unwrap().unwrap();
        let value: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
        if value["updatedAt"].is_string() {
            updated = true;
            break;
        }
    }
    assert!(updated, "a refresh is pushed to live connections");

    let mut cross = format!("ws://{}/api/live", s.address)
        .into_client_request()
        .unwrap();
    cross
        .headers_mut()
        .insert("Origin", "https://evil.test".parse().unwrap());
    assert!(tokio_tungstenite::connect_async(cross).await.is_err());
    let plain = s
        .client
        .get(s.url("/api/live"))
        .header("Origin", s.origin())
        .send()
        .await
        .unwrap();
    assert_eq!(plain.status(), 426);
}

#[tokio::test]
async fn webhooks_are_authenticated_and_deduplicated() {
    let secrets = Secrets {
        webhook_secrets: [("cloudflare".to_string(), SECRET.to_string())].into(),
        statuspage_tokens: [("openai".to_string(), "x".repeat(40))].into(),
        ..Secrets::default()
    };
    let s = start(config(), secrets, Arc::new(healthy)).await;
    let path = "/api/webhooks/signed/cloudflare";
    let stamp = (chrono::Utc::now().timestamp()).to_string();
    let send = |body: &'static str, id: &'static str| {
        let signature = sign(SECRET, &stamp, id, path, "{}");
        s.client
            .post(s.url(path))
            .header("X-Signal-Timestamp", &stamp)
            .header("X-Signal-Id", id)
            .header("X-Signal-Signature", signature)
            .body(body)
            .send()
    };
    let accepted = send("{}", "event-12345").await.unwrap();
    assert_eq!(accepted.status(), 202);
    assert_eq!(
        accepted.json::<Value>().await.unwrap(),
        json!({"accepted": true, "duplicate": false})
    );
    let replay = send("{}", "event-12345").await.unwrap();
    assert_eq!(replay.json::<Value>().await.unwrap()["duplicate"], true);
    assert_eq!(
        send(r#"{"forged":true}"#, "event-99999")
            .await
            .unwrap()
            .status(),
        401
    );

    let unsigned = s.client.post(s.url(path)).body("{}").send().await.unwrap();
    assert_eq!(unsigned.status(), 401);
    assert_eq!(
        s.client
            .post(s.url("/api/webhooks/signed/nope"))
            .send()
            .await
            .unwrap()
            .status(),
        404
    );
    assert_eq!(s.get(path).await.status(), 405);
    // A service without a secret is not configured.
    assert_eq!(
        s.client
            .post(s.url("/api/webhooks/signed/openai"))
            .send()
            .await
            .unwrap()
            .status(),
        503
    );
    let big = s
        .client
        .post(s.url(path))
        .body(vec![b'x'; 70_000])
        .send()
        .await
        .unwrap();
    assert_eq!(big.status(), 413);

    let token = s
        .client
        .post(s.url(&format!(
            "/api/webhooks/statuspage/openai?token={}",
            "x".repeat(40)
        )))
        .send()
        .await
        .unwrap();
    assert_eq!(token.status(), 202);
    let wrong = s
        .client
        .post(s.url("/api/webhooks/statuspage/openai?token=nope"))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong.status(), 401);
}

#[tokio::test]
async fn weather_and_places() {
    let s = server().await;
    let (status, w) = s.get_json("/api/weather?lat=41.824&lon=-71.4128").await;
    assert_eq!(status, 200);
    assert_eq!(
        (w["latitude"].as_f64(), w["longitude"].as_f64()),
        (Some(41.82), Some(-71.41))
    );
    assert_eq!(w["models"][0]["available"], true);
    assert_eq!(w["models"][1]["available"], true);
    assert_eq!(w["models"][0]["hourly"]["precipitation"][0], 0.1);
    assert_eq!(w["models"][0]["units"]["temperature_2m"], "°F");
    assert_eq!(
        w["models"][0]["metadata"]["last_run_availability_time"],
        1_800_000_500
    );
    assert_eq!(w["conditions"]["current"]["temperature_2m"], 64.0);
    assert_eq!(w["alerts"]["available"], true);
    assert_eq!(w["alerts"]["items"].as_array().unwrap().len(), 1);
    assert_eq!(w["alerts"]["items"][0]["instruction"], "");
    assert_eq!(w["air"]["aqi"], 30);
    assert!(w["fetchedAt"].is_string() && w["servedAt"].is_string());
    assert_eq!(s.get_json("/api/weather?lat=91&lon=0").await.0, 400);
    assert_eq!(
        s.get_json("/api/weather").await.1,
        json!({"error": "Latitude and longitude are required"})
    );

    let (status, kev) = s.get_json("/api/kev").await;
    assert_eq!(status, 200);
    assert_eq!(kev["available"], true);
    assert_eq!(kev["items"].as_array().unwrap().len(), 2);
    let ours: Vec<&Value> = kev["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["ours"] == true)
        .collect();
    assert_eq!(ours.len(), 1);
    assert_eq!(ours[0]["cveID"], "CVE-2026-1111");

    let (status, cloud) = s.get_json("/api/cloud-health").await;
    assert_eq!(status, 200);
    assert_eq!(cloud["configured"], false);
    assert_eq!(cloud["providers"].as_array().unwrap().len(), 8);

    for gone in ["/api/marine?lat=41.4&lon=-71.3", "/api/tides"] {
        assert_eq!(s.get_json(gone).await.0, 404, "{gone}");
    }

    assert_eq!(s.get_json("/api/places?q=x").await.0, 400);
}

#[tokio::test]
async fn news_reports_every_source_and_survives_failures() {
    let s = server().await;
    let (status, news) = s.get_json("/api/news").await;
    assert_eq!(status, 200);
    let sources = news["sources"].as_array().unwrap();
    assert_eq!(sources.len(), signal_server::news::FEEDS.len());
    assert_eq!(sources.iter().filter(|x| x["ok"] == true).count(), 1);
    assert_eq!(
        sources.iter().find(|x| x["ok"] == false).unwrap()["error"],
        "HTTP 404"
    );
    assert_eq!(news["lead"]["title"], "Apple releases iOS 26.2");
    assert_eq!(news["lead"]["category"], "updates");
    assert!(news["sections"]["vendor"].is_array());
    assert_eq!(news["lead"]["official"], true);
    assert!(news["patchTuesday"].is_string());
}

#[tokio::test]
async fn closings_and_power() {
    let s = server().await;
    let (status, closings) = s.get_json("/api/closings").await;
    assert_eq!(status, 200);
    assert_eq!(closings["available"], true);
    assert_eq!(
        closings["home"][0]["name"],
        "Bristol Warren Regional Schools"
    );
    assert_eq!(closings["schoolCount"], 1);

    let (status, power) = s
        .get_json("/api/power?lat=41.73&lon=-71.28&region=RI")
        .await;
    assert_eq!(status, 200);
    assert_eq!(power["active"], true);
    assert_eq!(power["count"], 12);
    assert_eq!(power["provider"], "Rhode Island Energy");
    assert_eq!(power["towns"][1], json!({"name": "Bristol", "count": 7}));
    assert_eq!(power["locationsAvailable"], true);
    assert_eq!(
        s.get_json("/api/power?lat=41.73&lon=-71.28&region=MA")
            .await
            .0,
        400
    );
    let (_, nowhere) = s.get_json("/api/power?lat=35&lon=-80").await;
    assert_eq!(nowhere["available"], false);
    assert!(nowhere["region"].is_null());
}

#[tokio::test]
async fn network_routes() {
    let s = server().await;
    let (status, report) = s.get_json("/api/network-watch").await;
    assert_eq!(status, 200);
    assert_eq!(report["radarConfigured"], false);
    let asns: Vec<u64> = report["networks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["asn"].as_u64().unwrap())
        .collect();
    assert_eq!(asns, [25710, 32145, 402280]);
    assert_eq!(report["networks"][0]["upstream"], json!([174]));
    assert_eq!(report["networks"][2]["launch"]["phase"], "pending");
    assert_eq!(report["feeds"].as_array().unwrap().len(), 12);
    assert_eq!(report["feeds"][0]["reason"], "Radar feed not configured");
    assert_eq!(report["northAmerica"]["available"], false);
    assert_eq!(report["names"]["25710"], "Network 25710");

    let (status, route) = s.get_json("/api/network-route").await;
    assert_eq!(status, 200);
    assert_eq!(route["available"], true);
    assert_eq!(route["asn"], 64500);
    assert_eq!(route["block"], "203.0.113.0");
    assert_eq!(route["upstreams"], json!([{"asn": 174, "peers": 2}]));

    let (status, network) = s.get_json("/api/network").await;
    assert_eq!(status, 200);
    assert_eq!(network["ipVersion"], "IPv4");
    assert_eq!(network["asn"], 64500);
    assert_eq!(network["country"], "US");
    assert_eq!(network["protocol"], "HTTP/1.1");
    assert!(network["colo"].is_null());

    let (status, security) = s.get_json("/api/routing-security?asn=402280").await;
    assert_eq!(status, 200);
    assert_eq!(security["registration"]["name"], "BWRSD");
    assert_eq!(security["available"], true);
    assert_eq!(s.get_json("/api/routing-security?asn=64500").await.0, 400);

    assert_eq!(
        s.get_json("/api/network-watch-page?kind=leaks&asn=0&page=1&at=0")
            .await
            .0,
        400
    );
    let (status, names) = s.get_json("/api/asn-names?asns=25710,174").await;
    assert_eq!(status, 200);
    assert_eq!(names["names"]["25710"], "Network 25710");
    assert_eq!(s.get_json("/api/asn-names?asns=1;2").await.0, 400);
}

#[tokio::test]
async fn radio_rejects_unknown_stations() {
    let s = server().await;
    let (status, body) = s.get_json("/api/radio?station=arbitrary-url").await;
    assert_eq!((status, body), (404, json!({"error": "Unknown station"})));
    // The mock has no stream, so metadata is simply unavailable.
    let (status, body) = s.get_json("/api/radio?station=river").await;
    assert_eq!(status, 200);
    assert_eq!(
        body,
        json!({"station": "river", "title": null, "available": false})
    );
}

#[tokio::test]
async fn the_snapshot_survives_a_restart() {
    use signal_server::history::Store;
    use signal_server::hub::Hub;
    let store = Store::in_memory();
    // Nothing listens on the discard port: every check fails at once, offline.
    let http = signal_server::http::Upstream::with_rewrite(Arc::new(|_: &str| {
        "http://127.0.0.1:9/".to_string()
    }));
    let cfg = Arc::new(config());
    let secrets = Arc::new(Secrets::default());
    let first = Hub::new(store.clone(), http.clone(), cfg.clone(), secrets.clone());
    first
        .refresh(Some(vec!["openai".into()]), true)
        .await
        .unwrap();
    let before = first.snapshot();
    assert_eq!(before["services"][17]["id"], "openai");
    assert!(before["services"][17]["error"].is_string());
    let restarted = Hub::new(store, http, cfg, secrets);
    let after = restarted.snapshot();
    assert_eq!(before["updatedAt"], after["updatedAt"]);
    assert_eq!(before["services"], after["services"]);
}
