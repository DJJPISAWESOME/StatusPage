//! `[[checks]]` in the config file: what to watch from inside the network. Each entry is read
//! flat (one table per check, with the fields its kind needs) and turned into a typed `Check`.
//! Fields that do not belong to the kind are refused, so a typo never silently does nothing.
//! Credentials are never in the file: a check names the environment variable that holds them.

use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

/// A duration: whole seconds (`60`) or a number with a unit (`"500ms"`, `"90s"`, `"5m"`, `"1h"`).
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Span {
    Seconds(u64),
    Text(String),
}

impl Span {
    pub fn duration(&self) -> Result<Duration, String> {
        match self {
            Span::Seconds(s) => Ok(Duration::from_secs(*s)),
            Span::Text(t) => {
                let t = t.trim();
                let split = t
                    .find(|c: char| !c.is_ascii_digit() && c != '.')
                    .unwrap_or(t.len());
                let (number, unit) = t.split_at(split);
                let n: f64 = number
                    .parse()
                    .map_err(|_| format!("invalid duration {t:?}"))?;
                let ms = match unit.trim() {
                    "ms" => n,
                    "" | "s" => n * 1000.0,
                    "m" => n * 60_000.0,
                    "h" => n * 3_600_000.0,
                    _ => return Err(format!("invalid duration {t:?} (use ms, s, m or h)")),
                };
                Ok(Duration::from_millis(ms.round() as u64))
            }
        }
    }
}

/// One HTTP status or a list of them.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Statuses {
    One(u16),
    Many(Vec<u16>),
}

/// One `[[checks]]` table as written.
#[derive(Debug, Clone, Deserialize, PartialEq, Default)]
#[serde(deny_unknown_fields)]
pub struct CheckConfig {
    pub name: String,
    pub kind: String,
    /// Where it shows: "Building", "Core", "Apps"…
    #[serde(default)]
    pub group: Option<String>,
    /// Another check's name. While that one is down, this one reports it as the cause.
    #[serde(default)]
    pub depends_on: Option<String>,
    #[serde(default)]
    pub interval: Option<Span>,
    #[serde(default)]
    pub timeout: Option<Span>,
    /// Consecutive bad polls before the check turns bad (default 2).
    #[serde(default)]
    pub fail_after: Option<u32>,
    /// Consecutive good polls before it turns good again (default 2).
    #[serde(default)]
    pub recover_after: Option<u32>,
    #[serde(default)]
    pub warn_ms: Option<u64>,
    #[serde(default)]
    pub crit_ms: Option<u64>,

    // http
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub expect_status: Option<Statuses>,
    #[serde(default)]
    pub body_contains: Option<String>,
    #[serde(default)]
    pub cert_warn_days: Option<i64>,
    #[serde(default)]
    pub cert_crit_days: Option<i64>,
    /// Extra PEM roots for this check (an internal CA). http and DNS over TLS.
    #[serde(default)]
    pub ca_file: Option<PathBuf>,

    // tcp
    #[serde(default)]
    pub address: Option<String>,

    // dns
    #[serde(default)]
    pub server: Option<String>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub record: Option<String>,
    #[serde(default)]
    pub expect: Option<String>,
    #[serde(default)]
    pub transport: Option<String>,
    #[serde(default)]
    pub tls_name: Option<String>,

    // ups
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub place: Option<String>,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub auth_protocol: Option<String>,
    #[serde(default)]
    pub auth_env: Option<String>,
    #[serde(default)]
    pub priv_protocol: Option<String>,
    #[serde(default)]
    pub priv_env: Option<String>,
    #[serde(default)]
    pub low_minutes: Option<u32>,
    #[serde(default)]
    pub load_warn: Option<u32>,

    // dnsdist
    #[serde(default)]
    pub api_key_env: Option<String>,
    #[serde(default)]
    pub servfail_warn: Option<f64>,
    #[serde(default)]
    pub servfail_crit: Option<f64>,
    #[serde(default)]
    pub cache_warn: Option<f64>,
    /// dnsdist server name → the name people know it by, e.g. "quad9-a" = "Quad9".
    #[serde(default)]
    pub upstreams: Option<BTreeMap<String, String>>,
}

/// Latency thresholds in milliseconds.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Latency {
    pub warn_ms: u64,
    pub crit_ms: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HttpProbe {
    pub url: url::Url,
    /// Empty: any 2xx or 3xx.
    pub expect_status: Vec<u16>,
    pub body_contains: Option<String>,
    pub latency: Latency,
    pub cert_warn_days: i64,
    pub cert_crit_days: i64,
    pub ca_file: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TcpProbe {
    pub address: String,
    pub latency: Latency,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Expect {
    /// A normal answer with at least one record.
    Answer,
    /// NXDOMAIN: a blocklisted name must not exist.
    Nxdomain,
    /// NXDOMAIN, REFUSED or a sinkhole address (0.0.0.0, ::): any way a blocklist answers.
    Blocked,
    /// SERVFAIL: a deliberately DNSSEC-broken name must fail when validation is on.
    Servfail,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DnsTransport {
    Udp,
    Tls,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DnsProbe {
    pub server: SocketAddr,
    pub query: String,
    pub record: u16,
    pub record_name: String,
    pub expect: Expect,
    pub transport: DnsTransport,
    pub tls_name: Option<String>,
    pub ca_file: Option<PathBuf>,
    pub latency: Latency,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpsProbe {
    pub host: String,
    pub place: String,
    pub user: String,
    pub auth_protocol: String,
    pub auth_env: String,
    pub priv_protocol: String,
    pub priv_env: String,
    pub low_minutes: u32,
    pub load_warn: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DnsdistProbe {
    pub url: url::Url,
    pub api_key_env: Option<String>,
    pub servfail_warn: f64,
    pub servfail_crit: f64,
    pub cache_warn: f64,
    pub upstreams: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Probe {
    Http(HttpProbe),
    Tcp(TcpProbe),
    Dns(DnsProbe),
    Ups(UpsProbe),
    Dnsdist(DnsdistProbe),
}

impl Probe {
    pub fn kind(&self) -> &'static str {
        match self {
            Probe::Http(_) => "http",
            Probe::Tcp(_) => "tcp",
            Probe::Dns(_) => "dns",
            Probe::Ups(_) => "ups",
            Probe::Dnsdist(_) => "dnsdist",
        }
    }
}

/// A validated check.
#[derive(Debug, Clone, PartialEq)]
pub struct Check {
    pub name: String,
    pub group: String,
    pub depends_on: Option<String>,
    pub interval: Duration,
    pub timeout: Duration,
    pub fail_after: u32,
    pub recover_after: u32,
    pub probe: Probe,
}

const COMMON: &[&str] = &[
    "name",
    "kind",
    "group",
    "depends_on",
    "interval",
    "timeout",
    "fail_after",
    "recover_after",
];

/// The fields a kind may use besides the common ones.
fn allowed(kind: &str) -> &'static [&'static str] {
    match kind {
        "http" => &[
            "url",
            "expect_status",
            "body_contains",
            "warn_ms",
            "crit_ms",
            "cert_warn_days",
            "cert_crit_days",
            "ca_file",
        ],
        "tcp" => &["address", "warn_ms", "crit_ms"],
        "dns" => &[
            "server",
            "query",
            "record",
            "expect",
            "transport",
            "tls_name",
            "ca_file",
            "warn_ms",
            "crit_ms",
        ],
        "ups" => &[
            "host",
            "place",
            "user",
            "auth_protocol",
            "auth_env",
            "priv_protocol",
            "priv_env",
            "low_minutes",
            "load_warn",
        ],
        "dnsdist" => &[
            "url",
            "api_key_env",
            "servfail_warn",
            "servfail_crit",
            "cache_warn",
            "upstreams",
        ],
        _ => &[],
    }
}

/// The fields set in a check, by their TOML names.
fn present(c: &CheckConfig) -> Vec<&'static str> {
    let mut set = Vec::new();
    macro_rules! field {
        ($($name:ident),*) => {$(if c.$name.is_some() { set.push(stringify!($name)); })*};
    }
    field!(
        group,
        depends_on,
        interval,
        timeout,
        fail_after,
        recover_after,
        warn_ms,
        crit_ms,
        url,
        expect_status,
        body_contains,
        cert_warn_days,
        cert_crit_days,
        ca_file,
        address,
        server,
        query,
        record,
        expect,
        transport,
        tls_name,
        host,
        place,
        user,
        auth_protocol,
        auth_env,
        priv_protocol,
        priv_env,
        low_minutes,
        load_warn,
        api_key_env,
        servfail_warn,
        servfail_crit,
        cache_warn,
        upstreams
    );
    set
}

/// DNS record types a check may ask for.
pub fn record_type(name: &str) -> Option<u16> {
    Some(match name.to_ascii_uppercase().as_str() {
        "A" => 1,
        "NS" => 2,
        "CNAME" => 5,
        "SOA" => 6,
        "PTR" => 12,
        "MX" => 15,
        "TXT" => 16,
        "AAAA" => 28,
        "SRV" => 33,
        "DS" => 43,
        "DNSKEY" => 48,
        "HTTPS" => 65,
        _ => return None,
    })
}

/// An environment variable name: letters, digits and underscores, not starting with a digit.
fn env_name(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with(|c: char| c.is_ascii_digit())
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// "host:port" or "[v6]:port" with a default port; names are not resolved here.
fn socket(value: &str, default_port: u16) -> Result<SocketAddr, String> {
    if let Ok(addr) = value.parse::<SocketAddr>() {
        return Ok(addr);
    }
    value
        .trim_matches(|c| c == '[' || c == ']')
        .parse::<std::net::IpAddr>()
        .map(|ip| SocketAddr::new(ip, default_port))
        .map_err(|_| format!("{value:?} is not an IP address (with an optional port)"))
}

impl CheckConfig {
    /// Validates the entry and builds the typed check.
    pub fn build(&self) -> Result<Check, String> {
        let name = self.name.trim();
        let at = |message: String| format!("checks: {name:?}: {message}");
        if name.is_empty() || name.chars().count() > 80 {
            return Err("checks: every check needs a name of at most 80 characters".into());
        }
        let kind = self.kind.as_str();
        if kind == "icmp" || kind == "ping" {
            return Err(at(
                "ICMP is not supported (it needs raw sockets); use a tcp check".into(),
            ));
        }
        if !["http", "tcp", "dns", "ups", "dnsdist"].contains(&kind) {
            return Err(at(format!(
                "unknown kind {kind:?} (http, tcp, dns, ups or dnsdist)"
            )));
        }
        for field in present(self) {
            if !COMMON.contains(&field) && !allowed(kind).contains(&field) {
                return Err(at(format!("{field} does not apply to a {kind} check")));
            }
        }
        let span = |span: &Option<Span>, default: Duration| -> Result<Duration, String> {
            span.as_ref()
                .map(Span::duration)
                .transpose()
                .map(|d| d.unwrap_or(default))
                .map_err(&at)
        };
        let interval = span(&self.interval, Duration::from_secs(60))?;
        if interval < Duration::from_secs(10) || interval > Duration::from_secs(86_400) {
            return Err(at("interval must be between 10 seconds and a day".into()));
        }
        let timeout = span(&self.timeout, Duration::from_secs(10))?.min(interval);
        if timeout < Duration::from_millis(100) {
            return Err(at("timeout must be at least 100 ms".into()));
        }
        let latency = |warn: u64, crit: u64| -> Result<Latency, String> {
            let l = Latency {
                warn_ms: self.warn_ms.unwrap_or(warn),
                crit_ms: self.crit_ms.unwrap_or(crit),
            };
            if l.warn_ms == 0 || l.crit_ms < l.warn_ms {
                return Err(at("warn_ms must be positive and at most crit_ms".into()));
            }
            Ok(l)
        };
        let need = |value: &Option<String>, field: &str| -> Result<String, String> {
            value
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_string)
                .ok_or_else(|| at(format!("a {kind} check needs {field}")))
        };
        let env = |value: &Option<String>, field: &str| -> Result<Option<String>, String> {
            match value.as_deref() {
                None => Ok(None),
                Some(v) if env_name(v) => Ok(Some(v.to_string())),
                Some(_) => Err(at(format!(
                    "{field} is the NAME of an environment variable (letters, digits, _), never a secret"
                ))),
            }
        };
        let web_url = |value: &Option<String>| -> Result<url::Url, String> {
            let raw = need(value, "url")?;
            let url = url::Url::parse(&raw).map_err(|e| at(format!("invalid url: {e}")))?;
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
                return Err(at("url must be http:// or https:// with a host".into()));
            }
            Ok(url)
        };
        let probe = match kind {
            "http" => {
                let expect_status = match &self.expect_status {
                    None => Vec::new(),
                    Some(Statuses::One(s)) => vec![*s],
                    Some(Statuses::Many(list)) => list.clone(),
                };
                if expect_status.iter().any(|s| !(100..=599).contains(s)) {
                    return Err(at("expect_status must be HTTP statuses (100–599)".into()));
                }
                let warn = self.cert_warn_days.unwrap_or(14);
                let crit = self.cert_crit_days.unwrap_or(2);
                if crit < 0 || warn < crit {
                    return Err(at("cert_crit_days must be at most cert_warn_days".into()));
                }
                Probe::Http(HttpProbe {
                    url: web_url(&self.url)?,
                    expect_status,
                    body_contains: self.body_contains.clone().filter(|b| !b.is_empty()),
                    latency: latency(1000, 3000)?,
                    cert_warn_days: warn,
                    cert_crit_days: crit,
                    ca_file: self.ca_file.clone(),
                })
            }
            "tcp" => {
                let address = need(&self.address, "address (host:port)")?;
                let port = address
                    .rsplit_once(':')
                    .and_then(|(_, p)| p.parse::<u16>().ok());
                if port.is_none_or(|p| p == 0) {
                    return Err(at("address must be host:port".into()));
                }
                Probe::Tcp(TcpProbe {
                    address,
                    latency: latency(200, 1000)?,
                })
            }
            "dns" => {
                let transport = match self.transport.as_deref().unwrap_or("udp") {
                    "udp" => DnsTransport::Udp,
                    "tls" | "dot" => DnsTransport::Tls,
                    other => return Err(at(format!("transport {other:?}: use udp or tls"))),
                };
                let port = if transport == DnsTransport::Tls {
                    853
                } else {
                    53
                };
                let server = socket(&need(&self.server, "server")?, port).map_err(&at)?;
                if transport == DnsTransport::Udp
                    && (self.tls_name.is_some() || self.ca_file.is_some())
                {
                    return Err(at("tls_name and ca_file need transport = \"tls\"".into()));
                }
                let query = need(&self.query, "query (the name to look up)")?;
                if query.len() > 253
                    || query
                        .trim_end_matches('.')
                        .split('.')
                        .any(|l| l.is_empty() || l.len() > 63)
                {
                    return Err(at(format!("{query:?} is not a DNS name")));
                }
                let record_name = self.record.clone().unwrap_or_else(|| "A".into());
                let record = record_type(&record_name)
                    .ok_or_else(|| at(format!("unknown record type {record_name:?}")))?;
                let expect = match self.expect.as_deref().unwrap_or("answer") {
                    "answer" => Expect::Answer,
                    "nxdomain" => Expect::Nxdomain,
                    "blocked" => Expect::Blocked,
                    "servfail" => Expect::Servfail,
                    other => {
                        return Err(at(format!(
                            "expect {other:?}: use answer, nxdomain, blocked or servfail"
                        )));
                    }
                };
                Probe::Dns(DnsProbe {
                    server,
                    query,
                    record,
                    record_name: record_name.to_ascii_uppercase(),
                    expect,
                    transport,
                    tls_name: self.tls_name.clone(),
                    ca_file: self.ca_file.clone(),
                    latency: latency(150, 1000)?,
                })
            }
            "ups" => {
                let auth_protocol = self
                    .auth_protocol
                    .clone()
                    .unwrap_or_else(|| "sha".into())
                    .to_ascii_lowercase();
                let priv_protocol = self
                    .priv_protocol
                    .clone()
                    .unwrap_or_else(|| "aes".into())
                    .to_ascii_lowercase();
                if crate::local::ups::auth_protocol(&auth_protocol).is_none() {
                    return Err(at(format!(
                        "auth_protocol {auth_protocol:?}: use sha, sha224, sha256, sha384 or sha512"
                    )));
                }
                if crate::local::ups::priv_protocol(&priv_protocol).is_none() {
                    return Err(at(format!(
                        "priv_protocol {priv_protocol:?}: use aes, aes192 or aes256"
                    )));
                }
                let host = need(&self.host, "host")?;
                Probe::Ups(UpsProbe {
                    place: self
                        .place
                        .clone()
                        .filter(|p| !p.trim().is_empty())
                        .unwrap_or_else(|| name.to_string()),
                    host,
                    user: need(&self.user, "user (the SNMPv3 user name)")?,
                    auth_protocol,
                    auth_env: env(&self.auth_env, "auth_env")?
                        .ok_or_else(|| at("a ups check needs auth_env".into()))?,
                    priv_protocol,
                    priv_env: env(&self.priv_env, "priv_env")?
                        .ok_or_else(|| at("a ups check needs priv_env".into()))?,
                    low_minutes: self.low_minutes.unwrap_or(10),
                    load_warn: self.load_warn.unwrap_or(80),
                })
            }
            _ => {
                let warn = self.servfail_warn.unwrap_or(2.0);
                let crit = self.servfail_crit.unwrap_or(10.0);
                if !(0.0..=100.0).contains(&warn) || !(warn..=100.0).contains(&crit) {
                    return Err(at(
                        "servfail_warn and servfail_crit are percentages, warn ≤ crit".into(),
                    ));
                }
                Probe::Dnsdist(DnsdistProbe {
                    url: web_url(&self.url)?,
                    api_key_env: env(&self.api_key_env, "api_key_env")?,
                    servfail_warn: warn,
                    servfail_crit: crit,
                    cache_warn: self.cache_warn.unwrap_or(30.0),
                    upstreams: self.upstreams.clone().unwrap_or_default(),
                })
            }
        };
        Ok(Check {
            name: name.to_string(),
            group: self
                .group
                .clone()
                .map(|g| g.trim().to_string())
                .filter(|g| !g.is_empty())
                .unwrap_or_else(|| "Local".into()),
            depends_on: self.depends_on.clone(),
            interval,
            timeout,
            fail_after: self.fail_after.unwrap_or(2).max(1),
            recover_after: self.recover_after.unwrap_or(2).max(1),
            probe,
        })
    }
}

/// Validates every check: names unique, dependencies known and without cycles.
pub fn build_checks(raw: &[CheckConfig]) -> Result<Vec<Check>, String> {
    let checks = raw
        .iter()
        .map(CheckConfig::build)
        .collect::<Result<Vec<_>, _>>()?;
    let mut names = HashSet::new();
    for c in &checks {
        if !names.insert(c.name.as_str()) {
            return Err(format!("checks: two checks are named {:?}", c.name));
        }
    }
    let parent: HashMap<&str, &str> = checks
        .iter()
        .filter_map(|c| c.depends_on.as_deref().map(|p| (c.name.as_str(), p)))
        .collect();
    for (child, p) in &parent {
        if !names.contains(p) {
            return Err(format!(
                "checks: {child:?} depends_on {p:?}, which is not a check"
            ));
        }
        let mut seen = HashSet::from([*child]);
        let mut at = *p;
        loop {
            if !seen.insert(at) {
                return Err(format!(
                    "checks: {child:?} depends on itself through depends_on"
                ));
            }
            match parent.get(at) {
                Some(next) => at = next,
                None => break,
            }
        }
    }
    Ok(checks)
}

/// `[reach]`: how the services Signal follows are reached from inside (DNS, connect, TLS,
/// first byte), side by side with their status pages. Off unless enabled.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct ReachConfig {
    pub enabled: bool,
    /// How often each service is timed (jittered by ±20%). At least 2 minutes.
    pub interval: Span,
    /// Services timed at the same time.
    pub concurrency: usize,
    /// Which services (catalog ids). Empty: every service with public hostnames.
    pub services: Vec<String>,
    /// Hostnames per service, replacing the catalog's (e.g. a tenant's own Jamf address).
    pub hosts: BTreeMap<String, Vec<String>>,
}

impl Default for ReachConfig {
    fn default() -> Self {
        ReachConfig {
            enabled: false,
            interval: Span::Text("3m".into()),
            concurrency: 2,
            services: Vec::new(),
            hosts: BTreeMap::new(),
        }
    }
}

/// A traceroute target given by hand.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct PathTarget {
    /// How it is named in sentences ("Resolver B").
    pub name: String,
    /// A hostname or an IP address.
    pub host: String,
    /// "DNS to Resolver B" for a resolver, "Traffic to X" otherwise.
    #[serde(default)]
    pub resolver: bool,
}

/// `[paths]`: periodic traceroutes and route changes. Off unless enabled.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct PathsConfig {
    pub enabled: bool,
    /// How often each target is traced (jittered by ±20%). At least 5 minutes.
    pub interval: Span,
    /// Services to trace to (their first public hostname).
    pub services: Vec<String>,
    /// Also trace to every upstream resolver the dnsdist checks report.
    pub resolvers: bool,
    pub targets: Vec<PathTarget>,
    /// Trace over IPv6 too, where the target has an address.
    pub ipv6: bool,
    pub max_hops: u8,
    /// Hops more or fewer than usual before it counts.
    pub hop_tolerance: usize,
    /// A round-trip rise of this many ms, or by this fraction, counts as a detour.
    pub detour_ms: f64,
    pub detour_ratio: f64,
    /// Traces of one route before it is the baseline.
    pub min_samples: usize,
}

impl Default for PathsConfig {
    fn default() -> Self {
        PathsConfig {
            enabled: false,
            interval: Span::Text("15m".into()),
            services: vec!["microsoft-365".into(), "google-workspace".into()],
            resolvers: true,
            targets: Vec::new(),
            ipv6: false,
            max_hops: 24,
            hop_tolerance: 2,
            detour_ms: 15.0,
            detour_ratio: 0.5,
            min_samples: 3,
        }
    }
}

/// Checks `[reach]` and `[paths]`.
pub fn validate_routes(reach: &ReachConfig, paths: &PathsConfig) -> Result<(), String> {
    let known = |id: &String| crate::providers::catalog::service(id).is_some();
    let interval = reach
        .interval
        .duration()
        .map_err(|e| format!("reach: {e}"))?;
    if reach.enabled && interval < Duration::from_secs(120) {
        return Err("reach.interval must be at least 2 minutes".into());
    }
    if reach.concurrency == 0 || reach.concurrency > 4 {
        return Err("reach.concurrency must be 1 to 4".into());
    }
    if let Some(id) = reach
        .services
        .iter()
        .chain(reach.hosts.keys())
        .find(|id| !known(id))
    {
        return Err(format!("reach: unknown service {id:?}"));
    }
    let hosts = reach.hosts.values().flatten();
    if let Some(h) = hosts
        .clone()
        .find(|h| h.contains(['/', ':', ' ']) || !h.contains('.'))
    {
        return Err(format!("reach.hosts: {h:?} is not a hostname"));
    }
    let interval = paths
        .interval
        .duration()
        .map_err(|e| format!("paths: {e}"))?;
    if paths.enabled && interval < Duration::from_secs(300) {
        return Err("paths.interval must be at least 5 minutes".into());
    }
    if let Some(id) = paths.services.iter().find(|id| !known(id)) {
        return Err(format!("paths.services: unknown service {id:?}"));
    }
    if !(2..=40).contains(&paths.max_hops) || paths.min_samples == 0 {
        return Err("paths: max_hops must be 2–40 and min_samples positive".into());
    }
    if paths.detour_ms <= 0.0 || paths.detour_ratio <= 0.0 {
        return Err("paths: detour_ms and detour_ratio must be positive".into());
    }
    if let Some(t) = paths
        .targets
        .iter()
        .find(|t| t.name.trim().is_empty() || t.host.trim().is_empty())
    {
        return Err(format!(
            "paths.targets: {:?} needs a name and a host",
            t.name
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(toml_text: &str) -> Result<Vec<Check>, String> {
        #[derive(Deserialize)]
        struct File {
            checks: Vec<CheckConfig>,
        }
        let file: File = toml::from_str(toml_text).map_err(|e| e.to_string())?;
        build_checks(&file.checks)
    }

    #[test]
    fn reach_and_paths_are_gentle_and_name_known_services() {
        let ok = (ReachConfig::default(), PathsConfig::default());
        assert_eq!(validate_routes(&ok.0, &ok.1), Ok(()));
        let fast = ReachConfig {
            enabled: true,
            interval: Span::Text("30s".into()),
            ..ReachConfig::default()
        };
        assert!(
            validate_routes(&fast, &ok.1)
                .unwrap_err()
                .contains("2 minutes")
        );
        let unknown = PathsConfig {
            services: vec!["zoom-but-not-in-the-catalog".into()],
            ..PathsConfig::default()
        };
        assert!(
            validate_routes(&ok.0, &unknown)
                .unwrap_err()
                .contains("unknown service")
        );
        let host = ReachConfig {
            hosts: [(
                "clever".to_string(),
                vec!["https://clever.com/".to_string()],
            )]
            .into(),
            ..ReachConfig::default()
        };
        assert!(
            validate_routes(&host, &ok.1)
                .unwrap_err()
                .contains("not a hostname")
        );
    }

    #[test]
    fn durations_take_units_or_seconds() {
        assert_eq!(Span::Seconds(60).duration(), Ok(Duration::from_secs(60)));
        assert_eq!(
            Span::Text("500ms".into()).duration(),
            Ok(Duration::from_millis(500))
        );
        assert_eq!(
            Span::Text("5m".into()).duration(),
            Ok(Duration::from_secs(300))
        );
        assert!(Span::Text("5 weeks".into()).duration().is_err());
    }

    #[test]
    fn a_full_set_of_checks_builds_with_defaults() {
        let checks = parse(
            r#"
            [[checks]]
            name = "Core switch"
            kind = "tcp"
            group = "Core"
            address = "192.0.2.1:22"

            [[checks]]
            name = "Aspen"
            kind = "http"
            group = "Apps"
            url = "https://sis.example.org/login"
            body_contains = "Sign in"
            depends_on = "Core switch"

            [[checks]]
            name = "Blocklist"
            kind = "dns"
            server = "192.0.2.53"
            query = "blocked.example.org"
            expect = "nxdomain"
            interval = "2m"

            [[checks]]
            name = "Bristol UPS"
            kind = "ups"
            group = "Building"
            host = "192.0.2.20"
            place = "Bristol building"
            user = "signal"
            auth_env = "SIGNAL_SNMP_AUTH"
            priv_env = "SIGNAL_SNMP_PRIV"

            [[checks]]
            name = "Resolvers"
            kind = "dnsdist"
            url = "http://192.0.2.53:8083/metrics"
            api_key_env = "SIGNAL_DNSDIST_KEY"
            upstreams = { "quad9-a" = "Quad9" }
            "#,
        )
        .unwrap();
        assert_eq!(checks.len(), 5);
        assert_eq!(checks[0].interval, Duration::from_secs(60));
        assert_eq!(checks[0].fail_after, 2);
        let Probe::Http(http) = &checks[1].probe else {
            panic!()
        };
        assert_eq!(http.cert_warn_days, 14);
        assert_eq!(http.cert_crit_days, 2);
        let Probe::Dns(dns) = &checks[2].probe else {
            panic!()
        };
        assert_eq!(dns.server.port(), 53);
        assert_eq!(dns.expect, Expect::Nxdomain);
        assert_eq!(checks[2].group, "Local");
        assert_eq!(checks[2].interval, Duration::from_secs(120));
        let Probe::Ups(ups) = &checks[3].probe else {
            panic!()
        };
        assert_eq!(ups.place, "Bristol building");
        assert_eq!(ups.auth_protocol, "sha");
    }

    #[test]
    fn mistakes_are_refused_with_a_reason() {
        let base = "[[checks]]\nname = \"X\"\n";
        let refused = |rest: &str| parse(&format!("{base}{rest}")).unwrap_err();
        assert!(refused("kind = \"icmp\"\nhost = \"192.0.2.1\"").contains("ICMP"));
        assert!(
            refused("kind = \"tcp\"\naddress = \"192.0.2.1:22\"\nurl = \"https://x\"")
                .contains("url does not apply")
        );
        assert!(refused("kind = \"tcp\"\naddress = \"192.0.2.1\"").contains("host:port"));
        assert!(
            refused("kind = \"dns\"\nserver = \"dns.example.org\"\nquery = \"a.example.org\"")
                .contains("IP address")
        );
        assert!(refused(
            "kind = \"ups\"\nhost = \"192.0.2.2\"\nuser = \"u\"\nauth_env = \"hunter2!\"\npriv_env = \"P\""
        )
        .contains("NAME of an environment variable"));
        assert!(
            refused("kind = \"tcp\"\naddress = \"192.0.2.1:22\"\ndepends_on = \"Y\"")
                .contains("not a check")
        );
        assert!(refused("kind = \"http\"\nurl = \"ftp://example.org\"").contains("http://"));
        let cycle = parse(
            "[[checks]]\nname = \"A\"\nkind = \"tcp\"\naddress = \"192.0.2.1:1\"\ndepends_on = \"B\"\n\
             [[checks]]\nname = \"B\"\nkind = \"tcp\"\naddress = \"192.0.2.1:2\"\ndepends_on = \"A\"\n",
        )
        .unwrap_err();
        assert!(cycle.contains("depends on itself"));
        let twice = parse(
            "[[checks]]\nname = \"A\"\nkind = \"tcp\"\naddress = \"192.0.2.1:1\"\n\
             [[checks]]\nname = \"A\"\nkind = \"tcp\"\naddress = \"192.0.2.1:2\"\n",
        )
        .unwrap_err();
        assert!(twice.contains("two checks"));
    }
}
