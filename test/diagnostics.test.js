import test from 'node:test';
import assert from 'node:assert/strict';
import { latencyStats, createDiagnostics, RESOLVERS, ENDPOINTS } from '../shared/diagnostics.js';

test('latency stats report median, jitter and loss', () => {
  const stats = latencyStats([{ ms: 10 }, { ms: 14 }, { ms: null }, { ms: 12 }]);
  assert.equal(stats.median, 12);
  assert.equal(stats.jitter, 3);
  assert.equal(stats.loss, 25);
  assert.equal(latencyStats([]).median, null);
});

test('diagnostics sample latency, estimate clock drift and time resolvers and endpoints', async () => {
  let t = 1000,
    clock = 1_800_000_000_000;
  const probe = async () => {
    t += 20;
    return { time: clock - 500 };
  };
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, mode: init.mode });
    return url.includes('quad9')
      ? { type: 'opaque', ok: false }
      : url.includes('apple')
        ? Promise.reject(new TypeError('blocked'))
        : { type: 'basic', ok: true };
  };
  let changes = 0;
  const diag = createDiagnostics({
    probe,
    fetcher,
    perf: () => t,
    clock: () => clock,
    onChange: () => changes++,
    interval: 60000,
    checkInterval: 600000
  });
  diag.start();
  await new Promise(r => setTimeout(r, 10));
  diag.stop();
  const state = diag.state;
  assert.equal(state.samples.length, 1);
  assert.equal(state.samples[0].ms, 20);
  assert.equal(Math.round(state.drift), 510);
  assert.deepEqual(
    state.resolvers.map(r => r.ok),
    [true, true, true]
  );
  assert.equal(state.endpoints.find(e => e.name === 'Apple').ok, false);
  assert.equal(state.events[0].text, 'Apple unreachable');
  assert.equal(calls.find(c => c.url.includes('cloudflare-dns')).mode, 'cors');
  assert.equal(calls.find(c => c.url.includes('generate_204')).mode, 'no-cors');
  assert.ok(changes >= 2);
});

test('diagnostic targets are https only', () => {
  for (const target of [...RESOLVERS, ...ENDPOINTS]) assert.equal(new URL(target.url).protocol, 'https:');
});

test('the latency probe uses a static file and reads server time from the Date header', async () => {
  const { staticProbe } = await import('../shared/diagnostics.js');
  const calls = [];
  const reply = await staticProbe(undefined, async (url, init) => {
    calls.push([url, init.method]);
    return new Response(null, { status: 200, headers: { Date: 'Mon, 30 Nov 2026 15:00:00 GMT' } });
  });
  assert.match(calls[0][0], /^\/icon\.svg\?probe=\d+$/);
  assert.equal(calls[0][1], 'HEAD');
  assert.equal(reply.time, Date.parse('2026-11-30T15:00:00.500Z'));
  await assert.rejects(() => staticProbe(undefined, async () => new Response(null, { status: 503 })));
});
