// Upstreams read from live BGP data. RIPE RIS route collectors peer with hundreds of
// networks; the looking glass returns the AS path each of them currently uses to reach a
// prefix. The AS immediately before the origin in those paths is the origin's upstream.
import { upstream } from './security.js';
import { cachedJSON } from './weather.js';

const RIPE = 'https://stat.ripe.net/data';
// Like the other network caches, never trust an entry older than its lifetime.
const fresh = (cache, ttl) =>
  cache && {
    async match(request) {
      const hit = await cache.match(request).catch(() => null);
      if (!hit) return null;
      try {
        const value = await hit.clone().json();
        return Date.now() - Date.parse(value.fetchedAt) < ttl * 1000 ? hit : null;
      } catch {
        return null;
      }
    },
    put: (request, response) => cache.put(request, response)
  };
const asNumber = value => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 4294967295 ? n : null;
};

/** AS numbers along a path with prepends collapsed; null for AS-sets or malformed paths. */
export function pathASNs(text) {
  const hops = [];
  for (const token of String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)) {
    if (!/^\d+$/.test(token)) return null;
    const asn = asNumber(token);
    if (asn == null) return null;
    if (hops.at(-1) !== asn) hops.push(asn);
  }
  return hops.length ? hops : null;
}

/**
 * Upstreams of `origin` in looking-glass rows, counted by the collector peers whose path
 * uses them. Without an origin, the most common last hop is taken as the origin.
 * Single-peer neighbours are dropped once enough peers report, so a leaked or unusual
 * path does not appear as a provider.
 */
export function upstreamsFromPaths(rows, origin = null) {
  const paths = rows.map(row => pathASNs(row?.as_path)).filter(Boolean);
  if (origin == null) {
    const last = new Map();
    for (const hops of paths) last.set(hops.at(-1), (last.get(hops.at(-1)) || 0) + 1);
    origin = [...last].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  const counts = new Map();
  let peers = 0;
  for (const hops of paths) {
    if (hops.at(-1) !== origin) continue;
    peers++;
    if (hops.length > 1) counts.set(hops.at(-2), (counts.get(hops.at(-2)) || 0) + 1);
  }
  const upstreams = [...counts]
    .map(([asn, seen]) => ({ asn, peers: seen }))
    .filter(item => peers <= 5 || item.peers >= 2)
    .sort((a, b) => b.peers - a.peers || a.asn - b.asn)
    .slice(0, 8);
  return { origin, peers, upstreams };
}

async function read(path, fetcher) {
  const data = JSON.parse(
    await upstream(`${RIPE}/${path}`, { fetcher, timeout: 9000, limit: 6 * 1024 * 1024 })
  );
  if (data.status !== 'ok' || !data.data) throw Error('Invalid RIPE response');
  return data.data;
}
const lookingGlass = (resource, fetcher) =>
  read(`looking-glass/data.json?resource=${encodeURIComponent(resource)}`, fetcher).then(data =>
    (Array.isArray(data.rrcs) ? data.rrcs : []).flatMap(rrc => (Array.isArray(rrc?.peers) ? rrc.peers : []))
  );

/** Prefixes an ASN originates now and their upstreams in current BGP paths. Cached 10 minutes. */
export function bgpForASN(asn, fetcher = fetch, cache = globalThis.caches?.default) {
  return cachedJSON(
    `bgp-v1/as/${asn}`,
    600,
    async () => {
      const since = new Date(Math.floor(Date.now() / 3600000) * 3600000 - 8 * 3600000)
        .toISOString()
        .slice(0, 19);
      const announced = await read(
        `announced-prefixes/data.json?resource=AS${asn}&starttime=${since}`,
        fetcher
      );
      const prefixes = (Array.isArray(announced.prefixes) ? announced.prefixes : [])
        .map(p => p?.prefix)
        .filter(p => typeof p === 'string' && /^[0-9a-f:.]+\/\d{1,3}$/i.test(p))
        .slice(0, 4);
      const rows = (await Promise.all(prefixes.map(prefix => lookingGlass(prefix, fetcher)))).flat();
      return { available: true, prefixes, ...upstreamsFromPaths(rows, asn) };
    },
    fresh(cache, 600)
  );
}

/** The covering network block of an address: /24 for IPv4, /48 for IPv6. Never the full address. */
export function addressBlock(ip) {
  const text = String(ip || '').trim();
  const v4 = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return v4.slice(1).every(n => Number(n) <= 255) ? `${v4[1]}.${v4[2]}.${v4[3]}.0` : null;
  if (!/^[0-9a-f:]+$/i.test(text) || !text.includes(':')) return null;
  const [head, tail = null] = text.split('::');
  if (text.split('::').length > 2) return null;
  const left = head ? head.split(':') : [],
    right = tail ? tail.split(':') : [];
  const groups =
    tail === null ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return `${groups
    .slice(0, 3)
    .map(g => parseInt(g, 16).toString(16))
    .join(':')}::`;
}

/** The route this browser's address block is reached by: origin, prefix and upstreams. */
export function bgpForAddress(ip, fetcher = fetch, cache = globalThis.caches?.default) {
  const block = addressBlock(ip);
  if (!block) return Promise.resolve(null);
  return cachedJSON(
    `bgp-v1/ip/${block}`,
    600,
    async () => {
      const rows = await lookingGlass(block, fetcher);
      const prefix =
        rows.map(r => r?.prefix).find(p => typeof p === 'string' && /^[0-9a-f:.]+\/\d{1,3}$/i.test(p)) ||
        null;
      return { available: true, block, prefix, ...upstreamsFromPaths(rows) };
    },
    fresh(cache, 600)
  );
}
