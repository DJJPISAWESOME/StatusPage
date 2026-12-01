//! CISA's Known Exploited Vulnerabilities catalog: flaws attackers are using right now, each
//! with a federal remediation due date. Signal shows the ones added in the last 30 days and
//! marks those in software the district runs (`ours`, from `[kev] stack` in the config).

use crate::http::{Fetch, Upstream};
use crate::json::string;
use crate::text::truncate;
use crate::time::{DAY, iso};
use serde::Serialize;
use serde_json::Value;

pub const KEV_URL: &str =
    "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

/// The district's stack as "Vendor" or "Vendor:product" (case-insensitive; the product part
/// matches anywhere in CISA's product name).
pub const DEFAULT_STACK: [&str; 13] = [
    "Google:Chrom",
    "Apple",
    "Microsoft:Windows",
    "Microsoft:Edge",
    "Cisco",
    "Fortinet",
    "Mozilla",
    "Adobe",
    "Ivanti",
    "SonicWall",
    "VMware",
    "Zyxel",
    "Jamf",
];

#[derive(Debug, Clone, PartialEq)]
pub struct StackEntry {
    vendor: String,
    product: String,
}

/// Parses "Vendor" / "Vendor:product" entries; an empty list gives the default stack.
pub fn parse_stack<S: AsRef<str>>(entries: &[S]) -> Vec<StackEntry> {
    let parsed: Vec<StackEntry> = entries
        .iter()
        .take(100)
        .filter_map(|entry| {
            let (vendor, product) = entry
                .as_ref()
                .split_once(':')
                .unwrap_or((entry.as_ref(), ""));
            let vendor = vendor.trim().to_lowercase();
            (!vendor.is_empty()).then(|| StackEntry {
                vendor,
                product: product.trim().to_lowercase(),
            })
        })
        .collect();
    if parsed.is_empty() {
        parse_stack(&DEFAULT_STACK)
    } else {
        parsed
    }
}

/// True when CISA's vendor and product match an entry of the stack.
pub fn in_stack(vendor: &str, product: &str, stack: &[StackEntry]) -> bool {
    let (v, p) = (vendor.to_lowercase(), product.to_lowercase());
    stack
        .iter()
        .any(|x| v.contains(&x.vendor) && (x.product.is_empty() || p.contains(&x.product)))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KevItem {
    #[serde(rename = "cveID")]
    pub cve_id: String,
    pub vendor: String,
    pub product: String,
    pub name: String,
    pub date_added: String,
    pub due_date: Option<String>,
    pub ransomware: bool,
    pub ours: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kev {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_version: Option<String>,
    pub items: Vec<KevItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'static str>,
    pub checked_at: String,
}

fn is_date(value: &str) -> bool {
    let b = value.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

fn is_cve(value: &str) -> bool {
    let mut parts = value.split('-');
    matches!(
        (parts.next(), parts.next(), parts.next(), parts.next()),
        (Some("CVE"), Some(year), Some(n), None)
            if year.len() == 4
                && year.bytes().all(|c| c.is_ascii_digit())
                && (4..=7).contains(&n.len())
                && n.bytes().all(|c| c.is_ascii_digit())
    )
}

fn clip(value: &Value, max: usize) -> String {
    truncate(
        &string(value)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        max,
    )
}

/// The catalog's entries added in the last 30 days, newest first, at most 40. Flaws in the
/// district's own software are always kept; the rest fill up to 40.
pub fn parse_kev(
    data: &Value,
    now: i64,
    stack: &[StackEntry],
) -> Option<(Option<String>, Vec<KevItem>)> {
    let list = data["vulnerabilities"].as_array()?;
    let since = iso(now - 30 * DAY)[..10].to_string();
    let mut recent: Vec<&Value> = list
        .iter()
        .filter(|v| {
            let added = string(&v["dateAdded"]);
            is_date(&added) && added >= since && is_cve(&string(&v["cveID"]))
        })
        .collect();
    recent.sort_by(|a, b| {
        string(&b["dateAdded"])
            .cmp(&string(&a["dateAdded"]))
            .then(string(&b["cveID"]).cmp(&string(&a["cveID"])))
    });
    let ours = |v: &Value| in_stack(&string(&v["vendorProject"]), &string(&v["product"]), stack);
    let mine = recent.iter().filter(|v| ours(v)).take(40).count();
    let mut others = 40 - mine;
    let mut mine_left = mine;
    let items = recent
        .into_iter()
        .filter(|v| {
            if ours(v) {
                if mine_left == 0 {
                    return false;
                }
                mine_left -= 1;
                true
            } else if others > 0 {
                others -= 1;
                true
            } else {
                false
            }
        })
        .map(|v| {
            let due = string(&v["dueDate"]);
            KevItem {
                cve_id: string(&v["cveID"]),
                vendor: clip(&v["vendorProject"], 80),
                product: clip(&v["product"], 120),
                name: clip(&v["vulnerabilityName"], 200),
                date_added: string(&v["dateAdded"]),
                due_date: is_date(&due).then_some(due),
                ransomware: string(&v["knownRansomwareCampaignUse"]).eq_ignore_ascii_case("known"),
                ours: ours(v),
            }
        })
        .collect();
    let version = clip(&data["catalogVersion"], 40);
    Some(((!version.is_empty()).then_some(version), items))
}

pub async fn kev(http: &Upstream, stack: &[StackEntry], now: i64) -> Kev {
    let checked_at = iso(now);
    let fetched = http
        .json(
            KEV_URL,
            Fetch::default().timeout_ms(15_000).limit(8 * 1024 * 1024),
        )
        .await;
    match fetched.ok().and_then(|data| parse_kev(&data, now, stack)) {
        Some((catalog_version, items)) => Kev {
            available: true,
            catalog_version,
            items,
            error: None,
            checked_at,
        },
        None => Kev {
            available: false,
            catalog_version: None,
            items: Vec::new(),
            error: Some("CISA KEV catalog unavailable"),
            checked_at,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::time::parse_date;
    use serde_json::json;

    fn entry(cve: &str, vendor: &str, product: &str, added: &str) -> Value {
        json!({"cveID": cve, "vendorProject": vendor, "product": product,
            "vulnerabilityName": format!("{vendor} {product} Vulnerability"), "dateAdded": added,
            "dueDate": "2026-12-15", "knownRansomwareCampaignUse": "Unknown"})
    }

    #[test]
    fn the_last_30_days_newest_first_with_the_stack_marked() {
        let now = parse_date("2026-12-01T15:00:00Z").unwrap();
        let mut drupal = entry("CVE-2026-2222", "Drupal", "Core", "2026-11-30");
        drupal["knownRansomwareCampaignUse"] = json!("Known");
        let data = json!({"catalogVersion": "2026.12.01", "vulnerabilities": [
            entry("CVE-2026-1111", "Google", "Chromium V8", "2026-11-28"),
            drupal,
            entry("CVE-2026-3333", "Microsoft", "Exchange Server", "2026-11-29"),
            entry("CVE-2026-4444", "Microsoft", "Windows", "2026-11-29"),
            entry("CVE-2026-5555", "Apple", "Multiple Products", "2026-10-01"),
            entry("not-a-cve", "Apple", "iOS", "2026-11-30"),
        ]});
        let (version, items) = parse_kev(&data, now, &parse_stack::<&str>(&[])).unwrap();
        assert_eq!(version.as_deref(), Some("2026.12.01"));
        let got: Vec<(&str, bool)> = items.iter().map(|i| (i.cve_id.as_str(), i.ours)).collect();
        assert_eq!(
            got,
            [
                ("CVE-2026-2222", false),
                ("CVE-2026-4444", true),
                ("CVE-2026-3333", false),
                ("CVE-2026-1111", true)
            ]
        );
        assert!(items[0].ransomware);
        let json = serde_json::to_value(&items[0]).unwrap();
        assert_eq!(json["cveID"], "CVE-2026-2222");
        assert_eq!(json["dueDate"], "2026-12-15");
        assert!(parse_kev(&json!({}), now, &[]).is_none());
    }

    #[test]
    fn the_cap_never_drops_our_flaws_and_the_stack_is_configurable() {
        let now = parse_date("2026-12-01T15:00:00Z").unwrap();
        let mut list: Vec<Value> = (0..60)
            .map(|i| {
                entry(
                    &format!("CVE-2026-{}", 10000 + i),
                    "Other",
                    "Thing",
                    "2026-11-30",
                )
            })
            .collect();
        list.push(entry("CVE-2026-0001", "Cisco", "Meraki MX", "2026-11-05"));
        let (_, items) = parse_kev(
            &json!({"vulnerabilities": list}),
            now,
            &parse_stack::<&str>(&[]),
        )
        .unwrap();
        assert_eq!(items.len(), 40);
        assert_eq!(items.last().unwrap().cve_id, "CVE-2026-0001");
        let stack = parse_stack(&["Cisco", " Google:Chrom ", ""]);
        assert!(in_stack("Google", "Chromium Mojo", &stack));
        assert!(!in_stack("Google", "Android", &stack));
        assert!(in_stack("Cisco", "Meraki", &stack));
    }
}
