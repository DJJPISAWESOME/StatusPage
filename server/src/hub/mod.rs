//! The status hub: one shared collector for every viewer. It keeps the latest observation
//! of each service, records history, persists itself to SQLite, broadcasts snapshots to live
//! connections and turns webhook hints into prompt re-checks.
//!
//! On Cloudflare this was the StatusHub Durable Object; here it is a value shared by the
//! request handlers and two background tasks (the schedule and the webhook queue).

pub mod live;

use crate::config::{Config, Secrets};
use crate::error::{Error, Result};
use crate::history::{HistoryPage, HistoryQuery, Observation, Store};
use crate::http::Upstream;
use crate::providers::catalog::{SERVICES, Service};
use crate::providers::collect::collect_services;
use crate::providers::model::{Mode, ServiceState, Status};
use crate::time::{DAY, HOUR, MINUTE, iso, now_ms, parse_date};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{Notify, broadcast};

/// A failed check keeps the last confirmed status for up to 15 minutes from the first
/// failure, clearly marked as held, instead of flipping the service to unknown. Providers'
/// status pages fail briefly far more often than their services do.
pub const HOLD_MS: i64 = 15 * MINUTE;
const RECEIPT_MS: i64 = 10 * MINUTE;
const MAX_RECEIPTS: usize = 2000;

/// Combines a new observation with the previous one: failure counts, the last success,
/// and the hold on a confirmed status during a brief failure.
pub fn merge_result(
    previous: Option<&ServiceState>,
    next: ServiceState,
    mode: Mode,
    now: i64,
) -> ServiceState {
    let failed = next.error.is_some();
    let mut merged = ServiceState {
        mode: Some(mode),
        consecutive_failures: Some(if failed {
            previous.and_then(|p| p.consecutive_failures).unwrap_or(0) + 1
        } else {
            0
        }),
        last_success_at: next
            .last_success_at
            .clone()
            .or_else(|| previous.and_then(|p| p.last_success_at.clone())),
        previous_status: if failed {
            previous.and_then(|p| {
                if p.status == Status::Unknown {
                    p.previous_status
                } else {
                    Some(p.status)
                }
            })
        } else {
            None
        },
        failing_since: if failed {
            previous
                .and_then(|p| p.failing_since.clone())
                .or_else(|| Some(next.checked_at.clone()))
        } else {
            None
        },
        ..next
    };
    let Some(previous) = previous else {
        return merged;
    };
    // The hold starts at the first failure, so hourly webhook-mode services get it too, but
    // only when the confirmed status was itself fresh when checks began failing.
    let hold_start = merged.failing_since.as_deref().and_then(parse_date);
    let last_success = previous.last_success_at.as_deref().and_then(parse_date);
    let confirmed = match (hold_start, last_success) {
        (Some(start), Some(success)) => {
            previous.status != Status::Unknown
                && now - start < HOLD_MS
                && start - success <= mode.stale_after_ms()
        }
        _ => false,
    };
    if !failed || !confirmed {
        return merged;
    }
    merged.status = previous.status;
    merged.incidents = previous.incidents.clone();
    merged.notices = Some(previous.notices.clone().unwrap_or_default());
    merged.upcoming = Some(previous.upcoming.clone().unwrap_or_default());
    merged.affected = Some(previous.affected.clone().unwrap_or_default());
    merged.affected_count = Some(previous.affected_count.unwrap_or(0));
    if previous.components.is_some() {
        merged.components = previous.components.clone();
    }
    if previous.scope.is_some() {
        merged.scope = previous.scope.clone();
    }
    merged.held = Some(true);
    merged.hold_until = hold_start.map(|start| iso(start + HOLD_MS));
    merged
}

/// A state change, for the board's alerts and the dashboard's recent changes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    pub id: String,
    pub service_id: String,
    pub from: Status,
    pub to: Status,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub last_accepted_at: String,
    pub count: u64,
}

/// Everything the hub persists.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct HubState {
    services: BTreeMap<String, ServiceState>,
    updated_at: Option<String>,
    history: Vec<Transition>,
    last_poll_at: i64,
    receipts: BTreeMap<String, i64>,
    pruned_at: Option<i64>,
    webhook_activity: BTreeMap<String, Activity>,
    /// Services a webhook asked to re-check, each with a version so a hint that arrives
    /// during a check is not lost.
    pending: BTreeMap<String, String>,
}

pub struct Hub {
    state: Mutex<HubState>,
    store: Store,
    http: Upstream,
    config: Arc<Config>,
    secrets: Arc<Secrets>,
    refresh_lock: tokio::sync::Mutex<()>,
    alarm: Notify,
    kicked: AtomicBool,
    updates: broadcast::Sender<Arc<str>>,
    pub live: live::Connections,
}

const SNAPSHOT_KEY: &str = "snapshot";

impl Hub {
    pub fn new(store: Store, http: Upstream, config: Arc<Config>, secrets: Arc<Secrets>) -> Hub {
        let state = match store.get(SNAPSHOT_KEY) {
            Ok(Some(raw)) => serde_json::from_str(&raw).unwrap_or_else(|error| {
                tracing::warn!(%error, "stored snapshot unreadable; starting fresh");
                HubState::default()
            }),
            _ => HubState::default(),
        };
        let (updates, _) = broadcast::channel(16);
        let live = live::Connections::new(
            config.server.max_live_connections,
            config.server.max_live_per_ip,
        );
        Hub {
            state: Mutex::new(state),
            store,
            http,
            config,
            secrets,
            refresh_lock: tokio::sync::Mutex::new(()),
            alarm: Notify::new(),
            kicked: AtomicBool::new(false),
            updates,
            live,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Webhook mode requires configured credentials, so a typo cannot silently stop polling.
    pub fn webhook_services(&self) -> HashSet<String> {
        webhook_services(&self.config.status.webhook_services, &self.secrets)
    }

    fn mode(&self, hooks: &HashSet<String>, id: &str) -> Mode {
        if hooks.contains(id) {
            Mode::Webhook
        } else {
            Mode::Scheduled
        }
    }

    /// The snapshot every browser receives (`/api/status` and live messages).
    pub fn snapshot(&self) -> Value {
        let state = self.lock().clone();
        snapshot_of(&state, &self.webhook_services())
    }

    pub fn snapshot_text(&self) -> Arc<str> {
        Arc::from(self.snapshot().to_string())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Arc<str>> {
        self.updates.subscribe()
    }

    pub fn has_snapshot(&self) -> bool {
        self.lock().updated_at.is_some()
    }

    /// Starts a first collection in the background when nothing has been collected yet.
    pub fn ensure_collected(self: &Arc<Self>) {
        if !self.has_snapshot() && !self.kicked.swap(true, Ordering::SeqCst) {
            let hub = self.clone();
            tokio::spawn(async move {
                if let Err(error) = hub.refresh(None, false).await {
                    tracing::warn!(%error, "first collection failed");
                }
                hub.kicked.store(false, Ordering::SeqCst);
            });
        }
    }

    pub async fn history(&self, query: HistoryQuery) -> Result<HistoryPage> {
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || store.query(&query, now_ms()))
            .await
            .map_err(|_| Error::invalid("history task failed"))?
            .map_err(|e| Error::invalid(format!("history: {e}")))
    }

    /// Checks services and publishes the result. `ids` checks only those (webhooks);
    /// otherwise a scheduled round runs, at most once every four minutes unless forced.
    pub async fn refresh(&self, ids: Option<Vec<String>>, force: bool) -> Result<()> {
        let _queue = self.refresh_lock.lock().await;
        let now = now_ms();
        let hooks = self.webhook_services();
        let selected: Vec<&'static Service> = {
            let state = self.lock();
            if ids.is_none() && !force && now - state.last_poll_at < 4 * MINUTE {
                return Ok(());
            }
            SERVICES
                .iter()
                .filter(|s| match &ids {
                    Some(ids) => ids.iter().any(|id| id == s.id),
                    None => {
                        let known = state.services.get(s.id);
                        !hooks.contains(s.id)
                            || known.is_none_or(|k| {
                                k.error.is_some()
                                    || k.last_success_at
                                        .as_deref()
                                        .and_then(parse_date)
                                        .is_none_or(|at| now - at >= HOUR)
                            })
                    }
                })
                .collect()
        };
        let results = collect_services(
            &selected,
            &self.http,
            self.config.status.concurrency,
            &self.secrets,
        )
        .await;

        let mut observations = Vec::new();
        let serialized = {
            let mut state = self.lock();
            for result in results {
                let mode = self.mode(&hooks, &result.id);
                let before = state.services.get(&result.id).cloned();
                let merged = merge_result(before.as_ref(), result.clone(), mode, now_ms());
                // A held status continues the confirmed interval; it is not a new observation
                // of trouble.
                let observed = if merged.held == Some(true) {
                    &merged
                } else {
                    &result
                };
                observations.push((
                    result.id.clone(),
                    observed.status,
                    observed.error.is_some() && merged.held != Some(true),
                    observed.note.is_some(),
                    mode.stale_after_ms(),
                ));
                if let Some(before) = before
                    && before.status != merged.status
                {
                    state.history.insert(
                        0,
                        Transition {
                            id: uuid::Uuid::new_v4().to_string(),
                            service_id: result.id.clone(),
                            from: before.status,
                            to: merged.status,
                            at: result.checked_at.clone(),
                        },
                    );
                }
                state.services.insert(result.id.clone(), merged);
            }
            state.history.truncate(60);
            // A strict ordering even when forced checks share a millisecond or the clock
            // moves back: browsers use it to reject older snapshots.
            let previous = state.updated_at.as_deref().and_then(parse_date);
            let stamp = now_ms().max(previous.map_or(0, |p| p + 1));
            state.updated_at = Some(iso(stamp));
            if ids.is_none() {
                state.last_poll_at = now;
            }
            state.receipts.retain(|_, at| now - *at < RECEIPT_MS);
            let prune = state.pruned_at.is_none_or(|at| now - at > DAY);
            if prune {
                state.pruned_at = Some(now);
            }
            (serde_json::to_string(&*state)?, prune)
        };

        let store = self.store.clone();
        let (raw, prune) = serialized;
        tokio::task::spawn_blocking(move || -> rusqlite::Result<()> {
            let now = now_ms();
            for (id, status, error, note, ttl) in observations {
                let observation = Observation {
                    id: &id,
                    status,
                    error,
                    note,
                };
                // One provider's bad data must never stop the others from being saved.
                if let Err(e) = store.record(&observation, ttl, now) {
                    tracing::error!(service = %id, error = %e, "could not record history");
                }
            }
            if prune {
                store.prune(now)?;
            }
            store.put(SNAPSHOT_KEY, &raw)
        })
        .await
        .map_err(|_| Error::invalid("persist task failed"))?
        .map_err(|e| Error::invalid(format!("persist: {e}")))?;

        // Nobody listening is fine.
        let _ = self.updates.send(self.snapshot_text());
        Ok(())
    }

    /// A webhook hint: re-check `service` soon. Duplicate receipts within ten minutes are
    /// acknowledged but ignored. Returns whether it was a duplicate.
    pub async fn invalidate(&self, service: &str, receipt: &str) -> Result<bool> {
        let key = format!("{service}:{receipt}");
        let raw = {
            let mut state = self.lock();
            let now = now_ms();
            state.receipts.retain(|_, at| now - *at < RECEIPT_MS);
            if state.receipts.contains_key(&key) {
                return Ok(true);
            }
            if state.receipts.len() >= MAX_RECEIPTS {
                return Err(Error::invalid("Webhook capacity reached"));
            }
            state
                .pending
                .insert(service.to_string(), uuid::Uuid::new_v4().to_string());
            state.receipts.insert(key, now);
            let count = state.webhook_activity.get(service).map_or(0, |a| a.count);
            state.webhook_activity.insert(
                service.to_string(),
                Activity {
                    last_accepted_at: iso(now),
                    count: count + 1,
                },
            );
            serde_json::to_string(&*state)?
        };
        // Committed before acknowledging, so an accepted hint survives a restart.
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || store.put(SNAPSHOT_KEY, &raw))
            .await
            .map_err(|_| Error::invalid("persist task failed"))?
            .map_err(|e| Error::invalid(format!("persist: {e}")))?;
        self.alarm.notify_one();
        Ok(false)
    }

    /// Re-checks services named by webhooks, one second after the hint, retrying a failed
    /// round after 30 seconds. Hints that arrive during a check are kept for the next one.
    async fn webhook_queue(self: Arc<Self>) {
        loop {
            self.alarm.notified().await;
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let pending = self.lock().pending.clone();
                if pending.is_empty() {
                    break;
                }
                let ids: Vec<String> = pending.keys().cloned().collect();
                if let Err(error) = self.refresh(Some(ids), true).await {
                    tracing::warn!(%error, "webhook re-check failed; retrying in 30 s");
                    tokio::time::sleep(Duration::from_secs(29)).await;
                    continue;
                }
                let mut state = self.lock();
                for (id, version) in &pending {
                    if state.pending.get(id) == Some(version) {
                        state.pending.remove(id);
                    }
                }
                if state.pending.is_empty() {
                    break;
                }
            }
        }
    }

    /// The schedule: a round now (unless a recent one is on record), then on every multiple
    /// of `refresh_minutes` on the clock, like the Worker's cron.
    async fn schedule(self: Arc<Self>) {
        let period = self.config.status.refresh_minutes as i64 * MINUTE;
        loop {
            if !self.lock().pending.is_empty() {
                self.alarm.notify_one();
            }
            if let Err(error) = self.refresh(None, false).await {
                tracing::error!(%error, "status refresh failed");
            }
            let now = now_ms();
            let next = (now / period + 1) * period;
            tokio::time::sleep(Duration::from_millis((next - now) as u64)).await;
        }
    }

    /// Starts the schedule and the webhook queue.
    pub fn start(self: &Arc<Self>) {
        tokio::spawn(self.clone().webhook_queue());
        tokio::spawn(self.clone().schedule());
    }
}

pub fn webhook_services(configured: &[String], secrets: &Secrets) -> HashSet<String> {
    configured
        .iter()
        .filter(|id| {
            [&secrets.webhook_secrets, &secrets.statuspage_tokens]
                .iter()
                .any(|map| map.get(*id).is_some_and(|s| s.chars().count() >= 32))
        })
        .cloned()
        .collect()
}

fn snapshot_of(state: &HubState, hooks: &HashSet<String>) -> Value {
    let services: Vec<Value> = SERVICES
        .iter()
        .map(|s| {
            let webhook = hooks.contains(s.id);
            let mut entry = Map::new();
            entry.insert("id".into(), json!(s.id));
            entry.insert("name".into(), json!(s.name));
            entry.insert("category".into(), json!(s.category));
            entry.insert("homepage".into(), json!(s.homepage));
            if !s.runs_on.is_empty() {
                entry.insert("runsOn".into(), json!(s.runs_on));
                entry.insert("runsOnSource".into(), json!(s.runs_on_source));
            }
            entry.insert("status".into(), json!("unknown"));
            entry.insert("incidents".into(), json!([]));
            let known = state.services.get(s.id);
            if let Some(Value::Object(fields)) =
                known.map(|k| serde_json::to_value(k).unwrap_or_default())
            {
                entry.extend(fields);
            }
            let interval = if webhook { HOUR } else { 5 * MINUTE };
            let next_check = known
                .and_then(|k| parse_date(&k.checked_at))
                .map(|at| iso(at + interval));
            entry.insert("sourceType".into(), json!(s.parser.name()));
            entry.insert(
                "componentSupport".into(),
                json!(s.parser == crate::providers::catalog::Parser::Statuspage),
            );
            entry.insert("nextCheckAt".into(), json!(next_check));
            let mode = if webhook {
                Mode::Webhook
            } else {
                Mode::Scheduled
            };
            entry.insert("mode".into(), json!(mode));
            entry.insert("staleAfterMs".into(), json!(mode.stale_after_ms()));
            Value::Object(entry)
        })
        .collect();
    json!({
        "type": "snapshot",
        "updatedAt": state.updated_at,
        "history": state.history,
        "retentionDays": 30,
        "webhookActivity": state.webhook_activity,
        "services": services,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failure(at: i64) -> ServiceState {
        ServiceState {
            id: "x".into(),
            status: Status::Unknown,
            error: Some("status.example.com returned HTTP 503".into()),
            checked_at: iso(at),
            ..ServiceState::default()
        }
    }

    #[test]
    fn failures_keep_previous_freshness_honestly() {
        let previous = ServiceState {
            status: Status::Outage,
            last_success_at: Some("2026-01-01".into()),
            ..ServiceState::default()
        };
        let merged = merge_result(
            Some(&previous),
            failure(1_800_000_000_000),
            Mode::Scheduled,
            1_800_000_000_000,
        );
        assert_eq!(merged.status, Status::Unknown);
        assert_eq!(merged.previous_status, Some(Status::Outage));
        assert_eq!(merged.last_success_at.as_deref(), Some("2026-01-01"));
    }

    #[test]
    fn a_brief_failure_holds_and_a_long_one_does_not() {
        let t0 = 1_795_964_400_000; // 2026-11-29T15:00:00Z
        let previous = ServiceState {
            status: Status::Degraded,
            last_success_at: Some(iso(t0)),
            incidents: vec![crate::providers::Incident {
                title: "Slow logins".into(),
                ..Default::default()
            }],
            ..ServiceState::default()
        };
        let first = failure(t0 + 300_000);
        let held = merge_result(
            Some(&previous),
            first.clone(),
            Mode::Scheduled,
            t0 + 300_000,
        );
        assert_eq!(held.status, Status::Degraded);
        assert_eq!(held.held, Some(true));
        assert_eq!(held.incidents[0].title, "Slow logins");
        assert_eq!(held.error, first.error);
        assert_eq!(
            held.failing_since.as_deref(),
            Some(first.checked_at.as_str())
        );

        let later = t0 + 300_000 + HOLD_MS + 1;
        let expired = merge_result(Some(&held), failure(later), Mode::Scheduled, later);
        assert_eq!(expired.status, Status::Unknown);
        assert_eq!(expired.held, None);
        assert_eq!(
            expired.failing_since.as_deref(),
            Some(first.checked_at.as_str())
        );
        assert_eq!(expired.consecutive_failures, Some(2));

        // Webhook-mode services are re-checked hourly; their first failure is still held.
        let hourly_previous = ServiceState {
            last_success_at: Some(iso(t0 - 61 * MINUTE)),
            ..previous.clone()
        };
        let hourly = merge_result(
            Some(&hourly_previous),
            first.clone(),
            Mode::Webhook,
            t0 + 300_000,
        );
        assert_eq!(hourly.held, Some(true));

        // A confirmed status that was already stale when checks began failing is not held.
        let stale_previous = ServiceState {
            last_success_at: Some(iso(t0 - 3 * HOUR)),
            ..previous
        };
        let stale = merge_result(Some(&stale_previous), first, Mode::Scheduled, t0 + 300_000);
        assert_eq!(stale.status, Status::Unknown);
    }

    #[test]
    fn webhook_mode_requires_a_long_enough_secret() {
        let secrets = Secrets {
            webhook_secrets: [(
                "cloudflare".to_string(),
                "test-secret-with-at-least-32-characters".to_string(),
            )]
            .into(),
            ..Secrets::default()
        };
        let hooks = webhook_services(&["cloudflare".into(), "openai".into()], &secrets);
        assert_eq!(hooks, HashSet::from(["cloudflare".to_string()]));
    }

    #[test]
    fn snapshot_lists_every_service_with_defaults() {
        let snapshot = snapshot_of(&HubState::default(), &HashSet::new());
        let services = snapshot["services"].as_array().unwrap();
        assert_eq!(services.len(), 34);
        assert_eq!(services[0]["status"], "unknown");
        assert_eq!(services[0]["mode"], "scheduled");
        assert_eq!(services[0]["staleAfterMs"], 720000);
        assert!(services[0].get("url").is_none());
        assert_eq!(snapshot["type"], "snapshot");
    }
}
