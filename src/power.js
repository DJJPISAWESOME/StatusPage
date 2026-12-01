import { coordinates, upstream } from './security.js';

// Rhode Island Energy's outage map reports town totals, not a household's power status.
// Signal watches Warren and Bristol, so it covers Rhode Island only.
const SOURCE = { name: 'Rhode Island Energy', map: 'https://outagemap.rienergy.com/OMAP' };

/** 'RI' for a point in Rhode Island (or when RI is asked for), otherwise null. */
export function powerRegion(point, preferred = '') {
  const { latitude: lat, longitude: lon } = coordinates(point.latitude, point.longitude);
  if (preferred === 'RI') return 'RI';
  if (lat >= 41.14 && lat <= 42.02 && lon >= -71.91 && lon <= -71.12) return 'RI';
  return null;
}

export function parseLocalPower(data) {
  const county = data?.data?.find(row => row.nm === 'Bristol');
  const towns = ['Warren', 'Bristol'].map(name => {
    const row = county?.mun?.find(row => row.nm === name);
    if (!Number.isSafeInteger(row?.nc) || row.nc < 0) throw Error('Missing town total');
    return { name, count: row.nc };
  });
  return { towns, count: towns.reduce((sum, town) => sum + town.count, 0) };
}
async function localPower(fetcher) {
  const root = 'https://outagemap.rienergy.com/OMAP/api/Omap/';
  const summary = JSON.parse(await upstream(`${root}Outage/Tabular?opco=RI`, { fetcher }));
  const local = parseLocalPower(summary);
  let locations = [],
    locationsAvailable = false;
  try {
    const pins = JSON.parse(
      await upstream(`${root}Outage/Pins?opco=RI`, { fetcher, limit: 4 * 1024 * 1024 })
    );
    if (!Array.isArray(pins)) throw Error('Missing pins');
    locations = pins
      .filter(p => ['WARREN', 'BRISTOL'].includes(p.mun) && p.cty === 'BRISTOL')
      .map(p => {
        const latitude = Number(p.a),
          longitude = Number(p.o);
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          latitude < 41.6 ||
          latitude > 41.8 ||
          longitude < -71.4 ||
          longitude > -71.1 ||
          !Number.isSafeInteger(p.nc) ||
          p.nc < 0
        )
          throw Error('Invalid outage location');
        return { latitude, longitude, count: p.nc, town: p.mun };
      });
    locationsAvailable = true;
  } catch {
    /* Town totals remain useful if map locations are unavailable. */
  }
  return { ...local, locations, locationsAvailable };
}

export async function powerStatus(
  point,
  preferred = '',
  fetcher = fetch,
  cache = globalThis.caches?.default
) {
  const region = powerRegion(point, preferred);
  if (!region)
    return {
      available: false,
      active: false,
      region: null,
      reason: 'No supported utility for this location'
    };
  const key = new Request(`https://signal-cache.invalid/power-v3/${region}`);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit.json();
  }
  let count = null,
    local = {};
  try {
    local = await localPower(fetcher);
    count = local.count;
  } catch {
    /* Unknown is not zero outages. */
  }
  const result = {
    available: count !== null,
    active: count !== null && count > 0,
    count,
    countKind: 'customers',
    region,
    provider: SOURCE.name,
    mapUrl: SOURCE.map,
    checkedAt: new Date().toISOString(),
    scope: 'Warren & Bristol, RI',
    ...local
  };
  if (cache)
    await cache.put(
      key,
      new Response(JSON.stringify(result), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' }
      })
    );
  return result;
}
