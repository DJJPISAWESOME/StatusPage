// Browser tests never reach the real internet. The Board and dashboard diagnostics probe
// public DNS-over-HTTPS resolvers and well-known endpoints; answer those locally so results
// do not depend on the test machine's network (WebKit reports blocked CORS requests as page errors).
import { RESOLVERS, ENDPOINTS } from '../public/diagnostics.js';

const hosts = new Set([...RESOLVERS, ...ENDPOINTS].map(target => new URL(target.url).host));

export async function stubExternalProbes(context) {
  await context.route(
    url => hosts.has(url.host),
    route =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: '{"Status":0,"Answer":[]}'
      })
  );
}
