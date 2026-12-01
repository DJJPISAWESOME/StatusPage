//! The `/api/*` routes, with the same contract as the Worker: same paths, parameters,
//! status codes and JSON shapes.

use crate::app::AppState;
use crate::error::{ApiError, Error};
use crate::history::HistoryQuery;
use crate::http::coordinates;
use crate::http::security::{SignedHeaders, equal_secret, verify_hmac};
use crate::hub::live;
use crate::jobs;
use crate::network::bgp::{Visitor, address_block};
use crate::power::Region;
use crate::providers::catalog::service;
use crate::time::now_ms;
use crate::visitor;
use axum::body::{Body, to_bytes};
use axum::extract::ws::{WebSocketUpgrade, rejection::WebSocketUpgradeRejection};
use axum::extract::{ConnectInfo, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Version, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

type Params = Query<HashMap<String, String>>;
type ApiResult = Result<Response, ApiError>;

/// A JSON response that no cache may keep (answers depend on the visitor).
pub fn json_response<T: Serialize + ?Sized>(status: StatusCode, value: &T) -> Response {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    let mut response = (status, body).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn ok<T: Serialize + ?Sized>(value: &T) -> ApiResult {
    Ok(json_response(StatusCode::OK, value))
}

/// Job routes report upstream failures as the Jobs object did.
fn job_error(error: Error) -> ApiError {
    error.into_api("Upstream unavailable")
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// The visitor's address: the connection's peer, or the reverse proxy's `X-Forwarded-For`
/// (its last entry, the one the proxy added) when proxy headers are trusted.
pub fn client_ip(app: &AppState, request: &Request) -> IpAddr {
    let peer = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    if !app.config.server.trust_proxy_headers {
        return peer;
    }
    header_str(request.headers(), "x-forwarded-for")
        .and_then(|v| v.rsplit(',').next())
        .and_then(|v| v.trim().parse().ok())
        .or_else(|| header_str(request.headers(), "x-real-ip").and_then(|v| v.trim().parse().ok()))
        .unwrap_or(peer)
}

/// This site's origin as browsers see it, for same-origin checks.
pub fn origin(app: &AppState, headers: &HeaderMap) -> String {
    let configured = app.config.server.public_origin.trim_end_matches('/');
    if !configured.is_empty() {
        return configured.to_string();
    }
    let trusted = app.config.server.trust_proxy_headers;
    let forwarded = |name| trusted.then(|| header_str(headers, name)).flatten();
    let scheme = forwarded("x-forwarded-proto")
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .unwrap_or("http");
    let host = forwarded("x-forwarded-host")
        .or_else(|| header_str(headers, "host"))
        .unwrap_or("localhost");
    format!("{scheme}://{host}")
}

/// Checks every API request before routing, in the Worker's order: method, same origin,
/// then the per-address rate limit.
pub async fn guard(State(app): State<AppState>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let hook = path.starts_with("/api/webhooks/");
    let headers = request.headers();
    if !hook && request.method() != Method::GET {
        return ApiError::new(405, "Method not allowed").into_response();
    }
    if !hook {
        if let Some(sent) = header_str(headers, "origin")
            && sent != origin(&app, headers)
        {
            return ApiError::new(403, "Cross-origin requests are not allowed").into_response();
        }
        if header_str(headers, "sec-fetch-site") == Some("cross-site") {
            return ApiError::new(403, "Cross-site requests are not allowed").into_response();
        }
    }
    let key = format!(
        "{}:{}",
        if hook { "hook" } else { "api" },
        client_ip(&app, &request)
    );
    if !app.limiter.allow(&key) {
        let mut response =
            ApiError::new(429, "Too many requests. Try again shortly.").into_response();
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
        return response;
    }
    next.run(request).await
}

fn param<'a>(params: &'a Params, name: &str) -> Option<&'a str> {
    params.get(name).map(String::as_str)
}

fn point(params: &Params) -> Result<crate::http::Point, ApiError> {
    coordinates(param(params, "lat"), param(params, "lon")).map_err(ApiError::from)
}

/// `Number(value)` for a query parameter: a whole number, with empty meaning zero.
fn whole(value: &str) -> Option<i64> {
    let t = value.trim();
    let n: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
    (n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0).then_some(n as i64)
}

pub async fn location(State(app): State<AppState>) -> ApiResult {
    let l = &app.config.location;
    ok(&json!({
        "latitude": l.latitude,
        "longitude": l.longitude,
        "label": l.label,
        "regionCode": l.region_code,
        "source": "configured",
        "timezone": l.timezone,
    }))
}

pub async fn status(State(app): State<AppState>) -> ApiResult {
    app.hub.ensure_collected();
    ok(&app.hub.snapshot())
}

pub async fn live(
    State(app): State<AppState>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
    request: Request,
) -> ApiResult {
    if header_str(request.headers(), "origin") != Some(origin(&app, request.headers()).as_str()) {
        return Err(ApiError::new(403, "Same-origin WebSocket required"));
    }
    let Ok(upgrade) = upgrade else {
        return Err(ApiError::new(426, "WebSocket required"));
    };
    let slot = match app.hub.live.reserve(client_ip(&app, &request)) {
        Ok(slot) => slot,
        Err(live::Refusal::Full) => return Err(ApiError::new(503, "Connection capacity reached")),
        Err(live::Refusal::TooManyFromAddress) => {
            return Err(ApiError::new(
                429,
                "Too many live connections from this address",
            ));
        }
    };
    let hub = app.hub.clone();
    Ok(upgrade.on_upgrade(move |socket| live::serve(socket, hub, slot)))
}

pub async fn history(State(app): State<AppState>, params: Params) -> ApiResult {
    let invalid = || ApiError::new(400, "Invalid history filter");
    let service_id = param(&params, "service").unwrap_or_default();
    let days = match param(&params, "days").filter(|d| !d.is_empty()) {
        Some(d) => whole(d).ok_or_else(invalid)?,
        None => 7,
    };
    let state = param(&params, "status").unwrap_or_default();
    let before = match param(&params, "before").filter(|b| !b.is_empty()) {
        Some(b) => whole(b).ok_or_else(invalid)?,
        None => 0,
    };
    if (!service_id.is_empty() && service(service_id).is_none())
        || ![1, 7, 30].contains(&days)
        || ![
            "",
            "operational",
            "degraded",
            "outage",
            "maintenance",
            "unknown",
        ]
        .contains(&state)
        || before < 0
    {
        return Err(invalid());
    }
    let query = HistoryQuery {
        service: service_id.into(),
        days,
        status: state.into(),
        before,
    };
    ok(&app.hub.history(query).await?)
}

pub async fn weather(State(app): State<AppState>, params: Params) -> ApiResult {
    let p = point(&params)?;
    ok(&*jobs::run(&app.ctx, jobs::Weather(p))
        .await
        .map_err(job_error)?)
}

pub async fn routing_security(State(app): State<AppState>, params: Params) -> ApiResult {
    // Only for the networks Signal watches, so the route cannot be used to query anything.
    let asn = whole(param(&params, "asn").unwrap_or_default()).unwrap_or(0);
    if !app
        .config
        .network
        .watch
        .iter()
        .any(|n| i64::from(n.asn) == asn)
    {
        return Err(ApiError::new(400, "Unknown network"));
    }
    ok(&*jobs::run(&app.ctx, jobs::RoutingSecurity(asn as u32))
        .await
        .map_err(job_error)?)
}

pub async fn closings(State(app): State<AppState>) -> ApiResult {
    ok(&*jobs::run(&app.ctx, jobs::Closings)
        .await
        .map_err(job_error)?)
}

pub async fn kev(State(app): State<AppState>) -> ApiResult {
    ok(&*jobs::run(&app.ctx, jobs::Kev).await.map_err(job_error)?)
}

/// Local monitoring (`[[checks]]`): `{"configured": false}` when nothing is configured.
pub async fn local(State(app): State<AppState>) -> ApiResult {
    let monitor = app.local.clone();
    let routes = app.routes.clone();
    // Each service's status-page state, to set reachability against it.
    let statuses: HashMap<String, String> = app.hub.snapshot()["services"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|s| {
                    Some((
                        s["id"].as_str()?.to_string(),
                        s["status"].as_str()?.to_string(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    let report = tokio::task::spawn_blocking(move || {
        let mut extra = crate::local::Extra::default();
        if let Some(routes) = routes {
            extra.checks = routes.reach_checks(&statuses);
            let (paths, causes) = routes.paths_report();
            extra.paths = Some(paths);
            extra.causes = causes;
        }
        monitor.report_with(extra)
    })
    .await
    .map_err(|_| ApiError::new(503, "Service temporarily unavailable"))?;
    ok(&report)
}

pub async fn cloud_health(State(app): State<AppState>) -> ApiResult {
    ok(&*jobs::run(&app.ctx, jobs::CloudHealth)
        .await
        .map_err(job_error)?)
}

pub async fn power(State(app): State<AppState>, params: Params) -> ApiResult {
    let region = match param(&params, "region").filter(|r| !r.is_empty()) {
        Some(r) => {
            Some(Region::parse(r).ok_or_else(|| ApiError::new(400, "Invalid power region"))?)
        }
        None => None,
    };
    let p = point(&params)?;
    ok(&*jobs::run(&app.ctx, jobs::Power { point: p, region })
        .await
        .map_err(job_error)?)
}

pub async fn places(State(app): State<AppState>, params: Params) -> ApiResult {
    let results = crate::weather::geocode(&app.ctx.http, param(&params, "q")).await?;
    ok(&json!({ "results": results }))
}

pub async fn radio(State(app): State<AppState>, params: Params) -> ApiResult {
    let ctx = &app.ctx;
    ok(&crate::radio::radio_metadata(
        &ctx.http,
        &ctx.cache,
        &app.config.radio,
        param(&params, "station"),
    )
    .await?)
}

pub async fn ping() -> ApiResult {
    ok(&json!({ "time": now_ms() }))
}

pub async fn news(State(app): State<AppState>) -> ApiResult {
    ok(&*jobs::run(&app.ctx, jobs::News).await.map_err(job_error)?)
}

pub async fn asn_names(State(app): State<AppState>, params: Params) -> ApiResult {
    let ctx = &app.ctx;
    ok(&crate::network::ripe::network_names(&ctx.http, &ctx.cache, param(&params, "asns")).await?)
}

pub async fn network_watch_page(State(app): State<AppState>, params: Params) -> ApiResult {
    let watched: Vec<u32> = app.config.network.watch.iter().map(|n| n.asn).collect();
    let request = crate::network::page_request(
        param(&params, "kind"),
        param(&params, "asn"),
        param(&params, "page"),
        param(&params, "at"),
        &watched,
        now_ms(),
    )
    .map_err(job_error)?;
    ok(&*jobs::run(&app.ctx, jobs::NetworkWatchPage(request))
        .await
        .map_err(job_error)?)
}

pub async fn network_watch(State(app): State<AppState>) -> ApiResult {
    ok(&*jobs::run(&app.ctx, jobs::NetworkWatch)
        .await
        .map_err(job_error)?)
}

pub async fn network_route(State(app): State<AppState>, request: Request) -> ApiResult {
    // Only the visitor's /24 or /48 block leaves the server; never the full address.
    let ip = client_ip(&app, &request);
    let ctx = &app.ctx;
    let info = visitor::lookup(&ctx.http, &ctx.cache, &app.config, ip).await;
    let visitor = Visitor {
        asn: info.asn,
        organization: info.organization,
        block: info.block.or_else(|| address_block(&ip.to_string())),
    };
    ok(&*jobs::run(ctx, jobs::NetworkRoute(visitor))
        .await
        .map_err(job_error)?)
}

pub async fn network(State(app): State<AppState>, request: Request) -> ApiResult {
    let ip = client_ip(&app, &request);
    let headers = request.headers();
    let trusted = app.config.server.trust_proxy_headers;
    // Behind a reverse proxy, the protocol and TLS version of the browser's connection are
    // known only if the proxy passes them on.
    let protocol = trusted
        .then(|| header_str(headers, "x-forwarded-http-version"))
        .flatten()
        .map(str::to_string)
        .unwrap_or_else(|| {
            match request.version() {
                Version::HTTP_09 => "HTTP/0.9",
                Version::HTTP_10 => "HTTP/1.0",
                Version::HTTP_2 => "HTTP/2",
                Version::HTTP_3 => "HTTP/3",
                _ => "HTTP/1.1",
            }
            .to_string()
        });
    let tls = trusted
        .then(|| header_str(headers, "x-forwarded-tls-version"))
        .flatten()
        .map(str::to_string);
    let ctx = &app.ctx;
    let info = visitor::lookup(&ctx.http, &ctx.cache, &app.config, ip).await;
    let edge = &app.config.network.edge_label;
    ok(&json!({
        "ipVersion": if ip.to_canonical().is_ipv6() { "IPv6" } else { "IPv4" },
        "colo": if edge.is_empty() { None } else { Some(edge) },
        "country": info.country,
        "region": null,
        "protocol": protocol,
        "tls": tls,
        "asOrganization": info.organization,
        "asn": info.asn,
    }))
}

/// `POST /api/webhooks/signed/<service>` (HMAC) and `/api/webhooks/statuspage/<service>`
/// (callback token). Either only asks for a prompt re-check; a payload can never set a
/// status or a URL to fetch.
pub async fn webhook(State(app): State<AppState>, request: Request) -> ApiResult {
    if request.method() != Method::POST {
        return Err(ApiError::new(405, "POST required"));
    }
    let path = request.uri().path().to_string();
    let rest = path.strip_prefix("/api/webhooks/").unwrap_or_default();
    let (kind, service_id) = rest
        .split_once('/')
        .filter(|(kind, id)| {
            matches!(*kind, "signed" | "statuspage")
                && !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && service(id).is_some()
        })
        .map(|(k, id)| (k.to_string(), id.to_string()))
        .ok_or_else(|| ApiError::new(404, "Unknown integration"))?;
    let query = request.uri().query().unwrap_or_default().to_string();
    let headers = request.headers().clone();
    let declared = header_str(&headers, "content-length").and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > 65_536) {
        return Err(ApiError::new(413, "Body too large"));
    }
    let bytes = to_bytes(Body::new(request.into_body()), 65_536)
        .await
        .map_err(|_| ApiError::new(413, "Body too large"))?;
    let body = String::from_utf8(bytes.to_vec())
        .map_err(|_| ApiError::new(503, "Service temporarily unavailable"))?;
    let receipt = if kind == "signed" {
        let signed = SignedHeaders {
            timestamp: header_str(&headers, "x-signal-timestamp").unwrap_or_default(),
            id: header_str(&headers, "x-signal-id").unwrap_or_default(),
            signature: header_str(&headers, "x-signal-signature").unwrap_or_default(),
        };
        let secret = app
            .secrets
            .webhook_secrets
            .get(&service_id)
            .map(String::as_str);
        verify_hmac(&signed, &path, &body, secret, now_ms())?
    } else {
        let token = url::form_urlencoded::parse(query.as_bytes())
            .find(|(k, _)| k == "token")
            .map(|(_, v)| v.into_owned());
        let secret = app
            .secrets
            .statuspage_tokens
            .get(&service_id)
            .map(String::as_str);
        if !equal_secret(token.as_deref(), secret) {
            return Err(ApiError::new(401, "Invalid callback token"));
        }
        // The native provider doesn't sign these notifications: a refresh hint only, at most
        // one per service per 30-second bucket.
        format!("native-{}", now_ms() / 30_000)
    };
    let duplicate = app.hub.invalidate(&service_id, &receipt).await?;
    Ok(json_response(
        StatusCode::ACCEPTED,
        &json!({ "accepted": true, "duplicate": duplicate }),
    ))
}

pub async fn not_found() -> ApiResult {
    Err(ApiError::new(404, "Not found"))
}
