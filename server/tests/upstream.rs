//! The outbound client's safety rules against a real local server.

use axum::Router;
use axum::body::Body;
use axum::http::{Response, header};
use axum::routing::get;
use signal_server::error::Error;
use signal_server::http::{Fetch, Upstream};
use signal_server::providers::Status;
use signal_server::providers::catalog::service;
use signal_server::providers::collect::collect_service;
use std::sync::Arc;
use std::time::Duration;

async fn local() -> Upstream {
    let app = Router::new()
        .route("/ok", get(|| async { "ok" }))
        .route("/big", get(|| async { "x".repeat(2048) }))
        .route(
            "/moved",
            get(|| async {
                Response::builder()
                    .status(302)
                    .header(header::LOCATION, "https://elsewhere.test/status")
                    .body(Body::empty())
                    .unwrap()
            }),
        )
        .route(
            "/busy",
            get(|| async {
                Response::builder()
                    .status(503)
                    .header(header::RETRY_AFTER, "120")
                    .body(Body::empty())
                    .unwrap()
            }),
        )
        .route(
            "/slow",
            get(|| async {
                let stream = futures_util::stream::unfold(0, |n| async move {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    (n < 50).then(|| (Ok::<_, std::io::Error>(bytes::Bytes::from_static(b"x")), n + 1))
                });
                Body::from_stream(stream)
            }),
        )
        .route(
            "/aws",
            get(|| async {
                let events = r#"[{"arn":"arn:aws:health:us-east-1::event/Y","region_name":"N. Virginia","status":"3","service_name":"S3","event_log":[{"summary":"Errors","message":"Investigating","timestamp":1772369485}]}]"#;
                let mut body = vec![0xfe, 0xff];
                for unit in format!("\u{feff}{events}").encode_utf16().skip(1) {
                    body.extend(unit.to_be_bytes());
                }
                Response::builder()
                    .header(header::CONTENT_TYPE, "application/json;charset=utf-16")
                    .body(Body::from(body))
                    .unwrap()
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Upstream::with_rewrite(Arc::new(move |url: &str| {
        let path = url.rsplit('/').next().unwrap_or_default();
        format!("http://{address}/{path}")
    }))
}

#[tokio::test]
async fn limits_redirects_timeouts_and_encodings() {
    let http = local().await;
    assert_eq!(
        http.text("https://allowed.test/ok", Fetch::default())
            .await
            .unwrap(),
        "ok"
    );
    assert!(matches!(
        http.text("https://allowed.test/big", Fetch::default().limit(1024))
            .await,
        Err(Error::TooLarge)
    ));
    match http
        .text("https://allowed.test/moved", Fetch::default())
        .await
    {
        Err(Error::UpstreamStatus {
            status: 302,
            location,
            ..
        }) => {
            assert_eq!(location.as_deref(), Some("elsewhere.test"));
        }
        other => panic!("redirects are not followed: {other:?}"),
    }
    match http
        .text("https://allowed.test/busy", Fetch::default())
        .await
    {
        Err(Error::UpstreamStatus {
            status: 503,
            retry_after_at,
            ..
        }) => assert!(retry_after_at.is_some()),
        other => panic!("{other:?}"),
    }
    // The time limit covers the body, not just the headers.
    assert!(matches!(
        http.text(
            "https://allowed.test/slow",
            Fetch::default().timeout_ms(300)
        )
        .await,
        Err(Error::Timeout)
    ));
}

#[tokio::test]
async fn aws_health_in_utf16_decides_status_by_region() {
    let http = local().await;
    let aws = signal_server::providers::catalog::Service {
        url: "https://health.aws.amazon.com/aws",
        ..service("aws").unwrap().clone()
    };
    let aws: &'static _ = Box::leak(Box::new(aws));
    let result = collect_service(aws, &http, &signal_server::config::Secrets::default()).await;
    assert_eq!(result.status, Status::Outage, "{result:?}");
}
