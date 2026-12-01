//! The one outbound HTTP client. Every upstream request goes through it, with the same
//! safety rules the Worker had: a time limit that covers the whole body, a size limit counted
//! in real bytes, no redirects (a moved status page is reported, not followed), and text
//! decoded strictly (UTF-8, or UTF-16 when the header or a byte-order mark says so).

use crate::config::HttpConfig;
use crate::error::{Error, Result};
use futures_util::StreamExt;
use reqwest::header::{ACCEPT, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue, USER_AGENT};
use std::sync::Arc;
use std::time::Duration;

/// Maps an upstream URL to the one actually requested. Tests point every upstream at a
/// local server with it; production uses URLs unchanged.
pub type Rewrite = Arc<dyn Fn(&str) -> String + Send + Sync>;

#[derive(Clone)]
pub struct Upstream {
    client: reqwest::Client,
    user_agent: String,
    rewrite: Option<Rewrite>,
}

/// Per-request options. The defaults match the Worker's `upstream()`.
#[derive(Debug, Clone)]
pub struct Fetch {
    pub accept: &'static str,
    pub limit: usize,
    pub timeout: Duration,
    pub headers: Vec<(&'static str, String)>,
}

impl Default for Fetch {
    fn default() -> Self {
        Fetch {
            accept: "application/json",
            limit: 1024 * 1024,
            timeout: Duration::from_secs(12),
            headers: Vec::new(),
        }
    }
}

impl Fetch {
    pub fn accept(mut self, accept: &'static str) -> Self {
        self.accept = accept;
        self
    }
    pub fn limit(mut self, limit: usize) -> Self {
        self.limit = limit;
        self
    }
    pub fn timeout_ms(mut self, ms: u64) -> Self {
        self.timeout = Duration::from_millis(ms);
        self
    }
    pub fn header(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.push((name, value.into()));
        self
    }
}

pub const FEED_ACCEPT: &str =
    "application/rss+xml, application/atom+xml, application/xml, text/xml";

impl Upstream {
    pub fn new(config: &HttpConfig) -> std::result::Result<Upstream, String> {
        // reqwest reads HTTPS_PROXY / HTTP_PROXY / NO_PROXY from the environment by default.
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(60));
        if let Some(path) = &config.ca_bundle {
            let pem = std::fs::read(path)
                .map_err(|e| format!("Cannot read CA bundle {}: {e}", path.display()))?;
            let certs = reqwest::Certificate::from_pem_bundle(&pem)
                .map_err(|e| format!("Invalid CA bundle {}: {e}", path.display()))?;
            builder = builder.tls_certs_merge(certs);
        }
        let client = builder.build().map_err(|e| e.to_string())?;
        Ok(Upstream {
            client,
            user_agent: config.user_agent.clone(),
            rewrite: None,
        })
    }

    /// A client whose requests go to other addresses (tests only; never configured).
    pub fn with_rewrite(rewrite: Rewrite) -> Upstream {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .expect("HTTP client");
        Upstream {
            client,
            user_agent: HttpConfig::default().user_agent,
            rewrite: Some(rewrite),
        }
    }

    fn target(&self, url: &str) -> String {
        match &self.rewrite {
            Some(rewrite) => rewrite(url),
            None => url.to_string(),
        }
    }

    fn headers(&self, fetch: &Fetch) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, HeaderValue::from_static(fetch.accept));
        if let Ok(agent) = HeaderValue::from_str(&self.user_agent) {
            headers.insert(USER_AGENT, agent);
        }
        for (name, value) in &fetch.headers {
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(name.as_bytes()),
                HeaderValue::from_str(value),
            ) {
                headers.insert(name, value);
            }
        }
        headers
    }

    /// Fetches a URL as text within the limits. Non-2xx answers are errors.
    pub async fn text(&self, url: &str, fetch: Fetch) -> Result<String> {
        let headers = self.headers(&fetch);
        let request = self.client.get(self.target(url)).headers(headers);
        let limit = fetch.limit;
        let work = async move {
            let response = request.send().await.map_err(transport_error)?;
            let status = response.status();
            if !status.is_success() {
                return Err(status_error(url, &response));
            }
            let charset = utf16_charset(response.headers());
            let bytes = read_limited(response, limit).await?;
            decode(&bytes, charset)
        };
        tokio::time::timeout(fetch.timeout, work)
            .await
            .map_err(|_| Error::Timeout)?
    }

    /// Posts a form (an OAuth token request) and parses the JSON answer within the limits.
    pub async fn post_form(
        &self,
        url: &str,
        form: &[(&str, &str)],
        fetch: Fetch,
    ) -> Result<serde_json::Value> {
        let headers = self.headers(&fetch);
        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(form)
            .finish();
        let request = self
            .client
            .post(self.target(url))
            .headers(headers)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(body);
        let limit = fetch.limit;
        let work = async move {
            let response = request.send().await.map_err(transport_error)?;
            if !response.status().is_success() {
                return Err(status_error(url, &response));
            }
            let bytes = read_limited(response, limit).await?;
            Ok(serde_json::from_slice(&bytes)?)
        };
        tokio::time::timeout(fetch.timeout, work)
            .await
            .map_err(|_| Error::Timeout)?
    }

    /// Fetches and parses JSON within the limits.
    pub async fn json(&self, url: &str, fetch: Fetch) -> Result<serde_json::Value> {
        let body = self.text(url, fetch).await?;
        let trimmed = body.trim_start_matches('\u{feff}').trim();
        Ok(serde_json::from_str(trimmed)?)
    }

    /// Opens a request and returns the response unread, for streaming readers (radio
    /// metadata). The caller applies its own time limit; redirects are not followed.
    pub async fn open(&self, url: &str, headers: &[(&str, &str)]) -> Result<reqwest::Response> {
        let mut request = self
            .client
            .get(self.target(url))
            .header(USER_AGENT, &self.user_agent);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        request.send().await.map_err(transport_error)
    }
}

fn transport_error(error: reqwest::Error) -> Error {
    if error.is_timeout() {
        return Error::Timeout;
    }
    let code = if error.is_connect() {
        Some("connect".to_string())
    } else {
        None
    };
    Error::Connect(code)
}

fn status_error(url: &str, response: &reqwest::Response) -> Error {
    let header = |name| {
        response
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
    };
    // A redirect usually means the provider moved its status page; say where.
    let location = header(reqwest::header::LOCATION).and_then(|moved| {
        let base = url::Url::parse(url).ok()?;
        base.join(&moved).ok()?.host_str().map(str::to_string)
    });
    Error::UpstreamStatus {
        status: response.status().as_u16(),
        retry_after_at: header(reqwest::header::RETRY_AFTER)
            .and_then(|v| retry_after_at(&v, crate::time::now_ms())),
        location,
    }
}

/// `Retry-After` as an ISO time: either delay seconds or an HTTP date.
pub fn retry_after_at(value: &str, now: i64) -> Option<String> {
    let delay = value.trim();
    let at = if !delay.is_empty() && delay.bytes().all(|b| b.is_ascii_digit()) {
        now.checked_add(delay.parse::<i64>().ok()?.checked_mul(1000)?)?
    } else {
        crate::time::parse_date(delay)?
    };
    Some(crate::time::iso(at))
}

fn utf16_charset(headers: &HeaderMap) -> Option<&'static encoding_rs::Encoding> {
    let content_type = headers
        .get(CONTENT_TYPE)?
        .to_str()
        .ok()?
        .to_ascii_lowercase();
    let charset = content_type.split("charset=").nth(1)?;
    let charset = charset.trim_start_matches(['"', '\'']);
    if charset.starts_with("utf-16be") {
        Some(encoding_rs::UTF_16BE)
    } else if charset.starts_with("utf-16") {
        // "utf-16" without a byte order is little-endian, as in the browser's TextDecoder.
        Some(encoding_rs::UTF_16LE)
    } else {
        None
    }
}

/// Reads a body, counting actual bytes so a missing or false Content-Length cannot exceed
/// the limit.
pub async fn read_limited(response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(Error::TooLarge);
    }
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(transport_error)?;
        if body.len() + chunk.len() > limit {
            return Err(Error::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// Strict decoding. A byte-order mark decides the encoding even when the header names none
/// (AWS Health sends "charset=utf-16" without saying which byte order).
pub fn decode(bytes: &[u8], declared: Option<&'static encoding_rs::Encoding>) -> Result<String> {
    let (encoding, body) = match bytes {
        [0xfe, 0xff, rest @ ..] => (encoding_rs::UTF_16BE, rest),
        [0xff, 0xfe, rest @ ..] => (encoding_rs::UTF_16LE, rest),
        [0xef, 0xbb, 0xbf, rest @ ..] => (encoding_rs::UTF_8, rest),
        _ => (declared.unwrap_or(encoding_rs::UTF_8), bytes),
    };
    encoding
        .decode_without_bom_handling_and_without_replacement(body)
        .map(|text| text.into_owned())
        .ok_or(Error::Decode)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_and_both_utf16_byte_orders() {
        assert_eq!(decode(b"ok", None).unwrap(), "ok");
        assert_eq!(decode(&[0xff, 0xfe, 0x6f, 0, 0x6b, 0], None).unwrap(), "ok");
        assert_eq!(decode(&[0xfe, 0xff, 0, 0x6f, 0, 0x6b], None).unwrap(), "ok");
        assert_eq!(
            decode(&[0x6f, 0, 0x6b, 0], Some(encoding_rs::UTF_16LE)).unwrap(),
            "ok"
        );
        assert!(matches!(
            decode(&[0xff, 0xff, 0xc3], None),
            Err(Error::Decode)
        ));
    }

    #[test]
    fn retry_after_accepts_seconds_and_dates() {
        assert_eq!(
            retry_after_at("120", 0).as_deref(),
            Some("1970-01-01T00:02:00.000Z")
        );
        assert_eq!(
            retry_after_at("Wed, 21 Oct 2026 07:28:00 GMT", 0).as_deref(),
            Some("2026-10-21T07:28:00.000Z")
        );
        assert_eq!(retry_after_at("soon", 0), None);
    }
}
