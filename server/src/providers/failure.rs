//! A specific, human explanation of why a provider check failed.

use super::catalog::Service;
use crate::error::Error;
use crate::text::text;

pub struct Failure {
    pub detail: &'static str,
    pub http_status: Option<u16>,
    pub error: String,
}

pub fn describe(error: &Error, service: &Service) -> Failure {
    let host = url::Url::parse(service.url)
        .ok()
        .and_then(|u| {
            u.host_str()
                .map(|h| u.port().map_or(h.to_string(), |p| format!("{h}:{p}")))
        })
        .unwrap_or_else(|| "the provider".into());
    let upstream = |http_status: Option<u16>, error: String| Failure {
        detail: "upstream",
        http_status,
        error,
    };
    match error {
        Error::TooLarge => Failure {
            detail: "response_too_large",
            http_status: None,
            error: format!(
                "{host} sent more status data than the {} MB safety limit allows.",
                (service.limit() as f64 / 1_048_576.0).round()
            ),
        },
        Error::Timeout => Failure {
            detail: "timeout",
            http_status: None,
            error: format!(
                "{host} did not answer within {} seconds.",
                (service.timeout_ms() as f64 / 1000.0).round()
            ),
        },
        Error::UpstreamStatus {
            status, location, ..
        } => {
            let status = *status;
            let message = match status {
                300..=399 => format!(
                    "{host} redirected the check{} (HTTP {status}). The provider may have moved its status page.",
                    location
                        .as_ref()
                        .map(|l| format!(" to {l}"))
                        .unwrap_or_default()
                ),
                401 | 403 => format!(
                    "{host} refused the check (HTTP {status}). The provider may be blocking automated requests."
                ),
                404 | 410 => {
                    format!("{host} no longer serves this status address (HTTP {status}).")
                }
                429 => format!("{host} is rate-limiting checks (HTTP 429)."),
                _ => format!("{host} returned HTTP {status}; its status page is having trouble."),
            };
            upstream(Some(status), message)
        }
        Error::Invalid(message) => Failure {
            detail: "schema",
            http_status: None,
            error: format!(
                "{host} answered, but in an unexpected format ({}).",
                text(message, 120)
            ),
        },
        Error::Decode => Failure {
            detail: "schema",
            http_status: None,
            error: format!("{host} answered with text that could not be decoded."),
        },
        Error::Connect(code) => upstream(
            None,
            format!(
                "Could not connect to {host}{}.",
                code.as_ref().map(|c| format!(" ({c})")).unwrap_or_default()
            ),
        ),
        Error::Http { .. } => upstream(None, format!("Could not connect to {host}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::catalog::service;

    #[test]
    fn failures_explain_themselves() {
        let s = service("openai").unwrap();
        let moved = Error::UpstreamStatus {
            status: 301,
            retry_after_at: None,
            location: Some("new.example.com".into()),
        };
        assert!(
            describe(&moved, s)
                .error
                .contains("redirected the check to new.example.com")
        );
        let down = Error::UpstreamStatus {
            status: 503,
            retry_after_at: None,
            location: None,
        };
        assert!(describe(&down, s).error.contains("returned HTTP 503"));
        assert!(
            describe(&Error::Timeout, s)
                .error
                .contains("did not answer within 12 seconds")
        );
        assert!(describe(&Error::TooLarge, s).error.contains("safety limit"));
        assert!(
            describe(&Error::Connect(None), s)
                .error
                .contains("Could not connect to status.openai.com")
        );
        assert_eq!(
            describe(&Error::invalid("Statuspage schema changed"), s).detail,
            "schema"
        );
    }
}
