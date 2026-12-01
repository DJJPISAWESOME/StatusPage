//! Data sources behind the API's heavier routes. Each source is a `Job`: a name, how long
//! its answer stays fresh, the arguments that distinguish one answer from another, and how
//! to produce it. `run` caches every answer for its lifetime and shares one in-flight fetch
//! between simultaneous callers, so upstream sites see at most one request per lifetime
//! however many screens ask.
//!
//! Adding a source: write its module (fetch + parse, with unit tests on fixtures), add a
//! `Job` here, and route to it in `routes`.

use crate::cache::Cache;
use crate::config::{Config, Secrets};
use crate::error::Result;
use crate::http::{Point, Upstream};
use crate::network::{self, NetworkContext, PageRequest, bgp::Visitor};
use crate::power::Region;
use crate::time::now_iso;
use crate::weather::{self, WeatherContext};
use serde::Serialize;
use serde_json::{Value, json};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

/// What every source may use.
#[derive(Clone)]
pub struct Context {
    pub http: Upstream,
    pub cache: Cache,
    pub config: Arc<Config>,
    pub secrets: Arc<Secrets>,
}

impl Context {
    pub fn weather(&self) -> WeatherContext {
        WeatherContext {
            http: self.http.clone(),
            cache: self.cache.clone(),
            open_meteo_key: self.secrets.open_meteo_api_key.clone(),
            contact: self.config.weather.contact.clone(),
        }
    }

    pub fn network(&self) -> NetworkContext {
        NetworkContext {
            http: self.http.clone(),
            cache: self.cache.clone(),
            radar_token: self.secrets.radar_api_token.clone(),
            watch: self.config.network.watch.clone(),
        }
    }
}

/// A data source with a cached answer.
pub trait Job: Send + 'static {
    /// Names the job in cache keys.
    const NAME: &'static str;
    /// How long an answer stays fresh, in seconds.
    const TTL: u64;
    type Output: Serialize + Send + 'static;
    /// Distinguishes answers for different arguments.
    fn key(&self) -> String {
        String::new()
    }
    fn run(self, ctx: Context) -> impl Future<Output = Result<Self::Output>> + Send + 'static;
}

/// Runs a job through the cache. Every answer carries `fetchedAt`, the time it was made.
pub async fn run<J: Job>(ctx: &Context, job: J) -> Result<Arc<Value>> {
    let key = format!("job-v1/{}?{}", J::NAME, job.key());
    let context = ctx.clone();
    ctx.cache
        .get_or_try(&key, Duration::from_secs(J::TTL), move || async move {
            let mut value = serde_json::to_value(job.run(context).await?)?;
            if let Value::Object(map) = &mut value {
                map.insert("fetchedAt".into(), json!(now_iso()));
            }
            Ok(Arc::new(value))
        })
        .await
}

pub struct News;
impl Job for News {
    const NAME: &'static str = "news";
    const TTL: u64 = 180;
    type Output = crate::news::TechNews;
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(crate::news::tech_news(&ctx.http).await)
    }
}

pub struct Weather(pub Point);
impl Job for Weather {
    const NAME: &'static str = "weather";
    const TTL: u64 = 300;
    type Output = weather::Forecast;
    fn key(&self) -> String {
        self.0.key()
    }
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(weather::weather(&ctx.weather(), self.0).await)
    }
}

pub struct Power {
    pub point: Point,
    pub region: Option<Region>,
}
impl Job for Power {
    const NAME: &'static str = "power";
    const TTL: u64 = 300;
    type Output = crate::power::PowerStatus;
    fn key(&self) -> String {
        format!("{}/{:?}", self.point.key(), self.region)
    }
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(crate::power::power_status(&ctx.http, self.point, self.region).await)
    }
}

pub struct Closings;
impl Job for Closings {
    const NAME: &'static str = "closings";
    const TTL: u64 = 300;
    type Output = crate::closings::Closings;
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(crate::closings::closings(&ctx.http).await)
    }
}

pub struct Kev;
impl Job for Kev {
    const NAME: &'static str = "kev";
    const TTL: u64 = 3600;
    type Output = crate::kev::Kev;
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        let stack = crate::kev::parse_stack(&ctx.config.kev.stack);
        Ok(crate::kev::kev(&ctx.http, &stack, crate::time::now_ms()).await)
    }
}

pub struct CloudHealth;
impl Job for CloudHealth {
    const NAME: &'static str = "cloud-health";
    const TTL: u64 = 600;
    type Output = crate::cloud_health::CloudHealth;
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(crate::cloud_health::cloud_health(
            &ctx.http,
            ctx.secrets.radar_api_token.as_deref(),
            crate::time::now_ms(),
        )
        .await)
    }
}

pub struct NetworkWatch;
impl Job for NetworkWatch {
    const NAME: &'static str = "network-watch";
    const TTL: u64 = 300;
    type Output = network::report::Report;
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(network::network_watch(&ctx.network()).await)
    }
}

pub struct NetworkWatchPage(pub PageRequest);
impl Job for NetworkWatchPage {
    const NAME: &'static str = "network-watch-page";
    const TTL: u64 = 300;
    type Output = network::radar::Feed;
    fn key(&self) -> String {
        let r = &self.0;
        format!("{}/{}/{}/{}", r.kind.as_str(), r.asn, r.page, r.at)
    }
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(network::network_watch_page(&ctx.network(), self.0).await)
    }
}

pub struct NetworkRoute(pub Visitor);
impl Job for NetworkRoute {
    const NAME: &'static str = "network-route";
    const TTL: u64 = 600;
    type Output = network::bgp::BrowserRoute;
    fn key(&self) -> String {
        let v = &self.0;
        format!("{:?}/{:?}/{:?}", v.asn, v.organization, v.block)
    }
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(network::bgp::browser_route(&ctx.http, &ctx.cache, &self.0).await)
    }
}

pub struct RoutingSecurity(pub u32);
impl Job for RoutingSecurity {
    const NAME: &'static str = "routing-security";
    const TTL: u64 = 3600;
    type Output = network::routing_security::RoutingSecurity;
    fn key(&self) -> String {
        self.0.to_string()
    }
    async fn run(self, ctx: Context) -> Result<Self::Output> {
        Ok(network::routing_security::routing_security(&ctx.http, self.0).await)
    }
}
