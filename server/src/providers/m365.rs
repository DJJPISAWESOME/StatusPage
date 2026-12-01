//! Microsoft 365 (Exchange, Teams, SharePoint, OneDrive, Intune, Entra).
//!
//! With an app registration (`M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET`;
//! application permission ServiceHealth.Read.All) the tenant's own service health comes from
//! Microsoft Graph. Without one, Microsoft's public status post for enterprise customers is
//! read; Microsoft updates it when a widespread incident keeps admins from Service health.

use super::catalog::Service;
use super::home_link;
use super::model::{Affected, Component, Incident, Notice, Parsed, Status, worst};
use crate::config::Secrets;
use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::json::{string, truthy};
use crate::text::{text, truncate};
use crate::time::iso_from_str;
use serde_json::Value;

pub const PUBLIC_URL: &str = "https://status.cloud.microsoft/api/posts/mac";
pub const HEALTH_URL: &str =
    "https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews?$expand=issues";
pub const ADMIN_URL: &str = "https://admin.microsoft.com/#/servicehealth";
pub const WORKLOADS: [&str; 7] = [
    "Exchange Online",
    "Microsoft Teams",
    "SharePoint Online",
    "OneDrive for Business",
    "Microsoft Intune",
    "Microsoft Entra",
    "Microsoft 365 suite",
];

/// Graph's serviceHealthStatus as a Signal state.
pub fn state(status: &str) -> Status {
    match status {
        "serviceInterruption" => Status::Outage,
        "investigating" | "restoringService" | "verifyingService" | "serviceDegradation"
        | "extendedRecovery" => Status::Degraded,
        _ => Status::Operational,
    }
}

/// The app registration, when all three settings are present.
pub fn credentials(secrets: &Secrets) -> Option<(&str, &str, &str)> {
    Some((
        secrets.m365_tenant_id.as_deref()?,
        secrets.m365_client_id.as_deref()?,
        secrets.m365_client_secret.as_deref()?,
    ))
}

pub async fn fetch(service: &Service, http: &Upstream, secrets: &Secrets) -> Result<Parsed> {
    let fetch = || Fetch::default().timeout_ms(service.timeout_ms());
    let Some((tenant, client, secret)) = credentials(secrets) else {
        return parse_public(
            service,
            &http.json(PUBLIC_URL, fetch().limit(100_000)).await?,
        );
    };
    if tenant.is_empty()
        || tenant.len() > 64
        || !tenant
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(Error::invalid("Invalid M365_TENANT_ID"));
    }
    let token = http
        .post_form(
            &format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"),
            &[
                ("client_id", client),
                ("client_secret", secret),
                ("scope", "https://graph.microsoft.com/.default"),
                ("grant_type", "client_credentials"),
            ],
            fetch().limit(100_000),
        )
        .await?;
    let token = token["access_token"]
        .as_str()
        .filter(|t| !t.is_empty())
        .ok_or_else(|| Error::invalid("Microsoft Graph token schema changed"))?;
    let data = http
        .json(
            HEALTH_URL,
            fetch()
                .limit(4 * 1024 * 1024)
                .header("authorization", format!("Bearer {token}")),
        )
        .await?;
    parse_graph(&data)
}

/// Tenant health from Graph: healthOverviews with their issues expanded.
pub fn parse_graph(data: &Value) -> Result<Parsed> {
    let overviews = data["value"]
        .as_array()
        .ok_or_else(|| Error::invalid("Microsoft Graph schema changed"))?;
    let wanted: Vec<&Value> = overviews
        .iter()
        .filter(|x| WORKLOADS.contains(&string(&x["service"]).as_str()))
        .collect();
    let components: Vec<Component> = wanted
        .iter()
        .map(|x| Component {
            id: if truthy(&x["id"]) {
                string(&x["id"])
            } else {
                string(&x["service"])
            },
            name: string(&x["service"]),
            status: state(&string(&x["status"])),
            ..Component::default()
        })
        .collect();
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    for workload in &wanted {
        let name = string(&workload["service"]);
        for issue in workload["issues"].as_array().into_iter().flatten() {
            if issue["isResolved"] == Value::Bool(true) {
                continue;
            }
            let status = string(&issue["status"]);
            let title = if truthy(&issue["title"]) {
                string(&issue["title"])
            } else {
                string(&issue["id"])
            };
            let item = Incident {
                id: Some(string(&issue["id"])),
                kind: Some("incident".into()),
                title: text(&format!("{name}: {title}"), 300),
                body: text(&string(&issue["impactDescription"]), 1500),
                status: Some(text(&status, 40)).filter(|s| !s.is_empty()),
                impact: Some(match state(&status) {
                    Status::Operational => Status::Degraded,
                    other => other,
                }),
                started_at: iso_from_str(&string(&issue["startDateTime"])),
                updated_at: iso_from_str(&string(&issue["lastModifiedDateTime"])),
                url: Some(ADMIN_URL.into()),
                components: vec![name.clone()],
                component_count: 1,
                ..Incident::default()
            };
            // Advisories are limited-impact notes; only incidents change the state.
            if issue["classification"] == "advisory" {
                notices.push(Notice {
                    kind: "advisory".into(),
                    title: item.title,
                    body: truncate(&item.body, 400),
                    url: item.url,
                });
            } else {
                incidents.push(item);
            }
        }
    }
    let affected: Vec<Affected> = components
        .iter()
        .filter(|c| c.status != Status::Operational)
        .map(|c| Affected {
            name: c.name.clone(),
            status: c.status,
        })
        .collect();
    Ok(Parsed {
        status: worst(components.iter().map(|c| c.status)),
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        affected_count: Some(affected.len()),
        affected: Some(affected),
        components: Some(components),
        scope: Some("tenant".into()),
        ..Parsed::default()
    })
}

/// The public enterprise post: "Available" means no widespread incident.
pub fn parse_public(service: &Service, data: &Value) -> Result<Parsed> {
    let status = data["Status"]
        .as_str()
        .ok_or_else(|| Error::invalid("Microsoft status schema changed"))?;
    let healthy = matches!(
        status.trim().to_lowercase().as_str(),
        "available" | "operational"
    );
    let title = text(&string(&data["Title"]), 300);
    let incidents = if healthy {
        Vec::new()
    } else {
        vec![Incident {
            kind: Some("incident".into()),
            title: if title.is_empty() {
                "Microsoft 365 service issue".into()
            } else {
                title
            },
            body: text(&string(&data["Message"]), 1500),
            status: Some(text(status, 40)),
            impact: Some(Status::Degraded),
            started_at: iso_from_str(&string(&data["AuthoredDateTime"])),
            updated_at: iso_from_str(&string(&data["LastUpdatedTime"])),
            url: home_link(service),
            ..Incident::default()
        }]
    };
    Ok(Parsed {
        status: if healthy {
            Status::Operational
        } else {
            Status::Degraded
        },
        incidents,
        scope: Some("public".into()),
        note: Some(
            "Public Microsoft status only. Add a Graph app registration for your tenant’s service health."
                .into(),
        ),
        ..Parsed::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::catalog::service;
    use serde_json::json;

    #[test]
    fn graph_health_keeps_school_workloads_and_open_incidents() {
        let data = json!({"value": [
            {"id": "Exchange", "service": "Exchange Online", "status": "serviceDegradation", "issues": [
                {"id": "EX1", "title": "Delayed mail", "impactDescription": "Users may see delays", "classification": "incident", "status": "serviceDegradation", "isResolved": false, "startDateTime": "2026-11-30T14:00:00Z"},
                {"id": "EX0", "title": "Old", "classification": "incident", "status": "serviceRestored", "isResolved": true}
            ]},
            {"id": "Intune", "service": "Microsoft Intune", "status": "serviceOperational", "issues": [
                {"id": "IT1", "title": "Report lag", "classification": "advisory", "status": "investigating", "isResolved": false}
            ]},
            {"id": "Dynamics", "service": "Dynamics 365 Apps", "status": "serviceInterruption", "issues": []}
        ]});
        let parsed = parse_graph(&data).unwrap();
        assert_eq!(parsed.status, Status::Degraded);
        assert_eq!(parsed.components.as_ref().unwrap().len(), 2);
        assert_eq!(parsed.incidents.len(), 1);
        assert_eq!(parsed.incidents[0].title, "Exchange Online: Delayed mail");
        assert_eq!(parsed.notices[0].kind, "advisory");
        assert_eq!(parsed.affected_count, Some(1));
        assert!(parse_graph(&json!({})).is_err());
    }

    #[test]
    fn the_public_post_is_healthy_when_available() {
        let svc = service("microsoft-365").unwrap();
        let ok = parse_public(
            svc,
            &json!({"Status": "Available", "Title": "", "Message": "<div>x</div>"}),
        )
        .unwrap();
        assert_eq!(ok.status, Status::Operational);
        assert!(ok.incidents.is_empty());
        let bad = parse_public(
            svc,
            &json!({"Status": "Degraded", "Title": "Users can't sign in", "Message": "<p>Investigating</p>"}),
        )
        .unwrap();
        assert_eq!(bad.status, Status::Degraded);
        assert_eq!(bad.incidents[0].title, "Users can't sign in");
        assert_eq!(bad.incidents[0].body, "Investigating");
        assert!(parse_public(svc, &json!([])).is_err());
    }
}
