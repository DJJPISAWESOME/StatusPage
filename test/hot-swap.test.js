import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

test('the Worker serves /v/<version>/<module>.js as the current module', async () => {
  const seen = [];
  const env = {
    ASSETS: { fetch: request => (seen.push(new URL(request.url).pathname), new Response('ok')) }
  };
  for (const path of [
    '/v/0123456789abcdef/tv.js',
    '/v/deploy-b/app.js',
    '/tv.js',
    '/v/x/sub/tv.js',
    '/v/x/../tv.js'
  ])
    await worker.fetch(new Request(`https://signal.example${path}`), env);
  assert.deepEqual(seen, ['/tv.js', '/app.js', '/tv.js', '/v/x/sub/tv.js', '/v/tv.js']);
});

test('retiring a copy of Signal clears its timers and removes its listeners', async () => {
  const { lifetime, retire, never } = await import('../public/lifetime.js');
  let fired = 0;
  setTimeout(() => fired++, 5);
  setInterval(() => fired++, 5);
  const target = new EventTarget();
  target.addEventListener('ping', () => fired++, { signal: lifetime });
  retire();
  target.dispatchEvent(new Event('ping'));
  await new Promise(resolve => globalThis.__signalNativeTimers.setTimeout(resolve, 30));
  assert.equal(fired, 0);
  assert.equal(lifetime.aborted, true);
  const settled = await Promise.race([
    never().then(() => 'settled'),
    new Promise(r => globalThis.__signalNativeTimers.setTimeout(() => r('pending'), 10))
  ]);
  assert.equal(settled, 'pending');
});

test('the Pages Function serves the same versioned modules', async () => {
  const { onRequest } = await import('../functions/v/[[path]].js');
  const seen = [];
  const env = {
    ASSETS: { fetch: request => (seen.push(new URL(request.url).pathname), new Response('ok')) }
  };
  const ok = await onRequest({ request: new Request('https://signal.example/v/abc/tv.js'), env });
  const bad = await onRequest({ request: new Request('https://signal.example/v/abc/index.html'), env });
  assert.equal(ok.status, 200);
  assert.equal(bad.status, 404);
  assert.deepEqual(seen, ['/tv.js']);
});
