// Cloud network health: Cloudflare Radar's verified outage annotations and traffic anomalies
// for the networks of the major clouds and CDNs. It complements their status pages: a
// provider can be fine by its own account while Radar sees its network disrupted.
//
// Two Radar requests per refresh (outages and anomalies of the last 48 hours, all networks),
// filtered here to the cloud ASNs. Needs RADAR_API_TOKEN; without it the answer says so.
import { upstream } from './security.js';

export const CLOUD_NETWORKS = Object.freeze([
  { id: 'azure', name: 'Microsoft (Azure)', asns: [8075] },
  { id: 'aws', name: 'Amazon (AWS)', asns: [16509, 14618] },
  { id: 'google-cloud', name: 'Google Cloud', asns: [15169, 396982] },
  { id: 'cloudflare', name: 'Cloudflare', asns: [13335] },
  { id: 'akamai', name: 'Akamai', asns: [20940, 16625] },
  { id: 'fastly', name: 'Fastly', asns: [54113] },
  { id: 'oracle-cloud', name: 'Oracle Cloud', asns: [31898] },
  { id: 'ibm-cloud', name: 'IBM Cloud', asns: [36351] }
]);
const RADAR = 'https://api.cloudflare.com/client/v4/radar';
const iso = value => {
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const clip = (value, max) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Radar outage annotations and traffic anomalies, grouped by cloud provider. */
export function groupCloudEvents(outages, anomalies, now = Date.now()) {
  const events = [];
  for (const o of outages || [])
    events.push({
      asns: (o.asns || []).map(Number),
      kind: 'outage',
      description: clip(o.description || o.outage?.outageCause || 'Internet outage', 300),
      start: iso(o.startDate),
      end: iso(o.endDate)
    });
  for (const a of anomalies || [])
    events.push({
      asns: [Number(a.asnDetails?.asn)].filter(Number.isFinite),
      kind: 'anomaly',
      description: clip(
        `Traffic anomaly${a.asnDetails?.name ? ` on ${a.asnDetails.name}` : ''}${a.status ? ` (${String(a.status).toLowerCase()})` : ''}`,
        300
      ),
      start: iso(a.startDate),
      end: iso(a.endDate)
    });
  return CLOUD_NETWORKS.map(network => {
    const mine = events
      .filter(e => e.asns.some(asn => network.asns.includes(asn)))
      .map(({ asns, ...e }) => ({ ...e, ongoing: !e.end || Date.parse(e.end) > now }))
      .sort((a, b) => Date.parse(b.start || 0) - Date.parse(a.start || 0))
      .slice(0, 5);
    return { ...network, active: mine.some(e => e.ongoing), events: mine };
  });
}

export async function cloudHealth(env = {}, fetcher = fetch, now = Date.now()) {
  const checkedAt = new Date(now).toISOString();
  const token = env.RADAR_API_TOKEN;
  if (!token)
    return {
      available: false,
      configured: false,
      reason: 'Radar feed not configured',
      providers: groupCloudEvents([], [], now),
      checkedAt
    };
  const since = new Date(now - 48 * 3600000).toISOString();
  const get = async (path, params, rows) => {
    const query = new URLSearchParams({ ...params, dateStart: since, format: 'JSON', limit: '100' });
    const data = JSON.parse(
      await upstream(`${RADAR}/${path}?${query}`, {
        fetcher,
        timeout: 8000,
        limit: 2 * 1024 * 1024,
        headers: { Authorization: `Bearer ${token}` }
      })
    );
    const list = rows(data.result);
    if (data.success !== true || !Array.isArray(list)) throw Error('Invalid Radar response');
    return list;
  };
  try {
    const [outages, anomalies] = await Promise.all([
      get('annotations/outages', {}, r => r?.annotations),
      get('traffic_anomalies', { status: 'VERIFIED' }, r => r?.trafficAnomalies)
    ]);
    return {
      available: true,
      configured: true,
      providers: groupCloudEvents(outages, anomalies, now),
      checkedAt
    };
  } catch {
    return {
      available: false,
      configured: true,
      reason: 'Cloudflare Radar unavailable',
      providers: groupCloudEvents([], [], now),
      checkedAt
    };
  }
}
