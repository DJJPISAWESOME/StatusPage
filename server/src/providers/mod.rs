//! Status providers: the catalog, one parser per status-page format, and collection.

pub mod adobe;
pub mod catalog;
pub mod collect;
pub mod failure;
pub mod feeds;
pub mod model;
pub mod sources;
pub mod statuspage;

use crate::error::{Error, Result};
use crate::json;
use crate::text::{https_link, text};
use catalog::{Parser, Service};
use model::Parsed;
use serde_json::Value;

pub use model::{Incident, Notice, ServiceState, Status};

/// Reads one status page. `now` decides what is upcoming and what is stale.
pub fn parse_provider(service: &Service, raw: &str, now: i64) -> Result<Parsed> {
    let parse_json = |body: &str| -> Result<Value> {
        let trimmed = body.trim_start_matches('\u{feff}').trim();
        let body = if service.parser == Parser::Apple {
            unwrap_callback(trimmed)
        } else {
            trimmed
        };
        Ok(serde_json::from_str(body)?)
    };
    match service.parser {
        Parser::Statuspage => statuspage::parse(service, &parse_json(raw)?, now),
        Parser::Google => sources::google(service, &parse_json(raw)?),
        Parser::Apple => sources::apple(service, &parse_json(raw)?, now),
        Parser::Follett => sources::follett(service, &parse_json(raw)?),
        Parser::Betterstack => sources::betterstack(service, &parse_json(raw)?, now),
        Parser::Statusio => sources::statusio(service, &parse_json(raw)?),
        Parser::AwsHealth => sources::aws(service, &parse_json(raw)?),
        Parser::StatusioHtml => sources::statusio_html(service, raw),
        Parser::AzureRss => feeds::azure(service, raw),
        Parser::IbmRss => feeds::ibm(service, raw),
        Parser::FastlyRss => feeds::fastly(service, raw, now),
        Parser::Rss => feeds::generic(raw),
        Parser::Adobe => Err(Error::invalid("Unsupported provider")),
    }
}

/// Apple's status feed has been served both as plain JSON and wrapped in a JSONP callback.
/// Only a real callback (a name followed by "(" at the very start) is unwrapped: service
/// names such as "iCloud Web Apps (iCloud.com)" contain parentheses too.
pub fn unwrap_callback(body: &str) -> &str {
    if body.starts_with('{') || body.starts_with('[') {
        return body;
    }
    let bytes = body.as_bytes();
    let is_start = |b: u8| b.is_ascii_alphabetic() || b == b'_' || b == b'$';
    let is_name = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b == b'.';
    if bytes.first().is_none_or(|b| !is_start(*b)) {
        return body;
    }
    let mut i = 1;
    while i < bytes.len() && is_name(bytes[i]) {
        i += 1;
    }
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if bytes.get(i) != Some(&b'(') {
        return body;
    }
    let open = i + 1;
    match body.rfind(')') {
        Some(close) if close > open => &body[open..close],
        _ => body,
    }
}

// Helpers shared by the parsers.

/// A field as plain text of at most `max` characters.
pub(crate) fn field_text(value: &Value, max: usize) -> String {
    text(&json::string(value), max)
}

/// A short status word ("investigating"), or nothing.
pub(crate) fn word(value: &Value) -> Option<String> {
    Some(text(&json::string(value), 40)).filter(|w| !w.is_empty())
}

pub(crate) fn link(value: &Value) -> Option<String> {
    https_link(&json::string(value), None)
}

pub(crate) fn home_link(service: &Service) -> Option<String> {
    https_link(service.homepage, None)
}

pub(crate) fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callbacks_are_unwrapped_only_at_the_start() {
        assert_eq!(
            unwrap_callback(r#"cb.x ( {"a":"(b)"} );"#),
            r#" {"a":"(b)"} "#
        );
        assert_eq!(unwrap_callback(r#"{"a":"(b)"}"#), r#"{"a":"(b)"}"#);
        assert_eq!(
            unwrap_callback("<html>(maintenance)</html>"),
            "<html>(maintenance)</html>"
        );
    }
}
