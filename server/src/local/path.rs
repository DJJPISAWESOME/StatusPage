//! What a trace means over time: the route's shape and when it changes.
//!
//! - A route is compared by the ordered networks (ASNs) its hops belong to, plus the first
//!   network outside our own (the ISP we leave by). Router addresses are too noisy for that:
//!   ECMP spreads packets over parallel routers.
//! - Each target learns a baseline: the most common route over the last 7 days, once it has
//!   been seen `min_samples` times. Before that nothing is flagged.
//! - Against the baseline a trace can show a different route (other networks), a hop count
//!   beyond a tolerance, a geographic detour (hops located by city hints in their reverse-DNS
//!   names, else by geolocation) or a round-trip time rise no route change explains (fibre
//!   costs about 1 ms of round trip per 100 km). Only a finding that persists for two traces
//!   in a row becomes an event, and two normal traces end it ("back to the usual route").

use super::trace::Hop;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A few well-known networks by the name people use; others use their RIPE holder name.
const KNOWN: &[(u32, &str)] = &[
    (174, "Cogent"),
    (701, "Verizon"),
    (1299, "Arelion"),
    (2914, "NTT"),
    (3257, "GTT"),
    (3356, "Lumen"),
    (6453, "Tata"),
    (6461, "Zayo"),
    (6939, "Hurricane Electric"),
    (7018, "AT&T"),
    (7922, "Comcast"),
    (8075, "Microsoft"),
    (13335, "Cloudflare"),
    (15169, "Google"),
    (16509, "Amazon"),
    (20940, "Akamai"),
    (22773, "Cox"),
    (54113, "Fastly"),
];

/// A network's short name: "NTT", or the RIPE holder shortened ("OPENCAPE - OpenCape
/// Corporation" → "OpenCape"), or "AS64500".
pub fn network_name(asn: u32, holder: Option<&str>) -> String {
    if let Some((_, name)) = KNOWN.iter().find(|(a, _)| *a == asn) {
        return name.to_string();
    }
    let Some(holder) = holder.map(str::trim).filter(|h| !h.is_empty()) else {
        return format!("AS{asn}");
    };
    let mut name = holder
        .split_once(" - ")
        .map_or(holder, |(_, rest)| rest)
        .trim()
        .to_string();
    for suffix in [
        ", LLC",
        ", Inc.",
        " LLC",
        " Inc.",
        " Inc",
        " Corporation",
        " Corp.",
        " Communications",
        " Ltd",
        ", Ltd.",
        " Co.",
    ] {
        if let Some(stripped) = name.strip_suffix(suffix) {
            name = stripped.trim_end_matches(',').to_string();
        }
    }
    if name.is_empty() {
        format!("AS{asn}")
    } else {
        name
    }
}

// --- Cities from router names --------------------------------------------------------------

/// Airport (IATA) codes, CLLI place codes and plain names that routers carry in their names,
/// for the cities a New England district's traffic plausibly passes through.
const CITIES: &[(&str, &str)] = &[
    ("bos", "Boston"),
    ("bstnma", "Boston"),
    ("boston", "Boston"),
    ("pvd", "Providence"),
    ("prvdri", "Providence"),
    ("providence", "Providence"),
    ("hfd", "Hartford"),
    ("hrfrct", "Hartford"),
    ("alb", "Albany"),
    ("albyny", "Albany"),
    ("nyc", "New York"),
    ("nyk", "New York"),
    ("jfk", "New York"),
    ("lga", "New York"),
    ("nycmny", "New York"),
    ("newyork", "New York"),
    ("ewr", "Newark"),
    ("nwk", "Newark"),
    ("nwrknj", "Newark"),
    ("phl", "Philadelphia"),
    ("phlapa", "Philadelphia"),
    ("iad", "Ashburn"),
    ("ash", "Ashburn"),
    ("asbnva", "Ashburn"),
    ("ashburn", "Ashburn"),
    ("dca", "Washington"),
    ("wdc", "Washington"),
    ("wash", "Washington"),
    ("wshndc", "Washington"),
    ("chi", "Chicago"),
    ("ord", "Chicago"),
    ("mdw", "Chicago"),
    ("chcgil", "Chicago"),
    ("chicago", "Chicago"),
    ("cle", "Cleveland"),
    ("pit", "Pittsburgh"),
    ("atl", "Atlanta"),
    ("atlnga", "Atlanta"),
    ("mia", "Miami"),
    ("dfw", "Dallas"),
    ("dal", "Dallas"),
    ("dllstx", "Dallas"),
    ("iah", "Houston"),
    ("hou", "Houston"),
    ("den", "Denver"),
    ("dnvrco", "Denver"),
    ("msp", "Minneapolis"),
    ("stl", "St. Louis"),
    ("mci", "Kansas City"),
    ("phx", "Phoenix"),
    ("slc", "Salt Lake City"),
    ("lax", "Los Angeles"),
    ("lsanca", "Los Angeles"),
    ("sjc", "San Jose"),
    ("snjsca", "San Jose"),
    ("sfo", "San Francisco"),
    ("sea", "Seattle"),
    ("sttlwa", "Seattle"),
    ("yyz", "Toronto"),
    ("tor", "Toronto"),
    ("ymq", "Montreal"),
    ("mtl", "Montreal"),
];

/// The city a router's name points to, if any. Each label is split into tokens at
/// punctuation, and a token matches a code exactly or the code followed by digits
/// ("jfk02", "nwrknj03"), so "atlas" is not Atlanta. The last two labels (the domain) are
/// ignored.
pub fn city_of(name: &str) -> Option<&'static str> {
    let name = name.trim_end_matches('.').to_ascii_lowercase();
    let labels: Vec<&str> = name.split('.').collect();
    let keep = labels.len().saturating_sub(2);
    for label in &labels[..keep] {
        for token in label.split(['-', '_']) {
            let letters = token.trim_end_matches(|c: char| c.is_ascii_digit());
            let leading = token.trim_start_matches(|c: char| c.is_ascii_digit());
            for candidate in [
                letters,
                leading.trim_end_matches(|c: char| c.is_ascii_digit()),
            ] {
                if let Some((_, city)) = CITIES.iter().find(|(code, _)| *code == candidate) {
                    return Some(city);
                }
            }
        }
    }
    None
}

// --- One trace, reduced ------------------------------------------------------------------

/// A trace as stored: the hops and what they amount to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub at_ms: i64,
    pub hop_count: usize,
    pub asns: Vec<u32>,
    /// The first network outside our own.
    pub upstream: Option<u32>,
    pub cities: Vec<String>,
    /// Round trip to the last hop that answered (the destination when reached).
    pub rtt_ms: Option<f64>,
    pub reached: bool,
    /// ASN → short network name, for the words.
    pub names: HashMap<u32, String>,
}

/// Collapses runs: [a, a, b, a] → [a, b, a].
fn runs<T: PartialEq + Clone>(items: impl IntoIterator<Item = T>) -> Vec<T> {
    let mut out: Vec<T> = Vec::new();
    for item in items {
        if out.last() != Some(&item) {
            out.push(item);
        }
    }
    out
}

impl Sample {
    /// Reduces hops (already enriched with ASN, holder and city). `own` are our networks.
    pub fn from_hops(hops: &[Hop], own: &[u32], at_ms: i64) -> Sample {
        let asns = runs(hops.iter().filter_map(|h| h.asn));
        let upstream = asns.iter().copied().find(|a| !own.contains(a));
        let cities = runs(hops.iter().filter_map(|h| h.city.clone()));
        let last = hops.iter().rev().find(|h| h.rtt_ms.is_some());
        let names = hops
            .iter()
            .filter_map(|h| h.asn.map(|a| (a, network_name(a, h.holder.as_deref()))))
            .collect();
        Sample {
            at_ms,
            hop_count: hops.len(),
            asns,
            upstream,
            cities,
            rtt_ms: last.and_then(|h| h.rtt_ms),
            reached: hops.iter().any(|h| h.reached),
            names,
        }
    }

    fn name(&self, asn: u32) -> String {
        self.names
            .get(&asn)
            .cloned()
            .unwrap_or_else(|| network_name(asn, None))
    }
}

/// The usual route for a target.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    pub asns: Vec<u32>,
    pub upstream: Option<u32>,
    pub cities: Vec<String>,
    pub hop_count: usize,
    pub rtt_ms: Option<f64>,
    pub samples: usize,
    pub names: HashMap<u32, String>,
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    Some(values[values.len() / 2])
}

/// Learns the baseline from past samples (already limited to the last 7 days): the most
/// common network sequence, if seen at least `min_samples` times; its typical hop count,
/// round trip and city sequence.
pub fn learn(samples: &[Sample], min_samples: usize) -> Option<Baseline> {
    let mut counts: HashMap<&[u32], usize> = HashMap::new();
    for s in samples.iter().filter(|s| !s.asns.is_empty()) {
        *counts.entry(s.asns.as_slice()).or_default() += 1;
    }
    // The most common route; on a tie, the most recent one.
    let (asns, count) = counts.into_iter().max_by(|a, b| {
        a.1.cmp(&b.1).then_with(|| {
            let last = |k: &[u32]| samples.iter().rposition(|s| s.asns == k);
            last(a.0).cmp(&last(b.0))
        })
    })?;
    if count < min_samples.max(1) {
        return None;
    }
    let usual: Vec<&Sample> = samples.iter().filter(|s| s.asns == asns).collect();
    let mut cities: HashMap<&Vec<String>, usize> = HashMap::new();
    for s in &usual {
        *cities.entry(&s.cities).or_default() += 1;
    }
    let cities = cities
        .into_iter()
        .max_by_key(|(_, n)| *n)
        .map(|(c, _)| c.clone())
        .unwrap_or_default();
    Some(Baseline {
        asns: asns.to_vec(),
        upstream: usual[0].upstream,
        cities,
        hop_count: median(usual.iter().map(|s| s.hop_count as f64).collect()).unwrap_or(0.0)
            as usize,
        rtt_ms: median(usual.iter().filter_map(|s| s.rtt_ms).collect()),
        samples: count,
        names: usual.iter().flat_map(|s| s.names.clone()).collect(),
    })
}

/// Thresholds for flagging a trace against its baseline.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rules {
    pub hop_tolerance: usize,
    /// A round-trip rise of at least this many ms…
    pub detour_ms: f64,
    /// …or by this fraction of the usual round trip (with at least 5 ms).
    pub detour_ratio: f64,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            hop_tolerance: 2,
            detour_ms: 15.0,
            detour_ratio: 0.5,
        }
    }
}

/// How a trace differs from the usual route; None when it doesn't.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// "route", "upstream", "hops", "detour" or "latency" (the strongest one found).
    pub kind: String,
    /// What follows the subject: "is taking the long way: through Chicago via OpenCape and
    /// NTT (+22 ms)".
    pub what: String,
    pub extra_ms: Option<f64>,
}

fn list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// "about 2,200 km": fibre adds roughly 1 ms of round trip per 100 km.
fn distance(extra_ms: f64) -> String {
    let km = (extra_ms * 100.0 / 100.0).round() as i64 * 100;
    let text = km.to_string();
    let with_commas = if text.len() > 3 {
        format!("{},{}", &text[..text.len() - 3], &text[text.len() - 3..])
    } else {
        text
    };
    format!("about {with_commas} km")
}

/// Compares one trace with the baseline.
pub fn compare(baseline: &Baseline, sample: &Sample, rules: Rules) -> Option<Finding> {
    if sample.asns.is_empty() && sample.hop_count == 0 {
        return None;
    }
    let extra = match (sample.rtt_ms, baseline.rtt_ms) {
        (Some(now), Some(usual)) => Some(now - usual),
        _ => None,
    };
    let slower = extra.is_some_and(|e| {
        let usual = baseline.rtt_ms.unwrap_or(0.0);
        e >= 5.0 && (e >= rules.detour_ms || (usual > 0.0 && e / usual >= rules.detour_ratio))
    });
    let plus = |e: Option<f64>| {
        e.filter(|e| *e >= 1.0)
            .map(|e| format!(" (+{} ms)", e.round()))
    };
    let new_cities: Vec<String> = sample
        .cities
        .iter()
        .filter(|c| !baseline.cities.contains(c))
        .cloned()
        .collect();
    let new_networks: Vec<String> = sample
        .asns
        .iter()
        .filter(|a| !baseline.asns.contains(a))
        .map(|a| sample.name(*a))
        .collect();
    let via = if new_networks.is_empty() {
        String::new()
    } else {
        format!(" via {}", list(&new_networks))
    };
    if !new_cities.is_empty() {
        return Some(Finding {
            kind: "detour".into(),
            what: format!(
                "is taking the long way: through {}{via}{}",
                list(&new_cities),
                plus(extra).unwrap_or_default()
            ),
            extra_ms: extra,
        });
    }
    if sample.upstream.is_some()
        && baseline.upstream.is_some()
        && sample.upstream != baseline.upstream
    {
        let (now, was) = (
            sample.name(sample.upstream.unwrap_or_default()),
            baseline
                .names
                .get(&baseline.upstream.unwrap_or_default())
                .cloned()
                .unwrap_or_else(|| network_name(baseline.upstream.unwrap_or_default(), None)),
        );
        return Some(Finding {
            kind: "upstream".into(),
            what: format!(
                "now leaves our network through {now} instead of {was}{}",
                plus(extra.filter(|_| slower)).unwrap_or_default()
            ),
            extra_ms: extra,
        });
    }
    let hops_off = sample.hop_count.abs_diff(baseline.hop_count) > rules.hop_tolerance;
    if sample.asns != baseline.asns && !sample.asns.is_empty() {
        let names = |asns: &[u32]| {
            asns.iter()
                .map(|a| sample.name(*a))
                .collect::<Vec<_>>()
                .join(" → ")
        };
        return Some(Finding {
            kind: "route".into(),
            what: format!(
                "changed route: now {} instead of {}{}",
                names(&sample.asns),
                names(&baseline.asns),
                plus(extra.filter(|_| slower)).unwrap_or_default()
            ),
            extra_ms: extra,
        });
    }
    if hops_off {
        return Some(Finding {
            kind: "hops".into(),
            what: format!(
                "now takes {} hops instead of the usual {}{via}{}",
                sample.hop_count,
                baseline.hop_count,
                plus(extra.filter(|_| slower)).unwrap_or_default()
            ),
            extra_ms: extra,
        });
    }
    if slower {
        let e = extra.unwrap_or_default();
        return Some(Finding {
            kind: "latency".into(),
            what: format!(
                "is taking a longer way: {} ms slower than usual, {} out of the way",
                e.round(),
                distance(e)
            ),
            extra_ms: extra,
        });
    }
    None
}

/// "back to the usual route through New York."
pub fn recovered(baseline: &Baseline) -> String {
    match baseline
        .cities
        .iter()
        .rev()
        .find(|c| c.as_str() != "Boston" && c.as_str() != "Providence")
    {
        Some(city) => format!("is back to the usual route through {city}"),
        None => "is back to its usual route".into(),
    }
}

/// Where a target stands: an ongoing finding is raised only after two traces in a row.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    /// The finding being confirmed (seen once) or raised.
    pub pending: Option<(String, i64, u32)>,
    /// The raised event: (kind, what, since ms).
    pub active: Option<(String, String, i64)>,
    pub normal_streak: u32,
}

/// An event for the history (and the Board's notice).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub at_ms: i64,
    /// When the condition began (the first trace that showed it).
    pub since_ms: i64,
    pub kind: String,
    /// What follows the subject ("is taking the long way: …", "is back to …").
    pub what: String,
    pub recovered: bool,
}

impl Watch {
    /// Feeds one comparison; returns the event it raises or ends, if any.
    pub fn step(
        &mut self,
        finding: Option<&Finding>,
        baseline: &Baseline,
        at_ms: i64,
        persist: u32,
    ) -> Option<Event> {
        match finding {
            Some(f) => {
                self.normal_streak = 0;
                let count = match &self.pending {
                    Some((kind, _, n)) if *kind == f.kind => n + 1,
                    _ => 1,
                };
                let since = match &self.pending {
                    Some((kind, since, _)) if *kind == f.kind => *since,
                    _ => at_ms,
                };
                self.pending = Some((f.kind.clone(), since, count));
                if count >= persist && self.active.as_ref().is_none_or(|a| a.0 != f.kind) {
                    self.active = Some((f.kind.clone(), f.what.clone(), since));
                    return Some(Event {
                        at_ms,
                        since_ms: since,
                        kind: f.kind.clone(),
                        what: f.what.clone(),
                        recovered: false,
                    });
                }
                if let Some(active) = &mut self.active
                    && active.0 == f.kind
                {
                    active.1 = f.what.clone();
                }
                None
            }
            None => {
                self.pending = None;
                self.normal_streak += 1;
                if self.active.is_some() && self.normal_streak >= persist {
                    let (kind, _, _) = self.active.take().unwrap_or_default();
                    return Some(Event {
                        at_ms,
                        since_ms: at_ms,
                        kind,
                        what: recovered(baseline),
                        recovered: true,
                    });
                }
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hop(ttl: u8, ip: &str, asn: Option<u32>, holder: &str, city: Option<&str>, rtt: f64) -> Hop {
        Hop {
            ttl,
            address: ip.parse().ok(),
            rtt_ms: Some(rtt),
            asn,
            holder: (!holder.is_empty()).then(|| holder.to_string()),
            city: city.map(str::to_string),
            ..Hop::default()
        }
    }

    /// The usual route to an upstream resolver: our network, OpenCape, New York, the resolver.
    fn usual(at: i64, rtt: f64) -> Sample {
        let hops = vec![
            hop(1, "10.0.0.1", None, "", None, 0.5),
            hop(
                2,
                "192.0.2.1",
                Some(64500),
                "EXAMPLE-DISTRICT",
                Some("Providence"),
                2.0,
            ),
            hop(
                3,
                "198.51.100.1",
                Some(64501),
                "OPENCAPE - OpenCape Corporation",
                Some("Boston"),
                5.0,
            ),
            hop(
                4,
                "198.51.100.9",
                Some(64501),
                "OPENCAPE - OpenCape Corporation",
                None,
                6.0,
            ),
            hop(
                5,
                "203.0.113.5",
                Some(64510),
                "EXAMPLE-TRANSIT",
                Some("New York"),
                9.0,
            ),
            hop(
                6,
                "203.0.113.53",
                Some(64511),
                "EXAMPLE-RESOLVER",
                None,
                rtt,
            ),
        ];
        Sample::from_hops(&hops, &[64500], at)
    }

    /// The detour: through NTT and Chicago before New York.
    fn detour(at: i64) -> Sample {
        let hops = vec![
            hop(1, "10.0.0.1", None, "", None, 0.5),
            hop(
                2,
                "192.0.2.1",
                Some(64500),
                "EXAMPLE-DISTRICT",
                Some("Providence"),
                2.0,
            ),
            hop(
                3,
                "198.51.100.1",
                Some(64501),
                "OPENCAPE - OpenCape Corporation",
                Some("Boston"),
                5.0,
            ),
            hop(
                4,
                "198.51.100.77",
                Some(2914),
                "NTT-LTD-2914",
                Some("Chicago"),
                21.0,
            ),
            hop(
                5,
                "198.51.100.78",
                Some(2914),
                "NTT-LTD-2914",
                Some("Chicago"),
                22.0,
            ),
            hop(
                6,
                "203.0.113.5",
                Some(64510),
                "EXAMPLE-TRANSIT",
                Some("New York"),
                30.0,
            ),
            hop(
                7,
                "203.0.113.6",
                Some(64510),
                "EXAMPLE-TRANSIT",
                Some("New York"),
                31.0,
            ),
            hop(
                8,
                "203.0.113.53",
                Some(64511),
                "EXAMPLE-RESOLVER",
                None,
                32.0,
            ),
        ];
        Sample::from_hops(&hops, &[64500], at)
    }

    #[test]
    fn router_names_point_to_cities_tolerantly() {
        assert_eq!(
            city_of("be2.ccr41.jfk02.atlas.cogentco.com"),
            Some("New York")
        );
        assert_eq!(
            city_of("ae-1.r20.nwrknj03.us.bb.gin.ntt.net"),
            Some("Newark")
        );
        assert_eq!(city_of("xe-0-0-1.chi-core1.example.net"), Some("Chicago"));
        assert_eq!(city_of("100ge.ord1.example.net"), Some("Chicago"));
        assert_eq!(city_of("atlas.example.net"), None, "atlas is not Atlanta");
        assert_eq!(
            city_of("core1.bos.net"),
            None,
            "the domain itself is not a hint"
        );
        assert_eq!(city_of("router1.example.org"), None);
    }

    #[test]
    fn network_names_are_short() {
        assert_eq!(network_name(2914, Some("NTT-LTD-2914")), "NTT");
        assert_eq!(
            network_name(64501, Some("OPENCAPE - OpenCape Corporation")),
            "OpenCape"
        );
        assert_eq!(network_name(64502, None), "AS64502");
    }

    #[test]
    fn a_baseline_needs_a_few_stable_samples() {
        let samples: Vec<Sample> = (0..2).map(|i| usual(i, 10.0)).collect();
        assert_eq!(learn(&samples, 3), None);
        let mut samples: Vec<Sample> = (0..4).map(|i| usual(i, 10.0 + i as f64)).collect();
        samples.push(detour(5));
        let b = learn(&samples, 3).unwrap();
        assert_eq!(b.asns, vec![64500, 64501, 64510, 64511]);
        assert_eq!(b.upstream, Some(64501));
        assert_eq!(b.cities, ["Providence", "Boston", "New York"]);
        assert_eq!(b.hop_count, 6);
        assert_eq!(b.rtt_ms, Some(12.0));
        assert_eq!(b.samples, 4);
    }

    #[test]
    fn a_detour_through_another_city_is_named_with_its_networks_and_cost() {
        let b = learn(&(0..4).map(|i| usual(i, 10.0)).collect::<Vec<_>>(), 3).unwrap();
        let f = compare(&b, &detour(9), Rules::default()).unwrap();
        assert_eq!(f.kind, "detour");
        assert_eq!(
            f.what,
            "is taking the long way: through Chicago via NTT (+22 ms)"
        );
        assert_eq!(compare(&b, &usual(9, 11.0), Rules::default()), None);
    }

    #[test]
    fn hop_count_beyond_the_tolerance_is_flagged() {
        let b = learn(&(0..4).map(|i| usual(i, 10.0)).collect::<Vec<_>>(), 3).unwrap();
        let mut longer = usual(9, 11.0);
        longer.hop_count = 8;
        assert_eq!(compare(&b, &longer, Rules::default()), None, "within ±2");
        longer.hop_count = 9;
        let f = compare(&b, &longer, Rules::default()).unwrap();
        assert_eq!(f.kind, "hops");
        assert_eq!(f.what, "now takes 9 hops instead of the usual 6");
    }

    #[test]
    fn a_round_trip_rise_flags_a_detour_no_hop_explains() {
        let b = learn(&(0..4).map(|i| usual(i, 10.0)).collect::<Vec<_>>(), 3).unwrap();
        let f = compare(&b, &usual(9, 32.0), Rules::default()).unwrap();
        assert_eq!(f.kind, "latency");
        assert_eq!(
            f.what,
            "is taking a longer way: 22 ms slower than usual, about 2,200 km out of the way"
        );
        // 10 → 14 ms is under the 5 ms floor of the ratio rule and the 15 ms rule.
        assert_eq!(compare(&b, &usual(9, 14.0), Rules::default()), None);
    }

    #[test]
    fn events_need_two_traces_and_recovery_names_the_usual_route() {
        let b = learn(&(0..4).map(|i| usual(i, 10.0)).collect::<Vec<_>>(), 3).unwrap();
        let mut watch = Watch::default();
        let f = compare(&b, &detour(100), Rules::default());
        assert_eq!(
            watch.step(f.as_ref(), &b, 100, 2),
            None,
            "one trace is not enough"
        );
        let f = compare(&b, &detour(200), Rules::default());
        let event = watch.step(f.as_ref(), &b, 200, 2).unwrap();
        assert_eq!(event.since_ms, 100);
        assert!(!event.recovered);
        assert_eq!(watch.step(f.as_ref(), &b, 300, 2), None, "raised once");
        assert_eq!(
            watch.step(None, &b, 400, 2),
            None,
            "one normal trace is not enough"
        );
        let back = watch.step(None, &b, 500, 2).unwrap();
        assert!(back.recovered);
        assert_eq!(back.what, "is back to the usual route through New York");
        // A flap (bad, good, bad) never raises anything.
        let mut flappy = Watch::default();
        for (i, bad) in [true, false, true, false].into_iter().enumerate() {
            let f = bad
                .then(|| compare(&b, &detour(0), Rules::default()))
                .flatten();
            assert_eq!(flappy.step(f.as_ref(), &b, i as i64, 2), None);
        }
    }

    #[test]
    fn a_new_first_upstream_is_named() {
        let b = learn(&(0..4).map(|i| usual(i, 10.0)).collect::<Vec<_>>(), 3).unwrap();
        let hops = vec![
            hop(1, "10.0.0.1", None, "", None, 0.5),
            hop(
                2,
                "192.0.2.1",
                Some(64500),
                "EXAMPLE-DISTRICT",
                Some("Providence"),
                2.0,
            ),
            hop(
                3,
                "198.51.100.200",
                Some(174),
                "COGENT-174",
                Some("Boston"),
                5.0,
            ),
            hop(
                4,
                "203.0.113.5",
                Some(64510),
                "EXAMPLE-TRANSIT",
                Some("New York"),
                9.0,
            ),
            hop(
                5,
                "203.0.113.53",
                Some(64511),
                "EXAMPLE-RESOLVER",
                None,
                10.0,
            ),
        ];
        let s = Sample::from_hops(&hops, &[64500], 9);
        let f = compare(&b, &s, Rules::default()).unwrap();
        assert_eq!(f.kind, "upstream");
        assert_eq!(
            f.what,
            "now leaves our network through Cogent instead of OpenCape"
        );
    }
}
