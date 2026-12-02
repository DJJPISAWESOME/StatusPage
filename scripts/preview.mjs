// Local preview with synthetic data: serves the built app (web/dist, from npm run build:web) and
// fixture answers for every /api/* route. Also the API for the web app's dev server and browser
// tests (web/tests/api-server.mjs). Preview data is never live status.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import {
  fixtureStatus,
  fixtureWeather,
  fixtureNetworkWatch,
  fixtureNetworkRoute,
  fixtureNews,
  fixtureClosings,
  fixtureRoutingSecurity,
  fixtureCloudHealth,
  fixtureKev,
  fixtureHistory,
  fixtureLocal
} from '../test/fixtures.mjs';
import { fixturePublic, fixtureMonitor } from '../test/public-fixtures.mjs';
const root = resolve('web/dist');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png'
};
// The deployed headers (CSP and friends) from web/dist/_headers, minus upgrade-insecure-requests,
// which would turn this plain-http preview into https requests.
const headers = existsSync(resolve(root, '_headers'))
  ? Object.fromEntries(
      readFileSync(resolve(root, '_headers'), 'utf8')
        .split('\n')
        .filter(line => /^\s+[\w-]+: /.test(line))
        .map(line => {
          const [name, ...value] = line.trim().split(': ');
          return [name, value.join(': ').replace(/;?\s*upgrade-insecure-requests/, '')];
        })
    )
  : {};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let data;
  if (url.pathname === '/api/status')
    data = { ...fixtureStatus(), localMonitor: fixtureMonitor(url.searchParams.get('monitor') || 'ok') };
  // The public status page; ?scenario=calm|problem|planned|delayed|empty.
  else if (url.pathname === '/api/public') data = fixturePublic(url.searchParams.get('scenario') || 'calm');
  else if (url.pathname === '/api/location')
    data = {
      latitude: 41.82,
      longitude: -71.41,
      label: 'Providence, RI',
      source: 'cloudflare',
      timezone: 'America/New_York'
    };
  else if (url.pathname === '/api/weather') data = fixtureWeather();
  else if (url.pathname === '/api/history')
    data = fixtureHistory({
      days: Number(url.searchParams.get('days') || 7),
      service: url.searchParams.get('service') || '',
      status: url.searchParams.get('status') || '',
      before: Number(url.searchParams.get('before') || 0)
    });
  else if (url.pathname === '/api/network-watch') data = fixtureNetworkWatch();
  else if (url.pathname === '/api/network-route') data = fixtureNetworkRoute();
  else if (url.pathname === '/api/network')
    data = {
      colo: 'BOS',
      country: 'US',
      region: 'Rhode Island',
      asn: 64500,
      asOrganization: 'Example network',
      protocol: 'HTTP/2',
      tls: 'TLSv1.3'
    };
  else if (url.pathname === '/api/power')
    data = {
      available: true,
      active: true,
      count: 42,
      countKind: 'customers',
      region: 'RI',
      provider: 'Rhode Island Energy',
      scope: 'Warren & Bristol, RI',
      towns: [
        { name: 'Warren', count: 12 },
        { name: 'Bristol', count: 30 }
      ],
      locationsAvailable: true,
      locations: [
        { latitude: 41.73, longitude: -71.28, count: 12, town: 'WARREN' },
        { latitude: 41.68, longitude: -71.27, count: 30, town: 'BRISTOL' }
      ],
      mapUrl: 'https://outagemap.rienergy.com/OMAP',
      checkedAt: new Date().toISOString()
    };
  else if (url.pathname === '/api/ping') data = { time: Date.now() };
  else if (url.pathname === '/api/news') data = fixtureNews();
  else if (url.pathname === '/api/closings') data = fixtureClosings();
  else if (url.pathname === '/api/cloud-health') data = fixtureCloudHealth();
  else if (url.pathname === '/api/kev') data = fixtureKev();
  // The Rust server's local checks (the Worker has no such route). ?scenario=battery|calm picks a
  // variant for the browser tests; ?scenario=off answers 404 like the Worker.
  else if (url.pathname === '/api/local' && url.searchParams.get('scenario') !== 'off')
    data = fixtureLocal(url.searchParams.get('scenario') || 'default');
  else if (url.pathname === '/api/routing-security') data = fixtureRoutingSecurity();
  else if (url.pathname === '/api/places')
    data = {
      results: [
        {
          latitude: 41.49,
          longitude: -71.31,
          label: 'Newport, Rhode Island, US',
          source: 'manual',
          timezone: 'America/New_York'
        }
      ]
    };
  if (data) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
    return;
  }
  if (url.pathname === '/api/local') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":"Not found"}');
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"error":"Static design preview — live updates require Wrangler"}');
    return;
  }
  try {
    const file = resolve(
      root,
      '.' +
        decodeURIComponent(
          url.pathname === '/' ? '/index.html' : url.pathname === '/public' ? '/public.html' : url.pathname
        )
    );
    if (!file.startsWith(root + sep) || /\/_(headers|routes\.json)$/.test(file)) throw Error();
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': types[extname(file)] || 'text/plain' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(existsSync(root) ? 'Not found' : 'Not found: build the app first (npm run build:web)');
  }
});
const port = Number(process.env.PORT || 4173);
server.listen(port, '127.0.0.1', () =>
  console.log(`Synthetic preview: http://127.0.0.1:${port} — never use preview data as live status.`)
);
