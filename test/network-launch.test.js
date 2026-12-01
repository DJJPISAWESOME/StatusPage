import test from 'node:test';
import assert from 'node:assert/strict';
import { networkWatch, withLaunch, NETWORKS } from '../src/network-watch.js';
import {
  buildNetworkReport,
  launchPending,
  missingPlanned,
  launchTransitions,
  upstreamMatches
} from '../shared/network-report.js';

const now = () => new Date().toISOString();
// AS402280 has not launched: RIPE sees no announcement and no neighbours.
function prelaunch(url, options) {
  const u = new URL(url),
    asn = Number(u.searchParams.get('resource')?.replace('AS', ''));
  if (u.hostname === 'stat.ripe.net') {
    if (u.pathname.includes('as-overview'))
      return Response.json({
        status: 'ok',
        data: { holder: `Network ${asn}`, announced: asn !== 402280, query_endtime: '2026-11-29T10:00:00' }
      });
    return Response.json({
      status: 'ok',
      data: { neighbours: asn === 402280 ? [] : [{ asn: 65002, type: 'left' }], query_endtime: now() }
    });
  }
  return Response.json({ success: true, result: { annotations: [], events: [] } });
}
const storage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

test('AS402280 is configured as a launch with upstreams to be determined', () => {
  const config = NETWORKS.find(n => n.asn === 402280);
  assert.ok(config.launch);
  assert.deepEqual(config.launch.upstreams, []);
});

test('a network that has not launched is pending, not a monitoring gap', async () => {
  const report = await networkWatch({ RADAR_API_TOKEN: 'test-token' }, prelaunch, null);
  const network = report.networks.find(n => n.asn === 402280);
  assert.deepEqual(network.launch, { phase: 'pending', planned: [], replaces: [25710, 32145] });
  assert.equal(launchPending(network), true);
  assert.equal(report.upstream.topologyIncomplete, false);
  assert.equal(report.upstream.available, true);
  assert.equal(report.networks.find(n => n.asn === 25710).launch, undefined);
});

test('launch phase follows RIPE announcements; unknown when RIPE cannot say', () => {
  const config = { asn: 402280, launch: { upstreams: [174, '7018', -1, 'x'] } };
  assert.deepEqual(withLaunch({ asn: 402280, announced: true }, config).launch, {
    phase: 'live',
    planned: [174, 7018],
    replaces: []
  });
  assert.equal(withLaunch({ asn: 402280, announced: null }, config).launch.phase, 'unknown');
  assert.equal(withLaunch({ asn: 25710, announced: true }, { asn: 25710 }).launch, undefined);
});

test('planned upstreams are watched before launch and flagged when missing after', () => {
  const pending = {
    asn: 402280,
    announced: false,
    upstream: [],
    neighboursAvailable: true,
    launch: { phase: 'pending', planned: [174] }
  };
  const outage = {
    id: 'outage-1',
    type: 'Internet outage',
    state: 'Ongoing',
    asns: [174],
    countries: ['US'],
    start: now(),
    lastSeen: now(),
    description: 'AS174 outage'
  };
  const [match] = upstreamMatches([outage], [pending]);
  assert.deepEqual(match.via, [{ parent: 402280, asn: 174, planned: true }]);
  const feeds = ['outages', 'leaks', 'hijacks'].map(kind => ({
    kind,
    asn: 0,
    available: true,
    events: kind === 'outages' ? [outage] : []
  }));
  const report = buildNetworkReport([pending], feeds, { checkedAt: now(), at: Date.now() });
  assert.equal(report.upstream.events[0].relevance, 'Planned upstream named as incident actor/victim');
  const live = {
    ...pending,
    announced: true,
    upstream: [3356],
    launch: { phase: 'live', planned: [174, 3356] }
  };
  assert.deepEqual(missingPlanned(live), [174]);
  assert.deepEqual(missingPlanned({ ...live, neighboursStale: true }), []);
  assert.deepEqual(missingPlanned(pending), []);
});

test('a launch is announced once, including across reloads', () => {
  const store = storage(),
    net = phase => [{ asn: 402280, launch: { phase, planned: [] } }];
  assert.deepEqual(
    launchTransitions(net('live'), store),
    [],
    'first sighting of an already-live network is not a launch'
  );
  const fresh = storage();
  assert.deepEqual(launchTransitions(net('pending'), fresh), []);
  assert.deepEqual(
    launchTransitions(net('unknown'), fresh),
    [],
    'an unknown reading keeps the pending memory'
  );
  assert.equal(launchTransitions(net('live'), fresh).length, 1);
  assert.deepEqual(launchTransitions(net('live'), fresh), []);
});
