// Routing security for a network Signal watches, from RIPEstat:
// - registration: the AS number's registry record;
// - RPKI: the route authorizations (ROAs) published for the AS, and whether each prefix it
//   announces validates against them;
// - IRR: whether the routing registries hold a route object for each authorized prefix with
//   this AS as origin (many providers filter on these).
// Launch control shows these before and after a network is announced. One RIPEstat call per
// prefix, so prefixes are capped; the answer is cached for an hour.
import { upstream } from './security.js';

const RIPE = 'https://stat.ripe.net/data';
const PREFIX = /^[0-9a-f:.]+\/\d{1,3}$/i;
const MAX_PREFIXES = 6;

async function read(path, fetcher) {
  const data = JSON.parse(
    await upstream(`${RIPE}/${path}`, { fetcher, timeout: 9000, limit: 4 * 1024 * 1024 })
  );
  if (data.status !== 'ok' || !data.data) throw Error('Invalid RIPE response');
  return data.data;
}
const field = (record, key) => record.find(row => row?.key?.toLowerCase() === key)?.value ?? null;

/** Registry name, AS name and registration date from RIPEstat's whois records. */
export function parseRegistration(whois) {
  const record = (whois?.records || []).find(r => Array.isArray(r) && field(r, 'asnumber'));
  if (!record) return null;
  return {
    name: field(record, 'asname'),
    registered: field(record, 'regdate'),
    registry: field(record, 'source')
  };
}

/** Route objects in the routing registries for exactly this prefix, with their origin. */
export function parseRouteObjects(whois, prefix) {
  return (whois?.irr_records || [])
    .filter(Array.isArray)
    .map(r => ({
      route: field(r, 'route') || field(r, 'route6'),
      origin: Number(field(r, 'origin')) || null,
      source: field(r, 'source')
    }))
    .filter(o => o.route === prefix);
}

export async function routingSecurity(asn, fetcher = fetch) {
  const checkedAt = new Date().toISOString();
  const [whois, roas, announced] = await Promise.all([
    read(`whois/data.json?resource=AS${asn}`, fetcher).catch(() => null),
    read(`rpki-roas/data.json?resource=AS${asn}`, fetcher).catch(() => null),
    read(`announced-prefixes/data.json?resource=AS${asn}`, fetcher).catch(() => null)
  ]);
  const authorized = (Array.isArray(roas?.roas) ? roas.roas : [])
    .filter(r => Number(r?.asn) === asn && PREFIX.test(r?.prefix || ''))
    .map(r => ({ prefix: r.prefix, maxLength: Number(r.maxLength) || null }))
    .slice(0, MAX_PREFIXES);
  const prefixes = (Array.isArray(announced?.prefixes) ? announced.prefixes : [])
    .map(p => p?.prefix)
    .filter(p => typeof p === 'string' && PREFIX.test(p))
    .slice(0, MAX_PREFIXES);
  const [irr, rpki] = await Promise.all([
    Promise.all(
      authorized.map(async ({ prefix }) => {
        try {
          const objects = parseRouteObjects(
            await read(`whois/data.json?resource=${prefix}`, fetcher),
            prefix
          );
          return { prefix, available: true, objects, matches: objects.some(o => o.origin === asn) };
        } catch {
          return { prefix, available: false, objects: [], matches: false };
        }
      })
    ),
    Promise.all(
      prefixes.map(async prefix => {
        try {
          const data = await read(`rpki-validation/data.json?resource=AS${asn}&prefix=${prefix}`, fetcher);
          const status = String(data.status || 'unknown').toLowerCase();
          return {
            prefix,
            status: /^valid$/.test(status) ? 'valid' : /invalid/.test(status) ? 'invalid' : 'unknown'
          };
        } catch {
          return { prefix, status: 'unavailable' };
        }
      })
    )
  ]);
  return {
    asn,
    available: !!(whois || roas || announced),
    registration: parseRegistration(whois),
    roasAvailable: !!roas,
    roas: authorized,
    irr,
    announcedAvailable: !!announced,
    announced: rpki,
    checkedAt,
    fetchedAt: checkedAt
  };
}
