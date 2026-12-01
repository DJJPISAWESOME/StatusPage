//! One error type for the whole server. Upstream failures keep enough detail to explain
//! themselves (status pages show "returned HTTP 503", news shows "timeout"), while only
//! `Http` errors carry a message meant for the browser.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

#[derive(Debug, Clone, thiserror::Error)]
pub enum Error {
    /// A client-facing error: its status and message are sent to the browser as-is.
    #[error("{message}")]
    Http { status: u16, message: String },
    /// The upstream answered with a non-2xx status (redirects included; they are never followed).
    #[error("Upstream HTTP {status}")]
    UpstreamStatus {
        status: u16,
        retry_after_at: Option<String>,
        location: Option<String>,
    },
    /// The upstream body was larger than the limit for that source.
    #[error("Body too large")]
    TooLarge,
    /// No complete answer within the time limit.
    #[error("timeout")]
    Timeout,
    /// The body was not valid text in its declared encoding.
    #[error("The upstream body could not be decoded")]
    Decode,
    /// No connection (DNS, TLS, refused). The code is a short machine-readable reason.
    #[error("connection failed")]
    Connect(Option<String>),
    /// The upstream answered, but not in the expected format ("Statuspage schema changed").
    #[error("{0}")]
    Invalid(String),
}

impl Error {
    pub fn http(status: u16, message: impl Into<String>) -> Self {
        Error::Http {
            status,
            message: message.into(),
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Error::Invalid(message.into())
    }

    /// The HTTP status code an upstream answered with, if any.
    pub fn upstream_status(&self) -> Option<u16> {
        match self {
            Error::UpstreamStatus { status, .. } => Some(*status),
            _ => None,
        }
    }

    /// How a route reports this error: client errors as themselves, everything else as
    /// a generic 503 with the given message (routes differ in wording, as in the Worker).
    pub fn into_api(self, fallback: &str) -> ApiError {
        match self {
            Error::Http { status, message } => ApiError { status, message },
            // A body over its limit was an HttpError(413) in the Worker too.
            Error::TooLarge => ApiError {
                status: 413,
                message: "Body too large".into(),
            },
            _ => ApiError {
                status: 503,
                message: fallback.into(),
            },
        }
    }
}

impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Self {
        Error::Invalid(format!("JSON: {error}"))
    }
}

/// An error response: `{"error": message}` with the given status.
#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: u16,
    pub message: String,
}

impl ApiError {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        ApiError {
            status,
            message: message.into(),
        }
    }
}

impl From<Error> for ApiError {
    fn from(error: Error) -> Self {
        error.into_api("Service temporarily unavailable")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::SERVICE_UNAVAILABLE);
        crate::routes::json_response(status, &json!({ "error": self.message }))
    }
}

pub type Result<T, E = Error> = std::result::Result<T, E>;
