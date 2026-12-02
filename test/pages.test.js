import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/api/[[path]].js';
import worker from '../src/worker.js';

test('Pages runs Functions only for the API', () => {
  const routes = JSON.parse(readFileSync(new URL('../web/public/_routes.json', import.meta.url)));
  assert.deepEqual(routes, { version: 1, include: ['/api/*'], exclude: [] });
});

test('the Worker serves the built web app and runs first only for the API', () => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url)));
  assert.equal(config.assets.directory, './web/dist');
  assert.deepEqual(config.assets.run_worker_first, ['/api/*']);
});

test('the Worker passes every non-API path to the static assets unchanged', async () => {
  const seen = [];
  const env = {
    ASSETS: { fetch: request => (seen.push(new URL(request.url).pathname), new Response('ok')) }
  };
  // /v/<version>/<module>.js was the earlier UI's hot swap; it is now an ordinary (missing) asset.
  const paths = ['/', '/version.json', '/assets/index-abc.js', '/v/0123456789abcdef/app.js'];
  for (const path of paths) await worker.fetch(new Request(`https://signal.example${path}`), env);
  assert.deepEqual(seen, paths);
});

test('Pages forwards the original API request and Worker response', async () => {
  const request = new Request('https://statuspage-273.pages.dev/api/live', {
    headers: { Origin: 'https://statuspage-273.pages.dev' }
  });
  const expected = new Response('ok');
  let forwarded;
  const response = await onRequest({
    request,
    env: {
      STATUS_API: {
        fetch(value) {
          forwarded = value;
          return expected;
        }
      }
    }
  });
  assert.equal(forwarded, request);
  assert.equal(response, expected);
});

test('Pages reports a missing Worker binding', async () => {
  const response = await onRequest({
    request: new Request('https://statuspage-273.pages.dev/api/ping'),
    env: {}
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Status API binding is unavailable' });
});

test('Worker previews isolate status storage and rate limits from production', () => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url)));
  assert.deepEqual(config.previews.durable_objects.bindings, [
    { name: 'STATUS_HUB', class_name: 'StatusHub' },
    { name: 'JOBS', class_name: 'Jobs' }
  ]);
  const productionNamespaces = new Set(config.ratelimits.map(binding => binding.namespace_id));
  for (const binding of config.previews.ratelimits) {
    assert.equal(productionNamespaces.has(binding.namespace_id), false);
    assert.deepEqual(binding.simple, config.ratelimits.find(p => p.name === binding.name).simple);
  }
  assert.equal(config.previews.vars.WEBHOOK_SERVICES, '');
  // The local server's heartbeat: the same settings in previews; email stays off until set up.
  for (const key of [
    'LOCAL_SILENT_MINUTES',
    'LOCAL_TIMEZONE',
    'LOCAL_MONITOR_EMAIL_FROM',
    'LOCAL_MONITOR_EMAIL_TO'
  ])
    assert.equal(config.previews.vars[key], config.vars[key], key);
  assert.equal(config.send_email, undefined, 'the send_email binding is added once Email Routing is set up');
  assert.equal(config.previews.triggers, undefined); // Cron remains production-only.
  assert.deepEqual(config.migrations, [
    { tag: 'v1', new_sqlite_classes: ['StatusHub'] },
    { tag: 'v2', new_sqlite_classes: ['Jobs'] }
  ]);
});
