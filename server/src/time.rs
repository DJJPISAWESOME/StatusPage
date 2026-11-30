//! Time helpers with the browser's conventions: milliseconds since the epoch, ISO strings with
//! millisecond precision ("2026-11-29T18:41:00.000Z"), and a lenient date parser for the many
//! formats status pages and feeds use.

use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};

pub const MINUTE: i64 = 60_000;
pub const HOUR: i64 = 3_600_000;
pub const DAY: i64 = 86_400_000;

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// `Date.prototype.toISOString`: always UTC with three fractional digits.
pub fn iso(ms: i64) -> String {
    match Utc.timestamp_millis_opt(ms).single() {
        Some(date) => date.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
        None => String::new(),
    }
}

pub fn now_iso() -> String {
    iso(now_ms())
}

/// Parses the date formats seen in status pages and feeds: RFC 3339 / ISO 8601 (with or
/// without an offset, which then means UTC), RFC 2822 (RSS `pubDate`) and plain dates.
pub fn parse_date(value: &str) -> Option<i64> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(date) = DateTime::parse_from_rfc3339(text) {
        return Some(date.timestamp_millis());
    }
    if let Ok(date) = DateTime::parse_from_rfc2822(text) {
        return Some(date.timestamp_millis());
    }
    for format in [
        "%Y-%m-%dT%H:%M:%S%.f%z",
        "%Y-%m-%d %H:%M:%S%.f%z",
        "%Y-%m-%dT%H:%M%z",
    ] {
        if let Ok(date) = DateTime::parse_from_str(text, format) {
            return Some(date.timestamp_millis());
        }
    }
    for format in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
    ] {
        if let Ok(date) = NaiveDateTime::parse_from_str(text, format) {
            return Some(date.and_utc().timestamp_millis());
        }
    }
    if let Ok(date) = NaiveDate::parse_from_str(text, "%Y-%m-%d") {
        return Some(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    // "Sun, 29 Nov 2026 10:00:00 GMT" variants chrono's RFC 2822 parser rejects (e.g. "UTC").
    for format in ["%a, %d %b %Y %H:%M:%S UTC", "%d %b %Y %H:%M:%S UTC"] {
        if let Ok(date) = NaiveDateTime::parse_from_str(text, format) {
            return Some(date.and_utc().timestamp_millis());
        }
    }
    None
}

/// An epoch number in seconds or milliseconds (values below 1e12 are seconds).
pub fn epoch_ms(n: f64) -> Option<i64> {
    if !n.is_finite() {
        return None;
    }
    let ms = if n < 1e12 { n * 1000.0 } else { n };
    if ms.abs() > 8.64e15 {
        return None;
    }
    Some(ms as i64)
}

/// A provider timestamp as an ISO string: digits are epoch seconds or milliseconds,
/// anything else is parsed as a date. Unparseable values become `None`.
pub fn iso_from_str(value: &str) -> Option<String> {
    if value.is_empty() {
        return None;
    }
    if value.bytes().all(|b| b.is_ascii_digit()) {
        return epoch_ms(value.parse::<f64>().ok()?).map(iso);
    }
    parse_date(value).map(iso)
}

/// The same for a JSON value (numbers, strings, or nothing).
pub fn iso_from_json(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Number(n) => epoch_ms(n.as_f64()?).map(iso),
        serde_json::Value::String(s) => iso_from_str(s),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_like_the_browser() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_772_369_485_123), "2026-03-01T12:51:25.123Z");
    }

    #[test]
    fn parses_feed_and_status_dates() {
        let at = parse_date("2026-11-29T15:00:00Z").unwrap();
        assert_eq!(iso(at), "2026-11-29T15:00:00.000Z");
        assert_eq!(parse_date("Sun, 29 Nov 2026 15:00:00 +0000"), Some(at));
        assert_eq!(parse_date("Sun, 29 Nov 2026 15:00:00 GMT"), Some(at));
        assert_eq!(parse_date("2026-11-29T10:00:00-05:00"), Some(at));
        assert_eq!(parse_date("2026-11-29T15:00:00.000+0000"), Some(at));
        assert_eq!(parse_date("2026-11-29T15:00:00"), Some(at));
        assert_eq!(parse_date("2026-11-29"), Some(at - 15 * HOUR));
        assert_eq!(parse_date("not a date"), None);
        assert_eq!(parse_date(""), None);
    }

    #[test]
    fn epoch_numbers_are_seconds_or_milliseconds() {
        assert_eq!(
            iso_from_str("1772369485").as_deref(),
            Some("2026-03-01T12:51:25.000Z")
        );
        assert_eq!(
            iso_from_json(&serde_json::json!(1772369485123_i64)).as_deref(),
            Some("2026-03-01T12:51:25.123Z")
        );
        assert_eq!(iso_from_json(&serde_json::Value::Null), None);
    }
}
