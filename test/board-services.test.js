import test from 'node:test';
import assert from 'node:assert/strict';
import { servicePages, servicePageDuration, serviceSlot, SERVICE_ROUNDS } from '../public/board-services.js';

test('includes every service, keeping unknown and stale services on final pages', () => {
  const services = [
    { id: 'unknown', name: 'A', status: 'unknown' },
    { id: 'ok', name: 'B', status: 'operational' },
    { id: 'out', name: 'C', status: 'outage' },
    { id: 'stale', name: 'D', status: 'operational', checkedAt: '2026-01-01T00:00:00Z', staleAfterMs: 1 },
    { id: 'missing', name: 'E' }
  ];
  const pages = servicePages(services, 2, Date.parse('2026-02-01T00:00:00Z'));
  assert.deepEqual(
    pages.map(page => page.map(s => s.id)),
    [['out', 'ok'], ['unknown', 'stale'], ['missing']]
  );
  assert.equal(pages.flat().length, services.length);
});
test('every issue gets its turns within the channel time, without accumulated timer rounding', () => {
  for (const count of [1, 4, 6, 7, 8, 9, 12]) {
    const duration = 300000,
      step = servicePageDuration(duration, count),
      slots = new Set();
    assert.equal(step * count * SERVICE_ROUNDS, duration);
    for (let elapsed = 0; elapsed < duration; elapsed += 1000)
      slots.add(serviceSlot(elapsed, duration, count));
    const visits = Array(count).fill(0);
    for (const slot of slots) visits[slot % count]++;
    assert.deepEqual(visits, Array(count).fill(SERVICE_ROUNDS));
    assert.equal(serviceSlot(duration, duration, count), count * SERVICE_ROUNDS - 1);
  }
});
test('empty feed retains a usable page', () => assert.deepEqual(servicePages([], 6), [[]]));

import { boardSummary, issuePages, ago, leadIncident, layerCondition } from '../public/board-services.js';
test('board summary orders issues, separates unconfirmed, and gathers notices and scheduled work', () => {
  const now = Date.parse('2026-11-29T16:00:00Z');
  const fresh = { checkedAt: '2026-11-29T15:59:00Z', staleAfterMs: 720000 };
  const services = [
    { id: 'a', name: 'Alpha', status: 'degraded', ...fresh },
    { id: 'b', name: 'Beta', status: 'outage', ...fresh },
    {
      id: 'c',
      name: 'Gamma',
      status: 'operational',
      notices: [{ title: 'Paris PoP rerouted' }],
      upcoming: [{ title: 'Later', scheduledFor: '2026-11-30T03:00:00Z' }],
      ...fresh
    },
    { id: 'd', name: 'Delta', status: 'unknown', error: 'timed out', ...fresh },
    { id: 'e', name: 'Echo', status: 'operational', checkedAt: '2026-11-29T15:00:00Z', staleAfterMs: 720000 },
    { id: 'f', name: 'Foxtrot', status: 'maintenance', held: true, ...fresh }
  ];
  const view = boardSummary(services, now);
  assert.deepEqual(
    view.issues.map(x => x.service.id),
    ['b', 'a', 'f']
  );
  assert.deepEqual(
    view.unconfirmed.map(x => x.service.id),
    ['d', 'e']
  );
  assert.deepEqual(
    view.held.map(x => x.service.id),
    ['f']
  );
  assert.equal(view.verdict.tone, 'outage');
  assert.equal(view.verdict.title, '1 outage and 1 degraded service');
  assert.equal(view.notices[0].item.title, 'Paris PoP rerouted');
  assert.equal(view.upcoming[0].service.id, 'c');
  assert.equal(
    boardSummary([{ id: 'x', name: 'X', status: 'unknown' }], now).verdict.title,
    'Status can’t be confirmed right now'
  );
  assert.equal(
    boardSummary([{ id: 'x', name: 'X', status: 'operational' }], now).verdict.title,
    'All services operational'
  );
});
test('issue pages and relative times', () => {
  assert.deepEqual(issuePages([1, 2, 3], 2), [[1, 2], [3]]);
  assert.deepEqual(issuePages([], 2), [[]]);
  const now = Date.parse('2026-11-29T16:00:00Z');
  assert.equal(ago('2026-11-29T15:57:00Z', now), '3 min ago');
  assert.equal(ago('2026-11-29T13:00:00Z', now), '3 h ago');
  assert.equal(ago('2026-11-26T16:00:00Z', now), '3 days ago');
});

test('services sit in one layer each, top to bottom, with a category fallback', async () => {
  const { LAYERS, layerOf, servicesByLayer, elapsed } = await import('../public/board-services.js');
  const { SERVICES } = await import('../src/catalog.js');
  const ids = LAYERS.flatMap(layer => layer.ids);
  assert.equal(new Set(ids).size, ids.length, 'no service in two layers');
  assert.deepEqual([...ids].sort(), SERVICES.map(s => s.id).sort(), 'every catalog service has a layer');
  assert.deepEqual(
    LAYERS.map(l => l.id),
    ['apps', 'identity', 'cloud', 'network']
  );
  assert.equal(layerOf({ id: 'new-cdn', category: 'infrastructure' }).id, 'cloud');
  assert.equal(layerOf({ id: 'new-app', category: 'applications' }).id, 'identity');
  assert.equal(
    servicesByLayer(SERVICES).reduce((n, g) => n + g.services.length, 0),
    SERVICES.length
  );
  const now = Date.parse('2026-11-30T15:00:00Z');
  assert.equal(elapsed('2026-11-30T14:15:00Z', now), '45m');
  assert.equal(elapsed('2026-11-30T11:48:00Z', now), '3h 12m');
  assert.equal(elapsed('2026-11-28T11:00:00Z', now), '2d 4h');
  assert.equal(elapsed('not a date', now), null);
});

test('layer summaries retain unknown checks alongside an outage and the spotlight uses the matching incident', () => {
  const provider = {
    id: 'primary',
    name: 'Primary',
    status: 'outage',
    incidents: [
      { impact: 'maintenance', title: 'Later maintenance' },
      { impact: 'outage', title: 'Service interruption' }
    ]
  };
  const stale = {
    id: 'stale',
    name: 'Stale',
    status: 'operational',
    checkedAt: '2026-01-01',
    staleAfterMs: 1000
  };
  assert.deepEqual(layerCondition([provider, stale], Date.parse('2026-01-02')), {
    tone: 'outage',
    label: '1 needs attention · 1 unconfirmed'
  });
  assert.equal(leadIncident(provider).title, 'Service interruption');
});
