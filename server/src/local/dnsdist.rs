//! `dnsdist` checks: the district's DNS load balancer, read from its built-in web server's
//! Prometheus endpoint (`/metrics`). From the metrics, in plain words:
//!
//! - which upstream servers are up (`dnsdist_server_status`), their latency and drops, and
//!   which upstreams are actually answering ("Quad9 is down; Cloudflare is answering for us");
//! - the share of answers that are SERVFAIL and its trend;
//! - the cache hit ratio and queries per second;
//! - rule and rate-limit drops and send errors.
//!
//! Counters become rates between two polls (a counter that goes down means dnsdist restarted,
//! and counts from zero). Missing series are skipped, so older and newer dnsdist versions
//! both work. Metric names follow the dnsdist 1.9/2.x documentation.

use super::config::DnsdistProbe;
use super::http::millis;
use super::state::{Detail, Health, Outcome};
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// One Prometheus sample.
#[derive(Debug, Clone, PartialEq)]
pub struct Sample {
    pub name: String,
    pub labels: Vec<(String, String)>,
    pub value: f64,
}

impl Sample {
    pub fn label(&self, name: &str) -> Option<&str> {
        self.labels
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
}

/// Parses the Prometheus text format (0.0.4). Comments, blank lines and lines it cannot read
/// are skipped; one bad line never loses the rest.
pub fn parse_metrics(text: &str) -> Vec<Sample> {
    text.lines().filter_map(parse_line).collect()
}

fn parse_line(line: &str) -> Option<Sample> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let name_end = line
        .find(|c: char| c == '{' || c.is_whitespace())
        .unwrap_or(line.len());
    let name = &line[..name_end];
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':')
    {
        return None;
    }
    let mut rest = &line[name_end..];
    let mut labels = Vec::new();
    if let Some(inner) = rest.strip_prefix('{') {
        let mut chars = inner.char_indices().peekable();
        let mut key = String::new();
        loop {
            let (i, c) = chars.next()?;
            match c {
                '}' => {
                    rest = &inner[i + 1..];
                    break;
                }
                ',' | ' ' => {}
                '=' => {
                    if chars.next()?.1 != '"' {
                        return None;
                    }
                    let mut value = String::new();
                    loop {
                        let (_, c) = chars.next()?;
                        match c {
                            '\\' => match chars.next()?.1 {
                                'n' => value.push('\n'),
                                other => value.push(other),
                            },
                            '"' => break,
                            other => value.push(other),
                        }
                    }
                    labels.push((std::mem::take(&mut key), value));
                }
                other => key.push(other),
            }
        }
    }
    let value = rest.split_whitespace().next()?;
    let value = match value {
        "+Inf" => f64::INFINITY,
        "-Inf" => f64::NEG_INFINITY,
        v => v.parse().ok()?,
    };
    Some(Sample {
        name: name.to_string(),
        labels,
        value,
    })
}

/// One backend ("server") as dnsdist reports it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Server {
    pub up: Option<bool>,
    pub queries: Option<f64>,
    pub drops: Option<f64>,
    pub send_errors: Option<f64>,
    pub latency_ms: Option<f64>,
    pub address: Option<String>,
}

/// The counters and gauges Signal uses, at one moment.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Snapshot {
    pub at_ms: i64,
    pub queries: Option<f64>,
    pub responses: Option<f64>,
    pub servfail: Option<f64>,
    pub cache_hits: Option<f64>,
    pub cache_misses: Option<f64>,
    pub rule_drops: Option<f64>,
    pub dyn_blocked: Option<f64>,
    pub send_errors: Option<f64>,
    pub servers: BTreeMap<String, Server>,
}

impl Snapshot {
    pub fn from_samples(samples: &[Sample], at_ms: i64) -> Snapshot {
        let global = |name: &str| {
            samples
                .iter()
                .filter(|s| s.name == name && s.labels.is_empty())
                .map(|s| s.value)
                .next()
                .or_else(|| {
                    // Some builds label everything (e.g. by thread); add them up.
                    let all: Vec<f64> = samples
                        .iter()
                        .filter(|s| s.name == name)
                        .map(|s| s.value)
                        .collect();
                    (!all.is_empty()).then(|| all.iter().sum())
                })
        };
        let mut servers: BTreeMap<String, Server> = BTreeMap::new();
        for s in samples
            .iter()
            .filter(|s| s.name.starts_with("dnsdist_server_"))
        {
            let Some(id) = s.label("server").or(s.label("address")) else {
                continue;
            };
            let server = servers.entry(id.to_string()).or_default();
            if server.address.is_none() {
                server.address = s.label("address").map(str::to_string);
            }
            let add = |slot: &mut Option<f64>| *slot = Some(slot.unwrap_or(0.0) + s.value);
            match s.name.as_str() {
                "dnsdist_server_status" => server.up = Some(s.value >= 1.0),
                "dnsdist_server_queries" => add(&mut server.queries),
                "dnsdist_server_drops" => add(&mut server.drops),
                "dnsdist_server_senderrors" => add(&mut server.send_errors),
                "dnsdist_server_latency" => server.latency_ms = Some(s.value),
                _ => {}
            }
        }
        Snapshot {
            at_ms,
            queries: global("dnsdist_queries"),
            responses: global("dnsdist_responses"),
            servfail: global("dnsdist_servfail_responses"),
            cache_hits: global("dnsdist_cache_hits"),
            cache_misses: global("dnsdist_cache_misses"),
            rule_drops: global("dnsdist_rule_drop"),
            dyn_blocked: global("dnsdist_dyn_blocked"),
            send_errors: global("dnsdist_downstream_send_errors"),
            servers,
        }
    }
}

/// How much a counter grew; a counter that went down was reset (dnsdist restarted).
pub fn increase(previous: Option<f64>, current: Option<f64>) -> Option<f64> {
    match (previous, current) {
        (Some(p), Some(c)) if c >= p => Some(c - p),
        (Some(_), Some(c)) => Some(c),
        _ => None,
    }
}

/// "a", "a and b", "a, b and c".
fn names(list: &[String]) -> String {
    match list {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

fn normalize(name: &str) -> String {
    name.replace(['.', ':'], "_").to_ascii_lowercase()
}

/// The name people know an upstream by (from `upstreams` in the config), else its own.
fn display(probe: &DnsdistProbe, id: &str, server: &Server) -> String {
    let key = normalize(id);
    probe
        .upstreams
        .iter()
        .find(|(k, _)| {
            normalize(k) == key
                || server
                    .address
                    .as_deref()
                    .is_some_and(|a| normalize(k) == normalize(a))
        })
        .map(|(_, v)| v.clone())
        .unwrap_or_else(|| id.to_string())
}

fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

fn percent(value: f64) -> String {
    if value < 10.0 {
        format!("{value:.1}%")
    } else {
        format!("{}%", value.round())
    }
}

/// The verdict from the latest snapshot and the one before (if any). `last_servfail` is the
/// previous interval's SERVFAIL share, for the trend.
pub fn judge(
    name: &str,
    probe: &DnsdistProbe,
    now: &Snapshot,
    before: Option<&Snapshot>,
    last_servfail: Option<f64>,
) -> (Outcome, Option<f64>) {
    let mut findings: Vec<(Health, String, Option<String>)> = Vec::new();
    let mut details = Vec::new();
    let seconds = before
        .map(|b| (now.at_ms - b.at_ms) as f64 / 1000.0)
        .filter(|s| *s > 0.5);
    let grew = |f: fn(&Snapshot) -> Option<f64>| before.and_then(|b| increase(f(b), f(now)));

    // Upstreams, grouped by the name people know them by.
    let mut providers: BTreeMap<String, (usize, usize, f64, Option<f64>, f64)> = BTreeMap::new();
    for (id, server) in &now.servers {
        let entry = providers
            .entry(display(probe, id, server))
            .or_insert((0, 0, 0.0, None, 0.0));
        entry.0 += 1;
        if server.up != Some(false) {
            entry.1 += 1;
        }
        let prev = before.and_then(|b| b.servers.get(id));
        entry.2 += increase(prev.and_then(|p| p.queries), server.queries).unwrap_or(0.0);
        if server.up != Some(false)
            && let Some(l) = server.latency_ms
        {
            entry.3 = Some(entry.3.map_or(l, |x: f64| x.min(l)));
        }
        entry.4 += increase(prev.and_then(|p| p.drops), server.drops).unwrap_or(0.0);
    }
    let down: Vec<String> = providers
        .iter()
        .filter(|(_, p)| p.1 == 0)
        .map(|(n, _)| n.clone())
        .collect();
    let answering: Vec<String> = providers
        .iter()
        .filter(|(_, p)| {
            p.1 > 0
                && match before {
                    Some(_) => p.2 > 0.0,
                    None => true,
                }
        })
        .map(|(n, _)| n.clone())
        .collect();
    for (provider, (count, up, _, latency, drops)) in &providers {
        let value = if *up == 0 {
            "Down".to_string()
        } else {
            let mut v = if up < count {
                format!("{up} of {count} up")
            } else {
                "Up".into()
            };
            if let Some(l) = latency {
                v.push_str(&format!(" · {}", millis(*l)));
            }
            if *drops > 0.0 {
                v.push_str(&format!(" · {} dropped", drops.round()));
            }
            v
        };
        let tone = if *up == 0 {
            Health::Problem
        } else if up < count || *drops > 0.0 {
            Health::Attention
        } else {
            Health::Ok
        };
        details.push(Detail::new(provider.clone(), value).tone(tone));
    }
    if providers.is_empty() {
        findings.push((
            Health::Attention,
            "dnsdist lists no upstream servers.".into(),
            None,
        ));
    } else if down.len() == providers.len() {
        findings.push((
            Health::Problem,
            format!(
                "Every upstream is marked down by dnsdist's health checks: {}.",
                names(&down)
            ),
            Some(format!("{name} can't reach any upstream.")),
        ));
    } else if !down.is_empty() {
        let who = if answering.is_empty() {
            "the others are up".to_string()
        } else {
            format!(
                "{} {} answering for us",
                names(&answering),
                if answering.len() == 1 { "is" } else { "are" }
            )
        };
        findings.push((
            Health::Attention,
            format!("dnsdist's health checks mark {} down; {who}.", names(&down)),
            Some(format!(
                "{} {} down; {who}.",
                names(&down),
                if down.len() == 1 { "is" } else { "are" }
            )),
        ));
    } else if let (Some(_), true) = (before, answering.is_empty()) {
        findings.push((
            Health::Attention,
            "No upstream answered a query since the last check.".into(),
            None,
        ));
    }

    // SERVFAIL share of responses in this interval.
    let servfail_share = match (grew(|s| s.servfail), grew(|s| s.responses)) {
        (Some(sf), Some(r)) if r >= 20.0 => Some(sf / r * 100.0),
        _ => None,
    };
    if let Some(share) = servfail_share {
        let trend = match last_servfail {
            Some(last) if share > last * 1.5 && share - last >= 0.5 => {
                format!(", up from {}", percent(last))
            }
            Some(last) if share < last / 1.5 && last - share >= 0.5 => {
                format!(", down from {}", percent(last))
            }
            _ => String::new(),
        };
        let level = if share >= probe.servfail_crit {
            Health::Problem
        } else if share >= probe.servfail_warn {
            Health::Attention
        } else {
            Health::Ok
        };
        details.push(Detail::new("SERVFAIL", format!("{}{trend}", percent(share))).tone(level));
        if level.bad() {
            findings.push((
                level,
                format!("{} of answers are SERVFAIL{trend}.", percent(share)),
                Some("DNS lookups are failing more than usual.".into()),
            ));
        }
    }

    // Cache hit ratio (informational, attention when low and busy enough to matter).
    if let (Some(h), Some(m)) = (grew(|s| s.cache_hits), grew(|s| s.cache_misses))
        && h + m > 0.0
    {
        let ratio = h / (h + m) * 100.0;
        let level = if ratio < probe.cache_warn && h + m >= 100.0 {
            Health::Attention
        } else {
            Health::Ok
        };
        details.push(Detail::new("Cache hits", percent(ratio)).tone(level));
        if level.bad() {
            findings.push((
                level,
                format!("Only {} of lookups come from the cache.", percent(ratio)),
                None,
            ));
        }
    }

    // Queries per second, for the sparkline.
    let qps = match (grew(|s| s.queries), seconds) {
        (Some(q), Some(s)) => Some(q / s),
        _ => None,
    };
    if let Some(q) = qps {
        details.push(Detail::new(
            "Queries",
            format!(
                "{}/s",
                if q < 10.0 {
                    format!("{q:.1}")
                } else {
                    format!("{}", q.round())
                }
            ),
        ));
    }

    // Drops by rules and rate limits, and queries that couldn't be sent upstream.
    let dropped = match (grew(|s| s.rule_drops), grew(|s| s.dyn_blocked)) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
    };
    if let (Some(d), Some(q)) = (dropped, grew(|s| s.queries))
        && d > 0.0
        && q > 0.0
        && d / q * 100.0 >= 1.0
    {
        findings.push((
            Health::Attention,
            format!(
                "Rules and rate limits dropped {} of queries.",
                percent(d / q * 100.0)
            ),
            None,
        ));
    }
    if let Some(e) = grew(|s| s.send_errors)
        && e > 0.0
    {
        findings.push((
            Health::Attention,
            format!(
                "{} {} couldn't be sent upstream.",
                e.round(),
                if e.round() == 1.0 { "query" } else { "queries" }
            ),
            None,
        ));
    }

    findings.sort_by_key(|f| std::cmp::Reverse(f.0));
    let worst = findings.first().map_or(Health::Ok, |f| f.0);
    let mut outcome = if worst == Health::Ok {
        let mut parts = vec![if answering.is_empty() {
            format!(
                "{} up",
                names(&providers.keys().cloned().collect::<Vec<_>>())
            )
        } else {
            format!("{} answering", names(&answering))
        }];
        if let Some(share) = servfail_share {
            parts.push(format!("{} SERVFAIL", percent(share)));
        }
        if before.is_none() {
            parts.push("rates after the next check".into());
        }
        Outcome::new(Health::Ok, format!("{}.", capitalize(&parts.join("; "))))
    } else {
        let reason = findings
            .iter()
            .filter(|f| f.0.bad())
            .map(|f| f.1.clone())
            .collect::<Vec<_>>()
            .join(" ");
        let mut o = Outcome::new(worst, reason);
        o.headline = findings.iter().find_map(|f| f.2.clone());
        o
    };
    outcome.details = details;
    outcome.sample = qps;
    (outcome, servfail_share.or(last_servfail))
}

/// Upstreams that left or joined dnsdist's configuration between two polls. A backend that
/// disappears from the metrics was removed on purpose: it is noted once, never reported down.
pub fn membership(probe: &DnsdistProbe, before: &Snapshot, now: &Snapshot) -> Vec<String> {
    let names = |s: &Snapshot| -> Vec<String> {
        let mut list: Vec<String> = s
            .servers
            .iter()
            .map(|(id, server)| display(probe, id, server))
            .collect();
        list.sort();
        list.dedup();
        list
    };
    let (was, is) = (names(before), names(now));
    let mut notes: Vec<String> = was
        .iter()
        .filter(|n| !is.contains(n))
        .map(|n| format!("{n} was removed from the resolvers."))
        .collect();
    notes.extend(
        is.iter()
            .filter(|n| !was.contains(n))
            .map(|n| format!("{n} was added to the resolvers.")),
    );
    notes
}

/// A dnsdist check's client and memory of the last poll.
pub struct Dnsdist {
    client: reqwest::Client,
    previous: Mutex<(Option<Snapshot>, Option<f64>)>,
}

impl Dnsdist {
    /// The upstreams dnsdist reported last time, by the name people know them by, with the
    /// address of the first server of each (for traceroutes).
    pub fn upstreams(&self, probe: &DnsdistProbe) -> Vec<(String, std::net::IpAddr)> {
        let previous = self
            .previous
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut out: Vec<(String, std::net::IpAddr)> = Vec::new();
        for (id, server) in previous.0.iter().flat_map(|s| s.servers.iter()) {
            let address = server.address.as_deref().unwrap_or(id);
            let ip = address
                .parse::<std::net::SocketAddr>()
                .map(|a| a.ip())
                .or_else(|_| address.parse::<std::net::IpAddr>());
            let name = display(probe, id, server);
            if let Ok(ip) = ip
                && !out.iter().any(|(n, _)| *n == name)
            {
                out.push((name, ip));
            }
        }
        out
    }

    pub fn new(timeout: Duration) -> Result<Dnsdist, String> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(timeout)
            .user_agent("SignalLocalCheck/1.0")
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Dnsdist {
            client,
            previous: Mutex::new((None, None)),
        })
    }

    pub async fn run(
        &self,
        name: &str,
        probe: &DnsdistProbe,
        env: &(dyn Fn(&str) -> Option<String> + Send + Sync),
        timeout: Duration,
    ) -> Outcome {
        let silent = format!("{name} isn't answering.");
        let mut request = self.client.get(probe.url.clone());
        if let Some(var) = &probe.api_key_env {
            let Some(key) = env(var) else {
                return Outcome::new(
                    Health::Unknown,
                    format!(
                        "dnsdist's API key isn't set: put it in {var} in the server's environment."
                    ),
                );
            };
            request = request.header("X-API-Key", key);
        }
        let started = Instant::now();
        let response = match request.send().await {
            Ok(r) => r,
            Err(e) => {
                return Outcome::new(
                    Health::Problem,
                    format!(
                        "dnsdist's web server didn't answer: {}",
                        super::http::failure(&e, timeout).to_lowercase()
                    ),
                )
                .headline(silent);
            }
        };
        let status = response.status().as_u16();
        if status == 401 || status == 403 {
            return Outcome::new(
                Health::Problem,
                format!("dnsdist refused Signal's API key (HTTP {status})."),
            )
            .headline(format!("Signal can't read {name}."));
        }
        if status != 200 {
            return Outcome::new(
                Health::Problem,
                format!("dnsdist's web server answered HTTP {status}."),
            )
            .headline(silent);
        }
        let text = match response.text().await {
            Ok(t) => t,
            Err(_) => {
                return Outcome::new(Health::Problem, "The metrics stopped loading part way.")
                    .headline(silent);
            }
        };
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        let samples = parse_metrics(&text);
        if !samples.iter().any(|s| s.name.starts_with("dnsdist_")) {
            return Outcome::new(
                Health::Problem,
                "The address answered, but not with dnsdist's metrics.",
            )
            .headline(format!("Signal can't read {name}."));
        }
        let snapshot = Snapshot::from_samples(&samples, crate::time::now_ms());
        let mut previous = self
            .previous
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (mut outcome, servfail) =
            judge(name, probe, &snapshot, previous.0.as_ref(), previous.1);
        if let Some(before) = &previous.0 {
            outcome.notes = membership(probe, before, &snapshot);
        }
        *previous = (Some(snapshot), servfail);
        outcome.latency_ms = Some(ms);
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const METRICS: &str = include_str!("../../tests/fixtures/dnsdist-metrics.txt");

    fn probe() -> DnsdistProbe {
        DnsdistProbe {
            url: url::Url::parse("http://192.0.2.53:8083/metrics").unwrap(),
            api_key_env: None,
            servfail_warn: 2.0,
            servfail_crit: 10.0,
            cache_warn: 30.0,
            upstreams: [
                ("quad9-a".to_string(), "Quad9".to_string()),
                ("quad9-b".to_string(), "Quad9".to_string()),
                ("cloudflare-a".to_string(), "Cloudflare".to_string()),
            ]
            .into(),
        }
    }

    /// The fixture with every counter scaled by `k`, and Quad9's status set.
    fn scaled(k: f64, quad9_up: bool) -> Snapshot {
        let text: String = METRICS
            .lines()
            .map(|l| {
                if l.starts_with('#')
                    || l.starts_with("dnsdist_server_status")
                    || l.starts_with("dnsdist_server_latency")
                {
                    if !quad9_up && l.starts_with("dnsdist_server_status{server=\"quad9") {
                        return l.replace("} 1", "} 0");
                    }
                    return l.to_string();
                }
                match l.rsplit_once(' ') {
                    Some((head, v)) => format!("{head} {}", v.parse::<f64>().unwrap_or(0.0) * k),
                    None => l.to_string(),
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        Snapshot::from_samples(&parse_metrics(&text), (k * 60_000.0) as i64)
    }

    #[test]
    fn the_parser_reads_labels_escapes_and_skips_junk() {
        let s = parse_metrics(
            "# HELP x\n# TYPE x counter\nx 3\ny{a=\"1\",b=\"q\\\"z\"} 4.5 1700000000\nbad line here\nz{a=\"1\"} +Inf\n",
        );
        assert_eq!(s.len(), 3);
        assert_eq!(s[1].label("b"), Some("q\"z"));
        assert_eq!(s[1].value, 4.5);
        assert!(s[2].value.is_infinite());
        let all = parse_metrics(METRICS);
        let snap = Snapshot::from_samples(&all, 0);
        assert_eq!(snap.servers.len(), 3);
        assert!(snap.queries.unwrap() > 0.0);
        assert_eq!(snap.servers["quad9-a"].up, Some(true));
    }

    #[test]
    fn a_removed_backend_is_a_note_not_an_outage() {
        let before = scaled(1.0, true);
        let mut after = scaled(2.0, true);
        after.servers.remove("quad9-a");
        after.servers.remove("quad9-b");
        assert_eq!(
            membership(&probe(), &before, &after),
            ["Quad9 was removed from the resolvers."]
        );
        let (o, _) = judge("Resolvers", &probe(), &after, Some(&before), None);
        assert_eq!(o.health, Health::Ok, "{}", o.reason);
        assert_eq!(
            membership(&probe(), &after, &before),
            ["Quad9 was added to the resolvers."]
        );
    }

    #[test]
    fn counters_become_rates_and_resets_count_from_zero() {
        assert_eq!(increase(Some(10.0), Some(25.0)), Some(15.0));
        assert_eq!(increase(Some(100.0), Some(7.0)), Some(7.0));
        assert_eq!(increase(None, Some(7.0)), None);
    }

    #[test]
    fn a_healthy_resolver_reads_calmly_and_a_first_poll_waits_for_rates() {
        let first = scaled(1.0, true);
        let (o, _) = judge("Resolvers", &probe(), &first, None, None);
        assert_eq!(o.health, Health::Ok);
        assert!(
            o.reason.contains("rates after the next check"),
            "{}",
            o.reason
        );
        let second = scaled(2.0, true);
        let (o, share) = judge("Resolvers", &probe(), &second, Some(&first), None);
        assert_eq!(o.health, Health::Ok, "{}", o.reason);
        assert!(
            o.reason.starts_with("Cloudflare and Quad9 answering"),
            "{}",
            o.reason
        );
        assert!(share.unwrap() < 2.0);
        assert!(o.sample.unwrap() > 0.0);
    }

    #[test]
    fn a_down_provider_names_who_is_answering_instead() {
        let first = scaled(1.0, false);
        let mut second = scaled(2.0, false);
        // Quad9 is down, so only Cloudflare's counters move.
        for id in ["quad9-a", "quad9-b"] {
            second.servers.get_mut(id).unwrap().queries = first.servers[id].queries;
        }
        let (o, _) = judge("Resolvers", &probe(), &second, Some(&first), None);
        assert_eq!(o.health, Health::Attention);
        assert_eq!(
            o.headline.as_deref(),
            Some("Quad9 is down; Cloudflare is answering for us.")
        );
    }

    #[test]
    fn servfail_share_has_levels_and_a_trend() {
        let first = scaled(1.0, true);
        let mut second = scaled(2.0, true);
        let responses = second.responses.unwrap() - first.responses.unwrap();
        second.servfail = Some(first.servfail.unwrap() + responses * 0.15);
        let (o, share) = judge("Resolvers", &probe(), &second, Some(&first), Some(1.0));
        assert_eq!(o.health, Health::Problem);
        assert!(
            o.reason
                .contains("15% of answers are SERVFAIL, up from 1.0%"),
            "{}",
            o.reason
        );
        assert!((share.unwrap() - 15.0).abs() < 0.01);
    }
}
