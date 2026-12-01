//! Provider and feed text is untrusted. It is reduced to plain text (entities decoded, tags
//! removed, whitespace collapsed) and links must be https.

use regex::{Captures, Regex};
use std::sync::LazyLock;

static ENTITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)&(#x[0-9a-f]+|#\d+|[a-z]+);").unwrap());
static BOLD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*\*(.+?)\*\*").unwrap());
static BREAK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>|</(p|div|li|h\d)>").unwrap());
// Only tag-shaped text is removed, so "latency < 200 ms" survives.
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)</?[a-z!][^<>]*>").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t\r\x0c\x0b]+").unwrap());
static NEWLINES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" *\n\s*").unwrap());

/// Named entities that are decoded; any other name is left as written ("&constructor;").
fn named_entity(name: &str) -> Option<&'static str> {
    Some(match name.to_ascii_lowercase().as_str() {
        "amp" => "&",
        "lt" => "<",
        "gt" => ">",
        "quot" => "\"",
        "apos" => "'",
        "nbsp" => " ",
        _ => return None,
    })
}

/// Decodes numeric and the common named entities.
pub fn decode_entities(value: &str) -> String {
    ENTITY
        .replace_all(value, |caps: &Captures| {
            let code = &caps[1];
            if let Some(number) = code.strip_prefix('#') {
                let parsed = match number.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => number.parse::<u32>().ok(),
                };
                return parsed
                    .filter(|n| *n > 0 && *n < 0x110000)
                    .and_then(char::from_u32)
                    .map(String::from)
                    .unwrap_or_default();
            }
            named_entity(code).map_or_else(|| caps[0].to_string(), String::from)
        })
        .into_owned()
}

fn strip(value: &str) -> String {
    let unbolded = BOLD.replace_all(value, "$1");
    let broken = BREAK.replace_all(&unbolded, "\n");
    TAG.replace_all(&broken, "").into_owned()
}

/// Plain text from provider HTML, at most `max` characters. Feeds are sometimes escaped
/// twice (Fastly), so decode, strip, then repeat. Input is capped first so a hostile
/// multi-megabyte field cannot make the work slow.
pub fn text(value: &str, max: usize) -> String {
    let capped: String = value.chars().take((max * 8).max(4000)).collect();
    let once = strip(&decode_entities(&capped));
    let twice = strip(&decode_entities(&once));
    let spaced = SPACES.replace_all(&twice, " ");
    let lines = NEWLINES.replace_all(&spaced, "\n");
    truncate(lines.trim(), max)
}

/// The first `max` characters of a string.
pub fn truncate(value: &str, max: usize) -> String {
    match value.char_indices().nth(max) {
        Some((index, _)) => value[..index].to_string(),
        None => value.to_string(),
    }
}

/// An absolute https URL, resolved against `base` when relative; anything else is rejected.
pub fn https_link(value: &str, base: Option<&str>) -> Option<String> {
    let url = match base.and_then(|b| url::Url::parse(b).ok()) {
        Some(base) => base.join(value).ok()?,
        None => url::Url::parse(value).ok()?,
    };
    (url.scheme() == "https").then(|| url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_comparisons_and_unknown_entities() {
        assert_eq!(
            text(
                "Latency < 200 ms for most users; errors > 5% in us-east-1",
                1500
            ),
            "Latency < 200 ms for most users; errors > 5% in us-east-1"
        );
        assert_eq!(text("<p>Fixed</p>", 1500), "Fixed");
        assert_eq!(text("&constructor; ok", 1500), "&constructor; ok");
    }

    #[test]
    fn decodes_and_strips_html_escaped_twice() {
        assert_eq!(
            text(
                "&lt;p&gt;&lt;span&gt;Fixed&lt;/span&gt; &amp;amp; verified&lt;/p&gt;",
                1500
            ),
            "Fixed & verified"
        );
        assert_eq!(text("Line one<br>Line two", 1500), "Line one\nLine two");
        assert_eq!(text("**Workers errors**", 300), "Workers errors");
        assert_eq!(text("caf&#233; &#x41;", 100), "café A");
    }

    #[test]
    fn hostile_input_stays_fast() {
        let start = std::time::Instant::now();
        text(&"<".repeat(200_000), 1500);
        text(&"< ".repeat(100_000), 1500);
        text(&"&a".repeat(100_000), 1500);
        assert!(start.elapsed().as_millis() < 2000);
    }

    #[test]
    fn links_must_be_https() {
        assert_eq!(
            https_link("https://stspg.io/abc", None).as_deref(),
            Some("https://stspg.io/abc")
        );
        assert_eq!(https_link("javascript:alert(1)", None), None);
        assert_eq!(
            https_link("incidents/x", Some("https://status.cloud.google.com/")).as_deref(),
            Some("https://status.cloud.google.com/incidents/x")
        );
        assert_eq!(https_link("http://example.com", None), None);
    }
}
