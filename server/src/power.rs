//! Power outages from the regional utility. These are regional (or town) totals, never a
//! household's power status, and an unreadable source is "unknown", never zero outages.

use crate::error::{Error, Result};
use crate::http::{Fetch, Point, Upstream};
use crate::json::{number, safe_count, string};
use crate::time::now_iso;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Region {
    RI,
    MA,
    NY,
}

impl Region {
    pub fn parse(value: &str) -> Option<Region> {
        match value {
            "RI" => Some(Region::RI),
            "MA" => Some(Region::MA),
            "NY" => Some(Region::NY),
            _ => None,
        }
    }
}

struct Utility {
    name: &'static str,
    map: &'static str,
    /// Kubra storm-center instance and view (National Grid).
    kubra: Option<(&'static str, &'static str)>,
}

fn utility(region: Region) -> Utility {
    match region {
        Region::RI => Utility {
            name: "Rhode Island Energy",
            map: "https://outagemap.rienergy.com/OMAP",
            kubra: None,
        },
        Region::MA => Utility {
            name: "National Grid",
            map: "https://outagemap.ma.nationalgridus.com/",
            kubra: Some((
                "9cb2e5b7-d321-4575-a552-4ae7078cbc31",
                "ec79df5b-2c54-4fb9-a86a-b20775678236",
            )),
        },
        Region::NY => Utility {
            name: "National Grid",
            map: "https://outagemap.ny.nationalgridus.com/",
            kubra: Some((
                "9cb2e5b7-d321-4575-a552-4ae7078cbc31",
                "1b69b604-7588-4753-8591-9f135a962a2f",
            )),
        },
    }
}

/// The utility region for a point, unless one is asked for (borders overlap).
pub fn power_region(p: Point, preferred: Option<Region>) -> Option<Region> {
    if preferred.is_some() {
        return preferred;
    }
    let (lat, lon) = (p.latitude, p.longitude);
    if (41.14..=42.02).contains(&lat) && (-71.91..=-71.12).contains(&lon) {
        Some(Region::RI)
    } else if (41.24..=42.89).contains(&lat) && (-73.51..=-69.9).contains(&lon) {
        Some(Region::MA)
    } else if (40.48..=45.02).contains(&lat) && (-79.77..=-71.85).contains(&lon) {
        Some(Region::NY)
    } else {
        None
    }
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

/// National Grid's count: the current state names a rotating data path; its summary holds
/// the total.
async fn kubra_count(http: &Upstream, instance: &str, view: &str) -> Result<u64> {
    let fetch = || Fetch::default().timeout_ms(8000);
    let state = http
        .json(
            &format!("https://kubra.io/stormcenter/api/v1/stormcenters/{instance}/views/{view}/currentState?preview=false"),
            fetch(),
        )
        .await?;
    let path = state["data"]["interval_generation_data"]
        .as_str()
        .filter(|p| {
            (1..=200).contains(&p.len())
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"/_.-".contains(&b))
                && !p.split('/').any(|s| s == "..")
        })
        .ok_or_else(|| Error::invalid("Unexpected data path"))?;
    let summary = http
        .json(
            &format!(
                "https://kubra.io/{}/public/summary-1/data.json",
                path.trim_start_matches('/')
            ),
            fetch(),
        )
        .await?;
    safe_count(&summary["summaryFileData"]["totals"][0]["total_outages"])
        .ok_or_else(|| Error::invalid("Missing total"))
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
    let source = utility(region);
    let (count, local) = match source.kubra {
        Some((instance, view)) => (kubra_count(http, instance, view).await.ok(), None),
        None => match local_power(http).await {
            Ok(local) => (Some(local.count), Some(local)),
            Err(_) => (None, None),
        },
    };
    PowerStatus {
        available: count.is_some(),
        active: count.is_some_and(|c| c > 0),
        count: Some(count),
        count_kind: Some(if source.kubra.is_some() {
            "outages"
        } else {
            "customers"
        }),
        region: Some(region),
        provider: Some(source.name),
        map_url: Some(source.map),
        checked_at: Some(now_iso()),
        scope: Some(if region == Region::RI {
            "Warren & Bristol, RI".into()
        } else {
            format!("{region:?} regional total")
        }),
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
    fn region_follows_the_request_where_borders_overlap() {
        assert_eq!(
            power_region(p(41.94, -71.28), Some(Region::MA)),
            Some(Region::MA)
        );
        assert_eq!(power_region(p(41.68, -71.27), None), Some(Region::RI));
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
