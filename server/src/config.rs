//! Configuration: a TOML file for everything that is not secret, environment variables for
//! everything that is. Every setting has a default, so an empty file (or none) runs the
//! dashboard as the Cloudflare deployment did, located in Providence, RI.

use serde::Deserialize;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
#[derive(Default)]
pub struct Config {
    pub server: ServerConfig,
    pub location: HomeLocation,
    pub status: StatusConfig,
    pub weather: WeatherConfig,
    pub network: NetworkConfig,
    pub radio: RadioConfig,
    pub http: HttpConfig,
    pub kev: KevConfig,
    /// Local monitoring (`[[checks]]`): only on this server, never on Cloudflare.
    pub checks: Vec<crate::local::config::CheckConfig>,
    /// Reachability of the services Signal follows, from inside (`[reach]`).
    pub reach: crate::local::config::ReachConfig,
    /// Periodic traceroutes and route changes (`[paths]`).
    pub paths: crate::local::config::PathsConfig,
}

/// CISA Known Exploited Vulnerabilities: which entries count as the district's own software.
#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct KevConfig {
    /// "Vendor" or "Vendor:product" (case-insensitive; the product matches anywhere in CISA's
    /// product name). Empty: the default stack.
    pub stack: Vec<String>,
}

impl Default for KevConfig {
    fn default() -> Self {
        KevConfig {
            stack: crate::kev::DEFAULT_STACK
                .iter()
                .map(|s| s.to_string())
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ServerConfig {
    /// Address and port to listen on. Put a TLS-terminating reverse proxy in front of it.
    pub listen: SocketAddr,
    /// The browser app: the built web app (`web/dist`, from `npm run build`).
    pub public_dir: PathBuf,
    /// Where the SQLite database lives.
    pub data_dir: PathBuf,
    /// The address browsers use, e.g. "https://signal.example.org". Same-origin checks compare
    /// the `Origin` header with it. Empty: derived from the request's Host header.
    pub public_origin: String,
    /// Trust `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host` and the protocol/TLS
    /// headers set by the reverse proxy. Enable only when every request comes through it.
    pub trust_proxy_headers: bool,
    /// Requests per minute per client address for `/api/*` (Cloudflare's limiter allowed 60).
    pub rate_limit_per_minute: u32,
    /// Live (WebSocket) connections in total and per client address.
    pub max_live_connections: usize,
    pub max_live_per_ip: usize,
}

impl Default for ServerConfig {
    fn default() -> Self {
        ServerConfig {
            listen: "127.0.0.1:8787".parse().unwrap(),
            public_dir: PathBuf::from("../web/dist"),
            data_dir: PathBuf::from("data"),
            public_origin: String::new(),
            trust_proxy_headers: false,
            rate_limit_per_minute: 60,
            max_live_connections: 200,
            max_live_per_ip: 10,
        }
    }
}

/// The location `/api/location` answers with. Cloudflare derived it from each visitor's IP
/// address; a local server serves one place, so it is configured.
#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct HomeLocation {
    pub latitude: f64,
    pub longitude: f64,
    pub label: String,
    pub region_code: String,
    pub country: String,
    pub timezone: String,
}

impl Default for HomeLocation {
    fn default() -> Self {
        HomeLocation {
            latitude: 41.82,
            longitude: -71.41,
            label: "Providence, RI".into(),
            region_code: "RI".into(),
            country: "US".into(),
            timezone: "America/New_York".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct StatusConfig {
    /// How often every status page is checked (the Worker's cron ran every 5 minutes).
    pub refresh_minutes: u64,
    /// Service ids updated by webhook; each needs a secret of 32+ characters in
    /// `WEBHOOK_SECRETS` or `STATUSPAGE_TOKENS`. They are re-checked hourly instead.
    pub webhook_services: Vec<String>,
    /// Status pages fetched at the same time.
    pub concurrency: usize,
}

impl Default for StatusConfig {
    fn default() -> Self {
        StatusConfig {
            refresh_minutes: 5,
            webhook_services: Vec::new(),
            concurrency: 4,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct WeatherConfig {
    /// Contact URL sent to the National Weather Service in the User-Agent, as NWS asks.
    pub contact: String,
}

impl Default for WeatherConfig {
    fn default() -> Self {
        WeatherConfig {
            contact: "https://github.com/DJJPISAWESOME/StatusPage/issues".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct NetworkConfig {
    /// Shown as the "edge" on the Connection panel (Cloudflare showed its data center).
    pub edge_label: String,
    /// This site's public address, used for browsers on the local network (their own
    /// address is private and not in BGP). Empty: asked from RIPEstat once an hour.
    pub public_address: String,
    /// Networks on the Network channel.
    pub watch: Vec<WatchedNetwork>,
}

impl Default for NetworkConfig {
    fn default() -> Self {
        NetworkConfig {
            edge_label: String::new(),
            public_address: String::new(),
            watch: vec![
                WatchedNetwork {
                    asn: 25710,
                    launch: None,
                },
                WatchedNetwork {
                    asn: 32145,
                    launch: None,
                },
                WatchedNetwork {
                    asn: 402280,
                    launch: Some(Launch {
                        upstreams: Vec::new(),
                        replaces: vec![25710, 32145],
                    }),
                },
            ],
        }
    }
}

/// A watched network. With `launch`, it is being brought up: until RIPE RIS sees it announce
/// routes it shows as "launch pending", not as a monitoring gap.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WatchedNetwork {
    pub asn: u32,
    #[serde(default)]
    pub launch: Option<Launch>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Launch {
    /// Expected providers (optional): flagged after launch when BGP does not show them.
    pub upstreams: Vec<u32>,
    /// Networks that leave the watch once this one is announced.
    pub replaces: Vec<u32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct RadioConfig {
    /// Stations whose now-playing metadata `/api/radio` reads. Keep in step with
    /// `shared/stations.js`, which the browser uses for playback.
    pub stations: Vec<Station>,
    /// Hosts a stream may redirect to (and their subdomains).
    pub redirect_hosts: Vec<String>,
}

impl Default for RadioConfig {
    fn default() -> Self {
        RadioConfig {
            stations: vec![
                Station {
                    id: "river".into(),
                    stream: "https://stream.aiir.com/zldowpltglhtv".into(),
                    metadata_stream: Some("https://nebcoradio.com:8443/WXRV".into()),
                    song_first: false,
                },
                Station {
                    id: "wror".into(),
                    stream:
                        "https://playerservices.streamtheworld.com/api/livestream-redirect/WRORFM.mp3"
                            .into(),
                    metadata_stream: None,
                    song_first: false,
                },
                Station {
                    id: "x1023".into(),
                    stream: "https://stream.x1023.fm/HD1".into(),
                    metadata_stream: None,
                    song_first: true,
                },
                Station {
                    id: "hjy".into(),
                    stream: "https://stream.revma.ihrhls.com/zc2049".into(),
                    metadata_stream: None,
                    song_first: false,
                },
            ],
            redirect_hosts: [
                "aiir.com",
                "streamtheworld.com",
                "revma.ihrhls.com",
                "nebcoradio.com",
            ]
            .map(String::from)
            .to_vec(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Station {
    pub id: String,
    pub stream: String,
    #[serde(default)]
    pub metadata_stream: Option<String>,
    /// The station sends now-playing as "Song - Artist".
    #[serde(default)]
    pub song_first: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct HttpConfig {
    pub user_agent: String,
    /// Extra PEM root certificates to trust for outbound HTTPS, e.g. an intercepting proxy's
    /// CA. The system trust store is always used as well. `HTTPS_PROXY` is honored.
    pub ca_bundle: Option<PathBuf>,
}

impl Default for HttpConfig {
    fn default() -> Self {
        HttpConfig {
            user_agent: "SignalStatus/3.0".into(),
            ca_bundle: None,
        }
    }
}

impl Config {
    /// Reads a TOML file. Relative paths in it are resolved against the file's directory.
    pub fn load(path: &Path) -> Result<Config, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
        let mut config: Config =
            toml::from_str(&raw).map_err(|e| format!("Invalid {}: {e}", path.display()))?;
        let base = path.parent().unwrap_or(Path::new("."));
        config.server.public_dir = base.join(&config.server.public_dir);
        config.server.data_dir = base.join(&config.server.data_dir);
        if let Some(ca) = &config.http.ca_bundle {
            config.http.ca_bundle = Some(base.join(ca));
        }
        for check in &mut config.checks {
            if let Some(ca) = &check.ca_file {
                check.ca_file = Some(base.join(ca));
            }
        }
        config.validate()?;
        Ok(config)
    }

    pub fn validate(&self) -> Result<(), String> {
        let l = &self.location;
        if !(l.latitude.abs() <= 90.0 && l.longitude.abs() <= 180.0) {
            return Err("location: invalid coordinates".into());
        }
        if self.status.refresh_minutes == 0 || self.status.concurrency == 0 {
            return Err("status: refresh_minutes and concurrency must be positive".into());
        }
        for id in &self.status.webhook_services {
            if crate::providers::catalog::service(id).is_none() {
                return Err(format!("status.webhook_services: unknown service {id:?}"));
            }
        }
        if self.network.watch.iter().any(|n| n.asn == 0) {
            return Err("network.watch: ASNs must be positive".into());
        }
        crate::local::config::build_checks(&self.checks)?;
        crate::local::config::validate_routes(&self.reach, &self.paths)?;
        Ok(())
    }
}

/// Secrets, read only from the environment (never from the config file).
#[derive(Debug, Clone, Default)]
pub struct Secrets {
    /// `WEBHOOK_SECRETS`: JSON object of service id → HMAC secret (32+ characters).
    pub webhook_secrets: HashMap<String, String>,
    /// `STATUSPAGE_TOKENS`: JSON object of service id → native Statuspage callback token.
    pub statuspage_tokens: HashMap<String, String>,
    /// `RADAR_API_TOKEN`: Cloudflare Radar read token. Optional.
    pub radar_api_token: Option<String>,
    /// `OPEN_METEO_API_KEY`: only for commercial Open-Meteo use.
    pub open_meteo_api_key: Option<String>,
    /// `M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET`: an app registration with
    /// ServiceHealth.Read.All for the tenant's Microsoft 365 service health. Optional.
    pub m365_tenant_id: Option<String>,
    pub m365_client_id: Option<String>,
    pub m365_client_secret: Option<String>,
}

impl Secrets {
    pub fn from_env() -> Secrets {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        Secrets {
            webhook_secrets: secret_map(var("WEBHOOK_SECRETS").as_deref()),
            statuspage_tokens: secret_map(var("STATUSPAGE_TOKENS").as_deref()),
            radar_api_token: var("RADAR_API_TOKEN"),
            open_meteo_api_key: var("OPEN_METEO_API_KEY"),
            m365_tenant_id: var("M365_TENANT_ID"),
            m365_client_id: var("M365_CLIENT_ID"),
            m365_client_secret: var("M365_CLIENT_SECRET"),
        }
    }
}

/// A JSON object of strings; anything else (including invalid JSON) is empty.
pub fn secret_map(raw: Option<&str>) -> HashMap<String, String> {
    let Some(raw) = raw else {
        return HashMap::new();
    };
    match serde_json::from_str::<serde_json::Value>(raw) {
        Ok(serde_json::Value::Object(map)) => map
            .into_iter()
            .filter_map(|(k, v)| v.as_str().map(|s| (k, s.to_string())))
            .collect(),
        _ => HashMap::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_example_file_parses_and_matches_the_defaults_where_it_should() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("signal.example.toml");
        let config = Config::load(&path).expect("example config");
        assert_eq!(config.network.watch, NetworkConfig::default().watch);
        assert_eq!(config.radio.stations, RadioConfig::default().stations);
        assert!(config.server.public_dir.ends_with("web/dist"));
        // The example's checks are commented out: a copied file monitors nothing by surprise.
        assert!(config.checks.is_empty());
        assert_eq!(
            ServerConfig::default().public_dir,
            PathBuf::from("../web/dist")
        );
    }

    #[test]
    fn the_example_checks_are_valid_once_uncommented() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("signal.example.toml");
        let raw = std::fs::read_to_string(path).unwrap();
        let start = raw.find("# # A core switch").expect("example checks");
        let end = raw[start..]
            .find("# Connectivity from inside")
            .map_or(raw.len(), |e| start + e);
        let checks: String = raw[start..end]
            .lines()
            .filter(|l| !l.starts_with("# #"))
            .map(|l| l.strip_prefix("# ").or(l.strip_prefix('#')).unwrap_or(l))
            .collect::<Vec<_>>()
            .join("\n");
        let config: Config = toml::from_str(&checks).expect("checks parse");
        let built = crate::local::config::build_checks(&config.checks).expect("checks are valid");
        assert_eq!(built.len(), 9);
        assert!(built.iter().any(|c| c.probe.kind() == "ups"));
        assert!(built.iter().any(|c| c.probe.kind() == "dnsdist"));
    }

    #[test]
    fn secret_maps_accept_only_objects_of_strings() {
        assert_eq!(secret_map(Some(r#"{"a":"x","b":1}"#)).len(), 1);
        assert!(secret_map(Some("[1]")).is_empty());
        assert!(secret_map(Some("nope")).is_empty());
        assert!(secret_map(None).is_empty());
    }

    #[test]
    fn unknown_keys_are_rejected() {
        assert!(toml::from_str::<Config>("[server]\nlisten_port = 1").is_err());
        assert!(toml::from_str::<Config>("").is_ok());
    }
}
