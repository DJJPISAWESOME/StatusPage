// Real workerd + SQLite. Upstreams intentionally fail; unknown must stay unknown.
import assert from 'node:assert/strict';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHmac } from 'node:crypto';
await mkdir('artifacts', { recursive: true });
const persistence = await mkdtemp(resolve('artifacts/runtime-'));
const secret = 'runtime-test-secret-not-for-production-123456';
const heartbeatKey = 'runtime-heartbeat-key-not-for-production-123456';
const options = convertV4MiniflareOptions({
  host: '127.0.0.1',
  port: 0,
  workers: [
    {
      name: 'signal',
      modules: true,
      scriptPath: 'artifacts/worker/worker.js',
      compatibilityDate: '2026-09-01',
      // The built web app, as wrangler.jsonc deploys it (npm run build writes web/dist).
      assets: {
        directory: 'web/dist',
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true, static_routing: { user_worker: ['/api/*'] } }
      },
      durableObjects: {
        STATUS_HUB: { className: 'StatusHub', useSQLite: true },
        JOBS: { className: 'Jobs', useSQLite: true }
      },
      bindings: {
        WEBHOOK_SERVICES: '',
        WEBHOOK_SECRETS: JSON.stringify({ cloudflare: secret }),
        LOCAL_HEARTBEAT_KEY: heartbeatKey
      },
      outboundService: () => new Response('Test upstream unavailable', { status: 503 })
    }
  ]
});
options.resourcePersistencePath = persistence;
let mf = new Miniflare(options),
  watchdog;
try {
  // Static assets: the web app and its version file; the earlier UI's /v/ hot-swap route is gone.
  const page = await mf.dispatchFetch('https://signal.test/');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<div id="app"><\/div>/);
  assert.match(html, /src="\/assets\/index-[\w-]+\.js"/);
  assert.match(
    (await (await mf.dispatchFetch('https://signal.test/version.json')).json()).version,
    /^[0-9a-f]{16}$/
  );
  const old = await mf.dispatchFetch('https://signal.test/v/0123456789abcdef/app.js');
  assert.equal(old.status, 404);
  await old.arrayBuffer();
  const geo = await mf.dispatchFetch('https://signal.test/api/location', {
    cf: { latitude: '41.82', longitude: '-71.41', city: 'Providence', regionCode: 'RI' }
  });
  assert.equal((await geo.json()).source, 'cloudflare');
  const data = await (await mf.dispatchFetch('https://signal.test/api/status')).json();
  assert.equal(data.services.length, 34);
  const live = await mf.dispatchFetch('https://signal.test/api/live', {
    headers: { Upgrade: 'websocket', Origin: 'https://signal.test' }
  });
  assert.equal(live.status, 101);
  live.webSocket.accept();
  const update = await Promise.race([
    new Promise(resolve =>
      live.webSocket.addEventListener('message', e => {
        if (e.data !== 'pong') {
          const d = JSON.parse(e.data);
          if (d.updatedAt) resolve(d);
        }
      })
    ),
    new Promise((_, reject) => {
      watchdog = setTimeout(() => reject(Error('No broadcast')), 10000);
    })
  ]);
  clearTimeout(watchdog);
  assert.equal(
    update.services.every(s => s.status === 'unknown'),
    true
  );
  live.webSocket.close(1000);
  // Heavy routes run in the Jobs Durable Object; failed feeds are reported, never hidden.
  const news = await mf.dispatchFetch('https://signal.test/api/news');
  assert.equal(news.status, 200);
  const newsBody = await news.json();
  assert.equal(newsBody.sources.length >= 15, true);
  assert.equal(
    newsBody.sources.every(s => !s.ok),
    true
  );
  const kev = await (await mf.dispatchFetch('https://signal.test/api/kev')).json();
  assert.equal(kev.available, false);
  const history = await (await mf.dispatchFetch('https://signal.test/api/history?days=1')).json();
  assert.equal(history.rows.length, 34);
  assert.equal(
    history.rows.every(r => r.reason === 'source_error'),
    true
  );
  const path = '/api/webhooks/signed/cloudflare',
    body = '{}',
    stamp = String(Math.floor(Date.now() / 1000)),
    id = 'runtime-event-123';
  const signature = createHmac('sha256', secret).update(`${stamp}.${id}.${path}.${body}`).digest('hex');
  const post = () =>
    mf.dispatchFetch('https://signal.test' + path, {
      method: 'POST',
      body,
      headers: { 'X-Signal-Timestamp': stamp, 'X-Signal-Id': id, 'X-Signal-Signature': 'sha256=' + signature }
    });
  assert.equal((await (await post()).json()).duplicate, false);
  // The local server's heartbeat: signed, stored in SQLite, and the public summary it carries.
  const beat = JSON.stringify({
    v: 1,
    version: 'runtime',
    uptimeSeconds: 1,
    health: { status: 'ok' },
    public: {
      generatedAt: new Date().toISOString(),
      timeZone: 'America/New_York',
      components: [{ name: 'Wi-Fi', state: 'operational', since: null, until: null }],
      buildings: [],
      planned: [],
      updates: []
    }
  });
  const beatStamp = String(Math.floor(Date.now() / 1000));
  const heartbeat = sig =>
    mf.dispatchFetch('https://signal.test/api/heartbeat', {
      method: 'POST',
      body: beat,
      headers: { 'X-Signal-Timestamp': beatStamp, 'X-Signal-Signature': sig }
    });
  assert.equal((await heartbeat('sha256=' + '0'.repeat(64))).status, 401);
  const beatSig = 'sha256=' + createHmac('sha256', heartbeatKey).update(`${beatStamp}.${beat}`).digest('hex');
  assert.equal((await (await heartbeat(beatSig)).json()).public, 'stored');
  assert.equal((await heartbeat(beatSig)).status, 409);
  // Song requests were removed; the old endpoints must not answer.
  assert.equal((await mf.dispatchFetch('https://signal.test/api/requests')).status, 404);
  await mf.dispose();
  mf = new Miniflare(options);

  assert.equal((await (await post()).json()).duplicate, true);
  const after = await (await mf.dispatchFetch('https://signal.test/api/status')).json();
  assert.equal(after.webhookActivity.cloudflare.count, 1);
  const publicPage = await mf.dispatchFetch('https://signal.test/api/public');
  assert.equal(publicPage.headers.get('Access-Control-Allow-Origin'), '*');
  const publicData = await publicPage.json();
  assert.equal(publicData.delayed, false);
  assert.equal(publicData.components[0].name, 'Wi-Fi');
  assert.equal(after.localMonitor.state, 'ok');
  const persisted = await (
    await mf.dispatchFetch('https://signal.test/api/history?service=cloudflare')
  ).json();
  assert.ok(persisted.rows.length > 0);
  console.log(
    'Runtime passed: web app assets, visitor geo, collection, WebSocket, jobs Durable Object, SQL history, authenticated webhook deduplication across restart, signed heartbeat and public summary.'
  );
} finally {
  clearTimeout(watchdog);
  await mf.dispose();
  await rm(persistence, { recursive: true, force: true });
}
