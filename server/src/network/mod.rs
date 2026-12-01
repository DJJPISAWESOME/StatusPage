//! The Network channel: watched networks (RIPE RIS routing, BGP upstreams), Cloudflare Radar
//! reports, this browser's route, AS names and routing security.

pub mod bgp;
pub mod radar;
pub mod report;
pub mod ripe;
pub mod routing_security;

use crate::cache::Cache;
use crate::config::WatchedNetwork;
use crate::error::{Error, Result};
use crate::http::Upstream;
use crate::time::{DAY, now_iso, now_ms};
use futures_util::future::join_all;
use radar::Kind;
use ripe::Network;
use serde::Serialize;

/// A launched network's phase, from RIPE's view of its announcements.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LaunchState {
    /// "pending" (not announced yet), "live" or "unknown" (RIPE cannot say).
    pub phase: &'static str,
    pub planned: Vec<u32>,
    pub replaces: Vec<u32>,
}

fn unique(list: &[u32]) -> Vec<u32> {
    let mut out = Vec::new();
    for asn in list.iter().copied().filter(|a| *a > 0) {
        if !out.contains(&asn) {
            out.push(asn);
        }
    }
    out
}

/// Adds launch state from configuration (never cached, so edits apply on the next refresh).
pub fn with_launch(mut network: Network, config: &WatchedNetwork) -> Network {
    let Some(launch) = &config.launch else {
        return network;
    };
    let seen = network
        .bgp
        .as_ref()
        .filter(|b| b.available)
        .map(|b| b.peers() > 0);
    let phase = if network.announced == Some(true) || seen == Some(true) {
        "live"
    } else if network.announced == Some(false) || seen == Some(false) {
        "pending"
    } else {
        "unknown"
    };
    network.launch = Some(LaunchState {
        phase,
        planned: unique(&launch.upstreams),
        replaces: unique(&launch.replaces),
    });
    network
}

/// Prefers upstreams from current BGP paths over RIPE's slower neighbour summary.
pub fn with_bgp(mut network: Network, bgp: Option<bgp::AsnRoutes>) -> Network {
    let Some(bgp) = bgp else {
        return network;
    };
    let upstreams: Vec<u32> = bgp
        .paths
        .as_ref()
        .map(|p| p.upstreams.iter().map(|u| u.asn).collect())
        .unwrap_or_default();
    if bgp.available && !upstreams.is_empty() {
        network.upstream = upstreams;
        network.neighbours_available = true;
        network.neighbours_stale = false;
        network.upstream_source = Some("bgp");
    }
    network.bgp = Some(bgp);
    network
}

/// Networks a launched network replaces; they leave the watch once it is announced.
pub fn retired_by(networks: &[Network]) -> Vec<u32> {
    let replaced: Vec<u32> = networks
        .iter()
        .filter_map(|n| n.launch.as_ref())
        .filter(|l| l.phase == "live")
        .flat_map(|l| l.replaces.iter().copied())
        .collect();
    unique(&replaced)
}

/// What the network sources share.
#[derive(Clone)]
pub struct NetworkContext {
    pub http: Upstream,
    pub cache: Cache,
    pub radar_token: Option<String>,
    pub watch: Vec<WatchedNetwork>,
}

/// The five-minute window the Radar feeds are read for.
pub fn window(now: i64) -> i64 {
    (now / 300_000) * 300_000
}

pub async fn network_watch(ctx: &NetworkContext) -> report::Report {
    let at = window(now_ms());
    let token = ctx.radar_token.as_deref();
    let feed = |kind, asn| radar::feed(&ctx.http, &ctx.cache, token, kind, asn, 1, at);
    let global = join_all(Kind::ALL.map(|k| feed(k, 0)));
    // Routing first: a launched network decides which others are still monitored. BGP paths
    // are read only once RIPE reports the network announced.
    let all = join_all(ctx.watch.iter().map(|config| async move {
        let base = ripe::network(&ctx.http, &ctx.cache, config.asn).await;
        let bgp = if config.launch.is_some() && base.announced == Some(true) {
            Some(
                bgp::bgp_for_asn(&ctx.http, &ctx.cache, config.asn)
                    .await
                    .unwrap_or_else(|_| bgp::AsnRoutes::unavailable()),
            )
        } else {
            None
        };
        with_launch(with_bgp(base, bgp), config)
    }));
    let (global, all) = tokio::join!(global, all);
    let retired = retired_by(&all);
    let networks: Vec<Network> = all
        .into_iter()
        .filter(|n| !retired.contains(&n.asn))
        .collect();
    let direct = join_all(
        networks
            .iter()
            .flat_map(|n| Kind::ALL.map(|k| (k, n.asn)))
            .map(|(k, asn)| feed(k, asn)),
    )
    .await;
    report::build(
        networks,
        global.into_iter().chain(direct).collect(),
        report::Meta {
            checked_at: now_iso(),
            radar_configured: token.is_some(),
            at,
            retired,
        },
    )
}

/// A continuation page request (`/api/network-watch-page`), validated before any fetch.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PageRequest {
    pub kind: Kind,
    pub asn: u32,
    pub page: u32,
    pub at: i64,
}

fn whole(value: Option<&str>) -> Option<f64> {
    let t = value?.trim();
    let n: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
    (n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0).then_some(n)
}

pub fn page_request(
    kind: Option<&str>,
    asn: Option<&str>,
    page: Option<&str>,
    at: Option<&str>,
    watched: &[u32],
    now: i64,
) -> Result<PageRequest> {
    let invalid = || Error::http(400, "Invalid network report page");
    // Empty parameters count as missing.
    fn present(v: Option<&str>) -> Option<&str> {
        v.filter(|s| !s.is_empty())
    }
    let kind = present(kind).and_then(Kind::parse).ok_or_else(invalid)?;
    let asn = whole(present(asn)).ok_or_else(invalid)?;
    if asn != 0.0 && !watched.iter().any(|w| *w as f64 == asn) {
        return Err(invalid());
    }
    let page = whole(present(page))
        .filter(|p| (2.0..=25.0).contains(p))
        .ok_or_else(invalid)?;
    let at = whole(present(at)).ok_or_else(invalid)? as i64;
    if at % 300_000 != 0 || at < now - DAY || at > now + 300_000 {
        return Err(invalid());
    }
    Ok(PageRequest {
        kind,
        asn: asn as u32,
        page: page as u32,
        at,
    })
}

pub async fn network_watch_page(ctx: &NetworkContext, request: PageRequest) -> radar::Feed {
    radar::feed(
        &ctx.http,
        &ctx.cache,
        ctx.radar_token.as_deref(),
        request.kind,
        request.asn,
        request.page,
        request.at,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Launch;

    fn launch_config() -> WatchedNetwork {
        WatchedNetwork {
            asn: 402280,
            launch: Some(Launch {
                upstreams: vec![7018, 7018],
                replaces: vec![25710, 32145],
            }),
        }
    }

    #[test]
    fn launch_phase_follows_ripe() {
        let mut n = ripe::empty(402280);
        n.announced = Some(false);
        assert_eq!(
            with_launch(n.clone(), &launch_config())
                .launch
                .unwrap()
                .phase,
            "pending"
        );
        n.announced = Some(true);
        let live = with_launch(n.clone(), &launch_config());
        let state = live.launch.clone().unwrap();
        assert_eq!(state.phase, "live");
        assert_eq!(state.planned, [7018]);
        assert_eq!(retired_by(&[live]), [25710, 32145]);
        n.announced = None;
        assert_eq!(
            with_launch(n, &launch_config()).launch.unwrap().phase,
            "unknown"
        );
        let plain = WatchedNetwork {
            asn: 25710,
            launch: None,
        };
        assert!(with_launch(ripe::empty(25710), &plain).launch.is_none());
    }

    #[test]
    fn continuation_pages_are_validated() {
        let now = 1_795_968_000_000;
        let watched = [25710, 32145, 402280];
        let at = now.to_string();
        assert!(
            page_request(
                Some("leaks"),
                Some("0"),
                Some("2"),
                Some(&at),
                &watched,
                now
            )
            .is_ok()
        );
        assert!(
            page_request(
                Some("leaks"),
                Some("25710"),
                Some("25"),
                Some(&at),
                &watched,
                now
            )
            .is_ok()
        );
        for (kind, asn, page, at) in [
            ("nope", "0", "2", at.as_str()),
            ("leaks", "64500", "2", at.as_str()),
            ("leaks", "", "2", at.as_str()),
            ("leaks", "0", "1", at.as_str()),
            ("leaks", "0", "26", at.as_str()),
            ("leaks", "0", "2", "123"),
            ("leaks", "0", "2", "1700000100000"),
        ] {
            assert!(
                page_request(Some(kind), Some(asn), Some(page), Some(at), &watched, now).is_err()
            );
        }
    }
}
