//! Checking status pages: one service, or a whole round with a bounded number in flight and
//! one quick retry for transient failures.

use super::catalog::{Parser, Service};
use super::failure::describe;
use super::model::{ServiceState, Status};
use super::{adobe, m365, parse_provider};
use crate::config::Secrets;
use crate::http::{FEED_ACCEPT, Fetch, Upstream};
use crate::time::{now_iso, now_ms, parse_date};
use futures_util::StreamExt;
use futures_util::stream;
use std::time::Duration;

/// Checks one service. Never fails: a failed check is an `unknown` result that says why.
pub async fn collect_service(
    service: &Service,
    http: &Upstream,
    secrets: &Secrets,
) -> ServiceState {
    let checked_at = now_iso();
    let parsed = if service.parser == Parser::Adobe {
        adobe::fetch(service, http).await
    } else if service.parser == Parser::M365 {
        m365::fetch(service, http, secrets).await
    } else {
        let fetch = Fetch::default()
            .limit(service.limit())
            .timeout_ms(service.timeout_ms())
            .accept(if service.parser.is_feed() {
                FEED_ACCEPT
            } else {
                "*/*"
            });
        match http.text(service.url, fetch).await {
            Ok(raw) => parse_provider(service, &raw, now_ms()),
            Err(error) => Err(error),
        }
    };
    match parsed {
        Ok(p) => ServiceState {
            id: service.id.into(),
            status: p.status,
            incidents: p.incidents,
            notices: Some(p.notices),
            upcoming: Some(p.upcoming),
            affected: p.affected,
            affected_count: p.affected_count,
            components: p.components,
            scope: p.scope,
            note: p.note,
            checked_at: checked_at.clone(),
            last_success_at: Some(checked_at),
            ..ServiceState::default()
        },
        Err(error) => {
            let failure = describe(&error, service);
            let retry_after_at = match &error {
                crate::error::Error::UpstreamStatus { retry_after_at, .. } => {
                    retry_after_at.clone()
                }
                _ => None,
            };
            ServiceState {
                id: service.id.into(),
                status: Status::Unknown,
                checked_at,
                http_status: failure.http_status,
                detail: Some(failure.detail.into()),
                error: Some(failure.error),
                retry_after_at,
                ..ServiceState::default()
            }
        }
    }
}

/// Worth one immediate retry: timeouts, connection failures and server errors, unless the
/// provider asked us to wait. Schema, size, auth and rate-limit failures wait for the next
/// scheduled check.
fn transient(result: &ServiceState) -> bool {
    if result.error.is_none() {
        return false;
    }
    let wait = result
        .retry_after_at
        .as_deref()
        .and_then(parse_date)
        .is_some_and(|at| at > now_ms());
    if wait {
        return false;
    }
    match result.detail.as_deref() {
        Some("timeout") => true,
        Some("upstream") => match result.http_status {
            None => true,
            Some(code) => [408, 500, 502, 503, 504, 520, 521, 522, 523, 524].contains(&code),
        },
        _ => false,
    }
}

async fn pass(
    services: &[&'static Service],
    http: &Upstream,
    concurrency: usize,
    secrets: &Secrets,
    attempt: u8,
) -> Vec<ServiceState> {
    let checks: Vec<_> = services
        .iter()
        .copied()
        .map(|service: &'static Service| {
            let http = http.clone();
            async move {
                let mut result = collect_service(service, &http, secrets).await;
                result.attempts = Some(attempt);
                result
            }
        })
        .collect();
    stream::iter(checks)
        .buffered(concurrency.max(1))
        .collect()
        .await
}

/// Checks several services, in catalog order, `concurrency` at a time.
pub async fn collect_services(
    services: &[&'static Service],
    http: &Upstream,
    concurrency: usize,
    secrets: &Secrets,
) -> Vec<ServiceState> {
    let mut results = pass(services, http, concurrency, secrets, 1).await;
    let retry: Vec<&'static Service> = services
        .iter()
        .zip(&results)
        .filter(|(_, result)| transient(result))
        .map(|(service, _)| *service)
        .collect();
    if !retry.is_empty() {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let second = pass(&retry, http, concurrency, secrets, 2).await;
        for result in second {
            if let Some(slot) = results.iter_mut().find(|r| r.id == result.id) {
                *slot = result;
            }
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failed(detail: &str, http: Option<u16>, retry_after: Option<String>) -> ServiceState {
        ServiceState {
            error: Some("x".into()),
            detail: Some(detail.into()),
            http_status: http,
            retry_after_at: retry_after,
            ..ServiceState::default()
        }
    }

    #[test]
    fn only_transient_failures_are_retried() {
        assert!(transient(&failed("timeout", None, None)));
        assert!(transient(&failed("upstream", Some(503), None)));
        assert!(transient(&failed("upstream", None, None)));
        assert!(!transient(&failed("upstream", Some(404), None)));
        assert!(!transient(&failed("upstream", Some(429), None)));
        assert!(!transient(&failed("schema", None, None)));
        let later = crate::time::iso(now_ms() + 60_000);
        assert!(!transient(&failed("upstream", Some(503), Some(later))));
        let past = crate::time::iso(now_ms() - 60_000);
        assert!(transient(&failed("upstream", Some(503), Some(past))));
        assert!(!transient(&ServiceState::default()));
    }
}
