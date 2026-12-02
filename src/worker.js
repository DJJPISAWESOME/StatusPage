import { SERVICES } from './catalog.js';
import { json, HttpError, readLimited, verifyHmac, secretMap, equalSecret, coordinates } from './security.js';
import { visitorLocation, geocode } from './weather.js';
import { radioMetadata } from './radio.js';
import { networkNames, WATCHED_ASNS } from './network-watch.js';
import { addressBlock } from './bgp.js';
import { runJob } from './jobs.js';
import { verifyHeartbeat, heartbeatKey } from './local-monitor.js';
export { StatusHub } from './hub.js';
export { Jobs } from './jobs.js';
const hub = env => env.STATUS_HUB.get(env.STATUS_HUB.idFromName('global-v2'));
const PUBLIC_HEADERS = {
  'Cache-Control': 'public, max-age=30',
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  Vary: 'Accept-Encoding'
};
async function publicStatus(request, env, cache = globalThis.caches?.default) {
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: { ...PUBLIC_HEADERS, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' }
    });
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
  const key = new Request('https://signal-cache.invalid/public-v1');
  const hit = cache && (await cache.match(key));
  if (hit)
    return new Response(hit.body, {
      status: 200,
      headers: { ...Object.fromEntries(hit.headers), ...PUBLIC_HEADERS }
    });
  const data = await (await hub(env).fetch('https://hub/public')).json();
  const response = json(data, 200, PUBLIC_HEADERS);
  if (cache) await cache.put(key, response.clone());
  return response;
}
async function heartbeat(request, env) {
  if (request.method !== 'POST') throw new HttpError(405, 'POST required');
  if (!heartbeatKey(env)) throw new HttpError(503, 'Heartbeats are not set up');
  if (
    env.API_LIMITER &&
    !(await env.API_LIMITER.limit({ key: `heartbeat:${request.headers.get('CF-Connecting-IP') || 'local'}` }))
      .success
  )
    return json({ error: 'Too many requests. Try again shortly.' }, 429, { 'Retry-After': '60' });
  const body = await readLimited(request, 65536);
  const timestamp = await verifyHeartbeat(request.headers, body, heartbeatKey(env));
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  return hub(env).fetch('https://hub/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ timestamp, payload })
  });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    // Only /api/* reaches the Worker (run_worker_first); this covers local runs without it.
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      // The public status page's data: for anyone, from anywhere (no cookies, no secrets), cached
      // briefly at each Cloudflare location so a crowd of families costs one Durable Object read.
      if (path === '/api/public') return await publicStatus(request, env);
      // The district's local server checking in (signed; see src/local-monitor.js).
      if (path === '/api/heartbeat') return await heartbeat(request, env);
      const isHook = path.startsWith('/api/webhooks/');
      if (!isHook && request.method !== 'GET') throw new HttpError(405, 'Method not allowed');
      if (!isHook && request.headers.get('Origin') && request.headers.get('Origin') !== url.origin)
        throw new HttpError(403, 'Cross-origin requests are not allowed');
      if (!isHook && request.headers.get('Sec-Fetch-Site') === 'cross-site')
        throw new HttpError(403, 'Cross-site requests are not allowed');
      if (
        env.API_LIMITER &&
        !(
          await env.API_LIMITER.limit({
            key: `${isHook ? 'hook' : 'api'}:${request.headers.get('CF-Connecting-IP') || 'local'}`
          })
        ).success
      )
        return json({ error: 'Too many requests. Try again shortly.' }, 429, { 'Retry-After': '60' });
      if (path === '/api/location') return json(visitorLocation(request.cf));
      if (path === '/api/status') return hub(env).fetch('https://hub/snapshot');
      if (path === '/api/live') {
        if (request.headers.get('Origin') !== url.origin)
          throw new HttpError(403, 'Same-origin WebSocket required');
        return hub(env).fetch(new Request('https://hub/ws', request));
      }
      if (path === '/api/history') {
        const service = url.searchParams.get('service') || '',
          days = Number(url.searchParams.get('days') || 7),
          status = url.searchParams.get('status') || '',
          before = Number(url.searchParams.get('before') || 0);
        if (
          (service && !SERVICES.some(s => s.id === service)) ||
          ![1, 7, 30].includes(days) ||
          !['', 'operational', 'degraded', 'outage', 'maintenance', 'unknown'].includes(status) ||
          !Number.isSafeInteger(before) ||
          before < 0
        )
          throw new HttpError(400, 'Invalid history filter');
        return hub(env).fetch(
          `https://hub/history?${new URLSearchParams({ service, days, status, before })}`
        );
      }
      // Routes that fetch and parse large upstream responses run as jobs (src/jobs.js).
      const point = () => coordinates(url.searchParams.get('lat'), url.searchParams.get('lon'));
      if (path === '/api/weather') return json(await runJob(env, 'weather', point()));
      if (path === '/api/routing-security') {
        // Only for the networks Signal watches, so the route cannot be used to query anything.
        const asn = Number(url.searchParams.get('asn'));
        if (!WATCHED_ASNS.includes(asn)) throw new HttpError(400, 'Unknown network');
        return json(await runJob(env, 'routing-security', { asn: String(asn) }));
      }
      if (path === '/api/closings') return json(await runJob(env, 'closings', {}));
      if (path === '/api/cloud-health') return json(await runJob(env, 'cloud-health', {}));
      if (path === '/api/kev') return json(await runJob(env, 'kev', {}));
      if (path === '/api/power') {
        const region = url.searchParams.get('region') || '';
        if (region && region !== 'RI') throw new HttpError(400, 'Invalid power region');
        return json(await runJob(env, 'power', { ...point(), region }));
      }
      if (path === '/api/places') return json({ results: await geocode(url.searchParams.get('q')) });
      if (path === '/api/radio') return json(await radioMetadata(url.searchParams.get('station')));
      if (path === '/api/ping') return json({ time: Date.now() });
      if (path === '/api/news') return json(await runJob(env, 'news'));
      if (path === '/api/asn-names') return json(await networkNames(url.searchParams.get('asns')));
      if (path === '/api/network-watch-page')
        return json(
          await runJob(
            env,
            'network-watch-page',
            Object.fromEntries(
              ['kind', 'asn', 'page', 'at'].map(key => [key, url.searchParams.get(key) || ''])
            )
          )
        );
      if (path === '/api/network-watch') return json(await runJob(env, 'network-watch'));
      // Only the visitor's /24 or /48 block leaves the Worker; never the full address.
      if (path === '/api/network-route')
        return json(
          await runJob(env, 'network-route', {
            asn: request.cf?.asn,
            organization: request.cf?.asOrganization,
            ip: addressBlock(request.headers.get('CF-Connecting-IP'))
          })
        );
      if (path === '/api/network')
        return json({
          ipVersion: request.headers.get('CF-Connecting-IP')
            ? request.headers.get('CF-Connecting-IP').includes(':')
              ? 'IPv6'
              : 'IPv4'
            : null,
          colo: request.cf?.colo || null,
          country: request.cf?.country || null,
          region: request.cf?.region || null,
          protocol: request.cf?.httpProtocol || null,
          tls: request.cf?.tlsVersion || null,
          asOrganization: request.cf?.asOrganization || null,
          asn: request.cf?.asn || null
        });
      if (isHook) {
        if (request.method !== 'POST') throw new HttpError(405, 'POST required');
        const match = path.match(/^\/api\/webhooks\/(signed|statuspage)\/([a-z0-9-]+)$/);
        if (!match || !SERVICES.some(s => s.id === match[2])) throw new HttpError(404, 'Unknown integration');
        const [, kind, service] = match;
        // Workers limit inbound transfer separately; this application caps decoded bytes.
        const body = await readLimited(request, 65536);
        let receipt;
        if (kind === 'signed') {
          const proof = await verifyHmac(request, body, secretMap(env.WEBHOOK_SECRETS)[service]);
          receipt = proof.id;
        } else {
          if (!(await equalSecret(url.searchParams.get('token'), secretMap(env.STATUSPAGE_TOKENS)[service])))
            throw new HttpError(401, 'Invalid callback token');
          // The native provider doesn't sign these notifications. Treat only as a refresh hint.
          // One refresh per service per 30-second bucket; payload cannot set status or a fetch URL.
          receipt = `native-${Math.floor(Date.now() / 30000)}`;
        }
        return hub(env).fetch('https://hub/invalidate', {
          method: 'POST',
          body: JSON.stringify({ service, receipt })
        });
      }
      throw new HttpError(404, 'Not found');
    } catch (error) {
      return json(
        { error: error instanceof HttpError ? error.message : 'Service temporarily unavailable' },
        error instanceof HttpError ? error.status : 503
      );
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      hub(env)
        .fetch('https://hub/refresh')
        .then(r => {
          if (!r.ok) throw new Error('Status refresh failed');
        })
    );
  }
};
