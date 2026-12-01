//! Routing security for a watched network, from RIPEstat:
//! - registration: the AS number's registry record;
//! - RPKI: the route authorizations (ROAs) published for the AS, and whether each prefix it
//!   announces validates against them;
//! - IRR: whether the routing registries hold a route object for each authorized prefix with
//!   this AS as origin (many providers filter on these).
//!
//! Launch control shows these before and after a network is announced. One RIPEstat call per
//! prefix, so prefixes are capped; the answer is cached for an hour (see `jobs`).

use super::ripe::read;
use crate::http::Upstream;
use crate::json::{number, string};
use crate::time::now_iso;
use futures_util::future::join_all;
use serde::Serialize;
use serde_json::Value;

const MAX_PREFIXES: usize = 6;
const LIMIT: usize = 4 * 1024 * 1024;

fn valid_prefix(p: &str) -> bool {
    let Some((address, length)) = p.split_once('/') else {
        return false;
    };
    !address.is_empty()
        && address
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.')
        && (1..=3).contains(&length.len())
        && length.bytes().all(|b| b.is_ascii_digit())
}

/// A whois record is a list of `{key, value}` rows; keys compare case-insensitively.
fn field(record: &[Value], key: &str) -> Option<String> {
    record
        .iter()
        .find(|row| string(&row["key"]).to_lowercase() == key)
        .map(|row| &row["value"])
        .filter(|v| !v.is_null())
        .map(string)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Registration {
    pub name: Option<String>,
    pub registered: Option<String>,
    pub registry: Option<String>,
}

/// Registry name, AS name and registration date from RIPEstat's whois records.
pub fn parse_registration(whois: &Value) -> Option<Registration> {
    let record = whois["records"]
        .as_array()?
        .iter()
        .filter_map(Value::as_array)
        .find(|r| field(r, "asnumber").is_some_and(|v| !v.is_empty()))?;
    Some(Registration {
        name: field(record, "asname"),
        registered: field(record, "regdate"),
        registry: field(record, "source"),
    })
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RouteObject {
    pub route: Option<String>,
    pub origin: Option<u32>,
    pub source: Option<String>,
}

/// Route objects in the routing registries for exactly this prefix, with their origin.
pub fn parse_route_objects(whois: &Value, prefix: &str) -> Vec<RouteObject> {
    whois["irr_records"]
        .as_array()
        .map(|records| {
            records
                .iter()
                .filter_map(Value::as_array)
                .map(|r| RouteObject {
                    route: field(r, "route")
                        .filter(|v| !v.is_empty())
                        .or_else(|| field(r, "route6")),
                    origin: field(r, "origin")
                        .and_then(|o| o.trim().parse::<u32>().ok())
                        .filter(|o| *o > 0),
                    source: field(r, "source"),
                })
                .filter(|o| o.route.as_deref() == Some(prefix))
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Roa {
    pub prefix: String,
    pub max_length: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Irr {
    pub prefix: String,
    pub available: bool,
    pub objects: Vec<RouteObject>,
    pub matches: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Validity {
    pub prefix: String,
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingSecurity {
    pub asn: u32,
    pub available: bool,
    pub registration: Option<Registration>,
    pub roas_available: bool,
    pub roas: Vec<Roa>,
    pub irr: Vec<Irr>,
    pub announced_available: bool,
    pub announced: Vec<Validity>,
    pub checked_at: String,
    pub fetched_at: String,
}

pub async fn routing_security(http: &Upstream, asn: u32) -> RoutingSecurity {
    let checked_at = now_iso();
    let (whois, roas, announced) = tokio::join!(
        read(
            http,
            format!("whois/data.json?resource=AS{asn}"),
            9000,
            LIMIT
        ),
        read(
            http,
            format!("rpki-roas/data.json?resource=AS{asn}"),
            9000,
            LIMIT
        ),
        read(
            http,
            format!("announced-prefixes/data.json?resource=AS{asn}"),
            9000,
            LIMIT
        ),
    );
    let (whois, roas, announced) = (whois.ok(), roas.ok(), announced.ok());
    let authorized: Vec<Roa> = roas
        .as_ref()
        .and_then(|r| r["roas"].as_array())
        .map(|list| {
            list.iter()
                .filter(|r| {
                    number(&r["asn"]) == Some(asn as f64) && valid_prefix(&string(&r["prefix"]))
                })
                .map(|r| Roa {
                    prefix: string(&r["prefix"]),
                    max_length: number(&r["maxLength"]).filter(|n| *n != 0.0),
                })
                .take(MAX_PREFIXES)
                .collect()
        })
        .unwrap_or_default();
    let prefixes: Vec<String> = announced
        .as_ref()
        .and_then(|a| a["prefixes"].as_array())
        .map(|list| {
            list.iter()
                .filter_map(|p| p["prefix"].as_str())
                .filter(|p| valid_prefix(p))
                .take(MAX_PREFIXES)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let irr = join_all(authorized.iter().map(|roa| async move {
        match read(
            http,
            format!("whois/data.json?resource={}", roa.prefix),
            9000,
            LIMIT,
        )
        .await
        {
            Ok(data) => {
                let objects = parse_route_objects(&data, &roa.prefix);
                Irr {
                    prefix: roa.prefix.clone(),
                    available: true,
                    matches: objects.iter().any(|o| o.origin == Some(asn)),
                    objects,
                }
            }
            Err(_) => Irr {
                prefix: roa.prefix.clone(),
                available: false,
                objects: Vec::new(),
                matches: false,
            },
        }
    }));
    let rpki = join_all(prefixes.iter().map(|prefix| async move {
        let path = format!("rpki-validation/data.json?resource=AS{asn}&prefix={prefix}");
        let status = match read(http, &path, 9000, LIMIT).await {
            Ok(data) => {
                let raw = data["status"].as_str().map(str::to_lowercase);
                match raw.as_deref() {
                    Some("valid") => "valid",
                    Some(s) if s.contains("invalid") => "invalid",
                    _ => "unknown",
                }
            }
            Err(_) => "unavailable",
        };
        Validity {
            prefix: prefix.clone(),
            status,
        }
    }));
    let (irr, rpki) = tokio::join!(irr, rpki);
    RoutingSecurity {
        asn,
        available: whois.is_some() || roas.is_some() || announced.is_some(),
        registration: whois.as_ref().and_then(parse_registration),
        roas_available: roas.is_some(),
        roas: authorized,
        irr,
        announced_available: announced.is_some(),
        announced: rpki,
        checked_at: checked_at.clone(),
        fetched_at: checked_at,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn kv(pairs: &[(&str, &str)]) -> Value {
        Value::Array(
            pairs
                .iter()
                .map(|(k, v)| json!({"key": k, "value": v}))
                .collect(),
        )
    }

    #[test]
    fn registration_and_route_objects_come_from_whois_records() {
        let whois = json!({"records": [kv(&[("ASNumber", "402280"), ("ASName", "BWRSD"), ("RegDate", "2026-03-11"), ("source", "ARIN")])]});
        assert_eq!(
            parse_registration(&whois),
            Some(Registration {
                name: Some("BWRSD".into()),
                registered: Some("2026-03-11".into()),
                registry: Some("ARIN".into()),
            })
        );
        let irr = json!({"irr_records": [
            kv(&[("route", "69.87.160.0/19"), ("origin", "26883"), ("source", "RADB")]),
            kv(&[("route", "69.87.184.0/22"), ("origin", "32145"), ("source", "ARIN")])
        ]});
        // Only objects for exactly this prefix count; a covering /19 from someone else does not.
        assert_eq!(
            parse_route_objects(&irr, "69.87.184.0/22"),
            [RouteObject {
                route: Some("69.87.184.0/22".into()),
                origin: Some(32145),
                source: Some("ARIN".into()),
            }]
        );
    }
}
