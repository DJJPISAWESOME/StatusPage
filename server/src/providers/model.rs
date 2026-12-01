//! The status contract shared by the parsers, the hub and the browser.

use serde::{Deserialize, Serialize};

/// A service's state. The order is severity: outage is worst, operational best.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Outage,
    Degraded,
    Maintenance,
    #[default]
    Unknown,
    Operational,
}

impl Status {
    pub fn rank(self) -> u8 {
        match self {
            Status::Outage => 0,
            Status::Degraded => 1,
            Status::Maintenance => 2,
            Status::Unknown => 3,
            Status::Operational => 4,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Status::Outage => "outage",
            Status::Degraded => "degraded",
            Status::Maintenance => "maintenance",
            Status::Unknown => "unknown",
            Status::Operational => "operational",
        }
    }

    pub fn parse(value: &str) -> Option<Status> {
        Some(match value {
            "outage" => Status::Outage,
            "degraded" => Status::Degraded,
            "maintenance" => Status::Maintenance,
            "unknown" => Status::Unknown,
            "operational" => Status::Operational,
            _ => return None,
        })
    }

    /// A provider's status word ("major_outage", "minor", "none", …); unrecognized words are
    /// unknown, never operational.
    pub fn from_word(value: &str) -> Status {
        match value.to_lowercase().as_str() {
            "none" | "operational" | "ok" | "resolved" => Status::Operational,
            "minor" | "degraded" | "degraded_performance" | "partial_outage" => Status::Degraded,
            "major" | "critical" | "major_outage" | "downtime" => Status::Outage,
            "maintenance" | "under_maintenance" => Status::Maintenance,
            _ => Status::Unknown,
        }
    }

    /// An incident's impact: unknown impacts count as degraded.
    pub fn impact(value: &str) -> Status {
        match Status::from_word(value) {
            Status::Unknown => Status::Degraded,
            other => other,
        }
    }
}

/// The worst of several states; nothing at all is unknown.
pub fn worst(states: impl IntoIterator<Item = Status>) -> Status {
    states
        .into_iter()
        .min_by_key(|s| s.rank())
        .unwrap_or(Status::Unknown)
}

/// An active incident, maintenance window or upcoming maintenance.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Incident {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub title: String,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub impact: Option<Status>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scheduled_for: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scheduled_until: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub components: Vec<String>,
    pub component_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locations: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub users_affected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updates: Option<Vec<Update>>,
}

impl Incident {
    pub fn kind(kind: &str) -> Incident {
        Incident {
            kind: Some(kind.to_string()),
            ..Incident::default()
        }
    }
}

/// One provider update on an incident, newest first.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Update {
    pub status: Option<String>,
    pub body: String,
    pub at: Option<String>,
}

/// Something worth showing that does not change the service's state: an incident outside
/// the US ("region") or rerouted CDN data centers ("pop").
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Notice {
    pub kind: String,
    pub title: String,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

impl Notice {
    pub fn region(title: String, body: String, url: Option<String>) -> Notice {
        Notice {
            kind: "region".into(),
            title,
            body,
            url,
        }
    }
}

/// A Statuspage component, so the browser can scope a service to chosen components.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Component {
    pub id: String,
    pub name: String,
    pub status: Status,
    pub group: bool,
    pub group_id: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Affected {
    pub name: String,
    pub status: Status,
}

/// What a parser reads from one status page.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Parsed {
    pub status: Status,
    pub incidents: Vec<Incident>,
    pub notices: Vec<Notice>,
    pub upcoming: Vec<Incident>,
    pub affected: Option<Vec<Affected>>,
    pub affected_count: Option<usize>,
    pub components: Option<Vec<Component>>,
    pub scope: Option<String>,
    pub note: Option<String>,
}

/// How a service is kept current: polled every few minutes, or told by webhook and polled
/// hourly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Scheduled,
    Webhook,
}

impl Mode {
    /// How old a confirmed status may be before it is stale.
    pub fn stale_after_ms(self) -> i64 {
        match self {
            Mode::Webhook => 75 * crate::time::MINUTE,
            Mode::Scheduled => 12 * crate::time::MINUTE,
        }
    }
}

/// One service's latest observation, as stored and broadcast. Fields the browser does not
/// get for a particular kind of result are left out of the JSON.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ServiceState {
    pub id: String,
    pub status: Status,
    pub incidents: Vec<Incident>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notices: Option<Vec<Notice>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upcoming: Option<Vec<Incident>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected: Option<Vec<Affected>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub components: Option<Vec<Component>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub checked_at: String,
    pub last_success_at: Option<String>,
    // Failure detail.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempts: Option<u8>,
    // Added when merged with the previous observation (see hub::merge_result).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<Mode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub consecutive_failures: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_status: Option<Status>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failing_since: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub held: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hold_until: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_words_never_default_to_operational() {
        assert_eq!(Status::from_word("major_outage"), Status::Outage);
        assert_eq!(Status::from_word("None"), Status::Operational);
        assert_eq!(Status::from_word("constructor"), Status::Unknown);
        assert_eq!(Status::impact("weird"), Status::Degraded);
        assert_eq!(
            worst([Status::Operational, Status::Maintenance]),
            Status::Maintenance
        );
        assert_eq!(worst([]), Status::Unknown);
    }

    #[test]
    fn serializes_in_camel_case_without_absent_fields() {
        let state = ServiceState {
            id: "x".into(),
            checked_at: "t".into(),
            http_status: Some(503),
            ..ServiceState::default()
        };
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["status"], "unknown");
        assert_eq!(json["httpStatus"], 503);
        assert!(json["lastSuccessAt"].is_null());
        assert!(json.get("notices").is_none());
    }
}
