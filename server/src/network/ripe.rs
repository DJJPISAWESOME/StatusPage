//! RIPEstat: routing visibility and neighbours for watched networks, and AS names.

use crate::cache::Cache;
use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::json::{number, string, truthy};
use crate::time::{HOUR, now_iso, now_ms, parse_date};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Duration;

pub const RIPE: &str = "https://stat.ripe.net/data";

/// One RIPEstat data call; anything but `status: ok` with data is an error.
pub async fn read(
    http: &Upstream,
    path: impl AsRef<str>,
    timeout_ms: u64,
    limit: usize,
) -> Result<Value> {
    let path = path.as_ref();
    let data = http
        .json(
            &format!("{RIPE}/{path}"),
            Fetch::default().timeout_ms(timeout_ms).limit(limit),
        )
        .await?;
    if data["status"] != "ok" || !truthy(&data["data"]) {
        return Err(Error::invalid("Invalid RIPE response"));
    }
    Ok(data["data"].clone())
}

/// RIPE timestamps without an offset are UTC.
pub fn iso(value: &Value) -> Option<String> {
    if !truthy(value) {
        return None;
    }
    let text = string(value);
    let has_offset = text.ends_with('Z')
        || text.len() > 6 && {
            let tail = &text.as_bytes()[text.len() - 6..];
            (tail[0] == b'+' || tail[0] == b'-') && tail[3] == b':'
        };
    let full = if has_offset { text } else { format!("{text}Z") };
    parse_date(&full).map(crate::time::iso)
}

/// Positive, unique AS numbers.
pub fn asns(list: &[Value]) -> Vec<u32> {
    let mut out = Vec::new();
    for value in list {
        if let Some(n) =
            number(value).filter(|n| n.fract() == 0.0 && *n > 0.0 && *n <= u32::MAX as f64)
            && truthy(value)
            && !out.contains(&(n as u32))
        {
            out.push(n as u32);
        }
    }
    out
}

/// A watched network as RIPE sees it.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    pub asn: u32,
    pub name: String,
    pub routing_available: bool,
    pub announced: Option<bool>,
    pub routing_at: Option<String>,
    pub neighbours_available: bool,
    pub neighbours_stale: bool,
    pub upstream: Vec<u32>,
    pub uncertain: Vec<u32>,
    pub neighbours_at: Option<String>,
    pub neighbours_fetched_at: Option<String>,
    pub fetched_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bgp: Option<super::bgp::AsnRoutes>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream_source: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch: Option<super::LaunchState>,
}

/// Overview and neighbours for one ASN. Each source may fail on its own; a complete
/// observation is cached for 15 minutes, a partial one is not cached at all.
pub async fn network(http: &Upstream, cache: &Cache, asn: u32) -> Network {
    let key = format!("network-ripe-v3/{asn}");
    if let Some(hit) = cache.get::<Network>(&key) {
        return hit;
    }
    let found = observe(http, asn).await;
    if found.routing_available && found.neighbours_available {
        cache.insert(&key, found.clone(), Duration::from_secs(900));
    }
    found
}

#[cfg(test)]
pub(crate) fn empty(asn: u32) -> Network {
    Network {
        asn,
        name: format!("AS{asn}"),
        routing_available: false,
        announced: None,
        routing_at: None,
        neighbours_available: false,
        neighbours_stale: false,
        upstream: Vec::new(),
        uncertain: Vec::new(),
        neighbours_at: None,
        neighbours_fetched_at: None,
        fetched_at: now_iso(),
        bgp: None,
        upstream_source: None,
        launch: None,
    }
}

async fn observe(http: &Upstream, asn: u32) -> Network {
    let (overview, neighbours) = tokio::join!(
        read(
            http,
            format!("as-overview/data.json?resource=AS{asn}"),
            8000,
            1024 * 1024
        ),
        read(
            http,
            format!("asn-neighbours/data.json?resource=AS{asn}"),
            8000,
            1024 * 1024
        ),
    );
    let o = overview.ok();
    let n = neighbours.ok();
    let rows = n.as_ref().and_then(|n| n["neighbours"].as_array().cloned());
    let now = now_iso();
    let announced = o.as_ref().and_then(|o| o["announced"].as_bool());
    let pick = |filter: &dyn Fn(&Value) -> bool| -> Vec<u32> {
        let picked: Vec<Value> = rows
            .iter()
            .flatten()
            .filter(|r| filter(r))
            .map(|r| r["asn"].clone())
            .collect();
        asns(&picked)
    };
    let side = |r: &Value| {
        let t = if truthy(&r["type"]) {
            &r["type"]
        } else {
            &r["position"]
        };
        t == "left"
    };
    let stale = n.as_ref().is_some_and(|n| {
        truthy(&n["query_endtime"])
            && iso(&n["query_endtime"])
                .and_then(|t| parse_date(&t))
                .is_none_or(|t| now_ms() - t > 48 * HOUR)
            && iso(&n["query_endtime"]).is_some()
    });
    Network {
        asn,
        name: o
            .as_ref()
            .filter(|o| truthy(&o["holder"]))
            .map(|o| string(&o["holder"]))
            .unwrap_or_else(|| format!("AS{asn}")),
        routing_available: announced.is_some(),
        announced,
        routing_at: o.as_ref().and_then(|o| iso(&o["query_endtime"])),
        neighbours_available: rows.is_some(),
        neighbours_stale: stale,
        upstream: if rows.is_some() {
            pick(&side)
        } else {
            Vec::new()
        },
        uncertain: if rows.is_some() {
            pick(&|r: &Value| r["type"] == "uncertain")
        } else {
            Vec::new()
        },
        neighbours_at: n.as_ref().and_then(|n| {
            iso(if truthy(&n["query_time"]) {
                &n["query_time"]
            } else {
                &n["query_endtime"]
            })
        }),
        neighbours_fetched_at: n.as_ref().map(|_| now.clone()),
        fetched_at: now,
        bgp: None,
        upstream_source: None,
        launch: None,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Names {
    pub names: BTreeMap<String, Option<String>>,
}

/// AS names for the browser's labels, cached a day each.
pub async fn network_names(http: &Upstream, cache: &Cache, raw: Option<&str>) -> Result<Names> {
    let invalid = || Error::http(400, "Invalid ASN list");
    let raw = raw.filter(|r| !r.is_empty()).ok_or_else(invalid)?;
    if !raw
        .split(',')
        .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(invalid());
    }
    let mut ids: Vec<u64> = Vec::new();
    for part in raw.split(',') {
        let id: u64 = part.parse().map_err(|_| invalid())?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ids.len() > 20 || ids.iter().any(|id| *id < 1 || *id > u32::MAX as u64) {
        return Err(invalid());
    }
    let lookups = ids.into_iter().map(|asn| {
        let http = http.clone();
        async move {
            let name = cache
                .get_or_try(
                    &format!("asn-name-v1/{asn}"),
                    Duration::from_secs(86_400),
                    move || async move {
                        let data = http
                            .json(
                                &format!("{RIPE}/as-overview/data.json?resource=AS{asn}"),
                                Fetch::default().timeout_ms(8000),
                            )
                            .await?;
                        match data["data"]["holder"].as_str() {
                            Some(holder) if data["status"] == "ok" => Ok(holder.to_string()),
                            _ => Err(Error::invalid("Name unavailable")),
                        }
                    },
                )
                .await
                .ok();
            (asn.to_string(), name)
        }
    });
    Ok(Names {
        names: futures_util::future::join_all(lookups)
            .await
            .into_iter()
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn timestamps_without_offsets_are_utc() {
        assert_eq!(
            iso(&json!("2026-11-29T12:00:00")).as_deref(),
            Some("2026-11-29T12:00:00.000Z")
        );
        assert_eq!(
            iso(&json!("2026-11-29T12:00:00+01:00")).as_deref(),
            Some("2026-11-29T11:00:00.000Z")
        );
        assert_eq!(iso(&Value::Null), None);
    }

    #[test]
    fn asn_lists_are_positive_and_unique() {
        assert_eq!(
            asns(&[
                json!(1),
                json!("2"),
                json!(1),
                json!(0),
                json!(-3),
                json!("x")
            ]),
            [1, 2]
        );
    }
}
