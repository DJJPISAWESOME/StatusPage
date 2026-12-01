//! Test harness: the router in-process on a random port, with every upstream request sent
//! to a local mock server instead of the Internet.

#![allow(dead_code)]

use axum::Router;
use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use signal_server::config::{Config, Secrets};
use signal_server::history::Store;
use signal_server::http::Upstream;
use signal_server::{App, AppState, router};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

/// An upstream answer: status, content type and body.
pub type Answer = (u16, &'static str, String);
/// Answers a request for `https://<host><path>?<query>`; `None` is a 404.
pub type Upstreams = Arc<dyn Fn(&str, &str, &str) -> Option<Answer> + Send + Sync>;

pub fn json(body: serde_json::Value) -> Option<Answer> {
    Some((200, "application/json", body.to_string()))
}

pub fn xml(body: &str) -> Option<Answer> {
    Some((200, "application/rss+xml", body.to_string()))
}

/// Starts the mock upstream; returns its address.
async fn mock(upstreams: Upstreams) -> SocketAddr {
    let handler = move |request: Request| {
        let upstreams = upstreams.clone();
        async move {
            let path = request.uri().path().to_string();
            let query = request.uri().query().unwrap_or_default().to_string();
            let (host, rest) = path[1..].split_once('/').unwrap_or((&path[1..], ""));
            match upstreams(host, &format!("/{rest}"), &query) {
                Some((status, kind, body)) => {
                    let mut response =
                        (StatusCode::from_u16(status).unwrap(), body).into_response();
                    response
                        .headers_mut()
                        .insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
                    response
                }
                None => Response::builder()
                    .status(404)
                    .body("not found".into())
                    .unwrap(),
            }
        }
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, Router::new().fallback(handler))
            .await
            .unwrap();
    });
    address
}

pub struct Server {
    pub app: AppState,
    pub address: SocketAddr,
    pub client: reqwest::Client,
}

impl Server {
    pub fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.address)
    }

    pub fn origin(&self) -> String {
        format!("http://{}", self.address)
    }

    pub async fn get(&self, path: &str) -> reqwest::Response {
        self.client.get(self.url(path)).send().await.unwrap()
    }

    pub async fn get_json(&self, path: &str) -> (u16, serde_json::Value) {
        let response = self.get(path).await;
        let status = response.status().as_u16();
        (
            status,
            response.json().await.unwrap_or(serde_json::Value::Null),
        )
    }
}

/// A tiny stand-in for the built web app (index.html, an asset, _headers and version.json).
pub fn public_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/web")
}

pub fn config() -> Config {
    let mut config = Config::default();
    config.server.public_dir = public_dir();
    config.server.rate_limit_per_minute = 1000;
    // Visitors in tests come from 127.0.0.1; this stands in for the site's public address.
    config.network.public_address = "203.0.113.9".into();
    config
}

pub async fn start(config: Config, secrets: Secrets, upstreams: Upstreams) -> Server {
    let upstream = mock(upstreams).await;
    let http = Upstream::with_rewrite(Arc::new(move |url: &str| {
        let rest = url.strip_prefix("https://").unwrap_or(url);
        format!("http://{upstream}/{rest}")
    }));
    let app = App::new(config, secrets, http, Store::in_memory());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let service = router(app.clone()).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move {
        axum::serve(listener, service).await.unwrap();
    });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    Server {
        app,
        address,
        client,
    }
}
