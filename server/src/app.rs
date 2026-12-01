//! The application: shared state and the HTTP router.

use crate::cache::Cache;
use crate::config::{Config, Secrets};
use crate::history::Store;
use crate::http::Upstream;
use crate::hub::Hub;
use crate::jobs::Context;
use crate::local::Monitor;
use crate::ratelimit::RateLimiter;
use crate::statics::Statics;
use crate::{routes, statics};
use axum::Router;
use axum::routing::any;
use std::sync::Arc;

pub struct App {
    pub config: Arc<Config>,
    pub secrets: Arc<Secrets>,
    pub ctx: Context,
    pub hub: Arc<Hub>,
    /// Local monitoring (`[[checks]]`, `/api/local`).
    pub local: Arc<Monitor>,
    /// Reachability and routes from inside (`[reach]`, `[paths]`), when enabled.
    pub routes: Option<Arc<crate::local::routes::Routes>>,
    pub limiter: RateLimiter,
    pub statics: Arc<Statics>,
}

pub type AppState = Arc<App>;

impl App {
    /// Builds the application around an opened store and an HTTP client.
    pub fn new(config: Config, secrets: Secrets, http: Upstream, store: Store) -> AppState {
        Self::with_env(config, secrets, http, store, crate::local::process_env())
    }

    /// As `new`, with the environment local checks read their credentials from.
    pub fn with_env(
        config: Config,
        secrets: Secrets,
        http: Upstream,
        store: Store,
        env: crate::local::Env,
    ) -> AppState {
        let checks = crate::local::config::build_checks(&config.checks).unwrap_or_else(|error| {
            tracing::error!(%error, "local checks are invalid; none will run");
            Vec::new()
        });
        let local = Arc::new(Monitor::new(checks, store.clone(), env));
        let routes = crate::local::routes::Routes::new(
            config.reach.clone(),
            config.paths.clone(),
            config.network.watch.iter().map(|n| n.asn).collect(),
            http.clone(),
            store.clone(),
            local.clone(),
        );
        let routes = routes.enabled().then(|| Arc::new(routes));
        let config = Arc::new(config);
        let secrets = Arc::new(secrets);
        let hub = Arc::new(Hub::new(
            store,
            http.clone(),
            config.clone(),
            secrets.clone(),
        ));
        Arc::new(App {
            limiter: RateLimiter::new(config.server.rate_limit_per_minute),
            statics: Arc::new(Statics::new(config.server.public_dir.clone())),
            ctx: Context {
                http,
                cache: Cache::default(),
                config: config.clone(),
                secrets: secrets.clone(),
            },
            hub,
            local,
            routes,
            config,
            secrets,
        })
    }

    /// Opens the database in the data directory and the real HTTP client.
    pub fn open(config: Config, secrets: Secrets) -> Result<AppState, String> {
        std::fs::create_dir_all(&config.server.data_dir)
            .map_err(|e| format!("Cannot create {}: {e}", config.server.data_dir.display()))?;
        let path = config.server.data_dir.join("signal.sqlite3");
        let store =
            Store::open(&path).map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
        let http = Upstream::new(&config.http)?;
        Ok(App::new(config, secrets, http, store))
    }

    /// Starts the status schedule and webhook queue.
    pub fn start(&self) {
        self.hub.start();
        if self.local.configured() {
            self.local.start();
        }
        if let Some(routes) = &self.routes {
            routes.start();
        }
    }
}

pub fn router(app: AppState) -> Router {
    let api = Router::new()
        .route("/api/location", any(routes::location))
        .route("/api/status", any(routes::status))
        .route("/api/live", any(routes::live))
        .route("/api/history", any(routes::history))
        .route("/api/weather", any(routes::weather))
        .route("/api/routing-security", any(routes::routing_security))
        .route("/api/closings", any(routes::closings))
        .route("/api/cloud-health", any(routes::cloud_health))
        .route("/api/kev", any(routes::kev))
        .route("/api/local", any(routes::local))
        .route("/api/power", any(routes::power))
        .route("/api/places", any(routes::places))
        .route("/api/radio", any(routes::radio))
        .route("/api/ping", any(routes::ping))
        .route("/api/news", any(routes::news))
        .route("/api/asn-names", any(routes::asn_names))
        .route("/api/network-watch-page", any(routes::network_watch_page))
        .route("/api/network-watch", any(routes::network_watch))
        .route("/api/network-route", any(routes::network_route))
        .route("/api/network", any(routes::network))
        .route("/api/webhooks/{*rest}", any(routes::webhook))
        .route("/api/{*rest}", any(routes::not_found))
        .route_layer(axum::middleware::from_fn_with_state(
            app.clone(),
            routes::guard,
        ))
        .with_state(app.clone());
    let site = Router::new()
        .fallback(statics::serve)
        .with_state(app.statics.clone());
    api.merge(site)
}
