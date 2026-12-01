//! Cloud network health: Cloudflare Radar's verified outage annotations and traffic anomalies
//! for the networks of the major clouds and CDNs. It complements their status pages: a
//! provider can be fine by its own account while Radar sees its network disrupted. The
//! browser uses it, with the status pages, to suggest a possible cause for an app in trouble.
//!
//! Two Radar requests per refresh (outages and anomalies of the last 48 hours, all networks),
//! filtered here to the cloud ASNs. Needs `RADAR_API_TOKEN`; without it the answer says so.

use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::json::string;
use crate::text::truncate;
use crate::time::{HOUR, iso, iso_from_str, parse_date};
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize)]
pub struct CloudNetwork {
    pub id: &'static str,
    pub name: &'static str,
    pub asns: &'static [u32],
}

pub const CLOUD_NETWORKS: [CloudNetwork; 8] = [
    CloudNetwork {
        id: "azure",
        name: "Microsoft (Azure)",
        asns: &[8075],
    },
    CloudNetwork {
        id: "aws",
        name: "Amazon (AWS)",
        asns: &[16509, 14618],
    },
    CloudNetwork {
        id: "google-cloud",
        name: "Google Cloud",
        asns: &[15169, 396982],
    },
    CloudNetwork {
        id: "cloudflare",
        name: "Cloudflare",
        asns: &[13335],
    },
    CloudNetwork {
        id: "akamai",
        name: "Akamai",
        asns: &[20940, 16625],
    },
    CloudNetwork {
        id: "fastly",
        name: "Fastly",
        asns: &[54113],
    },
    CloudNetwork {
        id: "oracle-cloud",
        name: "Oracle Cloud",
        asns: &[31898],
    },
    CloudNetwork {
        id: "ibm-cloud",
        name: "IBM Cloud",
        asns: &[36351],
    },
];

const RADAR: &str = "https://api.cloudflare.com/client/v4/radar";

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CloudEvent {
    pub kind: &'static str,
    pub description: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub ongoing: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CloudProvider {
    #[serde(flatten)]
    pub network: CloudNetwork,
    pub active: bool,
    pub events: Vec<CloudEvent>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudHealth {
    pub available: bool,
    pub configured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    pub providers: Vec<CloudProvider>,
    pub checked_at: String,
}

fn clip(value: &str, max: usize) -> String {
    truncate(&value.split_whitespace().collect::<Vec<_>>().join(" "), max)
}

/// Radar outage annotations and traffic anomalies, grouped by cloud provider.
pub fn group_cloud_events(outages: &[Value], anomalies: &[Value], now: i64) -> Vec<CloudProvider> {
    let asn = |v: &Value| v.as_u64().or_else(|| v.as_str()?.parse().ok());
    let mut events: Vec<(Vec<u64>, CloudEvent)> = Vec::new();
    for o in outages {
        let description = [&o["description"], &o["outage"]["outageCause"]]
            .into_iter()
            .map(string)
            .find(|s| !s.is_empty())
            .unwrap_or_else(|| "Internet outage".into());
        events.push((
            o["asns"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(asn)
                .collect(),
            CloudEvent {
                kind: "outage",
                description: clip(&description, 300),
                start: iso_from_str(&string(&o["startDate"])),
                end: iso_from_str(&string(&o["endDate"])),
                ongoing: false,
            },
        ));
    }
    for a in anomalies {
        let name = string(&a["asnDetails"]["name"]);
        let status = string(&a["status"]).to_lowercase();
        let description = format!(
            "Traffic anomaly{}{}",
            if name.is_empty() {
                String::new()
            } else {
                format!(" on {name}")
            },
            if status.is_empty() {
                String::new()
            } else {
                format!(" ({status})")
            }
        );
        events.push((
            asn(&a["asnDetails"]["asn"]).into_iter().collect(),
            CloudEvent {
                kind: "anomaly",
                description: clip(&description, 300),
                start: iso_from_str(&string(&a["startDate"])),
                end: iso_from_str(&string(&a["endDate"])),
                ongoing: false,
            },
        ));
    }
    CLOUD_NETWORKS
        .iter()
        .map(|network| {
            let mut mine: Vec<CloudEvent> = events
                .iter()
                .filter(|(asns, _)| asns.iter().any(|a| network.asns.contains(&(*a as u32))))
                .map(|(_, e)| CloudEvent {
                    ongoing: e
                        .end
                        .as_deref()
                        .and_then(parse_date)
                        .is_none_or(|end| end > now),
                    ..e.clone()
                })
                .collect();
            mine.sort_by_key(|e| {
                std::cmp::Reverse(e.start.as_deref().and_then(parse_date).unwrap_or(0))
            });
            mine.truncate(5);
            CloudProvider {
                network: *network,
                active: mine.iter().any(|e| e.ongoing),
                events: mine,
            }
        })
        .collect()
}

async fn radar(
    http: &Upstream,
    token: &str,
    path: &str,
    extra: &[(&str, &str)],
    since: &str,
    rows: &str,
) -> Result<Vec<Value>> {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(extra)
        .extend_pairs([("dateStart", since), ("format", "JSON"), ("limit", "100")])
        .finish();
    let data = http
        .json(
            &format!("{RADAR}/{path}?{query}"),
            Fetch::default()
                .timeout_ms(8000)
                .limit(2 * 1024 * 1024)
                .header("authorization", format!("Bearer {token}")),
        )
        .await?;
    match (&data["success"], data["result"][rows].as_array()) {
        (Value::Bool(true), Some(list)) => Ok(list.clone()),
        _ => Err(Error::invalid("Invalid Radar response")),
    }
}

pub async fn cloud_health(http: &Upstream, token: Option<&str>, now: i64) -> CloudHealth {
    let checked_at = iso(now);
    let Some(token) = token else {
        return CloudHealth {
            available: false,
            configured: false,
            reason: Some("Radar feed not configured"),
            providers: group_cloud_events(&[], &[], now),
            checked_at,
        };
    };
    let since = iso(now - 48 * HOUR);
    let (outages, anomalies) = tokio::join!(
        radar(
            http,
            token,
            "annotations/outages",
            &[],
            &since,
            "annotations"
        ),
        radar(
            http,
            token,
            "traffic_anomalies",
            &[("status", "VERIFIED")],
            &since,
            "trafficAnomalies"
        )
    );
    match (outages, anomalies) {
        (Ok(outages), Ok(anomalies)) => CloudHealth {
            available: true,
            configured: true,
            reason: None,
            providers: group_cloud_events(&outages, &anomalies, now),
            checked_at,
        },
        _ => CloudHealth {
            available: false,
            configured: true,
            reason: Some("Cloudflare Radar unavailable"),
            providers: group_cloud_events(&[], &[], now),
            checked_at,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn events_are_grouped_by_cloud_and_ended_ones_are_history() {
        let now = parse_date("2026-12-01T15:00:00Z").unwrap();
        let providers = group_cloud_events(
            &[
                json!({"asns": [8075], "description": "Microsoft network outage", "startDate": "2026-12-01T14:00:00Z"}),
            ],
            &[
                json!({"asnDetails": {"asn": "16509", "name": "AMAZON-02"}, "status": "VERIFIED", "startDate": "2026-11-30T10:00:00Z", "endDate": "2026-11-30T12:00:00Z"}),
                json!({"asnDetails": {"asn": 64500, "name": "OTHER"}, "startDate": "2026-12-01T14:00:00Z"}),
            ],
            now,
        );
        let find = |id| providers.iter().find(|p| p.network.id == id).unwrap();
        assert!(find("azure").active);
        assert_eq!(
            find("azure").events[0].description,
            "Microsoft network outage"
        );
        assert!(!find("aws").active);
        assert_eq!(
            find("aws").events[0].description,
            "Traffic anomaly on AMAZON-02 (verified)"
        );
        assert_eq!(providers.iter().map(|p| p.events.len()).sum::<usize>(), 2);
    }

    #[test]
    fn without_a_token_nothing_is_fetched() {
        let http =
            Upstream::with_rewrite(std::sync::Arc::new(|_: &str| "http://127.0.0.1:9/".into()));
        let health = futures_util::FutureExt::now_or_never(cloud_health(&http, None, 0)).unwrap();
        assert!(!health.configured);
        assert_eq!(health.providers.len(), 8);
        let json = serde_json::to_value(&health).unwrap();
        assert_eq!(json["providers"][1]["asns"], json!([16509, 14618]));
        assert_eq!(json["providers"][1]["id"], "aws");
    }
}
