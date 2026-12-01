//! Signal's server: the status dashboard and display board's API, live updates, history and
//! static files, in one process.
//!
//! - `app` builds the shared state and the router; `routes` holds the `/api/*` handlers and
//!   `statics` the browser app.
//! - `hub` collects status pages on a schedule and pushes snapshots to live connections;
//!   `history` keeps observations in SQLite.
//! - `jobs` runs the data sources (news, weather, power, closings, network) through one
//!   in-process `cache`.
//! - `local` watches things inside the network (`[[checks]]`): web apps, ports, DNS, UPSes
//!   and dnsdist, for `/api/local`.
//! - `http` is the one outbound client with its limits, plus inbound security checks.

pub mod app;
pub mod cache;
pub mod closings;
pub mod cloud_health;
pub mod config;
pub mod error;
pub mod feed;
pub mod history;
pub mod http;
pub mod hub;
pub mod jobs;
pub mod json;
pub mod kev;
pub mod local;
pub mod network;
pub mod news;
pub mod pattern;
pub mod power;
pub mod providers;
pub mod radio;
pub mod ratelimit;
pub mod relevance;
pub mod routes;
pub mod statics;
pub mod text;
pub mod time;
pub mod visitor;
pub mod weather;

pub use app::{App, AppState, router};
