//! The JSON and HTML status sources that are not Statuspage: Google, Apple, Better Stack,
//! Status.io (API and HTML banner), Follett and AWS Health.

use super::catalog::Service;
use super::model::{Incident, Notice, Parsed, Status, Update, worst};
use super::{field_text, home_link, plural, word};
use crate::error::{Error, Result};
use crate::json::{ident, list, number, string, truthy};
use crate::relevance::{
    GoogleLocation, aws_region_relevant, foreign_only, google_location_relevant,
};
use crate::text::{https_link, text, truncate};
use crate::time::{DAY, iso_from_json, parse_date};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

fn first_truthy<'a>(values: &[&'a Value]) -> &'a Value {
    values
        .iter()
        .copied()
        .find(|v| truthy(v))
        .unwrap_or(&Value::Null)
}

fn worst_impact(incidents: &[Incident]) -> Status {
    if incidents.is_empty() {
        Status::Operational
    } else {
        worst(incidents.iter().filter_map(|x| x.impact))
    }
}

/// Google Workspace and Google Cloud (`incidents.json`).
pub fn google(service: &Service, d: &Value) -> Result<Parsed> {
    let all = d
        .as_array()
        .ok_or_else(|| Error::invalid("Google schema changed"))?;
    let base = service
        .link_base
        .map(str::to_string)
        .unwrap_or_else(|| format!("{}/", service.homepage));
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    for x in all.iter().filter(|x| !truthy(&x["end"])) {
        let updates = list(&x["updates"]);
        let impact_text = string(&x["status_impact"]);
        // SERVICE_INFORMATION is an advisory; it is listed but doesn't degrade the service.
        let impact = if impact_text.to_uppercase().contains("SERVICE_OUTAGE")
            || matches!(
                string(&x["severity"]).to_lowercase().as_str(),
                "high" | "critical"
            ) {
            Status::Outage
        } else if impact_text.to_uppercase().contains("SERVICE_INFORMATION") {
            Status::Operational
        } else {
            Status::Degraded
        };
        let products = list(&x["affected_products"]);
        let locations = list(&x["currently_affected_locations"]);
        let item = Incident {
            id: Some(ident(&x["id"])),
            kind: Some("incident".into()),
            title: field_text(
                first_truthy(&[&x["external_desc"], &x["service_name"]]),
                300,
            ),
            body: field_text(
                first_truthy(&[
                    &x["most_recent_update"]["text"],
                    updates.first().map_or(&Value::Null, |u| &u["text"]),
                ]),
                1200,
            ),
            status: word(&Value::String(
                string(&x["most_recent_update"]["status"]).to_lowercase(),
            )),
            impact: Some(impact),
            started_at: iso_from_json(first_truthy(&[&x["begin"], &x["created"]])),
            updated_at: iso_from_json(&x["modified"]),
            url: https_link(&string(&x["uri"]), Some(&base)),
            components: products
                .iter()
                .map(|p| field_text(&p["title"], 120))
                .take(8)
                .collect(),
            component_count: products.len(),
            locations: Some(
                locations
                    .iter()
                    .map(|l| field_text(&l["title"], 80))
                    .take(8)
                    .collect(),
            ),
            updates: Some(
                updates
                    .iter()
                    .take(4)
                    .map(|u| Update {
                        status: word(&Value::String(string(&u["status"]).to_lowercase())),
                        body: field_text(&u["text"], 700),
                        at: iso_from_json(first_truthy(&[&u["when"], &u["created"]])),
                    })
                    .collect(),
            ),
            ..Incident::default()
        };
        let item = if item.title.is_empty() {
            Incident {
                title: "Service incident".into(),
                ..item
            }
        } else {
            item
        };
        let places: Vec<GoogleLocation> = locations
            .iter()
            .map(|l| match l {
                Value::Object(_) => GoogleLocation {
                    id: string(&l["id"]),
                    title: string(&l["title"]),
                },
                other => GoogleLocation {
                    id: string(other),
                    title: String::new(),
                },
            })
            .collect();
        if google_location_relevant(&places) {
            incidents.push(item);
        } else {
            let where_ = item.locations.clone().unwrap_or_default().join(", ");
            notices.push(Notice::region(
                item.title,
                format!("Affected locations: {where_}"),
                item.url,
            ));
        }
    }
    Ok(Parsed {
        status: worst_impact(&incidents),
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        ..Parsed::default()
    })
}

/// Apple system status (services with events).
pub fn apple(service: &Service, d: &Value, now: i64) -> Result<Parsed> {
    let services = d["services"]
        .as_array()
        .ok_or_else(|| Error::invalid("Apple schema changed"))?;
    let state = |e: &Value| string(&e["eventStatus"]).to_lowercase();
    // Scheduled events are announced ahead of time; they are not active yet.
    let open = |e: &Value| {
        let s = state(e);
        !s.is_empty() && !["resolved", "completed", "upcoming", "scheduled"].contains(&s.as_str())
    };
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    let mut upcoming = Vec::new();
    for x in services {
        // Only the components a school district depends on count, when the service lists them.
        if !service.only_components.is_empty()
            && !service
                .only_components
                .contains(&string(&x["serviceName"]).trim())
        {
            continue;
        }
        let events = list(&x["events"]);
        for event in &events {
            let start = number(&event["epochStartDate"]).unwrap_or(f64::NAN);
            if ["upcoming", "scheduled"].contains(&state(event).as_str())
                && start > now as f64
                && start - (now as f64) < (7 * DAY) as f64
            {
                upcoming.push(Incident {
                    kind: Some("maintenance".into()),
                    title: field_text(&x["serviceName"], 200),
                    body: field_text(&event["message"], 600),
                    impact: Some(Status::Maintenance),
                    scheduled_for: iso_from_json(&Value::from(start)),
                    url: home_link(service),
                    ..Incident::default()
                });
            }
        }
        let empty = Value::Object(Default::default());
        let event = match events.iter().copied().find(|e| open(e)) {
            Some(e) => e,
            None if truthy(&x["statusType"]) => events.first().copied().unwrap_or(&empty),
            None => continue,
        };
        let kind_text = string(first_truthy(&[&event["statusType"], &x["statusType"]]));
        let lower = kind_text.to_lowercase();
        let maintenance = lower.contains("maintenance");
        let users_affected =
            Some(field_text(&event["usersAffected"], 200)).filter(|u| !u.is_empty());
        let item = Incident {
            kind: Some(
                if maintenance {
                    "maintenance"
                } else {
                    "incident"
                }
                .into(),
            ),
            title: field_text(&x["serviceName"], 1500),
            body: field_text(first_truthy(&[&event["message"], &x["statusType"]]), 1500),
            status: word(&event["eventStatus"]),
            impact: Some(if maintenance {
                Status::Maintenance
            } else if lower.contains("outage") {
                Status::Outage
            } else {
                Status::Degraded
            }),
            started_at: iso_from_json(&event["epochStartDate"]),
            url: home_link(service),
            users_affected: users_affected.clone(),
            ..Incident::default()
        };
        if foreign_only(&[&item.body, users_affected.as_deref().unwrap_or("")]) {
            notices.push(Notice::region(
                item.title.clone(),
                truncate(&item.body, 400),
                item.url.clone(),
            ));
        } else {
            incidents.push(item);
        }
    }
    Ok(Parsed {
        status: worst_impact(&incidents),
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        upcoming: upcoming.into_iter().take(5).collect(),
        ..Parsed::default()
    })
}

/// Follett's own status API: a general status and an optional announcement.
pub fn follett(service: &Service, d: &Value) -> Result<Parsed> {
    if !truthy(&d["generalStatus"]) {
        return Err(Error::invalid("Follett schema changed"));
    }
    let status = match d["generalStatus"].as_str() {
        Some("ok") => Status::Operational,
        Some("issues") => Status::Degraded,
        Some("maintenance") => Status::Maintenance,
        _ => Status::Unknown,
    };
    let incidents = if truthy(&d["systemMessage"]) {
        vec![Incident {
            kind: Some("incident".into()),
            title: "Provider announcement".into(),
            body: field_text(&d["systemMessage"], 1500),
            impact: Some(Status::Degraded),
            url: home_link(service),
            ..Incident::default()
        }]
    } else {
        Vec::new()
    };
    Ok(Parsed {
        status,
        incidents,
        ..Parsed::default()
    })
}

/// Better Stack status pages (`index.json`).
pub fn betterstack(service: &Service, d: &Value, now: i64) -> Result<Parsed> {
    let state = string(&d["data"]["attributes"]["aggregate_state"]);
    if !truthy(&d["data"]["attributes"]["aggregate_state"]) {
        return Err(Error::invalid("Better Stack schema changed"));
    }
    let included = list(&d["included"]);
    let updates_for = |id: &str| {
        let mut updates: Vec<&Value> = included
            .iter()
            .copied()
            .filter(|x| {
                x["type"] == "status_update" && {
                    let report = &x["attributes"]["status_report_id"];
                    let report = if report.is_null() {
                        &x["relationships"]["status_report"]["data"]["id"]
                    } else {
                        report
                    };
                    string(report) == id
                }
            })
            .collect();
        let published = |u: &Value| parse_date(&string(&u["attributes"]["published_at"]));
        // Newest first; undated updates keep their place relative to each other.
        updates.sort_by(|a, b| match (published(a), published(b)) {
            (Some(x), Some(y)) => y.cmp(&x),
            _ => std::cmp::Ordering::Equal,
        });
        updates
    };
    let reports: Vec<&Value> = included
        .iter()
        .copied()
        .filter(|x| {
            x["type"] == "status_report"
                && truthy(&x["attributes"]["aggregate_state"])
                && x["attributes"]["aggregate_state"] != "resolved"
        })
        .collect();
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    let mut upcoming = Vec::new();
    let mut explained: Vec<String> = Vec::new();
    for r in reports {
        let a = &r["attributes"];
        let updates = updates_for(&string(&r["id"]));
        let latest = updates.first();
        let item = Incident {
            id: Some(ident(&r["id"])),
            kind: Some(
                if a["report_type"] == "maintenance" {
                    "maintenance"
                } else {
                    "incident"
                }
                .into(),
            ),
            title: field_text(&a["title"], 300),
            body: latest
                .map(|u| field_text(&u["attributes"]["message"], 1200))
                .unwrap_or_default(),
            status: word(&a["aggregate_state"]),
            impact: Some(Status::impact(&string(&a["aggregate_state"]))),
            started_at: iso_from_json(&a["starts_at"]),
            updated_at: latest.and_then(|u| iso_from_json(&u["attributes"]["published_at"])),
            scheduled_until: iso_from_json(&a["ends_at"]),
            url: home_link(service),
            updates: Some(
                updates
                    .iter()
                    .take(4)
                    .map(|u| Update {
                        status: None,
                        body: field_text(&u["attributes"]["message"], 700),
                        at: iso_from_json(&u["attributes"]["published_at"]),
                    })
                    .collect(),
            ),
            ..Incident::default()
        };
        let starts = parse_date(&string(&a["starts_at"]));
        if starts.is_some_and(|s| s > now) {
            if starts.is_some_and(|s| s - now < 7 * DAY)
                && !foreign_only(&[&item.title, &item.body])
            {
                upcoming.push(item);
            }
            continue;
        }
        if foreign_only(&[&item.title, &item.body]) {
            for affected in list(&a["affected_resources"]) {
                explained.push(ident(&affected["status_page_resource_id"]));
            }
            let body = if item.body.is_empty() {
                "Outside the United States — no impact expected for US users.".to_string()
            } else {
                item.body.clone()
            };
            notices.push(Notice::region(item.title, body, item.url));
        } else {
            incidents.push(item);
        }
    }
    // A monitored resource that is down and not covered by a foreign-only report still
    // counts, even when the provider posted no report about it.
    let resources: Vec<&Value> = included
        .iter()
        .copied()
        .filter(|x| x["type"] == "status_page_resource")
        .collect();
    let unexplained: Vec<Status> = resources
        .iter()
        .filter(|x| {
            let s = &x["attributes"]["status"];
            !(s.is_null() || s == "operational" || s == "not_monitored")
                && !explained.contains(&ident(&x["id"]))
        })
        .map(|x| Status::impact(&string(&x["attributes"]["status"])))
        .collect();
    let resource_state = (!unexplained.is_empty()).then(|| worst(unexplained));
    let result = if !incidents.is_empty() {
        worst(
            incidents
                .iter()
                .filter_map(|x| x.impact)
                .chain(resource_state),
        )
    } else if let Some(state) = resource_state {
        state
    } else if !resources.is_empty()
        || (!notices.is_empty() && Status::from_word(&state) != Status::Outage)
    {
        Status::Operational
    } else {
        Status::from_word(&state)
    };
    Ok(Parsed {
        status: result,
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        upcoming: upcoming.into_iter().take(5).collect(),
        ..Parsed::default()
    })
}

/// Status.io's public API (Mimecast).
pub fn statusio(service: &Service, d: &Value) -> Result<Parsed> {
    let code = number(&d["result"]["status_overall"]["status_code"]).unwrap_or(0.0);
    if code == 0.0 {
        return Err(Error::invalid("Status.io schema changed"));
    }
    let incidents = list(&d["result"]["incidents"])
        .into_iter()
        .filter(|x| {
            !["resolved", "postmortem"].contains(&string(&x["status"]).to_lowercase().as_str())
        })
        .take(8)
        .map(|x| {
            let messages = list(&x["messages"]);
            let last = messages.last();
            let components = list(&x["components_affected"]);
            let title = first_truthy(&[&x["name"], &x["title"]]);
            Incident {
                id: Some(ident(first_truthy(&[&x["_id"], &x["id"]]))),
                kind: Some("incident".into()),
                title: if truthy(title) {
                    field_text(title, 300)
                } else {
                    "Service incident".into()
                },
                body: field_text(
                    first_truthy(&[
                        last.map_or(&Value::Null, |m| &m["details"]),
                        &x["description"],
                    ]),
                    1500,
                ),
                status: word(&x["status"]),
                impact: Some(Status::Degraded),
                started_at: iso_from_json(&x["datetime_open"]),
                updated_at: last.and_then(|m| iso_from_json(&m["datetime"])),
                url: home_link(service),
                components: components
                    .iter()
                    .map(|c| field_text(&c["name"], 120))
                    .take(8)
                    .collect(),
                component_count: components.len(),
                ..Incident::default()
            }
        });
    let maintenance = list(&d["result"]["maintenance"]["active"])
        .into_iter()
        .take(4)
        .map(|x| Incident {
            id: Some(string(&x["_id"])),
            kind: Some("maintenance".into()),
            title: field_text(&x["name"], 300),
            body: list(&x["messages"])
                .last()
                .map(|m| field_text(&m["details"], 1500))
                .unwrap_or_default(),
            status: Some("in progress".into()),
            impact: Some(Status::Maintenance),
            started_at: iso_from_json(&x["datetime_start"]),
            scheduled_until: iso_from_json(&x["datetime_end"]),
            url: home_link(service),
            ..Incident::default()
        });
    let status = match code as i64 {
        100 => Status::Operational,
        200 => Status::Maintenance,
        300 => Status::Degraded,
        400 | 500 | 600 => Status::Outage,
        _ => Status::Unknown,
    };
    Ok(Parsed {
        status,
        incidents: incidents.chain(maintenance).take(8).collect(),
        ..Parsed::default()
    })
}

static AWS_ARN_REGION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^arn:aws:health:([^:]*):").unwrap());

/// AWS Health (`/public/currentevents`): open events with region and status.
pub fn aws(service: &Service, d: &Value) -> Result<Parsed> {
    let events = d
        .as_array()
        .ok_or_else(|| Error::invalid("AWS schema changed"))?;
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    for e in events {
        let code = string(&e["status"]);
        if code == "0" {
            continue;
        }
        let arn = string(&e["arn"]);
        let region = AWS_ARN_REGION
            .captures(&arn)
            .map(|c| c[1].to_string())
            .unwrap_or_default();
        let mut log = list(&e["event_log"]);
        log.sort_by(|a, b| {
            let t = |v: &Value| number(&v["timestamp"]).unwrap_or(f64::NAN);
            t(b).partial_cmp(&t(a)).unwrap_or(std::cmp::Ordering::Equal)
        });
        let services: Vec<String> = e["impacted_services"]
            .as_object()
            .map(|m| {
                m.values()
                    .map(|s| field_text(&s["service_name"], 120))
                    .collect()
            })
            .unwrap_or_default();
        let latest = log.first();
        let summary = field_text(
            first_truthy(&[
                latest.map_or(&Value::Null, |l| &l["summary"]),
                &e["summary"],
            ]),
            200,
        );
        let region_name = field_text(
            if truthy(&e["region_name"]) {
                &e["region_name"]
            } else {
                &Value::Null
            },
            60,
        );
        let region_label = if region_name.is_empty() {
            text(&region, 60)
        } else {
            region_name
        };
        let item = Incident {
            id: Some(arn.clone()),
            kind: Some("incident".into()),
            title: format!(
                "{} · {}: {}",
                field_text(&e["service_name"], 120),
                region_label,
                summary
            ),
            body: latest
                .map(|l| field_text(&l["message"], 1200))
                .unwrap_or_default(),
            impact: Some(match code.as_str() {
                "3" => Status::Outage,
                "2" => Status::Degraded,
                _ => Status::Operational,
            }),
            started_at: iso_from_json(&e["date"]),
            updated_at: latest.and_then(|l| iso_from_json(&l["timestamp"])),
            url: home_link(service),
            component_count: services.len(),
            components: services.into_iter().take(8).collect(),
            region: Some(region_label.clone()),
            updates: Some(
                log.iter()
                    .take(4)
                    .map(|u| Update {
                        status: None,
                        body: field_text(&u["message"], 700),
                        at: iso_from_json(&u["timestamp"]),
                    })
                    .collect(),
            ),
            ..Incident::default()
        };
        if aws_region_relevant(&region, &string(&e["region_name"])) {
            incidents.push(item);
        } else {
            notices.push(Notice::region(
                format!("{region_label} region: {summary}"),
                format!(
                    "{} affected outside the US. {}",
                    plural(item.component_count, "AWS service"),
                    truncate(&item.body, 300)
                ),
                item.url,
            ));
        }
    }
    Ok(Parsed {
        status: worst_impact(&incidents),
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        ..Parsed::default()
    })
}

#[cfg(test)]
mod tests {
    use crate::providers::catalog::service;
    use crate::providers::model::Status;
    use crate::providers::parse_provider;
    use serde_json::json;

    const NOW: i64 = 1_795_968_000_000; // 2026-11-29T16:00:00Z

    fn parse(id: &str, body: &str) -> crate::error::Result<crate::providers::model::Parsed> {
        parse_provider(service(id).unwrap(), body, NOW)
    }

    #[test]
    fn missing_schemas_are_errors() {
        for id in [
            "google-workspace",
            "apple-services",
            "follett",
            "quad9",
            "mimecast",
        ] {
            assert!(parse(id, "{}").is_err(), "{id}");
        }
    }

    #[test]
    fn healthy_and_active_states() {
        assert_eq!(
            parse("google-workspace", "[]").unwrap().status,
            Status::Operational
        );
        assert_eq!(
            parse("google-workspace", r#"[{"severity":"high"}]"#)
                .unwrap()
                .status,
            Status::Outage
        );
        assert_eq!(
            parse("google-workspace", r#"[{"end":"2026-09-20"}]"#)
                .unwrap()
                .status,
            Status::Operational
        );
        assert_eq!(
            parse(
                "apple-services",
                r#"jsonCallback({"services":[{"events":[{"eventStatus":"resolved"}]}]});"#
            )
            .unwrap()
            .status,
            Status::Operational
        );
        assert_eq!(
            parse(
                "apple-services",
                r#"{"services":[{"serviceName":"iCloud Drive","events":[{"eventStatus":"ongoing"}]}]}"#
            )
            .unwrap()
            .status,
            Status::Degraded
        );
        assert_eq!(
            parse("follett", r#"{"generalStatus":"issues"}"#)
                .unwrap()
                .status,
            Status::Degraded
        );
        assert_eq!(
            parse(
                "quad9",
                r#"{"data":{"attributes":{"aggregate_state":"downtime"}}}"#
            )
            .unwrap()
            .status,
            Status::Outage
        );
        assert_eq!(
            parse(
                "mimecast",
                r#"{"result":{"status_overall":{"status_code":100}}}"#
            )
            .unwrap()
            .status,
            Status::Operational
        );
        assert_eq!(
            parse(
                "mimecast",
                r#"{"result":{"status_overall":{"status_code":300}}}"#
            )
            .unwrap()
            .status,
            Status::Degraded
        );
        assert_eq!(
            parse(
                "i-ready",
                r#"{"result":{"status_overall":{"status_code":100}}}"#
            )
            .unwrap()
            .status,
            Status::Operational
        );
        assert!(parse("i-ready", "<html>Access denied</html>").is_err());
    }

    #[test]
    fn apple_json_jsonp_and_parentheses_in_names() {
        let body = r#"{"drMessage":null,"services":[{"serviceName":"iCloud Web Apps (iCloud.com)","redirectUrl":null,"events":[]},{"serviceName":"Weather","events":[]}],"drpost":false}"#;
        assert_eq!(
            parse("apple-services", body).unwrap().status,
            Status::Operational
        );
        assert_eq!(
            parse("apple-services", &format!("jsonCallback({body});"))
                .unwrap()
                .status,
            Status::Operational
        );
        assert_eq!(
            parse("apple-services", &format!("\u{feff}  {body}\n"))
                .unwrap()
                .status,
            Status::Operational
        );
        assert!(parse("apple-services", "<html>(maintenance)</html>").is_err());
    }

    #[test]
    fn apple_scheduled_events_are_upcoming_and_foreign_events_are_notices() {
        let feed = json!({"services": [
            {"serviceName": "iCloud Drive", "events": [{"eventStatus": "upcoming", "statusType": "Maintenance", "epochStartDate": NOW + 86_400_000, "message": "Scheduled maintenance"}]},
            {"serviceName": "Apple School Manager", "events": [{"eventStatus": "ongoing", "statusType": "Issue", "epochStartDate": NOW - 3_600_000, "message": "Some users may be affected", "usersAffected": "Users in China mainland"}]}
        ]});
        let result = parse("apple-services", &format!("jsonCallback({feed});")).unwrap();
        assert_eq!(result.status, Status::Operational);
        assert_eq!(result.upcoming[0].title, "iCloud Drive");
        assert_eq!(result.notices[0].title, "Apple School Manager");
    }

    #[test]
    fn apple_keeps_only_school_components() {
        let feed = |names: &[&str]| {
            let services: Vec<_> = names
                .iter()
                .map(|n| json!({"serviceName": n, "events": [{"eventStatus": "ongoing"}]}))
                .collect();
            json!({ "services": services }).to_string()
        };
        assert_eq!(
            parse("apple-services", &feed(&["Apple Music", "Wallet"]))
                .unwrap()
                .status,
            Status::Operational
        );
        let school = parse(
            "apple-services",
            &feed(&["Apple Music", "Apple School Manager"]),
        )
        .unwrap();
        assert_eq!(school.status, Status::Degraded);
        assert_eq!(school.incidents.len(), 1);
        let developer = parse(
            "apple-developer",
            &feed(&["App Store Connect", "APNS", "Device Enrollment Program"]),
        )
        .unwrap();
        let titles: Vec<_> = developer
            .incidents
            .iter()
            .map(|x| x.title.as_str())
            .collect();
        assert_eq!(titles, ["APNS", "Device Enrollment Program"]);
    }

    #[test]
    fn better_stack_foreign_notices_do_not_change_status() {
        let mut page = json!({
            "data": {"attributes": {"aggregate_state": "maintenance"}},
            "included": [
                {"type": "status_page_resource", "id": "1", "attributes": {"status": "maintenance"}},
                {"type": "status_report", "id": "9", "attributes": {
                    "title": "Quad9 No Longer Serving French Users", "report_type": "maintenance",
                    "starts_at": "2026-11-24T08:00:00Z", "aggregate_state": "maintenance",
                    "affected_resources": [{"status_page_resource_id": "1", "status": "maintenance"}]
                }}
            ]
        });
        let result = parse("quad9", &page.to_string()).unwrap();
        assert_eq!(result.status, Status::Operational);
        assert_eq!(
            result.notices[0].title,
            "Quad9 No Longer Serving French Users"
        );
        page["included"][1]["attributes"]["title"] = json!("Resolver latency for all users");
        assert_eq!(
            parse("quad9", &page.to_string()).unwrap().status,
            Status::Maintenance
        );
        // A foreign notice must not hide downtime on a resource it doesn't cover.
        page["included"][1]["attributes"]["title"] = json!("Resolver issues in Frankfurt");
        page["included"]
            .as_array_mut()
            .unwrap()
            .push(json!({"type": "status_page_resource", "id": "2", "attributes": {"status": "downtime"}}));
        page["data"]["attributes"]["aggregate_state"] = json!("downtime");
        assert_eq!(
            parse("quad9", &page.to_string()).unwrap().status,
            Status::Outage
        );
    }

    #[test]
    fn aws_events_decide_status_by_region() {
        let mut events = json!([{
            "date": "1772369485", "arn": "arn:aws:health:me-central-1::event/X", "region_name": "UAE",
            "status": "3", "service_name": "Multiple services", "summary": "Region Availability",
            "event_log": [{"summary": "Increased Error Rates", "message": "Investigating", "status": 1, "timestamp": 1772369485}],
            "impacted_services": {"a": {"service_name": "Amazon S3"}}
        }]);
        let abroad = parse("aws", &events.to_string()).unwrap();
        assert_eq!(abroad.status, Status::Operational);
        assert!(abroad.notices[0].title.contains("UAE"));
        events[0]["arn"] = json!("arn:aws:health:us-east-1::event/Y");
        events[0]["region_name"] = json!("N. Virginia");
        let home = parse("aws", &events.to_string()).unwrap();
        assert_eq!(home.status, Status::Outage);
        assert_eq!(home.incidents[0].components, ["Amazon S3"]);
        assert_eq!(
            home.incidents[0].title,
            "Multiple services · N. Virginia: Increased Error Rates"
        );
    }
}
