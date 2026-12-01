//! Connectivity from inside, beyond status pages: how the services Signal follows are reached
//! from here (`[reach]`), and the routes traffic takes to them and to our DNS upstreams
//! (`[paths]`), with the changes that matter. Both are off unless enabled, run only on the
//! Rust server and keep to a gentle pace: a few public hostnames every few minutes with
//! jitter, and one traceroute at a time every quarter of an hour.

use super::Monitor;
use super::config::{PathsConfig, ReachConfig};
use super::path::{self, Baseline, Rules, Sample, Watch};
use super::reach::{self, Timing};
use super::state::{Detail, Health, Lifecycle, Outcome};
use super::trace::{self, Hop, TraceOptions};
use crate::history::{RouteEvent, Store};
use crate::http::Upstream;
use crate::network::ripe::read;
use crate::time::{DAY, iso, now_ms};
use crate::visitor::is_public;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Lookups of new addresses per trace (RIPEstat is asked gently; the rest wait for the next).
const ASN_BUDGET: usize = 8;
const GEO_BUDGET: usize = 4;
const LOOKUP_TTL_MS: i64 = DAY;
/// Traces in a row before a route finding is raised, or ended.
const PERSIST: u32 = 2;
const BASELINE_WINDOW_MS: i64 = 7 * DAY;

/// Something to trace to.
#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    /// "Resolver B", "Microsoft 365".
    pub name: String,
    /// "DNS to Resolver B", "Traffic to Microsoft 365".
    pub subject: String,
    pub host: String,
    pub resolver: bool,
}

#[derive(Default)]
struct ReachState {
    name: String,
    timings: Vec<Timing>,
    life: Lifecycle,
}

#[derive(Default)]
struct PathState {
    target: Option<Target>,
    address: Option<IpAddr>,
    error: Option<String>,
    checked_at: Option<i64>,
}

/// What the network lookups found about an address, cached a day.
#[derive(Clone, Default)]
struct Place {
    asn: Option<u32>,
    holder: Option<String>,
    city: Option<String>,
    name: Option<String>,
}

pub struct Routes {
    reach: ReachConfig,
    paths: PathsConfig,
    own: Vec<u32>,
    http: Upstream,
    store: Store,
    monitor: Arc<Monitor>,
    tls: Result<tokio_rustls::TlsConnector, String>,
    /// The port reach timings use (443; tests use their own servers).
    port: u16,
    reach_state: Mutex<BTreeMap<String, ReachState>>,
    path_state: Mutex<BTreeMap<String, PathState>>,
    places: Mutex<HashMap<IpAddr, (i64, Place)>>,
    asn_names: Mutex<HashMap<u32, (i64, Option<String>)>>,
    tracing: tokio::sync::Mutex<()>,
}

/// ±20% around `base`.
fn jitter(base: Duration) -> Duration {
    let r = uuid::Uuid::new_v4().as_bytes()[0] as f64 / 255.0;
    base.mul_f64(0.8 + 0.4 * r)
}

impl Routes {
    pub fn new(
        reach: ReachConfig,
        paths: PathsConfig,
        own: Vec<u32>,
        http: Upstream,
        store: Store,
        monitor: Arc<Monitor>,
    ) -> Routes {
        Routes {
            reach,
            paths,
            own,
            http,
            store,
            monitor,
            tls: reach::connector(Vec::new()),
            port: 443,
            reach_state: Mutex::new(BTreeMap::new()),
            path_state: Mutex::new(BTreeMap::new()),
            places: Mutex::new(HashMap::new()),
            asn_names: Mutex::new(HashMap::new()),
            tracing: tokio::sync::Mutex::new(()),
        }
    }

    /// For tests: time hosts on another port, trusting extra roots.
    pub fn with_test_tls(
        mut self,
        port: u16,
        roots: Vec<tokio_rustls::rustls::pki_types::CertificateDer<'static>>,
    ) -> Routes {
        self.port = port;
        self.tls = reach::connector(roots);
        self
    }

    pub fn enabled(&self) -> bool {
        self.reach.enabled || self.paths.enabled
    }

    // --- Reach -----------------------------------------------------------------------------

    /// The services to time and their hostnames.
    pub fn reach_services(&self) -> Vec<(String, String, Vec<String>)> {
        crate::providers::catalog::SERVICES
            .iter()
            .filter(|s| {
                self.reach.services.is_empty() || self.reach.services.iter().any(|id| id == s.id)
            })
            .filter_map(|s| {
                let hosts: Vec<String> = match self.reach.hosts.get(s.id) {
                    Some(h) => h.clone(),
                    None => reach::default_hosts(s.id)
                        .iter()
                        .map(|h| h.to_string())
                        .collect(),
                };
                (!hosts.is_empty()).then(|| (s.id.to_string(), s.name.to_string(), hosts))
            })
            .collect()
    }

    /// Times one service's hosts, one after another, and applies the result.
    pub async fn time_service(&self, id: &str, name: &str, hosts: &[String]) {
        let Ok(tls) = &self.tls else { return };
        let timeout = Duration::from_secs(10);
        let mut timings = Vec::new();
        for host in hosts.iter().take(3) {
            timings.push(reach::time_host(host, self.port, tls, timeout).await);
        }
        let health = match reach::reach(&timings) {
            reach::Reach::Works => Health::Ok,
            reach::Reach::Slow => Health::Attention,
            reach::Reach::Fails => Health::Problem,
        };
        let outcome = Outcome::new(health, reach::evidence(&timings));
        let mut state = self.reach_state.lock().unwrap_or_else(|p| p.into_inner());
        let entry = state.entry(id.to_string()).or_default();
        entry.name = name.to_string();
        entry.timings = timings;
        entry.life.apply(outcome, 2, 2, now_ms());
    }

    pub async fn time_all(&self) {
        let services = self.reach_services();
        let limit = Arc::new(tokio::sync::Semaphore::new(self.reach.concurrency.max(1)));
        let work = services.iter().map(|(id, name, hosts)| {
            let limit = limit.clone();
            async move {
                let _slot = limit.acquire().await;
                self.time_service(id, name, hosts).await;
            }
        });
        futures_util::future::join_all(work).await;
    }

    // --- Paths -----------------------------------------------------------------------------

    /// Everything to trace: chosen services, our resolvers' upstreams, and hand-given targets.
    pub fn targets(&self) -> Vec<Target> {
        let mut out = Vec::new();
        for id in &self.paths.services {
            if let Some(s) = crate::providers::catalog::service(id) {
                let host = self
                    .reach
                    .hosts
                    .get(s.id)
                    .and_then(|h| h.first().cloned())
                    .or_else(|| reach::default_hosts(s.id).first().map(|h| h.to_string()));
                if let Some(host) = host {
                    out.push(Target {
                        name: s.name.to_string(),
                        subject: format!("Traffic to {}", s.name),
                        host,
                        resolver: false,
                    });
                }
            }
        }
        if self.paths.resolvers {
            for (name, ip) in self.monitor.resolver_upstreams() {
                out.push(Target {
                    subject: format!("DNS to {name}"),
                    name,
                    host: ip.to_string(),
                    resolver: true,
                });
            }
        }
        for t in &self.paths.targets {
            out.push(Target {
                name: t.name.clone(),
                subject: if t.resolver {
                    format!("DNS to {}", t.name)
                } else {
                    format!("Traffic to {}", t.name)
                },
                host: t.host.clone(),
                resolver: t.resolver,
            });
        }
        let mut seen = std::collections::HashSet::new();
        out.retain(|t| seen.insert(t.name.clone()));
        out
    }

    async fn address(&self, host: &str) -> Result<IpAddr, String> {
        if let Ok(ip) = host.parse::<IpAddr>() {
            return Ok(ip);
        }
        let found: Vec<IpAddr> = tokio::net::lookup_host((host, 443))
            .await
            .map_err(|e| format!("{host} doesn't resolve ({e})"))?
            .map(|a| a.ip())
            .collect();
        found
            .iter()
            .find(|ip| ip.is_ipv6() == self.paths.ipv6)
            .or(found.first())
            .copied()
            .ok_or_else(|| format!("{host} has no addresses"))
    }

    /// RIPEstat: the network an address is announced from, and its holder.
    async fn asn_of(&self, ip: IpAddr) -> Option<(u32, Option<String>)> {
        let block =
            crate::network::bgp::address_block(&ip.to_string()).unwrap_or_else(|| ip.to_string());
        let data = read(
            &self.http,
            format!("network-info/data.json?resource={block}"),
            8000,
            64 * 1024,
        )
        .await
        .ok()?;
        let asn = data["asns"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|a| crate::json::string(a).parse::<u32>().ok())
            .filter(|a| *a > 0)?;
        let now = now_ms();
        let known = self
            .asn_names
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&asn)
            .filter(|(at, _)| now - at < LOOKUP_TTL_MS)
            .map(|(_, h)| h.clone());
        let holder = match known {
            Some(h) => h,
            None => {
                let h = read(
                    &self.http,
                    format!("as-overview/data.json?resource=AS{asn}"),
                    8000,
                    64 * 1024,
                )
                .await
                .ok()
                .and_then(|o| o["holder"].as_str().map(str::to_string));
                self.asn_names
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(asn, (now, h.clone()));
                h
            }
        };
        Some((asn, holder))
    }

    /// RIPEstat's public geolocation for an address: its city, if it names one.
    async fn geolocate(&self, ip: IpAddr) -> Option<String> {
        let data = read(
            &self.http,
            format!("maxmind-geo-lite/data.json?resource={ip}"),
            8000,
            64 * 1024,
        )
        .await
        .ok()?;
        data["located_resources"]
            .as_array()?
            .iter()
            .flat_map(|r| r["locations"].as_array().cloned().unwrap_or_default())
            .find_map(|l| {
                l["city"]
                    .as_str()
                    .filter(|c| !c.is_empty())
                    .map(str::to_string)
            })
    }

    /// Fills in names, cities and networks for a trace's hops, within the lookup budgets.
    async fn enrich(&self, hops: &mut [Hop], names: HashMap<IpAddr, String>) {
        let now = now_ms();
        let (mut asn_budget, mut geo_budget) = (ASN_BUDGET, GEO_BUDGET);
        for hop in hops.iter_mut() {
            let Some(ip) = hop.address else { continue };
            let cached = self
                .places
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .get(&ip)
                .filter(|(at, _)| now - at < LOOKUP_TTL_MS)
                .map(|(_, p)| p.clone());
            let place = match cached {
                Some(p) => p,
                None => {
                    let name = names.get(&ip).cloned();
                    let mut place = Place {
                        city: name.as_deref().and_then(path::city_of).map(str::to_string),
                        name,
                        ..Place::default()
                    };
                    let public = is_public(ip);
                    if public && asn_budget > 0 {
                        asn_budget -= 1;
                        if let Some((asn, holder)) = self.asn_of(ip).await {
                            place.asn = Some(asn);
                            place.holder = holder;
                        }
                    }
                    if public && place.city.is_none() && geo_budget > 0 {
                        geo_budget -= 1;
                        place.city = self.geolocate(ip).await;
                    }
                    // Only a complete answer is kept; a skipped lookup is tried next time.
                    if !public || place.asn.is_some() {
                        self.places
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .insert(ip, (now, place.clone()));
                    }
                    place
                }
            };
            hop.asn = place.asn;
            hop.holder = place.holder;
            hop.city = place.city;
            hop.name = place.name;
        }
    }

    /// Traces one target, stores it and checks it against the target's usual route.
    pub async fn trace_target(&self, target: &Target) {
        let _one_at_a_time = self.tracing.lock().await;
        let now = now_ms();
        let result = match self.address(&target.host).await {
            Err(e) => Err((None, e)),
            Ok(ip) => {
                let options = TraceOptions {
                    max_hops: self.paths.max_hops,
                    ..TraceOptions::default()
                };
                let work = tokio::task::spawn_blocking(move || {
                    trace::trace(ip, options).map(|hops| {
                        let names = hops
                            .iter()
                            .filter_map(|h| h.address)
                            .filter_map(|a| reverse_name(a).map(|n| (a, n)))
                            .collect::<HashMap<_, _>>();
                        (hops, names)
                    })
                })
                .await
                .unwrap_or_else(|_| Err("The trace stopped unexpectedly.".into()));
                match work {
                    Ok((hops, names)) => Ok((ip, hops, names)),
                    Err(e) => Err((Some(ip), e)),
                }
            }
        };
        let (ip, mut hops, names) = match result {
            Ok(r) => r,
            Err((ip, e)) => {
                let mut state = self.path_state.lock().unwrap_or_else(|p| p.into_inner());
                let s = state.entry(target.name.clone()).or_default();
                s.target = Some(target.clone());
                s.address = ip;
                s.error = Some(e);
                s.checked_at = Some(now);
                return;
            }
        };
        self.enrich(&mut hops, names).await;
        let sample = Sample::from_hops(&hops, &self.own, now);
        self.consider(target, &sample, &hops).await;
        let mut state = self.path_state.lock().unwrap_or_else(|p| p.into_inner());
        let s = state.entry(target.name.clone()).or_default();
        s.target = Some(target.clone());
        s.address = Some(ip);
        s.error = None;
        s.checked_at = Some(now);
    }

    /// Stores a sample and runs the baseline comparison; records any event it raises.
    pub async fn consider(&self, target: &Target, sample: &Sample, hops: &[Hop]) {
        let store = self.store.clone();
        let key = target.name.clone();
        let sample_json = serde_json::to_string(sample).unwrap_or_default();
        let hops_json = serde_json::to_string(hops).unwrap_or_default();
        let at = sample.at_ms;
        let rules = Rules {
            hop_tolerance: self.paths.hop_tolerance,
            detour_ms: self.paths.detour_ms,
            detour_ratio: self.paths.detour_ratio,
        };
        let min = self.paths.min_samples;
        let current = sample.clone();
        let _ = tokio::task::spawn_blocking(move || -> rusqlite::Result<()> {
            let past: Vec<Sample> = store
                .route_samples(&key, at - BASELINE_WINDOW_MS)?
                .iter()
                .filter_map(|s| serde_json::from_str(s).ok())
                .collect();
            store.record_route(&key, at, &sample_json, &hops_json)?;
            let watch_key = format!("route-watch/{key}");
            let mut watch: Watch = store
                .get(&watch_key)?
                .and_then(|w| serde_json::from_str(&w).ok())
                .unwrap_or_default();
            if let Some(baseline) = path::learn(&past, min) {
                let finding = path::compare(&baseline, &current, rules);
                if let Some(e) = watch.step(finding.as_ref(), &baseline, at, PERSIST) {
                    tracing::info!(target = %key, kind = %e.kind, what = %e.what, "route change");
                    store.record_route_event(
                        &key,
                        &RouteEvent {
                            at_ms: e.at_ms,
                            since_ms: e.since_ms,
                            kind: e.kind,
                            what: e.what,
                            recovered: e.recovered,
                        },
                    )?;
                }
            }
            store.put(
                &watch_key,
                &serde_json::to_string(&watch).unwrap_or_default(),
            )
        })
        .await;
    }

    pub async fn trace_all(&self) {
        let targets = self.targets();
        self.retire(&targets);
        for target in targets {
            self.trace_target(&target).await;
        }
    }

    /// Resolver upstreams that are no longer in dnsdist were removed on purpose: their target
    /// and its baseline are retired quietly, with one line in the history.
    pub fn retire(&self, targets: &[Target]) {
        let gone: Vec<Target> = {
            let mut state = self.path_state.lock().unwrap_or_else(|p| p.into_inner());
            let names: Vec<String> = state
                .iter()
                .filter(|(name, s)| {
                    s.target.as_ref().is_some_and(|t| t.resolver)
                        && !self.paths.targets.iter().any(|t| &t.name == *name)
                        && !targets.iter().any(|t| &t.name == *name)
                })
                .map(|(name, _)| name.clone())
                .collect();
            names
                .iter()
                .filter_map(|n| state.remove(n).and_then(|s| s.target))
                .collect()
        };
        let now = now_ms();
        for target in gone {
            tracing::info!(target = %target.name, "resolver upstream removed; its route is retired");
            let _ = self.store.record_route_event(
                &target.name,
                &RouteEvent {
                    at_ms: now,
                    since_ms: now,
                    kind: "retired".into(),
                    what: "was removed from the resolvers".into(),
                    recovered: true,
                },
            );
            let _ = self
                .store
                .put(&format!("route-watch/{}", target.name), "{}");
        }
    }

    /// The schedules: reach every few minutes, traces every quarter hour, both jittered.
    pub fn start(self: &Arc<Self>) {
        if self.reach.enabled {
            let routes = self.clone();
            let every = self
                .reach
                .interval
                .duration()
                .unwrap_or(Duration::from_secs(180));
            tokio::spawn(async move {
                tokio::time::sleep(jitter(Duration::from_secs(20))).await;
                loop {
                    routes.time_all().await;
                    tokio::time::sleep(jitter(every)).await;
                }
            });
        }
        if self.paths.enabled {
            let routes = self.clone();
            let every = self
                .paths
                .interval
                .duration()
                .unwrap_or(Duration::from_secs(900));
            tokio::spawn(async move {
                // After the first local checks, so resolver upstreams are known.
                tokio::time::sleep(jitter(Duration::from_secs(90))).await;
                loop {
                    let targets = routes.targets();
                    routes.retire(&targets);
                    for target in targets {
                        routes.trace_target(&target).await;
                        tokio::time::sleep(jitter(Duration::from_secs(5))).await;
                    }
                    tokio::time::sleep(jitter(every)).await;
                }
            });
        }
    }

    // --- Report ----------------------------------------------------------------------------

    /// Reach results as checks in a "From here" group, each sentence set against the status
    /// page (`statuses`: service id → status).
    pub fn reach_checks(&self, statuses: &HashMap<String, String>) -> Vec<Value> {
        let state = self.reach_state.lock().unwrap_or_else(|p| p.into_inner());
        state
            .iter()
            .map(|(id, s)| {
                let status = statuses.get(id).map(String::as_str).unwrap_or("unknown");
                let (_, sentence) = reach::verdict(&s.name, status, &s.timings);
                let health = s.life.state;
                let worst = s
                    .timings
                    .iter()
                    .find(|t| t.failed.is_some())
                    .or_else(|| s.timings.iter().max_by(|a, b| total(a).total_cmp(&total(b))));
                let details: Vec<Detail> = worst
                    .map(|t| {
                        let mut d = vec![Detail::new("Host", t.host.clone())];
                        for (label, v) in [
                            ("DNS", t.dns_ms),
                            ("Connect", t.connect_ms),
                            ("TLS", t.tls_ms),
                            ("First byte", t.first_byte_ms),
                        ] {
                            if let Some(v) = v {
                                d.push(Detail::new(label, super::http::millis(v)));
                            }
                        }
                        if let Some((step, why)) = &t.failed {
                            d.push(Detail::new(step.clone(), why.clone()).tone(Health::Problem));
                        }
                        d
                    })
                    .unwrap_or_default();
                let reason = if health == Health::Unknown {
                    s.life.shown.reason.clone()
                } else {
                    sentence.clone()
                };
                json!({
                    "name": s.name,
                    "id": id,
                    "kind": "reach",
                    "group": "From here",
                    "state": health.as_str(),
                    "reason": reason,
                    "headline": health.bad().then_some(sentence),
                    "status": status,
                    "cause": null,
                    "dependsOn": null,
                    "since": s.life.since.map(iso),
                    "checkedAt": s.life.checked_at.map(iso),
                    "confirming": s.life.latest.as_ref().is_some_and(|l| l.health != s.life.state),
                    "latencyMs": worst.map(|t| (total(t) * 10.0).round() / 10.0),
                    "certDaysLeft": null,
                    "details": details,
                    "samples": [],
                    "sampleUnit": "ms",
                    "intervalSeconds": self.reach.interval.duration().map(|d| d.as_secs()).unwrap_or(180),
                    "recent": [],
                    "hosts": s.timings,
                })
            })
            .collect()
    }

    /// Every traced target: its latest route, usual route, ongoing change and history.
    pub fn paths_report(&self) -> (Value, Vec<Value>) {
        let state = self.path_state.lock().unwrap_or_else(|p| p.into_inner());
        let mut causes = Vec::new();
        let mut targets = Vec::new();
        // Targets as they are now (a removed resolver upstream is gone), plus any traced
        // target the list no longer derives but that has not been retired yet.
        let known: Vec<Target> = {
            let mut list = self.targets();
            for s in state.values() {
                if let Some(t) = &s.target
                    && !t.resolver
                    && !list.iter().any(|x| x.name == t.name)
                {
                    list.push(t.clone());
                }
            }
            list
        };
        for target in known {
            let s = state.get(&target.name);
            let latest = self.store.latest_route(&target.name).ok().flatten();
            let past: Vec<Sample> = self
                .store
                .route_samples(&target.name, now_ms() - BASELINE_WINDOW_MS)
                .unwrap_or_default()
                .iter()
                .filter_map(|x| serde_json::from_str(x).ok())
                .collect();
            let baseline: Option<Baseline> = path::learn(&past, self.paths.min_samples);
            let watch: Watch = self
                .store
                .get(&format!("route-watch/{}", target.name))
                .ok()
                .flatten()
                .and_then(|w| serde_json::from_str(&w).ok())
                .unwrap_or_default();
            let events: Vec<Value> = self
                .store
                .route_events(&target.name, 8)
                .unwrap_or_default()
                .into_iter()
                .map(|e| {
                    json!({
                        "at": iso(e.at_ms), "since": iso(e.since_ms), "kind": e.kind,
                        "what": e.what, "recovered": e.recovered,
                        "text": format!("{} {}.", target.subject, e.what),
                    })
                })
                .collect();
            let (sample, hops): (Option<Sample>, Vec<Hop>) = match &latest {
                Some((_, sample, hops)) => (
                    serde_json::from_str(sample).ok(),
                    serde_json::from_str(hops).unwrap_or_default(),
                ),
                None => (None, Vec::new()),
            };
            let name_of = |sample: &Sample, asns: &[u32]| -> Vec<String> {
                asns.iter()
                    .filter(|a| !self.own.contains(a))
                    .map(|a| {
                        sample
                            .names
                            .get(a)
                            .cloned()
                            .unwrap_or_else(|| path::network_name(*a, None))
                    })
                    .collect()
            };
            let active = watch.active.as_ref().map(|(kind, what, since)| {
                json!({ "kind": kind, "what": what, "since": iso(*since), "text": format!("{} {what}.", target.subject) })
            });
            if let Some((_, what, since)) = &watch.active {
                causes.push(json!({
                    "name": target.name,
                    "group": "Routes",
                    "kind": "path",
                    "state": "attention",
                    "headline": format!("{} {what}.", target.subject),
                    "reason": baseline.as_ref().map(|b| format!(
                        "Usually {} hops and {} ms{}.",
                        b.hop_count,
                        b.rtt_ms.map(|r| r.round()).unwrap_or_default(),
                        if b.cities.is_empty() { String::new() } else { format!(" through {}", b.cities.join(" → ")) }
                    )).unwrap_or_default(),
                    "since": iso(*since),
                    "affects": [],
                }));
            }
            let state_word = if s.and_then(|s| s.error.as_ref()).is_some() {
                "unknown"
            } else if watch.active.is_some() {
                "attention"
            } else if sample.is_none() {
                "unknown"
            } else if baseline.is_none() {
                "learning"
            } else {
                "ok"
            };
            targets.push(json!({
                "name": target.name,
                "subject": target.subject,
                "host": target.host,
                "resolver": target.resolver,
                "address": s.and_then(|s| s.address).map(|a| a.to_string()),
                "state": state_word,
                "error": s.and_then(|s| s.error.clone()),
                "checkedAt": latest.as_ref().map(|l| iso(l.0)),
                "hops": hops,
                "cities": sample.as_ref().map(|x| x.cities.clone()).unwrap_or_default(),
                "networks": sample.as_ref().map(|x| name_of(x, &x.asns)).unwrap_or_default(),
                "hopCount": sample.as_ref().map(|x| x.hop_count),
                "rttMs": sample.as_ref().and_then(|x| x.rtt_ms).map(|r| (r * 10.0).round() / 10.0),
                "reached": sample.as_ref().is_some_and(|x| x.reached),
                "baseline": baseline.as_ref().map(|b| json!({
                    "cities": b.cities,
                    "networks": b.asns.iter().filter(|a| !self.own.contains(a)).map(|a| b.names.get(a).cloned().unwrap_or_else(|| path::network_name(*a, None))).collect::<Vec<_>>(),
                    "hopCount": b.hop_count,
                    "rttMs": b.rtt_ms.map(|r| (r * 10.0).round() / 10.0),
                    "samples": b.samples,
                })),
                "active": active,
                "events": events,
            }));
        }
        let retired: Vec<Value> = self
            .store
            .route_events_of_kind("retired", now_ms() - BASELINE_WINDOW_MS)
            .unwrap_or_default()
            .into_iter()
            .map(|(name, e)| json!({ "name": name, "at": iso(e.at_ms), "text": format!("{name} {}.", e.what) }))
            .collect();
        (
            json!({ "supported": trace::SUPPORTED, "retired": retired, "intervalSeconds": self.paths.interval.duration().map(|d| d.as_secs()).unwrap_or(900), "targets": targets }),
            causes,
        )
    }
}

fn total(t: &Timing) -> f64 {
    [t.dns_ms, t.connect_ms, t.tls_ms, t.first_byte_ms]
        .iter()
        .flatten()
        .sum()
}

/// The router's reverse-DNS name, from the system resolver (blocking).
#[cfg(unix)]
pub fn reverse_name(ip: IpAddr) -> Option<String> {
    let socket = std::net::SocketAddr::new(ip, 0);
    let (storage, len) = match socket {
        std::net::SocketAddr::V4(v4) => {
            let mut sa: libc::sockaddr_in = unsafe { std::mem::zeroed() };
            sa.sin_family = libc::AF_INET as libc::sa_family_t;
            sa.sin_addr.s_addr = u32::from_ne_bytes(v4.ip().octets());
            let mut storage: libc::sockaddr_storage = unsafe { std::mem::zeroed() };
            // SAFETY: sockaddr_in fits in sockaddr_storage.
            unsafe { std::ptr::write((&mut storage as *mut libc::sockaddr_storage).cast(), sa) };
            (storage, std::mem::size_of::<libc::sockaddr_in>())
        }
        std::net::SocketAddr::V6(v6) => {
            let mut sa: libc::sockaddr_in6 = unsafe { std::mem::zeroed() };
            sa.sin6_family = libc::AF_INET6 as libc::sa_family_t;
            sa.sin6_addr.s6_addr = v6.ip().octets();
            let mut storage: libc::sockaddr_storage = unsafe { std::mem::zeroed() };
            // SAFETY: sockaddr_in6 fits in sockaddr_storage.
            unsafe { std::ptr::write((&mut storage as *mut libc::sockaddr_storage).cast(), sa) };
            (storage, std::mem::size_of::<libc::sockaddr_in6>())
        }
    };
    let mut host = [0 as libc::c_char; 256];
    // SAFETY: valid sockaddr of `len` bytes and an output buffer of its stated size.
    let rc = unsafe {
        libc::getnameinfo(
            (&storage as *const libc::sockaddr_storage).cast(),
            len as libc::socklen_t,
            host.as_mut_ptr(),
            host.len() as libc::socklen_t,
            std::ptr::null_mut(),
            0,
            libc::NI_NAMEREQD,
        )
    };
    if rc != 0 {
        return None;
    }
    // SAFETY: getnameinfo wrote a NUL-terminated string.
    let name = unsafe { std::ffi::CStr::from_ptr(host.as_ptr()) };
    name.to_str().ok().map(str::to_string)
}

#[cfg(not(unix))]
pub fn reverse_name(_: IpAddr) -> Option<String> {
    None
}
