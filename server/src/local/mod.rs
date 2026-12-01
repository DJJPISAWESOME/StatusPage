//! Local monitoring: things only reachable, or only meaningful, from inside the district's
//! network, for the Rust server only (the Cloudflare Worker has no `/api/local`).
//!
//! Each `[[checks]]` entry is polled on its own interval. One poll gives an `Outcome`; the
//! `Lifecycle` turns polls into the state people see (two bad polls to turn bad, two good to
//! recover). A check whose `depends_on` parent is down reports "unreachable because <parent>
//! is down" instead of a problem of its own, so one cause is shown once. Changes of state are
//! kept in SQLite for a short history.
//!
//! The goal is "what's wrong and why, in one sentence", not a network management system:
//! a handful of probes (http, tcp, dns, ups, dnsdist), each saying what it found in words.

pub mod config;
pub mod dns;
pub mod dnsdist;
pub mod http;
pub mod path;
pub mod reach;
pub mod routes;
pub mod state;
pub mod tcp;
pub mod trace;
pub mod ups;

use crate::history::Store;
use crate::time::{iso, now_ms};
use config::{Check, Probe};
use serde_json::{Value, json};
use state::{Health, Lifecycle, Outcome};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Reads an environment variable (tests pass their own).
pub type Env = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// The real environment: unset or blank is None.
pub fn process_env() -> Env {
    Arc::new(|name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty()))
}

/// What `[reach]` and `[paths]` add to the report.
#[derive(Default)]
pub struct Extra {
    /// Reachability results, shaped as checks (group "From here").
    pub checks: Vec<Value>,
    /// Ongoing route changes, shaped as root causes.
    pub causes: Vec<Value>,
    pub paths: Option<Value>,
}

/// Samples kept for each check's sparkline.
const SAMPLES: usize = 30;
/// Changes of state listed per check.
const RECENT: usize = 5;

/// Per-check resources, made once.
enum Runner {
    Http(Result<reqwest::Client, String>),
    Tcp,
    Dns(Option<Result<tokio_rustls::TlsConnector, String>>),
    Ups,
    Dnsdist(Result<dnsdist::Dnsdist, String>),
}

#[derive(Default)]
struct Runtime {
    life: Lifecycle,
    samples: VecDeque<f64>,
}

struct Entry {
    check: Check,
    runner: Runner,
    runtime: Mutex<Runtime>,
}

pub struct Monitor {
    entries: Vec<Entry>,
    store: Store,
    env: Env,
}

impl Monitor {
    pub fn new(checks: Vec<Check>, store: Store, env: Env) -> Monitor {
        let entries = checks
            .into_iter()
            .map(|check| {
                let runner = match &check.probe {
                    Probe::Http(p) => Runner::Http(http::client(p, check.timeout)),
                    Probe::Tcp(_) => Runner::Tcp,
                    Probe::Dns(p) => Runner::Dns(
                        (p.transport == config::DnsTransport::Tls).then(|| dns::tls_connector(p)),
                    ),
                    Probe::Ups(_) => Runner::Ups,
                    Probe::Dnsdist(_) => Runner::Dnsdist(dnsdist::Dnsdist::new(check.timeout)),
                };
                Entry {
                    check,
                    runner,
                    runtime: Mutex::new(Runtime::default()),
                }
            })
            .collect();
        Monitor {
            entries,
            store,
            env,
        }
    }

    pub fn configured(&self) -> bool {
        !self.entries.is_empty()
    }

    /// Every upstream the dnsdist checks reported last, with an address to trace to.
    pub fn resolver_upstreams(&self) -> Vec<(String, std::net::IpAddr)> {
        let mut out: Vec<(String, std::net::IpAddr)> = Vec::new();
        for e in &self.entries {
            if let (Probe::Dnsdist(p), Runner::Dnsdist(Ok(d))) = (&e.check.probe, &e.runner) {
                for (name, ip) in d.upstreams(p) {
                    if !out.iter().any(|(n, _)| *n == name) {
                        out.push((name, ip));
                    }
                }
            }
        }
        out
    }

    /// Runs one check's probe once (without touching its state).
    async fn probe(&self, entry: &Entry) -> Outcome {
        let c = &entry.check;
        let setup = |e: &String| Outcome::new(Health::Unknown, format!("Setup failed: {e}"));
        let work = async {
            match (&c.probe, &entry.runner) {
                (Probe::Http(p), Runner::Http(client)) => match client {
                    Ok(client) => http::run(&c.name, p, client, c.timeout).await,
                    Err(e) => setup(e),
                },
                (Probe::Tcp(p), _) => tcp::run(&c.name, p, c.timeout).await,
                (Probe::Dns(p), Runner::Dns(connector)) => match connector {
                    Some(Err(e)) => setup(e),
                    Some(Ok(tls)) => dns::run(&c.name, p, Some(tls), c.timeout).await,
                    None => dns::run(&c.name, p, None, c.timeout).await,
                },
                (Probe::Ups(p), _) => ups::run(&c.name, p, self.env.as_ref(), c.timeout).await,
                (Probe::Dnsdist(p), Runner::Dnsdist(d)) => match d {
                    Ok(d) => d.run(&c.name, p, self.env.as_ref(), c.timeout).await,
                    Err(e) => setup(e),
                },
                _ => Outcome::new(Health::Unknown, "Not set up."),
            }
        };
        // Every probe has its own time limit; this is a backstop.
        match tokio::time::timeout(c.timeout * 3 + Duration::from_secs(1), work).await {
            Ok(outcome) => outcome,
            Err(_) => Outcome::new(Health::Problem, "The check didn't finish in time.")
                .headline(format!("{} isn't answering.", c.name)),
        }
    }

    /// Polls one check and applies the result, recording a change of state.
    async fn poll_entry(&self, entry: &Entry) {
        let outcome = self.probe(entry).await;
        self.apply(entry, outcome, now_ms()).await;
    }

    async fn apply(&self, entry: &Entry, outcome: Outcome, now: i64) {
        for note in &outcome.notes {
            tracing::info!(check = %entry.check.name, %note, "local check note");
            let (store, name, note) = (self.store.clone(), entry.check.name.clone(), note.clone());
            let _ =
                tokio::task::spawn_blocking(move || store.record_local(&name, now, "note", &note))
                    .await;
        }
        let transition = {
            let mut runtime = entry
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(sample) = outcome.sample {
                if runtime.samples.len() == SAMPLES {
                    runtime.samples.pop_front();
                }
                runtime.samples.push_back((sample * 10.0).round() / 10.0);
            }
            let c = &entry.check;
            runtime
                .life
                .apply(outcome, c.fail_after, c.recover_after, now)
        };
        if let Some(t) = transition {
            tracing::info!(check = %entry.check.name, from = t.from.as_str(), to = t.to.as_str(), reason = %t.reason, "local check changed");
            let store = self.store.clone();
            let name = entry.check.name.clone();
            let _ = tokio::task::spawn_blocking(move || {
                store.record_local(&name, now, t.to.as_str(), &t.reason)
            })
            .await;
        }
    }

    /// Polls every check once, all at the same time (tests and the first round).
    pub async fn poll_all(&self) {
        futures_util::future::join_all(self.entries.iter().map(|e| self.poll_entry(e))).await;
    }

    /// Polls one check by name, once.
    pub async fn poll(&self, name: &str) {
        if let Some(entry) = self.entries.iter().find(|e| e.check.name == name) {
            self.poll_entry(entry).await;
        }
    }

    /// Applies a given outcome to a check, as if a poll had found it (tests).
    pub async fn record(&self, name: &str, outcome: Outcome, now: i64) {
        if let Some(entry) = self.entries.iter().find(|e| e.check.name == name) {
            self.apply(entry, outcome, now).await;
        }
    }

    /// One task per check, each on its own interval; starts are spread out a little.
    pub fn start(self: &Arc<Self>) {
        for index in 0..self.entries.len() {
            let monitor = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(250 * index as u64)).await;
                let entry = &monitor.entries[index];
                let mut ticker = tokio::time::interval(entry.check.interval);
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                loop {
                    ticker.tick().await;
                    monitor.poll_entry(entry).await;
                }
            });
        }
    }

    /// The `/api/local` answer.
    pub fn report(&self) -> Value {
        self.report_with(Extra::default())
    }

    /// The `/api/local` answer with reachability checks, route causes and paths added.
    pub fn report_with(&self, extra: Extra) -> Value {
        if !self.configured() && extra.checks.is_empty() && extra.paths.is_none() {
            return json!({ "configured": false });
        }
        let snapshot: Vec<(Lifecycle, Vec<f64>)> = self
            .entries
            .iter()
            .map(|e| {
                let r = e
                    .runtime
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                (r.life.clone(), r.samples.iter().copied().collect())
            })
            .collect();
        let index: HashMap<&str, usize> = self
            .entries
            .iter()
            .enumerate()
            .map(|(i, e)| (e.check.name.as_str(), i))
            .collect();
        // The highest ancestor that is down, for a check that is not fine itself.
        let root_of = |i: usize| -> Option<usize> {
            if snapshot[i].0.state == Health::Ok {
                return None;
            }
            let mut root = None;
            let mut at = i;
            let mut hops = 0;
            while let Some(parent) = self.entries[at]
                .check
                .depends_on
                .as_deref()
                .and_then(|p| index.get(p).copied())
            {
                if snapshot[parent].0.state == Health::Problem {
                    root = Some(parent);
                }
                at = parent;
                hops += 1;
                if hops > self.entries.len() {
                    break;
                }
            }
            root
        };
        let mut affects: HashMap<usize, Vec<String>> = HashMap::new();
        let mut checks = Vec::new();
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for (i, entry) in self.entries.iter().enumerate() {
            let (life, samples) = &snapshot[i];
            let c = &entry.check;
            let latest = life.latest.clone().unwrap_or_default();
            let root = root_of(i);
            let (state, reason, cause) = match root {
                Some(r) => {
                    let parent = &self.entries[r].check.name;
                    affects.entry(r).or_default().push(c.name.clone());
                    (
                        Health::Unknown,
                        format!("Unreachable because {parent} is down."),
                        Some(parent.clone()),
                    )
                }
                None => (
                    life.state,
                    if life.shown.reason.is_empty() {
                        "Not checked yet.".to_string()
                    } else {
                        life.shown.reason.clone()
                    },
                    None,
                ),
            };
            *counts.entry(state.as_str()).or_default() += 1;
            let recent: Vec<Value> = self
                .store
                .local_events(&c.name, RECENT)
                .unwrap_or_default()
                .into_iter()
                .map(|e| json!({ "at": iso(e.at_ms), "state": e.state, "reason": e.reason }))
                .collect();
            checks.push(json!({
                "name": c.name,
                "kind": c.probe.kind(),
                "group": c.group,
                "state": state.as_str(),
                "reason": reason,
                "headline": if root.is_none() && state.bad() { life.shown.headline.clone() } else { None },
                "cause": cause,
                "dependsOn": c.depends_on,
                "since": life.since.map(iso),
                "checkedAt": life.checked_at.map(iso),
                "confirming": life.latest.as_ref().is_some_and(|l| l.health != life.state && l.health != Health::Unknown),
                "latencyMs": latest.latency_ms.map(|l| (l * 10.0).round() / 10.0),
                "certDaysLeft": latest.cert_days_left,
                "details": latest.details,
                "samples": samples,
                "sampleUnit": if matches!(c.probe, Probe::Dnsdist(_)) { "queries/s" } else { "ms" },
                "intervalSeconds": c.interval.as_secs(),
                "recent": recent,
            }));
        }
        for check in extra.checks {
            let state = check["state"].as_str().unwrap_or("unknown").to_string();
            *counts
                .entry(match state.as_str() {
                    "ok" => "ok",
                    "attention" => "attention",
                    "problem" => "problem",
                    _ => "unknown",
                })
                .or_default() += 1;
            checks.push(check);
        }
        let mut causes: Vec<(usize, Health)> = checks
            .iter()
            .enumerate()
            .filter_map(|(i, v)| {
                let state = match v["state"].as_str() {
                    Some("problem") => Health::Problem,
                    Some("attention") => Health::Attention,
                    _ => return None,
                };
                Some((i, state))
            })
            .collect();
        causes.sort_by(|a, b| {
            b.1.cmp(&a.1).then_with(|| {
                checks[a.0]["since"]
                    .as_str()
                    .cmp(&checks[b.0]["since"].as_str())
            })
        });
        let mut root_causes: Vec<Value> = causes
            .iter()
            .map(|(i, _)| {
                let v = &checks[*i];
                let name = v["name"].as_str().unwrap_or_default();
                json!({
                    "name": name,
                    "group": v["group"],
                    "kind": v["kind"],
                    "state": v["state"],
                    "headline": v["headline"].as_str().map(str::to_string).unwrap_or_else(|| {
                        if v["state"] == "problem" { format!("{name} has a problem.") } else { format!("{name} needs a look.") }
                    }),
                    "reason": v["reason"],
                    "since": v["since"],
                    "affects": affects.get(i).cloned().unwrap_or_default(),
                })
            })
            .collect();
        // Route changes join as their own root causes, after problems and in order of age.
        root_causes.extend(extra.causes);
        let rank = |v: &Value| if v["state"] == "problem" { 0 } else { 1 };
        root_causes.sort_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then_with(|| a["since"].as_str().cmp(&b["since"].as_str()))
        });
        let mut groups: Vec<(String, Vec<Value>)> = Vec::new();
        for check in checks {
            let group = check["group"].as_str().unwrap_or("Local").to_string();
            match groups.iter_mut().find(|(g, _)| *g == group) {
                Some((_, list)) => list.push(check),
                None => groups.push((group, vec![check])),
            }
        }
        let checked = snapshot.iter().filter_map(|(l, _)| l.checked_at).max();
        let mut report = json!({
            "configured": true,
            "checkedAt": checked.map(iso),
            "summary": {
                "ok": counts.get("ok").copied().unwrap_or(0),
                "attention": counts.get("attention").copied().unwrap_or(0),
                "problem": counts.get("problem").copied().unwrap_or(0),
                "unknown": counts.get("unknown").copied().unwrap_or(0),
            },
            "rootCauses": root_causes,
            "groups": groups.into_iter().map(|(name, checks)| json!({ "name": name, "checks": checks })).collect::<Vec<_>>(),
        });
        if let Some(paths) = extra.paths {
            report["paths"] = paths;
        }
        report
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use config::{CheckConfig, build_checks};

    fn monitor() -> Monitor {
        let tcp = |name: &str, group: &str, parent: Option<&str>| CheckConfig {
            name: name.into(),
            kind: "tcp".into(),
            group: Some(group.into()),
            address: Some("192.0.2.1:22".into()),
            depends_on: parent.map(str::to_string),
            ..CheckConfig::default()
        };
        let checks = build_checks(&[
            tcp("Core switch", "Core", None),
            tcp("Bristol switch", "Building", Some("Core switch")),
            tcp("Aspen", "Apps", Some("Bristol switch")),
            tcp("Printer", "Building", None),
        ])
        .unwrap();
        Monitor::new(checks, Store::in_memory(), Arc::new(|_| None))
    }

    fn down(name: &str) -> Outcome {
        Outcome::new(Health::Problem, "The connection was refused.")
            .headline(format!("{name} is down from inside the district."))
    }

    #[tokio::test]
    async fn one_root_cause_is_reported_once() {
        let m = monitor();
        for at in [1, 2] {
            for name in ["Core switch", "Bristol switch", "Aspen"] {
                m.record(name, down(name), at).await;
            }
            m.record(
                "Printer",
                Outcome::new(Health::Ok, "Connected").latency(3.0),
                at,
            )
            .await;
        }
        let report = m.report();
        assert_eq!(report["configured"], true);
        let causes = report["rootCauses"].as_array().unwrap();
        assert_eq!(causes.len(), 1);
        assert_eq!(causes[0]["name"], "Core switch");
        assert_eq!(causes[0]["affects"], json!(["Bristol switch", "Aspen"]));
        let groups = report["groups"].as_array().unwrap();
        assert_eq!(groups[0]["name"], "Core");
        let aspen = &groups[2]["checks"][0];
        assert_eq!(aspen["state"], "unknown");
        assert_eq!(aspen["reason"], "Unreachable because Core switch is down.");
        assert_eq!(aspen["cause"], "Core switch");
        assert_eq!(report["summary"]["problem"], 1);
        assert_eq!(report["summary"]["ok"], 1);
        let core = &groups[0]["checks"][0];
        assert_eq!(core["recent"][0]["state"], "problem");
    }

    #[tokio::test]
    async fn a_child_that_is_fine_stays_fine_and_one_bad_poll_is_not_reported() {
        let m = monitor();
        m.record("Core switch", down("Core switch"), 1).await;
        m.record("Core switch", down("Core switch"), 2).await;
        m.record("Bristol switch", Outcome::new(Health::Ok, "Connected"), 2)
            .await;
        m.record("Printer", Outcome::new(Health::Ok, "Connected"), 1)
            .await;
        m.record("Printer", down("Printer"), 2).await;
        let report = m.report();
        let causes = report["rootCauses"].as_array().unwrap();
        assert_eq!(causes.len(), 1, "{causes:?}");
        let bristol = &report["groups"][1]["checks"][0];
        assert_eq!(bristol["state"], "ok");
        let printer = &report["groups"][1]["checks"][1];
        assert_eq!(printer["state"], "ok");
        assert_eq!(printer["confirming"], true);
    }

    #[test]
    fn nothing_configured_says_so() {
        let m = Monitor::new(Vec::new(), Store::in_memory(), Arc::new(|_| None));
        assert_eq!(m.report(), json!({ "configured": false }));
    }
}
