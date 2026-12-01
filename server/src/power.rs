//! Power outages from Rhode Island Energy. These are town totals, never a
//! household's power status, and an unreadable source is "unknown", never zero outages.

use crate::error::{Error, Result};
use crate::http::{Fetch, Point, Upstream};
use crate::json::{number, safe_count, string};
use crate::time::now_iso;
use serde::Serialize;
use serde_json::Value;

/// The only utility region: Rhode Island Energy covers Warren and Bristol.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Region {
    RI,
}

impl Region {
    pub fn parse(value: &str) -> Option<Region> {
        (value == "RI").then_some(Region::RI)
    }
}

const PROVIDER: &str = "Rhode Island Energy";
const MAP: &str = "https://outagemap.rienergy.com/OMAP";

/// Rhode Island for a point in the state (or when it is asked for), otherwise none.
pub fn power_region(p: Point, preferred: Option<Region>) -> Option<Region> {
    if preferred.is_some() {
        return preferred;
    }
    let (lat, lon) = (p.latitude, p.longitude);
    ((41.14..=42.02).contains(&lat) && (-71.91..=-71.12).contains(&lon)).then_some(Region::RI)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Town {
    pub name: &'static str,
    pub count: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Location {
    pub latitude: f64,
    pub longitude: f64,
    pub count: u64,
    pub town: String,
}

/// Warren and Bristol totals from Rhode Island Energy's outage table.
pub fn parse_local_power(data: &Value) -> Result<(Vec<Town>, u64)> {
    let missing = || Error::invalid("Missing town total");
    let county = data["data"]
        .as_array()
        .and_then(|rows| rows.iter().find(|r| r["nm"] == "Bristol"))
        .ok_or_else(missing)?;
    let towns = ["Warren", "Bristol"]
        .into_iter()
        .map(|name| {
            let row = county["mun"]
                .as_array()
                .and_then(|rows| rows.iter().find(|r| r["nm"] == name))
                .ok_or_else(missing)?;
            Ok(Town {
                name,
                count: safe_count(&row["nc"]).ok_or_else(missing)?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let count = towns.iter().map(|t| t.count).sum();
    Ok((towns, count))
}

/// Outage locations in Warren and Bristol. Any malformed pin rejects them all.
pub fn parse_pins(pins: &Value) -> Result<Vec<Location>> {
    let pins = pins
        .as_array()
        .ok_or_else(|| Error::invalid("Missing pins"))?;
    pins.iter()
        .filter(|p| {
            matches!(p["mun"].as_str(), Some("WARREN" | "BRISTOL")) && p["cty"] == "BRISTOL"
        })
        .map(|p| {
            let invalid = || Error::invalid("Invalid outage location");
            let latitude = number(&p["a"]).ok_or_else(invalid)?;
            let longitude = number(&p["o"]).ok_or_else(invalid)?;
            let count = safe_count(&p["nc"]).ok_or_else(invalid)?;
            if !(41.6..=41.8).contains(&latitude) || !(-71.4..=-71.1).contains(&longitude) {
                return Err(invalid());
            }
            Ok(Location {
                latitude,
                longitude,
                count,
                town: string(&p["mun"]),
            })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerStatus {
    pub available: bool,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<Option<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count_kind: Option<&'static str>,
    pub region: Option<Region>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map_url: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub towns: Option<Vec<Town>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locations: Option<Vec<Location>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locations_available: Option<bool>,
}

struct Local {
    towns: Vec<Town>,
    count: u64,
    locations: Vec<Location>,
    locations_available: bool,
}

async fn local_power(http: &Upstream) -> Result<Local> {
    let root = "https://outagemap.rienergy.com/OMAP/api/Omap/";
    let summary = http
        .json(&format!("{root}Outage/Tabular?opco=RI"), Fetch::default())
        .await?;
    let (towns, count) = parse_local_power(&summary)?;
    // Town totals remain useful if map locations are unavailable.
    let pins = http
        .json(
            &format!("{root}Outage/Pins?opco=RI"),
            Fetch::default().limit(4 * 1024 * 1024),
        )
        .await
        .and_then(|pins| parse_pins(&pins));
    Ok(Local {
        towns,
        count,
        locations_available: pins.is_ok(),
        locations: pins.unwrap_or_default(),
    })
}

pub async fn power_status(http: &Upstream, p: Point, preferred: Option<Region>) -> PowerStatus {
    let Some(region) = power_region(p, preferred) else {
        return PowerStatus {
            available: false,
            active: false,
            count: None,
            count_kind: None,
            region: None,
            provider: None,
            map_url: None,
            checked_at: None,
            scope: None,
            reason: Some("No supported utility for this location"),
            towns: None,
            locations: None,
            locations_available: None,
        };
    };
    let local = local_power(http).await.ok();
    let count = local.as_ref().map(|l| l.count);
    PowerStatus {
        available: count.is_some(),
        active: count.is_some_and(|c| c > 0),
        count: Some(count),
        count_kind: Some("customers"),
        region: Some(region),
        provider: Some(PROVIDER),
        map_url: Some(MAP),
        checked_at: Some(now_iso()),
        scope: Some("Warren & Bristol, RI".into()),
        reason: None,
        towns: local.as_ref().map(|l| l.towns.clone()),
        locations: local.as_ref().map(|l| l.locations.clone()),
        locations_available: local.as_ref().map(|l| l.locations_available),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn p(latitude: f64, longitude: f64) -> Point {
        Point {
            latitude,
            longitude,
        }
    }

    #[test]
    fn only_rhode_island_has_a_utility() {
        assert_eq!(power_region(p(41.68, -71.27), None), Some(Region::RI));
        assert_eq!(power_region(p(42.1, -71.2), None), None);
        assert_eq!(Region::parse("MA"), None);
        assert_eq!(power_region(p(35.0, -80.0), None), None);
    }

    #[test]
    fn town_totals_exclude_other_towns_and_missing_is_not_zero() {
        let (towns, count) = parse_local_power(&json!({"data": [{"nm": "Bristol", "mun": [
            {"nm": "Warren", "nc": 0}, {"nm": "Bristol", "nc": 2}, {"nm": "Barrington", "nc": 100}
        ]}]}))
        .unwrap();
        assert_eq!(
            towns,
            [
                Town {
                    name: "Warren",
                    count: 0
                },
                Town {
                    name: "Bristol",
                    count: 2
                }
            ]
        );
        assert_eq!(count, 2);
        assert!(parse_local_power(&json!({"data": []})).is_err());
        assert!(
            parse_local_power(&json!({"data": [{"nm": "Bristol", "mun": [{"nm": "Warren", "nc": null}, {"nm": "Bristol", "nc": 0}]}]}))
                .is_err()
        );
    }

    #[test]
    fn pins_are_validated() {
        let ok = parse_pins(&json!([{"mun": "WARREN", "cty": "BRISTOL", "a": "41.73", "o": "-71.28", "nc": 5}, {"mun": "CRANSTON", "cty": "PROVIDENCE"}])).unwrap();
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0].count, 5);
        assert!(
            parse_pins(
                &json!([{"mun": "WARREN", "cty": "BRISTOL", "a": "40", "o": "-71.28", "nc": 5}])
            )
            .is_err()
        );
    }

    #[test]
    fn unsupported_places_say_so() {
        let json = serde_json::to_value(
            futures_util::FutureExt::now_or_never(power_status(
                &Upstream::with_rewrite(std::sync::Arc::new(|u: &str| u.to_string())),
                p(35.0, -80.0),
                None,
            ))
            .unwrap(),
        )
        .unwrap();
        assert_eq!(
            json,
            json!({"available": false, "active": false, "region": null, "reason": "No supported utility for this location"})
        );
    }
}
