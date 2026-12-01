import { upstream, HttpError } from './security.js';
import { cachedJSON } from './weather.js';
import { bgpForASN, bgpForAddress } from './bgp.js';
// Networks on the Network channel and dashboard. A network with `launch` is being brought up:
// until RIPE RIS route collectors see it announce routes it is shown as "launch pending"
// instead of as a monitoring gap. Its upstreams are read from live BGP paths, so none need
// to be configured. `upstreams` may optionally list expected providers: before launch,
// incident reports naming them are shown; after launch, any BGP does not show are flagged.
// `replaces` lists networks that stop being monitored once the launched network is announced.
export const NETWORKS = Object.freeze([
  { asn: 25710 },
  { asn: 32145 },
  { asn: 402280, launch: { upstreams: [], replaces: [25710, 32145] } } // Upstreams to be determined.
]);
export const WATCHED_ASNS = NETWORKS.map(n => n.asn);
/** Adds launch state from configuration (not cached, so edits apply on the next refresh). */
export function withLaunch(network, config = NETWORKS.find(n => n.asn === network.asn)) {
  if (!config?.launch) return network;
  const seen = network.bgp?.available ? network.bgp.peers > 0 : null;
  const phase =
    network.announced === true || seen === true
      ? 'live'
      : network.announced === false || seen === false
        ? 'pending'
        : 'unknown';
  return {
    ...network,
    launch: { phase, planned: asns(config.launch.upstreams), replaces: asns(config.launch.replaces) }
  };
}
import { buildNetworkReport } from '../shared/network-report.js';
export { inNorthAmerica, upstreamMatches } from '../shared/network-report.js';
const asns = list => [...new Set((list || []).map(Number).filter(x => Number.isSafeInteger(x) && x > 0))];
// Reject over-age cache entries even if an intermediary returns them beyond their TTL.
async function networkCached(key, ttl, task, cache) {
  const freshCache = cache
    ? {
        async match(request) {
          let hit;
          try {
            hit = await cache.match(request);
          } catch {
            return null;
          }
          if (!hit) return null;
          try {
            const value = await hit.clone().json();
            return Number.isFinite(Date.parse(value.fetchedAt)) &&
              Date.now() - Date.parse(value.fetchedAt) < ttl * 1000
              ? hit
              : null;
          } catch {
            return null;
          }
        },
        async put(request, response) {
          try {
            await cache.put(request, response);
          } catch {}
        }
      }
    : null;
  return cachedJSON(key, ttl, task, freshCache);
}
const iso = value => {
  if (!value) return null;
  const text = String(value);
  const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(text) ? text : `${text}Z`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
const latestISO = (...values) => {
  const times = values.map(iso).filter(Boolean).map(Date.parse);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
};
export function normalizeRadar(kind, event, info = []) {
  const arrays =
    kind === 'outages'
      ? ['asns', 'locations', 'asnsDetails']
      : kind === 'leaks'
        ? ['leak_seg', 'countries']
        : ['victim_asns', 'victim_countries'];
  if (
    !event ||
    event.id == null ||
    !Array.isArray(info) ||
    arrays.some(key => event[key] != null && !Array.isArray(event[key]))
  )
    throw Error('Invalid Radar response');
  const involved = asns(
    kind === 'outages'
      ? event.asns
      : kind === 'leaks'
        ? [event.leak_asn, ...(event.leak_seg || [])]
        : [event.hijacker_asn, ...(event.victim_asns || [])]
  );
  const names = Object.fromEntries(
    [...info, ...(event.asnsDetails || [])]
      .filter(n => involved.includes(Number(n.asn)) && (n.org_name || n.name))
      .map(n => [n.asn, n.org_name || n.name])
  );
  if (kind === 'outages')
    return {
      actorASN: null,
      victimASNs: [],
      lastSeen: iso(event.endDate || event.startDate),
      endAt: iso(event.endDate),
      names,
      id: `outage-${event.id}`,
      type: event.eventType === 'TRAFFIC_ANOMALY' ? 'Traffic anomaly' : 'Internet outage',
      description: String(event.description || 'Reported Internet disruption').slice(0, 600),
      asns: asns(event.asns),
      countries: event.locations || [],
      start: iso(event.startDate),
      state: event.endDate ? 'Ended' : 'No end reported',
      url: 'https://radar.cloudflare.com/outage-center'
    };
  const leak = kind === 'leaks';
  return {
    actorASN: asns([leak ? event.leak_asn : event.hijacker_asn])[0] || null,
    victimASNs: leak ? [] : asns(event.victim_asns),
    lastSeen: leak
      ? latestISO(event.max_ts, event.detected_ts, event.min_ts)
      : latestISO(event.max_hijack_ts, event.max_msg_ts, event.min_hijack_ts),
    confidence: leak ? null : Number.isFinite(event.confidence_score) ? event.confidence_score : null,
    prefixCount: leak
      ? (event.prefix_count ?? null)
      : Array.isArray(event.prefixes)
        ? event.prefixes.length
        : null,
    names,
    id: `${kind}-${event.id}`,
    type: leak ? 'Route leak' : 'Potential route hijack',
    description: leak
      ? `AS${event.leak_asn} · ${event.prefix_count ?? 'Unknown'} prefixes`
      : `AS${event.hijacker_asn} · confidence ${event.confidence_score ?? 'unknown'}`,
    asns: asns(
      leak ? [event.leak_asn, ...(event.leak_seg || [])] : [event.hijacker_asn, ...(event.victim_asns || [])]
    ),
    countries: leak
      ? event.countries || []
      : [event.hijacker_country, ...(event.victim_countries || [])].filter(Boolean),
    start: iso(leak ? event.min_ts : event.min_hijack_ts),
    state: leak
      ? event.finished === true
        ? 'Ended'
        : event.finished === false
          ? 'Ongoing'
          : 'Unconfirmed'
      : event.is_stale
        ? 'Stale detection'
        : event.on_going_count > 0
          ? 'Ongoing'
          : 'No ongoing reports',
    url: 'https://radar.cloudflare.com/routing/anomalies'
  };
}
async function ripe(asn, fetcher, cache) {
  // One cache record per ASN keeps the cold request within the shared fetch/cache quota.
  const request = new Request(`https://signal-cache.invalid/network-ripe-v3/${asn}`);
  if (cache) {
    try {
      const hit = await cache.match(request);
      if (hit) {
        const value = await hit.json();
        if (
          value.asn === asn &&
          Array.isArray(value.upstream) &&
          Date.now() - Date.parse(value.fetchedAt) < 900000
        )
          return value;
      }
    } catch {}
  }
  async function read(endpoint) {
    const data = JSON.parse(
      await upstream(`https://stat.ripe.net/data/${endpoint}/data.json?resource=AS${asn}`, {
        fetcher,
        timeout: 8000
      })
    );
    if (data.status !== 'ok' || !data.data) throw Error('Invalid RIPE response');
    return data.data;
  }
  const [overview, neighbours] = await Promise.allSettled([read('as-overview'), read('asn-neighbours')]);
  const o = overview.status === 'fulfilled' ? overview.value : null,
    n = neighbours.status === 'fulfilled' ? neighbours.value : null;
  const rows = Array.isArray(n?.neighbours) ? n.neighbours : null,
    now = new Date().toISOString();
  const result = {
    asn,
    name: o?.holder || `AS${asn}`,
    routingAvailable: typeof o?.announced === 'boolean',
    announced: typeof o?.announced === 'boolean' ? o.announced : null,
    routingAt: iso(o?.query_endtime),
    neighboursAvailable: !!rows,
    neighboursStale: !!n?.query_endtime && Date.now() - Date.parse(iso(n.query_endtime)) > 48 * 3600000,
    upstream: rows ? asns(rows.filter(r => (r.type || r.position) === 'left').map(r => r.asn)) : [],
    uncertain: rows ? asns(rows.filter(r => r.type === 'uncertain').map(r => r.asn)) : [],
    neighboursAt: iso(n?.query_time || n?.query_endtime),
    neighboursFetchedAt: n ? now : null,
    fetchedAt: now
  };
  // Preserve independent source success, but never cache a partial failed observation.
  if (cache && result.routingAvailable && result.neighboursAvailable) {
    try {
      await cache.put(
        request,
        Response.json(result, { headers: { 'Cache-Control': 'public, max-age=900' } })
      );
    } catch {}
  }
  return result;
}

async function radarFeed(
  kind,
  asn,
  token,
  fetcher,
  cache,
  startPage = 1,
  at = Math.floor(Date.now() / 300000) * 300000
) {
  const unavailable = { kind, asn, available: false, events: [], limited: false, nextPage: null };
  if (!token) return { ...unavailable, reason: 'Radar feed not configured' };
  const events = [];
  let nextPage = startPage;
  try {
    for (let page = startPage; page < startPage + (startPage === 1 ? 1 : 2); page++) {
      const result = await networkCached(
        `network-radar-v5/${kind}/${asn || 'global'}/${at}/${page}`,
        300,
        async () => {
          const path = kind === 'outages' ? 'annotations/outages' : `bgp/${kind}/events`;
          const params = new URLSearchParams({
            dateStart: new Date(at - 7 * 86400000).toISOString(),
            dateEnd: new Date(at).toISOString(),
            format: 'JSON'
          });
          if (kind === 'outages') {
            params.set('limit', '100');
            params.set('offset', String((page - 1) * 100));
            if (asn) params.set('asn', String(asn));
          } else {
            params.set('per_page', '100');
            params.set('page', String(page));
            params.set('sortBy', 'TIME');
            params.set('sortOrder', 'DESC');
            if (asn) params.set('involvedAsn', String(asn));
            if (kind === 'hijacks') params.set('minConfidence', '8');
          }
          const data = JSON.parse(
            await upstream(`https://api.cloudflare.com/client/v4/radar/${path}?${params}`, {
              fetcher,
              timeout: 8000,
              headers: { Authorization: `Bearer ${token}` }
            })
          );
          const rows = kind === 'outages' ? data.result?.annotations : data.result?.events;
          if (data.success !== true || !Array.isArray(rows) || rows.some(row => !row || row.id == null))
            throw Error('Invalid Radar response');
          const limited =
            rows.length === 100 &&
            !(Number.isFinite(data.result_info?.total_count) && page * 100 >= data.result_info.total_count);
          return {
            events: rows.map(event => normalizeRadar(kind, event, data.result?.asn_info || [])),
            nextPage: limited ? page + 1 : null
          };
        },
        cache
      );
      events.push(...result.events);
      nextPage = result.nextPage;
      if (!nextPage)
        return {
          kind,
          asn,
          available: true,
          events,
          limited: false,
          nextPage: null,
          fetchedAt: result.fetchedAt
        };
    }
    return {
      kind,
      asn,
      available: true,
      events,
      limited: true,
      nextPage,
      fetchedAt: new Date().toISOString()
    };
  } catch (error) {
    // Only public diagnostic codes; never upstream bodies or authentication material.
    const http = error.message.match(/^Upstream HTTP (\d{3})$/)?.[1];
    const detail = /Too many (?:subrequests|API requests)/i.test(error.message)
      ? 'worker_request_limit'
      : http
        ? `http_${http}`
        : error.status === 413
          ? 'response_too_large'
          : error.name === 'AbortError'
            ? 'timeout'
            : error instanceof SyntaxError || error.message === 'Invalid Radar response'
              ? 'invalid_response'
              : 'request_failed';
    return {
      ...unavailable,
      events,
      limited: events.length > 0,
      nextPage,
      loadFailed: true,
      reason: 'Radar feed unavailable',
      detail
    };
  }
}

/** Prefers upstreams from current BGP paths over RIPE's slower neighbour summary. */
export function withBGP(network, bgp) {
  if (!bgp) return network;
  if (!bgp.available || !bgp.upstreams?.length) return { ...network, bgp };
  return {
    ...network,
    bgp,
    upstream: bgp.upstreams.map(u => u.asn),
    neighboursAvailable: true,
    neighboursStale: false,
    upstreamSource: 'bgp'
  };
}
/** Networks a launched network replaces; they leave the watch once it is announced. */
export function retiredBy(networks) {
  return asns(networks.filter(n => n.launch?.phase === 'live').flatMap(n => n.launch.replaces || []));
}
/**
 * The route this browser's address block is reached by in BGP: its origin AS and the
 * upstreams in front of it. Only the /24 (IPv4) or /48 (IPv6) block is sent to RIPE.
 */
export async function browserRoute(visitor, fetcher = fetch, cache = globalThis.caches?.default) {
  const asn = asns([visitor?.asn])[0] || null,
    organization = typeof visitor?.organization === 'string' ? visitor.organization.slice(0, 120) : null;
  const route = await bgpForAddress(visitor?.ip, fetcher, cache).catch(() => null);
  const origin = route?.origin || asn;
  return {
    available: !!route?.peers,
    asn: origin,
    organization: origin && origin === asn ? organization : null,
    block: route?.block || null,
    prefix: route?.prefix || null,
    peers: route?.peers ?? 0,
    upstreams: route?.upstreams || [],
    checkedAt: new Date().toISOString()
  };
}
export async function networkWatch(env = {}, fetcher = fetch, cache = globalThis.caches?.default) {
  const token = env.RADAR_API_TOKEN,
    kinds = ['outages', 'leaks', 'hijacks'],
    at = Math.floor(Date.now() / 300000) * 300000;
  const globalFeeds = Promise.all(kinds.map(kind => radarFeed(kind, 0, token, fetcher, cache, 1, at)));
  // Routing first: a launched network decides which others are still monitored.
  const all = await Promise.all(
    NETWORKS.map(async config => {
      // BGP paths are read only once RIPE reports the network announced; by then the networks it
      // replaces have left the watch, which keeps a cold request inside the subrequest limit.
      const base = await ripe(config.asn, fetcher, cache);
      const bgp =
        config.launch && base.announced === true
          ? await bgpForASN(config.asn, fetcher, cache).catch(() => ({ available: false }))
          : null;
      return withLaunch(withBGP(base, bgp), config);
    })
  );
  const retired = retiredBy(all),
    networks = all.filter(n => !retired.includes(n.asn));
  const [global, direct] = await Promise.all([
    globalFeeds,
    Promise.all(
      networks.map(n => Promise.all(kinds.map(kind => radarFeed(kind, n.asn, token, fetcher, cache, 1, at))))
    )
  ]);
  return buildNetworkReport(networks, [...global, ...direct.flat()], {
    checkedAt: new Date().toISOString(),
    radarConfigured: !!token,
    at,
    window: '7 days',
    source: 'Cloudflare Radar + RIPE RIS',
    retired
  });
}
export async function networkWatchPage(
  params,
  env = {},
  fetcher = fetch,
  cache = globalThis.caches?.default
) {
  const kind = params.get('kind'),
    asn = Number(params.get('asn')),
    page = Number(params.get('page')),
    at = Number(params.get('at'));
  if (
    !['outages', 'leaks', 'hijacks'].includes(kind) ||
    !params.has('asn') ||
    ![0, ...WATCHED_ASNS].includes(asn) ||
    !Number.isSafeInteger(page) ||
    page < 2 ||
    page > 25 ||
    !Number.isSafeInteger(at) ||
    at % 300000 !== 0 ||
    at < Date.now() - 86400000 ||
    at > Date.now() + 300000
  )
    throw new HttpError(400, 'Invalid network report page');
  return radarFeed(kind, asn, env.RADAR_API_TOKEN, fetcher, cache, page, at);
}

export async function networkNames(raw, fetcher = fetch, cache = globalThis.caches?.default) {
  if (!raw || !/^\d+(,\d+)*$/.test(raw)) throw new HttpError(400, 'Invalid ASN list');
  const ids = [...new Set(raw.split(',').map(Number))];
  if (ids.length > 20 || ids.some(id => !Number.isSafeInteger(id) || id < 1 || id > 4294967295))
    throw new HttpError(400, 'Invalid ASN list');
  const entries = await Promise.all(
    ids.map(async asn => {
      try {
        const data = await cachedJSON(
          `asn-name-v1/${asn}`,
          86400,
          async () => {
            const response = JSON.parse(
              await upstream(`https://stat.ripe.net/data/as-overview/data.json?resource=AS${asn}`, {
                fetcher,
                timeout: 8000
              })
            );
            if (response.status !== 'ok' || typeof response.data?.holder !== 'string')
              throw Error('Name unavailable');
            return { name: response.data.holder };
          },
          cache
        );
        return [asn, data.name];
      } catch {
        return [asn, null];
      }
    })
  );
  return { names: Object.fromEntries(entries) };
}
