//! Weather: Open-Meteo forecasts (AI models, current conditions and air quality), NWS
//! alerts and place search. Each part is cached on its
//! own lifetime and fails on its own: a missing model never hides the forecast.

use crate::cache::Cache;
use crate::error::{Error, Result};
use crate::http::{Fetch, Point, Upstream, point};
use crate::json::{number, string, truthy};
use crate::time::now_iso;
use serde::Serialize;
use serde_json::{Value, json};
use std::time::Duration;

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    pub description: &'static str,
}

pub const MODELS: [Model; 2] = [
    Model {
        id: "ecmwf_aifs025_single",
        name: "ECMWF AIFS",
        kind: "AI",
        description: "Global AI model · native 6-hour steps; hourly values interpolated",
    },
    Model {
        id: "ncep_aigfs025",
        name: "NOAA AIGFS",
        kind: "AI",
        description: "NOAA global AI forecast; hourly values may be interpolated",
    },
];

/// What the weather sources need besides the network.
#[derive(Clone)]
pub struct WeatherContext {
    pub http: Upstream,
    pub cache: Cache,
    pub open_meteo_key: Option<String>,
    pub contact: String,
}

impl WeatherContext {
    fn host(&self, free: &str, customer: &str) -> String {
        if self.open_meteo_key.is_some() {
            customer.to_string()
        } else {
            free.to_string()
        }
    }

    fn query(&self, pairs: &[(&str, String)]) -> String {
        let mut q = url::form_urlencoded::Serializer::new(String::new());
        for (k, v) in pairs {
            q.append_pair(k, v);
        }
        if let Some(key) = &self.open_meteo_key {
            q.append_pair("apikey", key);
        }
        q.finish()
    }

    /// Cached JSON with a `fetchedAt` stamp, as each part of the forecast is stored.
    async fn cached<F>(&self, key: String, ttl_s: u64, task: F) -> Result<Value>
    where
        F: Future<Output = Result<Value>> + Send + 'static,
    {
        self.cache
            .get_or_try(&key, Duration::from_secs(ttl_s), move || async move {
                let mut value = task.await?;
                value["fetchedAt"] = json!(now_iso());
                Ok(value)
            })
            .await
    }
}

fn base_pairs(p: Point) -> Vec<(&'static str, String)> {
    vec![
        ("latitude", p.latitude.to_string()),
        ("longitude", p.longitude.to_string()),
        ("temperature_unit", "fahrenheit".into()),
        ("wind_speed_unit", "mph".into()),
        ("precipitation_unit", "inch".into()),
        ("timezone", "auto".into()),
        ("timeformat", "unixtime".into()),
        ("forecast_days", "7".into()),
    ]
}

fn any_finite(values: &Value) -> bool {
    values
        .as_array()
        .is_some_and(|v| v.iter().any(|x| x.as_f64().is_some_and(f64::is_finite)))
}

async fn model(ctx: &WeatherContext, model: Model, p: Point) -> Value {
    let host = ctx.host("api.open-meteo.com", "customer-api.open-meteo.com");
    let mut pairs = base_pairs(p);
    pairs.push(("models", model.id.into()));
    pairs.push(("hourly", "temperature_2m,wind_speed_10m".into()));
    let url = format!("https://{host}/v1/forecast?{}", ctx.query(&pairs));
    let meta_url = format!(
        "https://{host}/data/{}/static/meta.json{}",
        model.id,
        ctx.open_meteo_key
            .as_ref()
            .map(|k| format!(
                "?apikey={}",
                url::form_urlencoded::byte_serialize(k.as_bytes()).collect::<String>()
            ))
            .unwrap_or_default()
    );
    let inner = ctx.clone();
    let result = ctx
        .cached(
            format!("model-v3/{}/{}", model.id, p.key()),
            1800,
            async move {
                let data = inner.http.json(&url, Fetch::default()).await?;
                if !data["hourly"]["time"].is_array()
                    || !any_finite(&data["hourly"]["temperature_2m"])
                {
                    return Err(Error::invalid("Model data unavailable"));
                }
                // Model metadata (run times) is shared across coordinates and optional.
                let http = inner.http.clone();
                let metadata = inner
                    .cached(format!("metadata/{}", model.id), 600, async move {
                        let meta = http.json(&meta_url, Fetch::default().limit(10_000)).await?;
                        let finite = |k: &str| meta[k].as_f64().is_some_and(f64::is_finite);
                        if !finite("last_run_initialisation_time")
                            || !finite("last_run_availability_time")
                        {
                            return Err(Error::invalid("Model metadata unavailable"));
                        }
                        Ok(meta)
                    })
                    .await
                    .unwrap_or(Value::Null);
                let mut value = serde_json::to_value(model)?;
                value["metadata"] = metadata;
                value["available"] = json!(true);
                value["timezone"] = data["timezone"].clone();
                value["hourly"] = data["hourly"].clone();
                value["units"] = data["hourly_units"].clone();
                Ok(value)
            },
        )
        .await;
    result.unwrap_or_else(|_| {
        let mut value = serde_json::to_value(model).unwrap_or_default();
        value["available"] = json!(false);
        value["error"] = json!("Model unavailable. No substitute model is shown.");
        value
    })
}

async fn conditions(ctx: &WeatherContext, p: Point) -> Value {
    let host = ctx.host("api.open-meteo.com", "customer-api.open-meteo.com");
    let mut pairs = base_pairs(p);
    pairs.push(("current", "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,dew_point_2m,cloud_cover,pressure_msl,visibility,uv_index".into()));
    pairs.push(("hourly", "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation_probability,precipitation,wind_gusts_10m,dew_point_2m,cloud_cover,is_day".into()));
    pairs.push(("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max,uv_index_max,weather_code,sunrise,sunset,daylight_duration".into()));
    let url = format!("https://{host}/v1/forecast?{}", ctx.query(&pairs));
    let http = ctx.http.clone();
    ctx.cached(format!("current-v6/{}", p.key()), 900, async move {
        let data = http.json(&url, Fetch::default()).await?;
        if !data["current"]["temperature_2m"]
            .as_f64()
            .is_some_and(f64::is_finite)
        {
            return Err(Error::invalid("Weather unavailable"));
        }
        Ok(json!({
            "current": data["current"],
            "hourly": data["hourly"],
            "daily": data["daily"],
            "timezone": data["timezone"],
            "source": "Open-Meteo best match · model estimate",
        }))
    })
    .await
    .unwrap_or_else(|_| json!({ "error": "Current weather unavailable" }))
}

/// NWS alerts in effect at a point (US only).
async fn alerts(ctx: &WeatherContext, p: Point) -> Value {
    let url = format!(
        "https://api.weather.gov/alerts/active?point={},{}",
        p.latitude, p.longitude
    );
    let agent = format!("SignalStatus/3.0 ({})", ctx.contact);
    let http = ctx.http.clone();
    ctx.cached(format!("alerts-v1/{}", p.key()), 300, async move {
        let data = http
            .json(&url, Fetch::default().header("user-agent", agent))
            .await?;
        let features = data["features"]
            .as_array()
            .ok_or_else(|| Error::invalid("Alerts unavailable"))?;
        let clip = |v: &Value, max: usize| -> String {
            let s = if truthy(v) { string(v) } else { String::new() };
            crate::text::truncate(&s, max)
        };
        let items: Vec<Value> = features
            .iter()
            .filter(|x| x["properties"]["status"] == "Actual")
            .take(10)
            .map(|x| {
                let p = &x["properties"];
                json!({
                    "id": x["id"],
                    "event": p["event"],
                    "severity": p["severity"],
                    "headline": p["headline"],
                    "description": clip(&p["description"], 3000),
                    "expires": p["expires"],
                    "instruction": clip(&p["instruction"], 2000),
                })
            })
            .collect();
        Ok(json!({ "available": true, "items": items }))
    })
    .await
    .unwrap_or_else(|_| {
        json!({ "available": false, "items": [], "error": "NWS alert coverage unavailable for this location" })
    })
}

/// Air quality is optional context; its failure never affects the forecast.
async fn air(ctx: &WeatherContext, p: Point) -> Value {
    let host = ctx.host(
        "air-quality-api.open-meteo.com",
        "customer-air-quality-api.open-meteo.com",
    );
    let pairs = [
        ("latitude", p.latitude.to_string()),
        ("longitude", p.longitude.to_string()),
        ("current", "us_aqi,pm2_5,ozone".into()),
        ("timezone", "auto".into()),
    ];
    let url = format!("https://{host}/v1/air-quality?{}", ctx.query(&pairs));
    let http = ctx.http.clone();
    ctx.cached(format!("air-v1/{}", p.key()), 1800, async move {
        let data = http.json(&url, Fetch::default().limit(100_000)).await?;
        let current = &data["current"];
        if !current["us_aqi"].as_f64().is_some_and(f64::is_finite) {
            return Err(Error::invalid("Air quality unavailable"));
        }
        Ok(json!({
            "available": true,
            "aqi": current["us_aqi"],
            "pm2_5": current["pm2_5"],
            "ozone": current["ozone"],
        }))
    })
    .await
    .unwrap_or_else(|_| json!({ "available": false }))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    pub latitude: f64,
    pub longitude: f64,
    pub models: Vec<Value>,
    pub conditions: Value,
    pub alerts: Value,
    pub air: Value,
    pub served_at: String,
}

pub async fn weather(ctx: &WeatherContext, p: Point) -> Forecast {
    let (a, b, conditions, alerts, air) = tokio::join!(
        model(ctx, MODELS[0], p),
        model(ctx, MODELS[1], p),
        conditions(ctx, p),
        alerts(ctx, p),
        air(ctx, p)
    );
    Forecast {
        latitude: p.latitude,
        longitude: p.longitude,
        models: vec![a, b],
        conditions,
        alerts,
        air,
        served_at: now_iso(),
    }
}

/// Place search for the location dialog.
pub async fn geocode(http: &Upstream, name: Option<&str>) -> Result<Vec<Value>> {
    let name = name.unwrap_or_default();
    if name.trim().chars().count() < 2 || name.chars().count() > 80 {
        return Err(Error::http(400, "Enter a city or postal code"));
    }
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs([
            ("name", name.trim()),
            ("count", "6"),
            ("language", "en"),
            ("format", "json"),
        ])
        .finish();
    let d = http
        .json(
            &format!("https://geocoding-api.open-meteo.com/v1/search?{query}"),
            Fetch::default().limit(100_000),
        )
        .await?;
    let empty = Vec::new();
    d["results"]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .map(|x| {
            let p = point(
                number(&x["latitude"]).unwrap_or(f64::NAN),
                number(&x["longitude"]).unwrap_or(f64::NAN),
            )?;
            let label: Vec<String> = ["name", "admin1", "country_code"]
                .iter()
                .map(|k| &x[*k])
                .filter(|v| truthy(v))
                .map(string)
                .collect();
            let region = match x["admin1"].as_str() {
                Some("Rhode Island") => Some("RI"),
                Some("Massachusetts") => Some("MA"),
                Some("New York") => Some("NY"),
                _ => None,
            };
            let mut place = json!({
                "latitude": p.latitude,
                "longitude": p.longitude,
                "label": label.join(", "),
                "timezone": x["timezone"],
                "source": "manual",
            });
            if let Some(region) = region {
                place["regionCode"] = json!(region);
            }
            Ok(place)
        })
        .collect()
}
