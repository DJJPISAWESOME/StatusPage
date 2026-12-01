//! Input validation and webhook authentication.

use crate::error::{Error, Result};
use hmac::{Hmac, KeyInit, Mac};
use serde::Serialize;
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

/// Coordinates rounded to two decimals (about a kilometre), so precise locations never
/// reach upstream services or cache keys.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Point {
    pub latitude: f64,
    pub longitude: f64,
}

impl Point {
    /// Cache keys and query strings write numbers the way JavaScript does ("41.82", "-71").
    pub fn key(&self) -> String {
        format!("{}/{}", self.latitude, self.longitude)
    }
}

/// JavaScript's `Math.round` (halves round up, also for negative numbers).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Validates query-string coordinates.
pub fn coordinates(lat: Option<&str>, lon: Option<&str>) -> Result<Point> {
    let (Some(lat), Some(lon)) = (lat, lon) else {
        return Err(Error::http(400, "Latitude and longitude are required"));
    };
    if lat.is_empty() || lon.is_empty() {
        return Err(Error::http(400, "Latitude and longitude are required"));
    }
    let parse = |s: &str| {
        let t = s.trim();
        if t.is_empty() {
            Some(0.0)
        } else {
            t.parse::<f64>().ok()
        }
    };
    match (parse(lat), parse(lon)) {
        (Some(latitude), Some(longitude)) => point(latitude, longitude),
        _ => Err(Error::http(400, "Invalid coordinates")),
    }
}

/// Validates numeric coordinates.
pub fn point(latitude: f64, longitude: f64) -> Result<Point> {
    if !latitude.is_finite()
        || !longitude.is_finite()
        || latitude.abs() > 90.0
        || longitude.abs() > 180.0
    {
        return Err(Error::http(400, "Invalid coordinates"));
    }
    let round = |x: f64| {
        let r = js_round(x * 100.0) / 100.0;
        if r == 0.0 { 0.0 } else { r }
    };
    Ok(Point {
        latitude: round(latitude),
        longitude: round(longitude),
    })
}

/// The headers a signed webhook carries (see docs/WEBHOOKS.md).
pub struct SignedHeaders<'a> {
    pub timestamp: &'a str,
    pub id: &'a str,
    pub signature: &'a str,
}

/// Verifies `X-Signal-Signature: sha256=<hex>` over `timestamp.id.path.body`, within five
/// minutes of the server's clock. Returns the event id, which deduplicates replays.
pub fn verify_hmac(
    headers: &SignedHeaders,
    path: &str,
    body: &str,
    secret: Option<&str>,
    now_ms: i64,
) -> Result<String> {
    let Some(secret) = secret.filter(|s| s.chars().count() >= 32) else {
        return Err(Error::http(503, "Webhook is not configured"));
    };
    let invalid = || Error::http(401, "Invalid webhook authentication");
    let stamp = headers.timestamp;
    if stamp.len() != 10 || !stamp.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let seconds: i64 = stamp.parse().map_err(|_| invalid())?;
    if (now_ms - seconds * 1000).abs() > 300_000 {
        return Err(invalid());
    }
    let id = headers.id;
    if !(8..=100).contains(&id.len())
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(invalid());
    }
    let hex_signature = headers
        .signature
        .strip_prefix("sha256=")
        .filter(|h| {
            h.len() == 64
                && h.bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
        .ok_or_else(invalid)?;
    let expected = hex::decode(hex_signature).map_err(|_| invalid())?;
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).map_err(|_| invalid())?;
    mac.update(format!("{stamp}.{id}.{path}.{body}").as_bytes());
    mac.verify_slice(&expected).map_err(|_| invalid())?;
    Ok(id.to_string())
}

/// Signs a webhook body the way senders must (used by tests and the docs' example).
pub fn sign(secret: &str, stamp: &str, id: &str, path: &str, body: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("{stamp}.{id}.{path}.{body}").as_bytes());
    format!("sha256={}", hex::encode(mac.finalize().into_bytes()))
}

/// Compares a presented token with a configured secret in constant time. Secrets shorter
/// than 32 characters are treated as not configured.
pub fn equal_secret(presented: Option<&str>, secret: Option<&str>) -> bool {
    let (Some(a), Some(b)) = (presented, secret) else {
        return false;
    };
    if b.chars().count() < 32 || a.chars().count() > 256 {
        return false;
    }
    // Comparing MACs of both values keeps the time independent of where they differ.
    let tag = |value: &str| {
        let mut mac = HmacSha256::new_from_slice(b.as_bytes()).expect("any key length");
        mac.update(value.as_bytes());
        mac
    };
    let expected = tag(b).finalize().into_bytes();
    tag(a).verify_slice(&expected).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "test-secret-with-at-least-32-characters";
    const PATH: &str = "/api/webhooks/signed/cloudflare";

    #[test]
    fn coordinates_are_validated_and_rounded() {
        assert_eq!(
            coordinates(Some("0"), Some("0")).unwrap(),
            Point {
                latitude: 0.0,
                longitude: 0.0
            }
        );
        let p = coordinates(Some("41.824"), Some("-71.4128")).unwrap();
        assert_eq!((p.latitude, p.longitude), (41.82, -71.41));
        assert_eq!(p.key(), "41.82/-71.41");
        // Halves round up, as in the browser.
        assert_eq!(point(0.0, -71.125).unwrap().longitude, -71.12);
        for (lat, lon) in [
            (None, Some("0")),
            (Some(""), Some("3")),
            (Some("91"), Some("2")),
            (Some("NaN"), Some("2")),
            (Some("3"), Some("181")),
            (Some("inf"), Some("1")),
        ] {
            assert!(coordinates(lat, lon).is_err());
        }
    }

    #[test]
    fn hmac_authenticates_body_timestamp_path_and_id() {
        let now = 1_800_000_000_000;
        let stamp = "1800000000";
        let signature = sign(SECRET, stamp, "event-12345", PATH, "{}");
        let headers = SignedHeaders {
            timestamp: stamp,
            id: "event-12345",
            signature: &signature,
        };
        assert_eq!(
            verify_hmac(&headers, PATH, "{}", Some(SECRET), now).unwrap(),
            "event-12345"
        );
        assert!(verify_hmac(&headers, PATH, r#"{"forged":true}"#, Some(SECRET), now).is_err());
        assert!(
            verify_hmac(
                &headers,
                "/api/webhooks/signed/openai",
                "{}",
                Some(SECRET),
                now
            )
            .is_err()
        );
        assert!(verify_hmac(&headers, PATH, "{}", Some(SECRET), now + 301_000).is_err());
        let short = verify_hmac(&headers, PATH, "{}", Some("short"), now).unwrap_err();
        assert!(matches!(short, Error::Http { status: 503, .. }));
        let bad_id = SignedHeaders {
            id: "short",
            ..headers
        };
        assert!(verify_hmac(&bad_id, PATH, "{}", Some(SECRET), now).is_err());
    }

    #[test]
    fn secrets_compare_exactly() {
        assert!(equal_secret(Some(SECRET), Some(SECRET)));
        assert!(!equal_secret(Some("wrong"), Some(SECRET)));
        assert!(!equal_secret(Some("short"), Some("short")));
        assert!(!equal_secret(None, Some(SECRET)));
    }
}
