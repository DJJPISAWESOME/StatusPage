//! What Cloudflare told the Worker about each visitor (`request.cf`), rebuilt for a local
//! server: the location is configured, and the network (ASN, organization, country) comes
//! from RIPEstat for the visitor's /24 or /48 block. A browser on the local network has a
//! private address, so the site's own public address stands in for it.

use crate::cache::Cache;
use crate::config::Config;
use crate::error::{Error, Result};
use crate::http::Upstream;
use crate::json::{string, truthy};
use crate::network::bgp::address_block;
use crate::network::ripe::read;
use serde::Serialize;
use std::net::IpAddr;
use std::time::Duration;

/// Not routable on the Internet (and so not in BGP or RIPE's data).
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_documentation()
                || (a == 100 && (64..128).contains(&b)))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                || first == 0x2001 && v6.segments()[1] == 0x0db8)
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct NetworkInfo {
    pub asn: Option<u32>,
    pub organization: Option<String>,
    pub country: Option<String>,
    /// The /24 or /48 block that was looked up.
    pub block: Option<String>,
}

/// The site's public address, for visitors on the local network: configured, or asked from
/// RIPEstat (cached an hour).
async fn public_address(http: &Upstream, cache: &Cache, config: &Config) -> Option<IpAddr> {
    if let Ok(ip) = config.network.public_address.trim().parse() {
        return Some(ip);
    }
    let http = http.clone();
    cache
        .get_or_try(
            "whats-my-ip",
            Duration::from_secs(3600),
            move || async move {
                let data = read(&http, "whats-my-ip/data.json", 8000, 64 * 1024).await?;
                string(&data["ip"])
                    .parse::<IpAddr>()
                    .map_err(|_| Error::invalid("No address"))
            },
        )
        .await
        .ok()
}

/// ASN, organization and country for a visitor. Only the address block is sent to RIPE.
pub async fn lookup(http: &Upstream, cache: &Cache, config: &Config, ip: IpAddr) -> NetworkInfo {
    let address = if is_public(ip) {
        Some(ip)
    } else {
        public_address(http, cache, config).await
    };
    let Some(block) = address.and_then(|a| address_block(&a.to_string())) else {
        return NetworkInfo::default();
    };
    let fetch = {
        let (http, block) = (http.clone(), block.clone());
        move || async move { describe(&http, &block).await }
    };
    cache
        .get_or_try(
            &format!("visitor-v1/{block}"),
            Duration::from_secs(3600),
            fetch,
        )
        .await
        .unwrap_or(NetworkInfo {
            block: Some(block),
            ..NetworkInfo::default()
        })
}

async fn describe(http: &Upstream, block: &str) -> Result<NetworkInfo> {
    let (network, country) = tokio::join!(
        read(
            http,
            format!("network-info/data.json?resource={block}"),
            8000,
            256 * 1024
        ),
        read(
            http,
            format!("rir-stats-country/data.json?resource={block}"),
            8000,
            256 * 1024
        ),
    );
    let network = network?;
    let asn = network["asns"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|a| string(a).parse::<u32>().ok())
        .filter(|a| *a > 0);
    let organization = match asn {
        Some(asn) => read(
            http,
            format!("as-overview/data.json?resource=AS{asn}"),
            8000,
            256 * 1024,
        )
        .await
        .ok()
        .filter(|o| truthy(&o["holder"]))
        .map(|o| string(&o["holder"])),
        None => None,
    };
    let country = country
        .ok()
        .and_then(|c| {
            c["located_resources"][0]["location"]
                .as_str()
                .map(str::to_string)
        })
        .filter(|c| !c.is_empty());
    Ok(NetworkInfo {
        asn,
        organization,
        country,
        block: Some(block.to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses_are_not_public() {
        for ip in [
            "10.1.2.3",
            "192.168.1.5",
            "172.20.0.1",
            "127.0.0.1",
            "100.64.1.1",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:192.168.1.1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }
}
