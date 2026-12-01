//! Outbound HTTP (one shared client with limits) and inbound request security.

pub mod client;
pub mod security;

pub use client::{FEED_ACCEPT, Fetch, Upstream};
pub use security::{Point, coordinates, point};
