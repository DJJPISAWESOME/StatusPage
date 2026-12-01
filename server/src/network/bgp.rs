//! Upstreams read from live BGP data. RIPE RIS route collectors peer with hundreds of
//! networks; the looking glass returns the AS path each of them currently uses to reach a
//! prefix. The AS immediately before the origin in those paths is the origin's upstream.

use super::ripe;
use crate::cache::Cache;
use crate::error::Result;
use crate::http::Upstream;
use crate::json::string;
use crate::time::{HOUR, iso, now_iso, now_ms};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const BGP_TTL: Duration = Duration::from_secs(600);

fn as_number(token: &str) -> Option<u32> {
    token
        .parse::<u64>()
        .ok()
        .filter(|n| *n > 0 && *n <= u32::MAX as u64)
        .map(|n| n as u32)
}

/// AS numbers along a path with prepends collapsed; `None` for AS-sets or malformed paths.
pub fn path_asns(text: &str) -> Option<Vec<u32>> {
    let mut hops: Vec<u32> = Vec::new();
    for token in text.split_whitespace() {
        if !token.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let asn = as_number(token)?;
        if hops.last() != Some(&asn) {
            hops.push(asn);
        }
    }
    (!hops.is_empty()).then_some(hops)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Peer {
    pub asn: u32,
    pub peers: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Upstreams {
    pub origin: Option<u32>,
    pub peers: usize,
    pub upstreams: Vec<Peer>,
}

/// Upstreams of `origin` in looking-glass rows, counted by the collector peers whose path
/// uses them. Without an origin, the most common last hop is taken as the origin.
/// Single-peer neighbours are dropped once enough peers report, so a leaked or unusual path
/// does not appear as a provider.
pub fn upstreams_from_paths(rows: &[Value], origin: Option<u32>) -> Upstreams {
    let paths: Vec<Vec<u32>> = rows
        .iter()
        .filter_map(|row| path_asns(&string(&row["as_path"])))
        .collect();
    let origin = origin.or_else(|| {
        let mut last: Vec<(u32, usize)> = Vec::new();
        for hops in &paths {
            let end = *hops.last().expect("non-empty");
            match last.iter_mut().find(|(asn, _)| *asn == end) {
                Some(entry) => entry.1 += 1,
                None => last.push((end, 1)),
            }
        }
        // The most common; ties go to the first seen.
        last.iter()
            .fold(None::<(u32, usize)>, |best, &(asn, n)| match best {
                Some((_, m)) if m >= n => best,
                _ => Some((asn, n)),
            })
            .map(|(asn, _)| asn)
    });
    let mut counts: Vec<(u32, usize)> = Vec::new();
    let mut peers = 0;
    for hops in &paths {
        if Some(*hops.last().expect("non-empty")) != origin {
            continue;
        }
        peers += 1;
        if hops.len() > 1 {
            let upstream = hops[hops.len() - 2];
            match counts.iter_mut().find(|(asn, _)| *asn == upstream) {
                Some(entry) => entry.1 += 1,
                None => counts.push((upstream, 1)),
            }
        }
    }
    let mut upstreams: Vec<Peer> = counts
        .into_iter()
        .map(|(asn, seen)| Peer { asn, peers: seen })
        .filter(|item| peers <= 5 || item.peers >= 2)
        .collect();
    upstreams.sort_by(|a, b| b.peers.cmp(&a.peers).then(a.asn.cmp(&b.asn)));
    upstreams.truncate(8);
    Upstreams {
        origin,
        peers,
        upstreams,
    }
}

fn valid_prefix(p: &str) -> bool {
    let Some((address, length)) = p.split_once('/') else {
        return false;
    };
    !address.is_empty()
        && address
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.')
        && (1..=3).contains(&length.len())
        && length.bytes().all(|b| b.is_ascii_digit())
}

async fn looking_glass(http: &Upstream, resource: &str) -> Result<Vec<Value>> {
    let resource: String = url::form_urlencoded::byte_serialize(resource.as_bytes()).collect();
    let data = ripe::read(
        http,
        &format!("looking-glass/data.json?resource={resource}"),
        9000,
        6 * 1024 * 1024,
    )
    .await?;
    Ok(data["rrcs"]
        .as_array()
        .map(|rrcs| {
            rrcs.iter()
                .flat_map(|rrc| rrc["peers"].as_array().cloned().unwrap_or_default())
                .collect()
        })
        .unwrap_or_default())
}

/// The prefixes an ASN originates now and their upstreams in current BGP paths.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AsnRoutes {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefixes: Option<Vec<String>>,
    #[serde(flatten)]
    pub paths: Option<Upstreams>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetched_at: Option<String>,
}

impl AsnRoutes {
    pub fn unavailable() -> AsnRoutes {
        AsnRoutes {
            available: false,
            prefixes: None,
            paths: None,
            fetched_at: None,
        }
    }
    pub fn peers(&self) -> usize {
        self.paths.as_ref().map_or(0, |p| p.peers)
    }
}

pub async fn bgp_for_asn(http: &Upstream, cache: &Cache, asn: u32) -> Result<AsnRoutes> {
    let http = http.clone();
    cache
        .get_or_try(&format!("bgp-v1/as/{asn}"), BGP_TTL, move || async move {
            let since = iso((now_ms() / HOUR) * HOUR - 8 * HOUR);
            let since = &since[..19];
            let announced = ripe::read(
                &http,
                &format!("announced-prefixes/data.json?resource=AS{asn}&starttime={since}"),
                9000,
                6 * 1024 * 1024,
            )
            .await?;
            let prefixes: Vec<String> = announced["prefixes"]
                .as_array()
                .map(|list| {
                    list.iter()
                        .filter_map(|p| p["prefix"].as_str())
                        .filter(|p| valid_prefix(p))
                        .take(4)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let mut rows = Vec::new();
            for found in
                futures_util::future::join_all(prefixes.iter().map(|p| looking_glass(&http, p)))
                    .await
            {
                rows.extend(found?);
            }
            Ok(AsnRoutes {
                available: true,
                paths: Some(upstreams_from_paths(&rows, Some(asn))),
                prefixes: Some(prefixes),
                fetched_at: Some(now_iso()),
            })
        })
        .await
}

/// The covering network block of an address: /24 for IPv4, /48 for IPv6. Never the full
/// address.
pub fn address_block(ip: &str) -> Option<String> {
    let text = ip.trim();
    let v4: Vec<&str> = text.split('.').collect();
    if v4.len() == 4
        && v4
            .iter()
            .all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return v4
            .iter()
            .all(|p| p.parse::<u16>().is_ok_and(|n| n <= 255))
            .then(|| format!("{}.{}.{}.0", v4[0], v4[1], v4[2]));
    }
    if text.is_empty()
        || !text.contains(':')
        || !text.bytes().all(|b| b.is_ascii_hexdigit() || b == b':')
    {
        return None;
    }
    let halves: Vec<&str> = text.split("::").collect();
    if halves.len() > 2 {
        return None;
    }
    let split = |s: &str| -> Vec<String> {
        if s.is_empty() {
            Vec::new()
        } else {
            s.split(':').map(str::to_string).collect()
        }
    };
    let left = split(halves[0]);
    let groups: Vec<String> = match halves.get(1) {
        None => left,
        Some(tail) => {
            let right = split(tail);
            let fill = 8_usize.checked_sub(left.len() + right.len())?;
            left.into_iter()
                .chain(std::iter::repeat_n("0".to_string(), fill))
                .chain(right)
                .collect()
        }
    };
    if groups.len() != 8 || groups.iter().any(|g| g.is_empty() || g.len() > 4) {
        return None;
    }
    let head: Vec<String> = groups[..3]
        .iter()
        .map(|g| format!("{:x}", u16::from_str_radix(g, 16).unwrap_or(0)))
        .collect();
    Some(format!("{}::", head.join(":")))
}

/// The route an address block is reached by: origin, prefix and upstreams.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BlockRoute {
    pub available: bool,
    pub block: String,
    pub prefix: Option<String>,
    #[serde(flatten)]
    pub paths: Upstreams,
    pub fetched_at: String,
}

pub async fn bgp_for_address(
    http: &Upstream,
    cache: &Cache,
    ip: &str,
) -> Result<Option<BlockRoute>> {
    let Some(block) = address_block(ip) else {
        return Ok(None);
    };
    let http = http.clone();
    let key = format!("bgp-v1/ip/{block}");
    cache
        .get_or_try(&key, BGP_TTL, move || async move {
            let rows = looking_glass(&http, &block).await?;
            let prefix = rows
                .iter()
                .filter_map(|r| r["prefix"].as_str())
                .find(|p| valid_prefix(p))
                .map(str::to_string);
            Ok(Some(BlockRoute {
                available: true,
                paths: upstreams_from_paths(&rows, None),
                block,
                prefix,
                fetched_at: now_iso(),
            }))
        })
        .await
}

/// What the browser's route lookup is given about the visitor.
#[derive(Debug, Clone, Default)]
pub struct Visitor {
    pub asn: Option<u32>,
    pub organization: Option<String>,
    /// Already reduced to its /24 or /48 block.
    pub block: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserRoute {
    pub available: bool,
    pub asn: Option<u32>,
    pub organization: Option<String>,
    pub block: Option<String>,
    pub prefix: Option<String>,
    pub peers: usize,
    pub upstreams: Vec<Peer>,
    pub checked_at: String,
}

/// The route this browser's address block is reached by in BGP. Only the /24 or /48 block
/// is ever sent to RIPE.
pub async fn browser_route(http: &Upstream, cache: &Cache, visitor: &Visitor) -> BrowserRoute {
    let route = match &visitor.block {
        Some(block) => bgp_for_address(http, cache, block).await.ok().flatten(),
        None => None,
    };
    let origin = route.as_ref().and_then(|r| r.paths.origin).or(visitor.asn);
    BrowserRoute {
        available: route.as_ref().is_some_and(|r| r.paths.peers > 0),
        asn: origin,
        organization: if origin.is_some() && origin == visitor.asn {
            visitor
                .organization
                .as_ref()
                .map(|o| crate::text::truncate(o, 120))
        } else {
            None
        },
        block: route.as_ref().map(|r| r.block.clone()),
        prefix: route.as_ref().and_then(|r| r.prefix.clone()),
        peers: route.as_ref().map_or(0, |r| r.paths.peers),
        upstreams: route.map(|r| r.paths.upstreams).unwrap_or_default(),
        checked_at: now_iso(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rows(paths: &[&str]) -> Vec<Value> {
        paths
            .iter()
            .map(|p| json!({"as_path": p, "prefix": "198.51.100.0/24"}))
            .collect()
    }

    #[test]
    fn paths_collapse_prepends_and_reject_as_sets() {
        assert_eq!(
            path_asns("3356 174 174 174 402280"),
            Some(vec![3356, 174, 402280])
        );
        assert_eq!(path_asns("3356 {174,7018}"), None);
        assert_eq!(path_asns(""), None);
    }

    #[test]
    fn upstreams_are_the_as_before_the_origin() {
        let result = upstreams_from_paths(
            &rows(&[
                "3333 1299 25710 402280",
                "6939 25710 402280",
                "2914 32145 402280 402280",
                "1299 32145 402280",
                "7018 402280",
                "9002 4 402280",
                "13030 25710 402280",
            ]),
            Some(402280),
        );
        assert_eq!(result.peers, 7);
        assert_eq!(
            result.upstreams,
            [
                Peer {
                    asn: 25710,
                    peers: 3
                },
                Peer {
                    asn: 32145,
                    peers: 2
                }
            ]
        );
        let inferred = upstreams_from_paths(&rows(&["174 64500", "3356 64500", "64500"]), None);
        assert_eq!(inferred.origin, Some(64500));
        let asns: Vec<u32> = inferred.upstreams.iter().map(|u| u.asn).collect();
        assert_eq!(asns, [174, 3356]);
    }

    #[test]
    fn only_the_network_block_is_used() {
        assert_eq!(
            address_block("203.0.113.77").as_deref(),
            Some("203.0.113.0")
        );
        assert_eq!(
            address_block("2001:db8:abcd:12::5").as_deref(),
            Some("2001:db8:abcd::")
        );
        assert_eq!(address_block("::1").as_deref(), Some("0:0:0::"));
        for bad in ["", "300.1.1.1", "example.com", "1:2:3", "1::2::3"] {
            assert_eq!(address_block(bad), None, "{bad}");
        }
    }
}
