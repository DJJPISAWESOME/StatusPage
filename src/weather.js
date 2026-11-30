import { coordinates, upstream, json, HttpError } from './security.js';
export const MODELS = [
  {
    id: 'ecmwf_aifs025_single',
    name: 'ECMWF AIFS',
    kind: 'AI',
    description: 'Global AI model · native 6-hour steps; hourly values interpolated'
  },
  {
    id: 'ncep_aigfs025',
    name: 'NOAA AIGFS',
    kind: 'AI',
    description: 'NOAA global AI forecast; hourly values may be interpolated'
  }
];
export function visitorLocation(cf = {}) {
  try {
    const point = coordinates(cf.latitude, cf.longitude);
    return {
      ...point,
      label:
        [cf.city, cf.regionCode || cf.region, cf.country].filter(Boolean).join(', ') ||
        'Approximate IP location',
      regionCode: cf.regionCode,
      source: 'cloudflare',
      timezone: cf.timezone || 'America/New_York'
    };
  } catch {
    return {
      latitude: 41.82,
      longitude: -71.41,
      label: 'Providence, RI',
      source: 'fallback',
      timezone: 'America/New_York'
    };
  }
}
export async function cachedJSON(key, ttl, task, cache) {
  const request = new Request(`https://signal-cache.invalid/${key}`);
  if (cache) {
    const hit = await cache.match(request);
    if (hit) return hit.json();
  }
  const value = { ...(await task()), fetchedAt: new Date().toISOString() };
  if (cache) await cache.put(request, json(value, 200, { 'Cache-Control': `public, max-age=${ttl}` }));
  return value;
}
export async function weather(point, env = {}, fetcher = fetch, cache = globalThis.caches?.default) {
  const { latitude, longitude } = coordinates(point.latitude, point.longitude);
  const host = env.OPEN_METEO_API_KEY ? 'customer-api.open-meteo.com' : 'api.open-meteo.com';
  const base = new URLSearchParams({
    latitude,
    longitude,
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    timezone: 'auto',
    timeformat: 'unixtime',
    forecast_days: '7'
  });
  if (env.OPEN_METEO_API_KEY) base.set('apikey', env.OPEN_METEO_API_KEY);
  const tasks = MODELS.map(model =>
    cachedJSON(
      `model-v3/${model.id}/${latitude}/${longitude}`,
      1800,
      async () => {
        const query = new URLSearchParams(base);
        query.set('models', model.id);
        query.set('hourly', 'temperature_2m,wind_speed_10m');
        const data = JSON.parse(await upstream(`https://${host}/v1/forecast?${query}`, { fetcher }));
        if (!Array.isArray(data.hourly?.time) || !data.hourly.temperature_2m?.some(Number.isFinite))
          throw new Error('Model data unavailable');
        const metadata = await cachedJSON(
          `metadata/${model.id}`,
          600,
          async () => {
            const meta = JSON.parse(
              await upstream(
                `https://${host}/data/${model.id}/static/meta.json${env.OPEN_METEO_API_KEY ? '?apikey=' + encodeURIComponent(env.OPEN_METEO_API_KEY) : ''}`,
                { fetcher, limit: 10000 }
              )
            );
            if (
              !Number.isFinite(meta.last_run_initialisation_time) ||
              !Number.isFinite(meta.last_run_availability_time)
            )
              throw new Error('Model metadata unavailable');
            return meta;
          },
          cache
        ).catch(() => null);
        return {
          ...model,
          metadata,
          available: true,
          timezone: data.timezone,
          hourly: data.hourly,
          units: data.hourly_units
        };
      },
      cache
    ).catch(() => ({ ...model, available: false, error: 'Model unavailable. No substitute model is shown.' }))
  );
  const currentTask = cachedJSON(
    `current-v6/${latitude}/${longitude}`,
    900,
    async () => {
      const query = new URLSearchParams(base);
      query.set(
        'current',
        'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,dew_point_2m,cloud_cover,pressure_msl,visibility,uv_index'
      );
      query.set(
        'hourly',
        'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation_probability,precipitation,wind_gusts_10m,dew_point_2m,cloud_cover,is_day'
      );
      query.set(
        'daily',
        'temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max,uv_index_max,weather_code,sunrise,sunset,daylight_duration'
      );
      const data = JSON.parse(await upstream(`https://${host}/v1/forecast?${query}`, { fetcher }));
      if (!Number.isFinite(data.current?.temperature_2m)) throw new Error('Weather unavailable');
      return {
        current: data.current,
        hourly: data.hourly,
        daily: data.daily,
        timezone: data.timezone,
        source: 'Open-Meteo best match · model estimate'
      };
    },
    cache
  ).catch(() => ({ error: 'Current weather unavailable' }));
  const alertsTask = cachedJSON(
    `alerts-v1/${latitude}/${longitude}`,
    300,
    async () => {
      const data = JSON.parse(
        await upstream(`https://api.weather.gov/alerts/active?point=${latitude},${longitude}`, {
          fetcher,
          headers: {
            'User-Agent': `SignalStatus/3.0 (${env.WEATHER_CONTACT || 'https://example.com/contact'})`
          }
        })
      );
      if (!Array.isArray(data.features)) throw new Error('Alerts unavailable');
      return {
        available: true,
        items: data.features
          .filter(x => x.properties?.status === 'Actual')
          .slice(0, 10)
          .map(x => ({
            id: x.id,
            event: x.properties.event,
            severity: x.properties.severity,
            headline: x.properties.headline,
            description: String(x.properties.description || '').slice(0, 3000),
            expires: x.properties.expires,
            instruction: String(x.properties.instruction || '').slice(0, 2000)
          }))
      };
    },
    cache
  ).catch(() => ({ available: false, items: [], error: 'NWS alert coverage unavailable for this location' }));
  // Air quality is optional context; its failure never affects the forecast.
  const airTask = cachedJSON(
    `air-v1/${latitude}/${longitude}`,
    1800,
    async () => {
      const query = new URLSearchParams({
        latitude,
        longitude,
        current: 'us_aqi,pm2_5,ozone',
        timezone: 'auto'
      });
      if (env.OPEN_METEO_API_KEY) query.set('apikey', env.OPEN_METEO_API_KEY);
      const data = JSON.parse(
        await upstream(
          `https://${env.OPEN_METEO_API_KEY ? 'customer-air-quality-api' : 'air-quality-api'}.open-meteo.com/v1/air-quality?${query}`,
          { fetcher, limit: 100000 }
        )
      );
      if (!Number.isFinite(data.current?.us_aqi)) throw new Error('Air quality unavailable');
      return {
        available: true,
        aqi: data.current.us_aqi,
        pm2_5: data.current.pm2_5,
        ozone: data.current.ozone
      };
    },
    cache
  ).catch(() => ({ available: false }));
  const [models, conditions, alerts, air] = await Promise.all([
    Promise.all(tasks),
    currentTask,
    alertsTask,
    airTask
  ]);
  return { latitude, longitude, models, conditions, alerts, air, servedAt: new Date().toISOString() };
}
export async function geocode(name, fetcher = fetch) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 80)
    throw new HttpError(400, 'Enter a city or postal code');
  const params = new URLSearchParams({ name: name.trim(), count: '6', language: 'en', format: 'json' });
  const d = JSON.parse(
    await upstream(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { fetcher, limit: 100000 })
  );
  return (d.results || []).map(x => ({
    ...coordinates(x.latitude, x.longitude),
    label: [x.name, x.admin1, x.country_code].filter(Boolean).join(', '),
    regionCode: { 'Rhode Island': 'RI', Massachusetts: 'MA', 'New York': 'NY' }[x.admin1],
    timezone: x.timezone,
    source: 'manual'
  }));
}

export async function marine(point, env = {}, fetcher = fetch, cache = globalThis.caches?.default) {
  const { latitude, longitude } = coordinates(point.latitude, point.longitude);
  return cachedJSON(
    `marine/${latitude}/${longitude}`,
    1800,
    async () => {
      const params = new URLSearchParams({
        latitude,
        longitude,
        hourly: 'wave_height,wave_period,wave_direction',
        length_unit: 'imperial',
        timezone: 'auto',
        timeformat: 'unixtime',
        forecast_days: '2',
        cell_selection: 'sea'
      });
      if (env.OPEN_METEO_API_KEY) params.set('apikey', env.OPEN_METEO_API_KEY);
      const host = env.OPEN_METEO_API_KEY
        ? 'customer-marine-api.open-meteo.com'
        : 'marine-api.open-meteo.com';
      const data = JSON.parse(await upstream(`https://${host}/v1/marine?${params}`, { fetcher }));
      if (!data.hourly?.wave_height?.some(Number.isFinite))
        throw new HttpError(503, 'Coastal forecast unavailable for this location');
      return {
        latitude: data.latitude,
        longitude: data.longitude,
        timezone: data.timezone,
        hourly: data.hourly,
        units: data.hourly_units
      };
    },
    cache
  );
}

// High and low tides from NOAA CO-OPS for the nearest primary station to Warren, RI
// (Providence, 8454000). Times are requested in GMT so they convert without ambiguity.
export const TIDE_STATION = Object.freeze({ id: '8454000', name: 'Providence' });
export async function tides(now = Date.now(), fetcher = fetch, cache = globalThis.caches?.default) {
  const day = new Date(now - 6 * 3600000).toISOString().slice(0, 10).replaceAll('-', '');
  return cachedJSON(
    `tides-v1/${TIDE_STATION.id}/${day}`,
    3600,
    async () => {
      const params = new URLSearchParams({
        product: 'predictions',
        application: 'signal_status',
        begin_date: day,
        range: '48',
        datum: 'MLLW',
        station: TIDE_STATION.id,
        time_zone: 'gmt',
        units: 'english',
        interval: 'hilo',
        format: 'json'
      });
      const data = JSON.parse(
        await upstream(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?${params}`, {
          fetcher,
          limit: 100000
        })
      );
      if (!Array.isArray(data.predictions)) throw new HttpError(503, 'Tide predictions unavailable');
      const predictions = data.predictions
        .slice(0, 12)
        .map(p => ({
          at: new Date(`${String(p.t).replace(' ', 'T')}:00Z`).toISOString(),
          height: Number(p.v),
          type: p.type === 'H' ? 'high' : 'low'
        }))
        .filter(p => Number.isFinite(p.height) && Number.isFinite(Date.parse(p.at)));
      return { station: TIDE_STATION, predictions };
    },
    cache
  );
}
