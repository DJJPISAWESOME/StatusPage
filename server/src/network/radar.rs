//! Cloudflare Radar: Internet outage annotations, BGP route leaks and potential hijacks over
//! the last seven days. Optional: without `RADAR_API_TOKEN` the feeds are reported as not
//! configured, never as healthy.

use super::ripe::asns;
use crate::cache::Cache;
use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::json::{number, string, truthy};
use crate::time::{DAY, iso};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Outages,
    Leaks,
    Hijacks,
}

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Outages, Kind::Leaks, Kind::Hijacks];

    pub fn parse(value: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.as_str() == value)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Outages => "outages",
            Kind::Leaks => "leaks",
            Kind::Hijacks => "hijacks",
        }
    }
}

/// One Radar report, normalized so relevance can be decided from source roles.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    #[serde(rename = "actorASN")]
    pub actor_asn: Option<u32>,
    #[serde(rename = "victimASNs")]
    pub victim_asns: Vec<u32>,
    pub last_seen: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_at: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confidence: Option<Option<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefix_count: Option<Option<f64>>,
    pub names: BTreeMap<String, String>,
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub description: String,
    pub asns: Vec<u32>,
    pub countries: Vec<Value>,
    pub start: Option<String>,
    pub state: String,
    pub url: &'static str,
}

/// Radar timestamps without an offset are UTC.
fn radar_iso(value: &Value) -> Option<String> {
    super::ripe::iso(value)
}

fn latest_iso(values: &[&Value]) -> Option<String> {
    values
        .iter()
        .filter_map(|v| radar_iso(v))
        .filter_map(|t| crate::time::parse_date(&t))
        .max()
        .map(iso)
}

fn invalid() -> Error {
    Error::invalid("Invalid Radar response")
}

pub fn normalize(kind: Kind, event: &Value, info: &[Value]) -> Result<Event> {
    let arrays: &[&str] = match kind {
        Kind::Outages => &["asns", "locations", "asnsDetails"],
        Kind::Leaks => &["leak_seg", "countries"],
        Kind::Hijacks => &["victim_asns", "victim_countries"],
    };
    if !event.is_object()
        || event["id"].is_null()
        || arrays
            .iter()
            .any(|k| !event[*k].is_null() && !event[*k].is_array())
    {
        return Err(invalid());
    }
    let list = |k: &str| event[k].as_array().cloned().unwrap_or_default();
    let with = |first: &str, rest: &str| {
        let mut all = vec![event[first].clone()];
        all.extend(list(rest));
        all
    };
    let involved = match kind {
        Kind::Outages => asns(&list("asns")),
        Kind::Leaks => asns(&with("leak_asn", "leak_seg")),
        Kind::Hijacks => asns(&with("hijacker_asn", "victim_asns")),
    };
    let mut names = BTreeMap::new();
    for n in info.iter().chain(list("asnsDetails").iter()) {
        let asn = number(&n["asn"]).unwrap_or(f64::NAN);
        let name = if truthy(&n["org_name"]) {
            &n["org_name"]
        } else {
            &n["name"]
        };
        if involved.iter().any(|a| *a as f64 == asn) && truthy(name) {
            names.insert(string(&n["asn"]), string(name));
        }
    }
    let id = string(&event["id"]);
    if kind == Kind::Outages {
        let end = &event["endDate"];
        let description = if truthy(&event["description"]) {
            string(&event["description"])
        } else {
            "Reported Internet disruption".into()
        };
        return Ok(Event {
            actor_asn: None,
            victim_asns: Vec::new(),
            last_seen: radar_iso(if truthy(end) {
                end
            } else {
                &event["startDate"]
            }),
            end_at: Some(radar_iso(end)),
            confidence: None,
            prefix_count: None,
            names,
            id: format!("outage-{id}"),
            kind: if event["eventType"] == "TRAFFIC_ANOMALY" {
                "Traffic anomaly"
            } else {
                "Internet outage"
            }
            .into(),
            description: crate::text::truncate(&description, 600),
            asns: asns(&list("asns")),
            countries: list("locations"),
            start: radar_iso(&event["startDate"]),
            state: if truthy(end) {
                "Ended"
            } else {
                "No end reported"
            }
            .into(),
            url: "https://radar.cloudflare.com/outage-center",
        });
    }
    let leak = kind == Kind::Leaks;
    let or_unknown = |v: &Value, fallback: &str| {
        if v.is_null() {
            fallback.to_string()
        } else {
            string(v)
        }
    };
    let countries = if leak {
        list("countries")
    } else {
        std::iter::once(event["hijacker_country"].clone())
            .chain(list("victim_countries"))
            .filter(truthy)
            .collect()
    };
    Ok(Event {
        actor_asn: asns(&[event[if leak { "leak_asn" } else { "hijacker_asn" }].clone()])
            .first()
            .copied(),
        victim_asns: if leak {
            Vec::new()
        } else {
            asns(&list("victim_asns"))
        },
        last_seen: if leak {
            latest_iso(&[&event["max_ts"], &event["detected_ts"], &event["min_ts"]])
        } else {
            latest_iso(&[
                &event["max_hijack_ts"],
                &event["max_msg_ts"],
                &event["min_hijack_ts"],
            ])
        },
        end_at: None,
        confidence: Some(if leak {
            None
        } else {
            event["confidence_score"].as_f64()
        }),
        prefix_count: Some(if leak {
            event["prefix_count"].as_f64()
        } else {
            event["prefixes"].as_array().map(|p| p.len() as f64)
        }),
        names,
        id: format!("{}-{id}", kind.as_str()),
        kind: if leak {
            "Route leak"
        } else {
            "Potential route hijack"
        }
        .into(),
        description: if leak {
            format!(
                "AS{} · {} prefixes",
                string(&event["leak_asn"]),
                or_unknown(&event["prefix_count"], "Unknown")
            )
        } else {
            format!(
                "AS{} · confidence {}",
                string(&event["hijacker_asn"]),
                or_unknown(&event["confidence_score"], "unknown")
            )
        },
        asns: involved,
        countries,
        start: radar_iso(&event[if leak { "min_ts" } else { "min_hijack_ts" }]),
        state: if leak {
            match event["finished"].as_bool() {
                Some(true) => "Ended",
                Some(false) => "Ongoing",
                None => "Unconfirmed",
            }
        } else if truthy(&event["is_stale"]) {
            "Stale detection"
        } else if event["on_going_count"].as_f64().is_some_and(|n| n > 0.0) {
            "Ongoing"
        } else {
            "No ongoing reports"
        }
        .into(),
        url: "https://radar.cloudflare.com/routing/anomalies",
    })
}

/// One Radar feed for one scope (`asn` 0 is global), possibly several pages.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Feed {
    pub kind: Kind,
    pub asn: u32,
    pub available: bool,
    pub events: Vec<Event>,
    pub limited: bool,
    pub next_page: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetched_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub load_failed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Clone)]
struct Page {
    events: Vec<Event>,
    next_page: Option<u32>,
    fetched_at: String,
}

async fn page(
    http: &Upstream,
    token: &str,
    kind: Kind,
    asn: u32,
    page: u32,
    at: i64,
) -> Result<Page> {
    let path = match kind {
        Kind::Outages => "annotations/outages".to_string(),
        other => format!("bgp/{}/events", other.as_str()),
    };
    let query = {
        let mut q = url::form_urlencoded::Serializer::new(String::new());
        q.append_pair("dateStart", &iso(at - 7 * DAY));
        q.append_pair("dateEnd", &iso(at));
        q.append_pair("format", "JSON");
        if kind == Kind::Outages {
            q.append_pair("limit", "100");
            q.append_pair("offset", &((page - 1) * 100).to_string());
            if asn != 0 {
                q.append_pair("asn", &asn.to_string());
            }
        } else {
            q.append_pair("per_page", "100");
            q.append_pair("page", &page.to_string());
            q.append_pair("sortBy", "TIME");
            q.append_pair("sortOrder", "DESC");
            if asn != 0 {
                q.append_pair("involvedAsn", &asn.to_string());
            }
            if kind == Kind::Hijacks {
                q.append_pair("minConfidence", "8");
            }
        }
        q.finish()
    };
    let data = http
        .json(
            &format!("https://api.cloudflare.com/client/v4/radar/{path}?{query}"),
            Fetch::default()
                .timeout_ms(8000)
                .header("authorization", format!("Bearer {token}")),
        )
        .await?;
    let rows = match kind {
        Kind::Outages => &data["result"]["annotations"],
        _ => &data["result"]["events"],
    };
    let rows = rows.as_array().ok_or_else(invalid)?;
    if data["success"] != true || rows.iter().any(|r| !r.is_object() || r["id"].is_null()) {
        return Err(invalid());
    }
    let total = data["result_info"]["total_count"].as_f64();
    let limited = rows.len() == 100 && !total.is_some_and(|t| (page * 100) as f64 >= t);
    let info = data["result"]["asn_info"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    Ok(Page {
        events: rows
            .iter()
            .map(|e| normalize(kind, e, &info))
            .collect::<Result<_>>()?,
        next_page: limited.then_some(page + 1),
        fetched_at: crate::time::now_iso(),
    })
}

/// Only public diagnostic codes; never upstream bodies or authentication material.
fn detail(error: &Error) -> String {
    match error {
        Error::UpstreamStatus { status, .. } => format!("http_{status}"),
        Error::TooLarge => "response_too_large".into(),
        Error::Timeout => "timeout".into(),
        Error::Invalid(_) | Error::Decode => "invalid_response".into(),
        _ => "request_failed".into(),
    }
}

/// A feed from `start` (one page for a first load, two for a continuation), each page
/// cached for five minutes within the same five-minute window `at`.
pub async fn feed(
    http: &Upstream,
    cache: &Cache,
    token: Option<&str>,
    kind: Kind,
    asn: u32,
    start: u32,
    at: i64,
) -> Feed {
    let unavailable = |reason| Feed {
        kind,
        asn,
        available: false,
        events: Vec::new(),
        limited: false,
        next_page: None,
        reason: Some(reason),
        fetched_at: None,
        load_failed: None,
        detail: None,
    };
    let Some(token) = token else {
        return unavailable("Radar feed not configured");
    };
    let mut events = Vec::new();
    let mut next_page = Some(start);
    let pages = if start == 1 { 1 } else { 2 };
    for number in start..start + pages {
        let key = format!(
            "network-radar-v5/{}/{}/{at}/{number}",
            kind.as_str(),
            if asn == 0 {
                "global".to_string()
            } else {
                asn.to_string()
            }
        );
        let fetch = {
            let (http, token) = (http.clone(), token.to_string());
            move || async move { page(&http, &token, kind, asn, number, at).await }
        };
        match cache
            .get_or_try(&key, Duration::from_secs(300), fetch)
            .await
        {
            Ok(result) => {
                events.extend(result.events);
                next_page = result.next_page;
                if next_page.is_none() {
                    return Feed {
                        kind,
                        asn,
                        available: true,
                        events,
                        limited: false,
                        next_page: None,
                        reason: None,
                        fetched_at: Some(result.fetched_at),
                        load_failed: None,
                        detail: None,
                    };
                }
            }
            Err(error) => {
                return Feed {
                    limited: !events.is_empty(),
                    events,
                    next_page,
                    load_failed: Some(true),
                    detail: Some(detail(&error)),
                    ..unavailable("Radar feed unavailable")
                };
            }
        }
    }
    Feed {
        kind,
        asn,
        available: true,
        events,
        limited: true,
        next_page,
        reason: None,
        fetched_at: Some(crate::time::now_iso()),
        load_failed: None,
        detail: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn routing_events_keep_source_roles_and_states() {
        let leak = normalize(
            Kind::Leaks,
            &json!({"id": 7, "leak_asn": 64500, "leak_seg": [174, 64500], "finished": false, "prefix_count": 2, "min_ts": "2026-11-29T10:00:00", "max_ts": "2026-11-29T12:00:00", "countries": ["US"]}),
            &[json!({"asn": 64500, "org_name": "Example"}), json!({"asn": 1, "org_name": "Other"})],
        )
        .unwrap();
        assert_eq!(leak.id, "leaks-7");
        assert_eq!(leak.actor_asn, Some(64500));
        assert_eq!(leak.state, "Ongoing");
        assert_eq!(leak.asns, [64500, 174]);
        assert_eq!(leak.last_seen.as_deref(), Some("2026-11-29T12:00:00.000Z"));
        assert_eq!(leak.names.len(), 1, "only involved ASNs are named");
        assert_eq!(leak.description, "AS64500 · 2 prefixes");
        let json = serde_json::to_value(&leak).unwrap();
        assert!(json["confidence"].is_null() && json.get("endAt").is_none());

        let hijack = normalize(
            Kind::Hijacks,
            &json!({"id": 9, "hijacker_asn": 174, "victim_asns": [2914], "confidence_score": 10, "is_stale": true, "prefixes": ["a", "b"]}),
            &[],
        )
        .unwrap();
        assert_eq!(hijack.state, "Stale detection");
        assert_eq!(hijack.victim_asns, [2914]);
        assert_eq!(hijack.prefix_count, Some(Some(2.0)));

        let outage = normalize(Kind::Outages, &json!({"id": 3, "asns": [25710], "locations": ["US"], "startDate": "2026-11-29T10:00:00Z"}), &[]).unwrap();
        assert_eq!(outage.state, "No end reported");
        assert_eq!(outage.kind, "Internet outage");
    }

    #[test]
    fn malformed_collections_are_errors() {
        assert!(normalize(Kind::Outages, &json!({"id": 1, "locations": "US"}), &[]).is_err());
        assert!(normalize(Kind::Leaks, &json!({"leak_asn": 1}), &[]).is_err());
    }

    #[tokio::test]
    async fn without_a_token_feeds_are_not_configured() {
        let http = Upstream::with_rewrite(std::sync::Arc::new(|u: &str| u.to_string()));
        let feed = feed(&http, &Cache::default(), None, Kind::Leaks, 0, 1, 0).await;
        assert!(!feed.available);
        assert_eq!(feed.reason, Some("Radar feed not configured"));
    }
}
