//! The Network channel's report: watched networks with their direct Radar reports, and two
//! curated views (Upstream watch, North America). The seven-day feeds are complete source
//! evidence; the views show only what plausibly matters here (docs/network-relevance.md).

use super::radar::{Event, Feed, Kind};
use super::ripe::Network;
use crate::time::{DAY, HOUR, parse_date};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};

const NORTH_AMERICA: &str = "US CA MX GL BM PM BZ CR SV GT HN NI PA AI AG AW BS BB BQ VG KY CU CW DM DO GD GP HT JM MQ MS PR BL KN LC MF VC SX TT TC VI";

pub fn in_north_america(event: &Event) -> bool {
    event.countries.iter().any(|c| {
        let code = crate::json::string(c).to_uppercase();
        NORTH_AMERICA.split(' ').any(|na| na == code)
    })
}

/// How an upstream report relates to a watched network.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Via {
    pub parent: u32,
    pub asn: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub planned: Option<bool>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Curated {
    #[serde(flatten)]
    pub event: Event,
    pub relevance: &'static str,
    pub local_impact_confirmed: bool,
    pub observation_fresh: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<Vec<Via>>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub collected: usize,
    pub historical: usize,
    pub unrelated: usize,
    pub transit_only: usize,
    pub older_or_unknown: usize,
    pub role_unknown: usize,
    pub omitted_by_limit: usize,
    pub direct: usize,
    pub relevant: usize,
    pub shown: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Scope {
    Upstream,
    NorthAmerica,
}

fn time(event: &Event) -> Option<i64> {
    event
        .last_seen
        .as_deref()
        .or(event.start.as_deref())
        .and_then(parse_date)
}

fn planned(network: &Network) -> &[u32] {
    network
        .launch
        .as_ref()
        .map_or(&[][..], |l| l.planned.as_slice())
}

/// Picks the reports worth showing: every current direct report, then provider or regional
/// context up to `limit`, with everything left out counted by reason.
pub fn curate(
    events: &[Event],
    networks: &[Network],
    at: i64,
    scope: Scope,
    direct_ids: &HashSet<String>,
    limit: usize,
) -> (Vec<Curated>, Selection) {
    let watched: HashSet<u32> = networks.iter().map(|n| n.asn).collect();
    let observed: HashSet<u32> = networks
        .iter()
        .filter(|n| !n.neighbours_stale)
        .flat_map(|n| n.upstream.iter().copied())
        .collect();
    let providers: HashSet<u32> = observed
        .iter()
        .copied()
        .chain(networks.iter().flat_map(|n| planned(n).iter().copied()))
        .collect();
    let mut summary = Selection {
        collected: events.len(),
        ..Selection::default()
    };
    let mut direct = Vec::new();
    let mut context = Vec::new();
    for event in events {
        let is_direct =
            direct_ids.contains(&event.id) || event.asns.iter().any(|a| watched.contains(a));
        let routing = event.kind == "Route leak" || event.kind == "Potential route hijack";
        let provider_role = if routing {
            event.actor_asn.is_some_and(|a| providers.contains(&a))
                || (event.kind == "Potential route hijack"
                    && event.victim_asns.iter().any(|a| providers.contains(a)))
        } else {
            event.asns.iter().any(|a| providers.contains(a))
        };
        let regional = scope == Scope::NorthAmerica && !routing && in_north_america(event);
        let active = event.state == "Ongoing" || event.state == "No end reported";
        let ended_at = event
            .end_at
            .clone()
            .flatten()
            .as_deref()
            .and_then(parse_date);
        let recovery =
            is_direct && event.state == "Ended" && ended_at.is_some_and(|end| at - end <= 6 * HOUR);
        if !active && !recovery {
            summary.historical += 1;
            continue;
        }
        let names_provider = event.asns.iter().any(|a| providers.contains(a));
        if !is_direct && routing && event.actor_asn.is_none() && names_provider {
            summary.role_unknown += 1;
            continue;
        }
        if !is_direct && !provider_role && !regional {
            if names_provider {
                summary.transit_only += 1;
            } else {
                summary.unrelated += 1;
            }
            continue;
        }
        // Every reported direct ongoing incident is kept even when its freshness is unknown.
        // Context needs an observation within 24 hours: display policy, not proof of impact.
        let seen = time(event);
        if !is_direct && seen.is_none_or(|t| at - t > DAY) {
            summary.older_or_unknown += 1;
            continue;
        }
        let confidence = event.confidence.flatten();
        if !is_direct
            && event.kind == "Potential route hijack"
            && !confidence.is_some_and(|c| c >= 8.0)
        {
            summary.older_or_unknown += 1;
            continue;
        }
        let relevance = if is_direct {
            if recovery {
                "Recent direct recovery"
            } else {
                "Direct monitored-ASN report"
            }
        } else if provider_role {
            let named: Vec<u32> = if routing {
                event
                    .actor_asn
                    .into_iter()
                    .chain(event.victim_asns.iter().copied())
                    .collect()
            } else {
                event.asns.clone()
            };
            if named.iter().any(|a| observed.contains(a)) {
                "Observed upstream named as incident actor/victim"
            } else {
                "Planned upstream named as incident actor/victim"
            }
        } else {
            "Regional outage context"
        };
        let item = Curated {
            event: event.clone(),
            relevance,
            local_impact_confirmed: false,
            observation_fresh: seen.is_some_and(|t| at - t <= DAY),
            via: None,
        };
        if is_direct {
            direct.push(item);
            summary.direct += 1;
        } else {
            context.push(item);
        }
    }
    let key = |c: &Curated| {
        (
            c.event.confidence.flatten().unwrap_or(0.0),
            c.event.prefix_count.flatten().unwrap_or(0.0),
            time(&c.event).unwrap_or(0),
        )
    };
    let order = |a: &Curated, b: &Curated| {
        let (ka, kb) = (key(a), key(b));
        kb.0.total_cmp(&ka.0)
            .then(kb.1.total_cmp(&ka.1))
            .then(kb.2.cmp(&ka.2))
    };
    direct.sort_by(|a, b| {
        (a.event.state == "Ended")
            .cmp(&(b.event.state == "Ended"))
            .then(order(a, b))
    });
    context.sort_by(order);
    summary.relevant = direct.len() + context.len();
    // The cap applies only to less certain context; a current direct incident is never hidden.
    let room = limit.saturating_sub(direct.len());
    summary.omitted_by_limit = context.len().saturating_sub(room);
    context.truncate(room);
    direct.extend(context);
    summary.shown = direct.len();
    (direct, summary)
}

/// Reports naming an observed or planned upstream, with the link that makes them relevant.
pub fn upstream_matches(events: &[Event], networks: &[Network]) -> Vec<(String, Vec<Via>)> {
    let mut links: Vec<Via> = networks
        .iter()
        .filter(|n| !n.neighbours_stale)
        .flat_map(|n| {
            n.upstream.iter().map(|asn| Via {
                parent: n.asn,
                asn: *asn,
                planned: None,
            })
        })
        .collect();
    for n in networks {
        for asn in planned(n).iter().filter(|a| !n.upstream.contains(a)) {
            links.push(Via {
                parent: n.asn,
                asn: *asn,
                planned: Some(true),
            });
        }
    }
    events
        .iter()
        .map(|e| {
            let via = links
                .iter()
                .filter(|l| e.asns.contains(&l.asn))
                .cloned()
                .collect::<Vec<_>>();
            (e.id.clone(), via)
        })
        .filter(|(_, via)| !via.is_empty())
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchedNetwork {
    #[serde(flatten)]
    pub network: Network,
    pub events: Vec<Event>,
    pub events_available: bool,
    pub limited: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub topology_incomplete: Option<bool>,
    pub limited: bool,
    pub events: Vec<Curated>,
    pub selection: Selection,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub checked_at: String,
    pub radar_configured: bool,
    pub at: i64,
    pub window: &'static str,
    pub source: &'static str,
    pub retired: Vec<u32>,
    pub names: BTreeMap<String, String>,
    pub networks: Vec<WatchedNetwork>,
    pub feeds: Vec<Feed>,
    pub loading_more: bool,
    pub load_failed: bool,
    pub north_america: Section,
    pub upstream: Section,
}

fn dedupe(events: impl IntoIterator<Item = Event>) -> Vec<Event> {
    // The last copy of an id wins, at the position of the first (like a Map keyed by id).
    let mut out: Vec<Event> = Vec::new();
    for e in events {
        match out.iter_mut().find(|x| x.id == e.id) {
            Some(slot) => *slot = e,
            None => out.push(e),
        }
    }
    let start = |e: &Event| e.start.as_deref().and_then(parse_date).unwrap_or(0);
    out.sort_by_key(|e| std::cmp::Reverse(start(e)));
    out
}

fn covered(feeds: &[&Feed]) -> bool {
    Kind::ALL
        .iter()
        .all(|k| feeds.iter().any(|f| f.kind == *k && f.available))
}

/// A configured network that RIPE observers do not see announcing yet.
pub fn launch_pending(network: &Network) -> bool {
    network
        .launch
        .as_ref()
        .is_some_and(|l| l.phase == "pending")
}

pub struct Meta {
    pub checked_at: String,
    pub radar_configured: bool,
    pub at: i64,
    pub retired: Vec<u32>,
}

pub fn build(networks: Vec<Network>, feeds: Vec<Feed>, meta: Meta) -> Report {
    let global: Vec<&Feed> = feeds.iter().filter(|f| f.asn == 0).collect();
    let available = covered(&global);
    let limited = global.iter().any(|f| f.next_page.is_some());
    let loading_more = feeds
        .iter()
        .any(|f| f.next_page.is_some() && f.load_failed != Some(true));
    let watched = networks
        .iter()
        .map(|network| {
            let direct: Vec<&Feed> = feeds.iter().filter(|f| f.asn == network.asn).collect();
            WatchedNetwork {
                network: network.clone(),
                events: dedupe(direct.iter().flat_map(|f| f.events.clone())),
                events_available: covered(&direct),
                limited: direct.iter().any(|f| f.next_page.is_some()),
            }
        })
        .collect();
    let mut names = BTreeMap::new();
    for event in feeds.iter().flat_map(|f| &f.events) {
        names.extend(event.names.clone());
    }
    for network in &networks {
        if network.name != format!("AS{}", network.asn) {
            names.insert(network.asn.to_string(), network.name.clone());
        }
    }
    let direct_ids: HashSet<String> = feeds
        .iter()
        .filter(|f| f.asn != 0)
        .flat_map(|f| f.events.iter().map(|e| e.id.clone()))
        .collect();
    let collected = dedupe(feeds.iter().flat_map(|f| f.events.clone()));
    let (regional, regional_selection) = curate(
        &collected,
        &networks,
        meta.at,
        Scope::NorthAmerica,
        &direct_ids,
        6,
    );
    let candidates = upstream_matches(&collected, &networks);
    let (mut local, local_selection) = curate(
        &collected,
        &networks,
        meta.at,
        Scope::Upstream,
        &direct_ids,
        4,
    );
    for event in &mut local {
        event.via = Some(
            candidates
                .iter()
                .find(|(id, _)| *id == event.event.id)
                .map(|(_, via)| via.clone())
                .unwrap_or_default(),
        );
    }
    let topology_incomplete = networks.iter().any(|n| {
        !launch_pending(n)
            && (!n.neighbours_available || n.neighbours_stale || n.upstream.is_empty())
    });
    Report {
        checked_at: meta.checked_at,
        radar_configured: meta.radar_configured,
        at: meta.at,
        window: "7 days",
        source: "Cloudflare Radar + RIPE RIS",
        retired: meta.retired,
        names,
        networks: watched,
        loading_more,
        load_failed: feeds.iter().any(|f| f.load_failed == Some(true)),
        feeds,
        north_america: Section {
            available: available && regional_selection.role_unknown == 0,
            topology_incomplete: None,
            limited,
            events: regional,
            selection: regional_selection,
        },
        upstream: Section {
            available: available && !topology_incomplete && local_selection.role_unknown == 0,
            topology_incomplete: Some(topology_incomplete),
            limited,
            events: local,
            selection: local_selection,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::network::ripe::empty;
    use serde_json::json;

    const AT: i64 = 1_795_968_000_000;

    fn event(id: &str, kind: &str, state: &str, asns: &[u32], actor: Option<u32>) -> Event {
        Event {
            actor_asn: actor,
            victim_asns: Vec::new(),
            last_seen: Some(crate::time::iso(AT - HOUR)),
            end_at: None,
            confidence: Some(Some(9.0)),
            prefix_count: Some(Some(1.0)),
            names: BTreeMap::new(),
            id: id.into(),
            kind: kind.into(),
            description: String::new(),
            asns: asns.to_vec(),
            countries: vec![json!("IN")],
            start: Some(crate::time::iso(AT - 2 * HOUR)),
            state: state.into(),
            url: "",
        }
    }

    fn network(asn: u32, upstream: &[u32]) -> Network {
        Network {
            upstream: upstream.to_vec(),
            neighbours_available: true,
            ..empty(asn)
        }
    }

    #[test]
    fn transit_segments_do_not_qualify_but_provider_roles_do() {
        let networks = [network(25710, &[174])];
        let transit = event(
            "leaks-1",
            "Route leak",
            "Ongoing",
            &[53486, 174],
            Some(53486),
        );
        let actor = event("leaks-2", "Route leak", "Ongoing", &[174, 3356], Some(174));
        let (shown, summary) = curate(
            &[transit, actor],
            &networks,
            AT,
            Scope::Upstream,
            &HashSet::new(),
            4,
        );
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].event.id, "leaks-2");
        assert_eq!(
            shown[0].relevance,
            "Observed upstream named as incident actor/victim"
        );
        assert!(!shown[0].local_impact_confirmed);
        assert_eq!(summary.transit_only, 1);
    }

    #[test]
    fn direct_reports_survive_the_cap_and_history_is_counted() {
        let networks = [network(25710, &[174])];
        let mut events: Vec<Event> = (0..6)
            .map(|i| {
                event(
                    &format!("outage-{i}"),
                    "Internet outage",
                    "No end reported",
                    &[25710],
                    None,
                )
            })
            .collect();
        events.push(event("leaks-9", "Route leak", "Ended", &[174], Some(174)));
        let (shown, summary) = curate(&events, &networks, AT, Scope::Upstream, &HashSet::new(), 4);
        assert_eq!(shown.len(), 6);
        assert_eq!(summary.direct, 6);
        assert_eq!(summary.historical, 1);
    }

    #[test]
    fn north_america_adds_regional_outages_only() {
        let mut regional = event(
            "outage-1",
            "Internet outage",
            "No end reported",
            &[64500],
            None,
        );
        regional.countries = vec![json!("pr")];
        let abroad = event(
            "outage-2",
            "Internet outage",
            "No end reported",
            &[64501],
            None,
        );
        let (shown, _) = curate(
            &[regional, abroad],
            &[network(25710, &[])],
            AT,
            Scope::NorthAmerica,
            &HashSet::new(),
            6,
        );
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].relevance, "Regional outage context");
    }

    #[test]
    fn missing_feeds_never_imply_complete_coverage() {
        let report = build(
            vec![network(25710, &[174])],
            Vec::new(),
            Meta {
                checked_at: crate::time::iso(AT),
                radar_configured: false,
                at: AT,
                retired: Vec::new(),
            },
        );
        assert!(!report.north_america.available);
        assert!(!report.upstream.available);
        assert_eq!(report.upstream.topology_incomplete, Some(false));
    }
}
