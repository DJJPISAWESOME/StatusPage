//! Atlassian Statuspage (`/api/v2/summary.json`), used by most services.

use super::catalog::Service;
use super::model::{Affected, Component, Incident, Notice, Parsed, Status, Update, worst};
use super::{field_text, link, plural, word};
use crate::error::{Error, Result};
use crate::json::{ident, list, string, truthy};
use crate::relevance::{component_relevant, foreign_only};
use crate::time::{DAY, iso_from_json, parse_date};
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::LazyLock;

// Continent groups on a CDN status page are individual data centers. One rerouted data
// center does not mean the service is degraded for its users.
static POP_GROUP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(north america|europe|asia|africa|middle east|oceania|latin america.*|south america|asia pacific)$").unwrap()
});

fn incident(x: &Value, kind: &str) -> Incident {
    let updates = list(&x["incident_updates"]);
    let mut names: Vec<String> = Vec::new();
    for c in list(&x["components"]) {
        let name = field_text(&c["name"], 120);
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    let first_truthy = |keys: &[&str]| {
        keys.iter()
            .map(|k| &x[*k])
            .find(|v| truthy(v))
            .and_then(iso_from_json)
    };
    Incident {
        id: Some(ident(&x["id"])),
        kind: Some(kind.into()),
        title: if truthy(&x["name"]) {
            field_text(&x["name"], 300)
        } else {
            "Service incident".into()
        },
        body: updates
            .first()
            .map(|u| field_text(&u["body"], 1500))
            .unwrap_or_default(),
        status: word(&x["status"]),
        impact: Some(if kind == "maintenance" {
            Status::Maintenance
        } else {
            Status::impact(&string(&x["impact"]))
        }),
        started_at: first_truthy(&["started_at", "scheduled_for", "created_at"]),
        updated_at: iso_from_json(&x["updated_at"]),
        scheduled_for: iso_from_json(&x["scheduled_for"]),
        scheduled_until: iso_from_json(&x["scheduled_until"]),
        url: link(&x["shortlink"]),
        component_count: names.len(),
        components: names.into_iter().take(8).collect(),
        component_ids: Some(
            list(&x["components"])
                .into_iter()
                .take(300)
                .map(|c| ident(&c["id"]))
                .filter(|id| !id.is_empty())
                .collect(),
        ),
        updates: Some(
            updates
                .into_iter()
                .take(4)
                .map(|u| Update {
                    status: word(&u["status"]),
                    body: field_text(&u["body"], 700),
                    at: [&u["display_at"], &u["created_at"]]
                        .into_iter()
                        .find(|v| truthy(v))
                        .and_then(iso_from_json),
                })
                .collect(),
        ),
        ..Incident::default()
    }
}

pub fn parse(service: &Service, d: &Value, now: i64) -> Result<Parsed> {
    let indicator = d["status"]["indicator"]
        .as_str()
        .ok_or_else(|| Error::invalid("Statuspage schema changed"))?;
    let all = list(&d["components"]);
    let by_id: HashMap<String, &Value> = all.iter().map(|c| (string(&c["id"]), *c)).collect();
    let group_of = |c: &Value| -> String {
        if !truthy(&c["group_id"]) {
            return String::new();
        }
        by_id
            .get(&string(&c["group_id"]))
            .map(|g| string(&g["name"]))
            .unwrap_or_default()
    };
    let is_pop = |c: &Value| service.points_of_presence && POP_GROUP.is_match(&group_of(c));
    let relevant = |c: &Value| component_relevant(&string(&c["name"]), &group_of(c));
    let status_of = |c: &Value| Status::from_word(&string(&c["status"]));

    let leaves: Vec<&Value> = all
        .iter()
        .copied()
        .filter(|c| !truthy(&c["group"]))
        .collect();
    let affected: Vec<&Value> = leaves
        .iter()
        .copied()
        .filter(|c| status_of(c) != Status::Operational)
        .collect();
    let impacting: Vec<&Value> = affected
        .iter()
        .copied()
        .filter(|c| relevant(c) && !is_pop(c))
        .collect();

    let mut notices = Vec::new();
    let us_pops: Vec<&Value> = affected
        .iter()
        .copied()
        .filter(|c| is_pop(c) && relevant(c))
        .collect();
    if !us_pops.is_empty() {
        let names: Vec<String> = us_pops
            .iter()
            .take(10)
            .map(|c| field_text(&c["name"], 80))
            .collect();
        let more = if us_pops.len() > 10 {
            format!(" · +{} more", us_pops.len() - 10)
        } else {
            String::new()
        };
        notices.push(Notice {
            kind: "pop".into(),
            title: format!(
                "{} rerouted or in maintenance",
                plural(us_pops.len(), "US data center")
            ),
            body: format!(
                "{}{more}. Traffic is normally served from nearby locations.",
                names.join(" · ")
            ),
            url: None,
        });
    }
    let abroad: Vec<&Value> = affected.iter().copied().filter(|c| !relevant(c)).collect();
    if !abroad.is_empty() {
        // Count per group, largest first; ties keep first-seen order.
        let mut groups: Vec<(String, usize)> = Vec::new();
        for c in &abroad {
            let mut g = group_of(c);
            if g.is_empty() {
                g = "Other regions".into();
            }
            match groups.iter_mut().find(|(name, _)| *name == g) {
                Some(entry) => entry.1 += 1,
                None => groups.push((g, 1)),
            }
        }
        groups.sort_by_key(|g| std::cmp::Reverse(g.1));
        notices.push(Notice {
            kind: "region".into(),
            title: format!(
                "{} outside the US affected",
                plural(abroad.len(), "component")
            ),
            body: groups
                .iter()
                .map(|(g, n)| format!("{g} {n}"))
                .collect::<Vec<_>>()
                .join(" · "),
            url: None,
        });
    }

    let touches_us = |x: &Value| {
        let comps: Vec<&Value> = list(&x["components"])
            .into_iter()
            .map(|c| by_id.get(&string(&c["id"])).copied().unwrap_or(c))
            .collect();
        if comps.is_empty() {
            let first_update = &x["incident_updates"][0]["body"];
            return !foreign_only(&[&string(&x["name"]), &string(first_update)]);
        }
        comps.iter().any(|c| relevant(c) && !is_pop(c))
    };
    let state_is = |x: &Value, states: &[&str]| states.contains(&string(&x["status"]).as_str());
    let active_incidents: Vec<&Value> = list(&d["incidents"])
        .into_iter()
        .filter(|x| state_is(x, &["investigating", "identified", "monitoring"]))
        .collect();
    let maintenances = list(&d["scheduled_maintenances"]);

    let mut incidents = Vec::new();
    let mut states: Vec<Status> = impacting.iter().map(|c| status_of(c)).collect();
    for x in &active_incidents {
        if touches_us(x) {
            incidents.push(incident(x, "incident"));
            states.push(Status::impact(&string(&x["impact"])));
        } else {
            notices.push(Notice::region(
                field_text(&x["name"], 300),
                field_text(&x["incident_updates"][0]["body"], 400),
                link(&x["shortlink"]),
            ));
        }
    }
    for x in maintenances
        .iter()
        .filter(|x| state_is(x, &["in_progress", "verifying"]))
    {
        if touches_us(x) {
            incidents.push(incident(x, "maintenance"));
            states.push(Status::Maintenance);
        }
    }
    let upcoming: Vec<Incident> = maintenances
        .iter()
        .filter(|x| {
            state_is(x, &["scheduled"])
                && parse_date(&string(&x["scheduled_for"])).is_some_and(|at| at - now < 7 * DAY)
                && touches_us(x)
        })
        .take(5)
        .map(|x| incident(x, "maintenance"))
        .collect();

    // Without component data the page-wide indicator is the only signal available.
    let filtered_away = !active_incidents.is_empty() && incidents.is_empty();
    if leaves.is_empty() && !filtered_away {
        states.push(Status::from_word(indicator));
    }
    let result = if states.is_empty() {
        Status::Operational
    } else {
        worst(states)
    };
    let scope = (indicator != "none" && result == Status::Operational && !leaves.is_empty())
        .then(|| "United States".to_string());
    Ok(Parsed {
        status: result,
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        upcoming,
        affected: Some(
            impacting
                .iter()
                .take(12)
                .map(|c| Affected {
                    name: field_text(&c["name"], 120),
                    status: status_of(c),
                })
                .collect(),
        ),
        affected_count: Some(impacting.len()),
        components: Some(
            all.iter()
                .take(1000)
                .map(|c| Component {
                    id: ident(&c["id"]),
                    name: field_text(&c["name"], 200),
                    status: status_of(c),
                    group: truthy(&c["group"]),
                    group_id: Some(ident(&c["group_id"])).filter(|g| !g.is_empty()),
                })
                .collect(),
        ),
        scope,
        note: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::catalog::service;
    use crate::providers::parse_provider;
    use serde_json::json;

    const NOW: i64 = 1_795_968_000_000; // 2026-11-29T16:00:00Z

    fn parse(id: &str, page: Value) -> Parsed {
        parse_provider(service(id).unwrap(), &page.to_string(), NOW).unwrap()
    }

    #[test]
    fn missing_schema_never_implies_operational() {
        let svc = service("openai").unwrap();
        assert!(parse_provider(svc, "{}", NOW).is_err());
        assert_eq!(
            parse("openai", json!({"status": {"indicator": "unrecognized"}})).status,
            Status::Unknown
        );
    }

    #[test]
    fn active_incidents_components_and_maintenance() {
        let resolved = json!({"status": {"indicator": "none"}, "incidents": [{"status": "resolved", "impact": "major"}]});
        assert_eq!(parse("openai", resolved).status, Status::Operational);
        let open = parse(
            "openai",
            json!({"status": {"indicator": "none"}, "incidents": [{"name": "Outage", "status": "investigating", "impact": "major", "incident_updates": [{"body": "Working on it"}]}]}),
        );
        assert_eq!(open.status, Status::Outage);
        assert_eq!(open.incidents[0].body, "Working on it");
        let maintenance = json!({"status": {"indicator": "none"}, "scheduled_maintenances": [{"status": "in_progress", "name": "Work"}]});
        assert_eq!(parse("openai", maintenance).status, Status::Maintenance);
        let component =
            json!({"status": {"indicator": "none"}, "components": [{"status": "partial_outage"}]});
        assert_eq!(parse("openai", component).status, Status::Degraded);
    }

    #[test]
    fn foreign_and_data_center_issues_become_notices() {
        let components = json!([
            {"id": "na", "name": "North America", "group": true, "status": "partial_outage"},
            {"id": "as", "name": "Asia", "group": true, "status": "partial_outage"},
            {"id": "core", "name": "Cloudflare Sites and Services", "group": true, "status": "operational"},
            {"id": "abq", "name": "Albuquerque, United States - (ABQ)", "status": "partial_outage", "group_id": "na"},
            {"id": "amd", "name": "Ahmedabad, India - (AMD)", "status": "partial_outage", "group_id": "as"},
            {"id": "w", "name": "Workers", "status": "operational", "group_id": "core"}
        ]);
        let page = json!({"status": {"indicator": "minor"}, "components": components, "incidents": [], "scheduled_maintenances": []});
        let quiet = parse("cloudflare", page.clone());
        assert_eq!(quiet.status, Status::Operational);
        assert_eq!(quiet.scope.as_deref(), Some("United States"));
        let kinds: Vec<&str> = quiet.notices.iter().map(|n| n.kind.as_str()).collect();
        assert_eq!(kinds, ["pop", "region"]);
        assert!(quiet.notices[0].body.contains("Albuquerque"));

        let incident = json!({
            "id": "x", "name": "**Workers errors**", "status": "identified", "impact": "major",
            "created_at": "2026-11-29T15:00:00Z", "updated_at": "2026-11-29T15:30:00Z",
            "shortlink": "https://stspg.io/abc", "components": [{"id": "w", "name": "Workers"}],
            "incident_updates": [
                {"status": "identified", "body": "Fix &amp; rollout under way", "display_at": "2026-11-29T15:30:00Z"},
                {"status": "investigating", "body": "Looking", "display_at": "2026-11-29T15:00:00Z"}
            ]
        });
        let mut loud_page = page.clone();
        loud_page["incidents"] = json!([incident.clone()]);
        let loud = parse("cloudflare", loud_page);
        assert_eq!(loud.status, Status::Outage);
        let item = &loud.incidents[0];
        assert_eq!(item.title, "Workers errors");
        assert_eq!(item.body, "Fix & rollout under way");
        assert_eq!(item.status.as_deref(), Some("identified"));
        assert_eq!(item.started_at.as_deref(), Some("2026-11-29T15:00:00.000Z"));
        assert_eq!(item.url.as_deref(), Some("https://stspg.io/abc"));
        assert_eq!(item.components, ["Workers"]);
        assert_eq!(item.updates.as_ref().unwrap().len(), 2);

        let mut abroad_incident = incident;
        abroad_incident["name"] = json!("Rerouting in Mumbai");
        abroad_incident["components"] = json!([{"id": "amd"}]);
        let mut abroad_page = page;
        abroad_page["incidents"] = json!([abroad_incident]);
        let abroad = parse("cloudflare", abroad_page);
        assert_eq!(abroad.status, Status::Operational);
        assert!(abroad.incidents.is_empty());
        assert!(
            abroad
                .notices
                .iter()
                .any(|n| n.title == "Rerouting in Mumbai")
        );
    }

    #[test]
    fn scheduled_maintenance_within_a_week_is_upcoming() {
        let soon = parse(
            "duo",
            json!({
                "status": {"indicator": "none"},
                "components": [{"id": "a", "name": "Admin Panel", "status": "operational"}],
                "incidents": [],
                "scheduled_maintenances": [{
                    "id": "m", "name": "Database upgrade", "status": "scheduled",
                    "scheduled_for": "2026-11-30T03:00:00Z", "scheduled_until": "2026-11-30T05:00:00Z",
                    "components": [{"id": "a", "name": "Admin Panel"}]
                }]
            }),
        );
        assert_eq!(soon.status, Status::Operational);
        assert_eq!(
            soon.upcoming[0].scheduled_for.as_deref(),
            Some("2026-11-30T03:00:00.000Z")
        );
    }

    #[test]
    fn prototype_named_values_are_just_unknown() {
        let page = json!({"status": {"indicator": "none"}, "components": [{"id": "a", "name": "API", "status": "constructor"}], "incidents": [], "scheduled_maintenances": []});
        let result = parse("openai", page);
        assert_eq!(result.components.unwrap()[0].status, Status::Unknown);
    }
}
