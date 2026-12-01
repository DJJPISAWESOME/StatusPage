//! Adobe Creative Cloud: two documents, the service registry (which products belong to
//! Creative Cloud) and the event list. Adobe's WAF is not bypassed by impersonating a
//! browser; if it blocks the check, the failure is reported as such.

use super::catalog::Service;
use super::home_link;
use super::model::{Incident, Parsed, Status, worst};
use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::json::{string, truthy};
use crate::pattern::js;
use crate::text::text;
use crate::time::iso_from_str;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub const EVENTS_URL: &str = "https://data.status.adobe.com/adobestatus/StatusEvents";

static CLOSED: LazyLock<Regex> = LazyLock::new(|| {
    js(
        "resolved|closed|completed|dismissed|cancelled|canceled",
        true,
    )
});
static NOT_STARTED: LazyLock<Regex> = LazyLock::new(|| js("scheduled|pending|approved", true));

pub async fn fetch(service: &Service, http: &Upstream) -> Result<Parsed> {
    let timeout = service.timeout_ms();
    let events = http
        .json(
            EVENTS_URL,
            Fetch::default()
                .limit(16 * 1024 * 1024)
                .timeout_ms(timeout)
                .accept("application/json"),
        )
        .await?;
    let registry = http
        .json(
            service.url,
            Fetch::default().limit(4 * 1024 * 1024).timeout_ms(timeout),
        )
        .await?;
    parse(service, &registry, &events)
}

pub fn parse(service: &Service, registry: &Value, events: &Value) -> Result<Parsed> {
    let schema = || Error::invalid("Adobe schema changed");
    let creative_cloud = registry["clouds"]
        .as_object()
        .and_then(|clouds| {
            clouds
                .values()
                .find(|x| string(&x["name"]).to_lowercase().contains("creative cloud"))
        })
        .filter(|cc| truthy(&cc["id"]))
        .ok_or_else(schema)?;
    let cc_id = string(&creative_cloud["id"]);
    let cc_products: Vec<String> = creative_cloud["cloudProducts"]
        .as_array()
        .map(|p| p.iter().map(string).collect())
        .unwrap_or_default();
    if !truthy(&events["incidentEvent"]) && !truthy(&events["maintenanceEvent"]) {
        return Err(schema());
    }
    let mut active = Vec::new();
    let groups = [
        (Status::Degraded, &events["incidentEvent"]["incidents"]),
        (
            Status::Maintenance,
            &events["maintenanceEvent"]["maintenance"],
        ),
    ];
    for (kind, items) in groups {
        let Some(items) = items.as_object() else {
            continue;
        };
        for item in items.values() {
            let in_cloud = item["clouds"]
                .as_object()
                .is_some_and(|clouds| clouds.contains_key(&cc_id));
            if !in_cloud {
                continue;
            }
            let products: Vec<&Value> = item["products"]
                .as_object()
                .map(|p| p.values().collect())
                .unwrap_or_default();
            let targets = if products.is_empty() {
                vec![item]
            } else {
                products.clone()
            };
            for product in targets {
                if !products.is_empty() && !cc_products.contains(&string(&product["id"])) {
                    continue;
                }
                let history_source = if truthy(&product["history"]) {
                    &product["history"]
                } else {
                    &item["history"]
                };
                let mut history: Vec<(&String, &Value)> = history_source
                    .as_object()
                    .map(|h| h.iter().collect())
                    .unwrap_or_default();
                // Newest first by the numeric timestamp keys.
                history.sort_by(|a, b| {
                    let n = |k: &str| k.parse::<f64>().unwrap_or(f64::NAN);
                    n(b.0)
                        .partial_cmp(&n(a.0))
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
                let latest = history.first().map_or(item, |(_, v)| *v);
                let state = string(&latest["status"]);
                if CLOSED.is_match(&state) {
                    continue;
                }
                if state.is_empty() {
                    return Err(Error::invalid("Adobe event schema changed"));
                }
                if kind == Status::Maintenance && NOT_STARTED.is_match(&state) {
                    continue;
                }
                let title = [&product["name"], &item["headline"], &item["name"]]
                    .into_iter()
                    .find(|v| truthy(v))
                    .map(string)
                    .unwrap_or_else(|| "Adobe Creative Cloud".into());
                let body = if truthy(&latest["description"]) {
                    string(&latest["description"])
                } else {
                    let impact = if truthy(&latest["operationsImpact"]) {
                        string(&latest["operationsImpact"])
                    } else {
                        kind.as_str().to_string()
                    };
                    format!("{state} · {impact}")
                };
                active.push(Incident {
                    kind: Some(
                        if kind == Status::Maintenance {
                            "maintenance"
                        } else {
                            "incident"
                        }
                        .into(),
                    ),
                    impact: Some(kind),
                    title: text(&title, 1500),
                    body: text(&body, 1500),
                    started_at: history.last().and_then(|(k, _)| iso_from_str(k)),
                    updated_at: history.first().and_then(|(k, _)| iso_from_str(k)),
                    url: home_link(service),
                    ..Incident::default()
                });
            }
        }
    }
    Ok(Parsed {
        status: if active.is_empty() {
            Status::Operational
        } else {
            worst(active.iter().filter_map(|x| x.impact))
        },
        incidents: active.into_iter().take(8).collect(),
        ..Parsed::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::catalog::service;
    use serde_json::json;

    #[test]
    fn product_histories_ignore_dismissed_events() {
        let svc = service("adobe-cc").unwrap();
        let registry = json!({"clouds": {"cc": {"id": "cc", "name": "Creative Cloud", "cloudProducts": ["ps"]}}});
        let mut events = json!({
            "incidentEvent": {"incidents": {"a": {
                "clouds": {"cc": {}},
                "products": {"ps": {"id": "ps", "name": "Photoshop", "history": {"1": {"status": "Open"}, "2": {"status": "Dismissed"}}}}
            }}},
            "maintenanceEvent": {"maintenance": {}}
        });
        assert_eq!(
            parse(svc, &registry, &events).unwrap().status,
            Status::Operational
        );
        events["incidentEvent"]["incidents"]["a"]["products"]["ps"]["history"]["3"] =
            json!({"status": "Open", "operationsImpact": "Availability"});
        let result = parse(svc, &registry, &events).unwrap();
        assert_eq!(result.status, Status::Degraded);
        assert_eq!(result.incidents[0].title, "Photoshop");
        assert_eq!(result.incidents[0].body, "Open · Availability");
        assert!(parse(svc, &json!({}), &events).is_err());
        assert!(parse(svc, &registry, &json!({})).is_err());
    }
}
