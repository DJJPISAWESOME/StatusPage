//! Observation history in SQLite: one row per interval in which a service kept the same
//! state. Intervals are extended while observations keep arriving; a gap longer than an
//! observation's lifetime is recorded as a monitoring gap, never as uptime. Closed intervals
//! are pruned after 30 days. The same database keeps the hub's snapshot (a small key/value
//! table), so a restart resumes where it left off.

use crate::providers::Status;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub const RETENTION_MS: i64 = 30 * crate::time::DAY;

#[derive(Clone)]
pub struct Store {
    db: Arc<Mutex<Connection>>,
}

/// What one observation adds: why it was recorded and how it joins the previous interval.
#[derive(Debug, PartialEq)]
pub struct NextInterval {
    pub reason: &'static str,
    pub gap: Option<(i64, i64)>,
    pub extend: bool,
}

/// The open interval of a service.
#[derive(Debug, Clone)]
pub struct OpenInterval {
    pub id: i64,
    pub last_seen_ms: i64,
    pub ttl_ms: i64,
    pub status: String,
    pub reason: String,
}

/// One observation to record.
pub struct Observation<'a> {
    pub id: &'a str,
    pub status: Status,
    pub error: bool,
    pub note: bool,
}

pub fn next_interval(
    previous: Option<&OpenInterval>,
    result: &Observation,
    now: i64,
) -> NextInterval {
    let reason = if result.error {
        "source_error"
    } else if result.note {
        "feed_only"
    } else if result.status == Status::Unknown {
        "unknown"
    } else {
        "observed"
    };
    let expiry = previous.map_or(now, |p| p.last_seen_ms + p.ttl_ms);
    NextInterval {
        reason,
        gap: (previous.is_some() && expiry < now).then_some((expiry, now)),
        extend: previous.is_some_and(|p| {
            expiry >= now && p.status == result.status.as_str() && p.reason == reason
        }),
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Row {
    pub id: i64,
    pub service_id: String,
    pub start_ms: i64,
    pub end_ms: Option<i64>,
    pub last_seen_ms: i64,
    pub ttl_ms: i64,
    pub status: String,
    pub reason: String,
    #[serde(rename = "effectiveEndMs")]
    pub effective_end_ms: i64,
    pub ongoing: bool,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Total {
    pub service_id: String,
    pub status: String,
    pub duration_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub rows: Vec<Row>,
    pub next_cursor: Option<i64>,
    pub totals: Vec<Total>,
    pub since: i64,
    pub until: i64,
    pub retention_days: u32,
}

/// A route change (or its end) for a traceroute target.
#[derive(Debug, Clone, PartialEq)]
pub struct RouteEvent {
    pub at_ms: i64,
    pub since_ms: i64,
    pub kind: String,
    pub what: String,
    pub recovered: bool,
}

/// A local check's change of state.
#[derive(Debug, Clone, PartialEq)]
pub struct LocalEvent {
    pub at_ms: i64,
    pub state: String,
    pub reason: String,
}

/// A validated `/api/history` query.
#[derive(Debug, Clone, Default)]
pub struct HistoryQuery {
    pub service: String,
    pub days: i64,
    pub status: String,
    pub before: i64,
}

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        Self::init(Connection::open(path)?)
    }

    pub fn in_memory() -> Store {
        Self::init(Connection::open_in_memory().expect("in-memory SQLite")).expect("schema")
    }

    fn init(db: Connection) -> rusqlite::Result<Store> {
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS intervals (id INTEGER PRIMARY KEY, service_id TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER, last_seen_ms INTEGER NOT NULL, ttl_ms INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS history_service ON intervals(service_id,start_ms);
             CREATE INDEX IF NOT EXISTS history_end ON intervals(end_ms);
             CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS local_events (id INTEGER PRIMARY KEY, check_name TEXT NOT NULL, at_ms INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS local_events_check ON local_events(check_name,at_ms);
             CREATE TABLE IF NOT EXISTS route_samples (id INTEGER PRIMARY KEY, target TEXT NOT NULL, at_ms INTEGER NOT NULL, sample TEXT NOT NULL, hops TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS route_samples_target ON route_samples(target,at_ms);
             CREATE TABLE IF NOT EXISTS route_events (id INTEGER PRIMARY KEY, target TEXT NOT NULL, at_ms INTEGER NOT NULL, since_ms INTEGER NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL, recovered INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS route_events_target ON route_events(target,at_ms);",
        )?;
        Ok(Store {
            db: Arc::new(Mutex::new(db)),
        })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn get(&self, key: &str) -> rusqlite::Result<Option<String>> {
        self.db()
            .query_row("SELECT value FROM kv WHERE key=?", [key], |r| r.get(0))
            .optional()
    }

    pub fn put(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// Records one observation that stays valid for `ttl` milliseconds.
    pub fn record(&self, result: &Observation, ttl: i64, now: i64) -> rusqlite::Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        let previous = tx
            .query_row(
                "SELECT id,last_seen_ms,ttl_ms,status,reason FROM intervals WHERE service_id=? AND end_ms IS NULL ORDER BY id DESC LIMIT 1",
                [result.id],
                |r| {
                    Ok(OpenInterval {
                        id: r.get(0)?,
                        last_seen_ms: r.get(1)?,
                        ttl_ms: r.get(2)?,
                        status: r.get(3)?,
                        reason: r.get(4)?,
                    })
                },
            )
            .optional()?;
        let next = next_interval(previous.as_ref(), result, now);
        if next.extend {
            let id = previous.as_ref().map(|p| p.id);
            tx.execute(
                "UPDATE intervals SET last_seen_ms=?,ttl_ms=? WHERE id=?",
                params![now, ttl, id],
            )?;
            return tx.commit();
        }
        if let Some(p) = &previous {
            tx.execute(
                "UPDATE intervals SET end_ms=? WHERE id=?",
                params![now.min(p.last_seen_ms + p.ttl_ms), p.id],
            )?;
        }
        if let Some((start, end)) = next.gap {
            tx.execute(
                "INSERT INTO intervals(service_id,start_ms,end_ms,last_seen_ms,ttl_ms,status,reason) VALUES(?,?,?,?,0,'unknown','monitoring_gap')",
                params![result.id, start, end, now],
            )?;
        }
        tx.execute(
            "INSERT INTO intervals(service_id,start_ms,last_seen_ms,ttl_ms,status,reason) VALUES(?,?,?,?,?,?)",
            params![result.id, now, now, ttl, result.status.as_str(), next.reason],
        )?;
        tx.commit()
    }

    pub fn prune(&self, now: i64) -> rusqlite::Result<usize> {
        let db = self.db();
        for table in ["local_events", "route_samples", "route_events"] {
            db.execute(
                &format!("DELETE FROM {table} WHERE at_ms < ?"),
                [now - RETENTION_MS],
            )?;
        }
        db.execute(
            "DELETE FROM intervals WHERE end_ms IS NOT NULL AND end_ms < ?",
            [now - RETENTION_MS],
        )
    }

    /// Records a local check changing state (the "On our network" history).
    pub fn record_local(
        &self,
        check: &str,
        at_ms: i64,
        state: &str,
        reason: &str,
    ) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO local_events(check_name,at_ms,state,reason) VALUES(?,?,?,?)",
            params![check, at_ms, state, reason],
        )?;
        Ok(())
    }

    /// Stores one trace: the reduced sample and the hops, both as JSON.
    pub fn record_route(
        &self,
        target: &str,
        at_ms: i64,
        sample: &str,
        hops: &str,
    ) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO route_samples(target,at_ms,sample,hops) VALUES(?,?,?,?)",
            params![target, at_ms, sample, hops],
        )?;
        Ok(())
    }

    /// A target's samples since `since_ms`, oldest first (JSON).
    pub fn route_samples(&self, target: &str, since_ms: i64) -> rusqlite::Result<Vec<String>> {
        self.db()
            .prepare(
                "SELECT sample FROM route_samples WHERE target=? AND at_ms>=? ORDER BY at_ms, id",
            )?
            .query_map(params![target, since_ms], |r| r.get(0))?
            .collect()
    }

    /// A target's latest trace: (at, sample JSON, hops JSON).
    pub fn latest_route(&self, target: &str) -> rusqlite::Result<Option<(i64, String, String)>> {
        self.db()
            .query_row(
                "SELECT at_ms,sample,hops FROM route_samples WHERE target=? ORDER BY at_ms DESC, id DESC LIMIT 1",
                [target],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
    }

    pub fn record_route_event(&self, target: &str, event: &RouteEvent) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO route_events(target,at_ms,since_ms,kind,what,recovered) VALUES(?,?,?,?,?,?)",
            params![target, event.at_ms, event.since_ms, event.kind, event.what, event.recovered],
        )?;
        Ok(())
    }

    /// Route events of one kind across targets since `since_ms`, newest first: (target, event).
    pub fn route_events_of_kind(
        &self,
        kind: &str,
        since_ms: i64,
    ) -> rusqlite::Result<Vec<(String, RouteEvent)>> {
        self.db()
            .prepare(
                "SELECT target,at_ms,since_ms,kind,what,recovered FROM route_events WHERE kind=? AND at_ms>=? ORDER BY at_ms DESC, id DESC LIMIT 20",
            )?
            .query_map(params![kind, since_ms], |r| {
                Ok((
                    r.get(0)?,
                    RouteEvent {
                        at_ms: r.get(1)?,
                        since_ms: r.get(2)?,
                        kind: r.get(3)?,
                        what: r.get(4)?,
                        recovered: r.get(5)?,
                    },
                ))
            })?
            .collect()
    }

    /// A target's latest route events, newest first.
    pub fn route_events(&self, target: &str, limit: usize) -> rusqlite::Result<Vec<RouteEvent>> {
        self.db()
            .prepare(
                "SELECT at_ms,since_ms,kind,what,recovered FROM route_events WHERE target=? ORDER BY at_ms DESC, id DESC LIMIT ?",
            )?
            .query_map(params![target, limit as i64], |r| {
                Ok(RouteEvent {
                    at_ms: r.get(0)?,
                    since_ms: r.get(1)?,
                    kind: r.get(2)?,
                    what: r.get(3)?,
                    recovered: r.get(4)?,
                })
            })?
            .collect()
    }

    /// A local check's latest changes of state, newest first.
    pub fn local_events(&self, check: &str, limit: usize) -> rusqlite::Result<Vec<LocalEvent>> {
        self.db()
            .prepare(
                "SELECT at_ms,state,reason FROM local_events WHERE check_name=? ORDER BY at_ms DESC, id DESC LIMIT ?",
            )?
            .query_map(params![check, limit as i64], |r| {
                Ok(LocalEvent {
                    at_ms: r.get(0)?,
                    state: r.get(1)?,
                    reason: r.get(2)?,
                })
            })?
            .collect()
    }

    /// Intervals overlapping the last `days`, newest first, 100 per page. Coverage totals
    /// always include all states, independently of the visible state filter.
    pub fn query(&self, q: &HistoryQuery, now: i64) -> rusqlite::Result<HistoryPage> {
        let since = now - q.days * crate::time::DAY;
        let mut clauses = vec!["start_ms<=?", "COALESCE(end_ms,last_seen_ms+ttl_ms)>?"];
        let mut args: Vec<rusqlite::types::Value> = vec![now.into(), since.into()];
        if !q.service.is_empty() {
            clauses.push("service_id=?");
            args.push(q.service.clone().into());
        }
        let db = self.db();
        let effective = "MIN(COALESCE(end_ms,last_seen_ms+ttl_ms),?)";
        let totals_sql = format!(
            "SELECT service_id,status,SUM(MAX(0,{effective}-MAX(start_ms,?))) AS duration_ms FROM intervals WHERE {} GROUP BY service_id,status",
            clauses.join(" AND ")
        );
        let mut totals_args: Vec<rusqlite::types::Value> = vec![now.into(), since.into()];
        totals_args.extend(args.iter().cloned());
        let totals = db
            .prepare(&totals_sql)?
            .query_map(rusqlite::params_from_iter(totals_args), |r| {
                Ok(Total {
                    service_id: r.get(0)?,
                    status: r.get(1)?,
                    duration_ms: r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if !q.status.is_empty() {
            clauses.push("status=?");
            args.push(q.status.clone().into());
        }
        if q.before > 0 {
            clauses.push("id<?");
            args.push(q.before.into());
        }
        let rows_sql = format!(
            "SELECT id,service_id,start_ms,end_ms,last_seen_ms,ttl_ms,status,reason FROM intervals WHERE {} ORDER BY id DESC LIMIT 101",
            clauses.join(" AND ")
        );
        let found = db
            .prepare(&rows_sql)?
            .query_map(rusqlite::params_from_iter(args), |r| {
                let end_ms: Option<i64> = r.get(3)?;
                let last_seen_ms: i64 = r.get(4)?;
                let ttl_ms: i64 = r.get(5)?;
                let expiry = last_seen_ms + ttl_ms;
                Ok(Row {
                    id: r.get(0)?,
                    service_id: r.get(1)?,
                    start_ms: r.get(2)?,
                    end_ms,
                    last_seen_ms,
                    ttl_ms,
                    status: r.get(6)?,
                    reason: r.get(7)?,
                    effective_end_ms: now.min(end_ms.unwrap_or(expiry)),
                    ongoing: end_ms.is_none() && expiry >= now,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let more = found.len() > 100;
        let rows: Vec<Row> = found.into_iter().take(100).collect();
        Ok(HistoryPage {
            next_cursor: if more {
                rows.last().map(|r| r.id)
            } else {
                None
            },
            rows,
            totals,
            since,
            until: now,
            retention_days: 30,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::{DAY, MINUTE};

    fn obs(status: Status, error: bool) -> Observation<'static> {
        Observation {
            id: "openai",
            status,
            error,
            note: false,
        }
    }

    #[test]
    fn intervals_extend_close_and_record_gaps() {
        let store = Store::in_memory();
        let t0 = 1_800_000_000_000;
        let ttl = 12 * MINUTE;
        store
            .record(&obs(Status::Operational, false), ttl, t0)
            .unwrap();
        store
            .record(&obs(Status::Operational, false), ttl, t0 + 5 * MINUTE)
            .unwrap();
        // A long silence becomes a monitoring gap, not uptime.
        store
            .record(&obs(Status::Degraded, false), ttl, t0 + 60 * MINUTE)
            .unwrap();
        store
            .record(&obs(Status::Unknown, true), ttl, t0 + 65 * MINUTE)
            .unwrap();
        let q = HistoryQuery {
            days: 1,
            ..HistoryQuery::default()
        };
        let page = store.query(&q, t0 + 66 * MINUTE).unwrap();
        let reasons: Vec<&str> = page.rows.iter().map(|r| r.reason.as_str()).collect();
        assert_eq!(
            reasons,
            ["source_error", "observed", "monitoring_gap", "observed"]
        );
        assert!(page.rows[0].ongoing);
        assert_eq!(page.rows[3].end_ms, Some(t0 + 17 * MINUTE));
        let operational = page
            .totals
            .iter()
            .find(|t| t.status == "operational")
            .unwrap();
        assert_eq!(operational.duration_ms, 17 * MINUTE);
        // Filtering by state does not change coverage totals.
        let degraded = store
            .query(
                &HistoryQuery {
                    status: "degraded".into(),
                    ..q.clone()
                },
                t0 + 66 * MINUTE,
            )
            .unwrap();
        assert_eq!(degraded.rows.len(), 1);
        assert_eq!(degraded.totals.len(), page.totals.len());
    }

    #[test]
    fn pages_have_no_duplicates_and_old_intervals_are_pruned() {
        let store = Store::in_memory();
        let t0 = 1_800_000_000_000;
        for i in 0..150 {
            let status = if i % 2 == 0 {
                Status::Operational
            } else {
                Status::Degraded
            };
            store
                .record(&obs(status, false), 10 * MINUTE, t0 + i * MINUTE)
                .unwrap();
        }
        let now = t0 + 151 * MINUTE;
        let q = HistoryQuery {
            days: 7,
            ..HistoryQuery::default()
        };
        let first = store.query(&q, now).unwrap();
        assert_eq!(first.rows.len(), 100);
        let second = store
            .query(
                &HistoryQuery {
                    before: first.next_cursor.unwrap(),
                    ..q.clone()
                },
                now,
            )
            .unwrap();
        assert_eq!(second.rows.len(), 50);
        assert_eq!(second.next_cursor, None);
        assert!(second.rows.iter().all(|r| r.id < first.rows[99].id));
        store.prune(now + 31 * DAY).unwrap();
        assert_eq!(store.query(&q, now).unwrap().rows.len(), 1);
    }

    #[test]
    fn local_events_are_kept_newest_first_and_pruned() {
        let store = Store::in_memory();
        let t0 = 1_800_000_000_000;
        store.record_local("Aspen", t0, "ok", "Answered").unwrap();
        store
            .record_local("Aspen", t0 + MINUTE, "problem", "HTTP 503")
            .unwrap();
        store.record_local("Core", t0, "ok", "Connected").unwrap();
        let events = store.local_events("Aspen", 5).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].state, "problem");
        store.prune(t0 + 31 * DAY).unwrap();
        assert!(store.local_events("Aspen", 5).unwrap().is_empty());
    }

    #[test]
    fn routes_and_their_events_are_kept_and_pruned() {
        let store = Store::in_memory();
        let t0 = 1_800_000_000_000;
        store
            .record_route("Resolver B", t0, "{\"a\":1}", "[]")
            .unwrap();
        store
            .record_route("Resolver B", t0 + MINUTE, "{\"a\":2}", "[]")
            .unwrap();
        assert_eq!(
            store.route_samples("Resolver B", t0 + 1).unwrap(),
            ["{\"a\":2}"]
        );
        assert_eq!(
            store.latest_route("Resolver B").unwrap().unwrap().0,
            t0 + MINUTE
        );
        let event = RouteEvent {
            at_ms: t0 + MINUTE,
            since_ms: t0,
            kind: "detour".into(),
            what: "is taking the long way".into(),
            recovered: false,
        };
        store.record_route_event("Resolver B", &event).unwrap();
        assert_eq!(store.route_events("Resolver B", 5).unwrap(), [event]);
        store.prune(t0 + 31 * DAY).unwrap();
        assert!(store.latest_route("Resolver B").unwrap().is_none());
        assert!(store.route_events("Resolver B", 5).unwrap().is_empty());
    }

    #[test]
    fn key_values_round_trip() {
        let store = Store::in_memory();
        assert_eq!(store.get("snapshot").unwrap(), None);
        store.put("snapshot", "{}").unwrap();
        store.put("snapshot", "{\"a\":1}").unwrap();
        assert_eq!(store.get("snapshot").unwrap().as_deref(), Some("{\"a\":1}"));
    }
}
