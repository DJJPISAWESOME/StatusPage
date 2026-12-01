import test from 'node:test';
import assert from 'node:assert/strict';
import {
  displayRows,
  networkRows,
  beyondRows,
  networkVerdict,
  pathHops,
  timelineLanes,
  timelineReports,
  launchSteps,
  securitySteps,
  WINDOW
} from '../public/network-board.js';
import { fixtureNetworkWatch, fixtureNetworkRoute, fixtureRoutingSecurity } from './fixtures.mjs';

const healthyDiag = {
  stats: { median: 40, p95: 60, jitter: 4, loss: 0, count: 12, replies: 12 },
  resolvers: [
    { name: 'Cloudflare', ok: true, ms: 20 },
    { name: 'Google', ok: true, ms: 30 }
  ],
  endpoints: [
    { name: 'Google', ok: true, ms: 50 },
    { name: 'Apple', ok: true, ms: 60 }
  ],
  events: []
};
const quietReport = () => {
  const report = fixtureNetworkWatch();
  for (const n of report.networks) n.events = [];
  report.upstream.events = [];
  report.northAmerica.events = [];
  return report;
};
const groups = (diag, report) => [
  { title: 'This display', rows: displayRows(diag) },
  { title: 'Our networks', rows: networkRows(report) },
  { title: 'Upstreams & region', rows: beyondRows(report) }
];

test('the verdict is healthy only with evidence from every source', () => {
  assert.equal(networkVerdict(groups(healthyDiag, quietReport())).tone, 'ok');
  // Before the first measurements, nothing is called healthy.
  const verdict = networkVerdict(groups({}, quietReport()));
  assert.notEqual(verdict.tone, 'ok');
  assert.match(verdict.detail, /this display/);
  assert.equal(networkVerdict(groups(healthyDiag, null)).tone, 'unknown');
});

test('reports against our networks or upstreams are things to watch', () => {
  const verdict = networkVerdict(groups(healthyDiag, fixtureNetworkWatch()));
  assert.equal(verdict.tone, 'watch');
  assert.match(verdict.detail, /^Watch: AS25710, AS32145/);
});

test('blocked DNS over HTTPS alone is not a problem, but no internet is', () => {
  const blocked = { ...healthyDiag, resolvers: healthyDiag.resolvers.map(r => ({ ...r, ok: false })) };
  assert.equal(displayRows(blocked).find(r => r.label === 'DNS over HTTPS').tone, 'watch');
  const down = { ...blocked, endpoints: healthyDiag.endpoints.map(r => ({ ...r, ok: false })) };
  const verdict = networkVerdict(groups(down, quietReport()));
  assert.equal(verdict.tone, 'bad');
  assert.equal(verdict.title, 'Problem at this display');
  assert.equal(displayRows(healthyDiag, { online: false })[0].tone, 'bad');
});

test('a network that stops announcing is a problem; a pending launch is not', () => {
  const report = quietReport();
  assert.equal(networkRows(report).find(r => r.label.startsWith('AS402280')).tone, 'wait');
  report.networks[0].announced = false;
  assert.equal(networkVerdict(groups(healthyDiag, report)).title, 'Problem with our networks');
});

test('the path lists BGP upstreams with their share of collector paths', () => {
  const report = { ...fixtureNetworkWatch(), route: fixtureNetworkRoute() };
  const hops = pathHops(report, healthyDiag, { network: { colo: 'BOS', protocol: 'HTTP/3' } });
  assert.deepEqual(
    hops.map(h => h.kind),
    ['display', 'network', 'upstream', 'edge', 'internet']
  );
  const upstream = hops.find(h => h.kind === 'upstream');
  assert.deepEqual(
    upstream.list.map(u => u.share),
    ['70%', '30%']
  );
  assert.equal(upstream.list[0].flagged, true);
  assert.equal(upstream.tone, 'watch');
  assert.equal(pathHops(null, {}, {}).find(h => h.kind === 'upstream').tone, 'unknown');
});

test('the timeline places outages as bars and routing events as markers', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const report = quietReport();
  report.networks[0].events = [
    {
      id: 'o1',
      type: 'Internet outage',
      state: 'Ended',
      start: new Date(now - WINDOW / 2).toISOString(),
      endAt: new Date(now - WINDOW / 4).toISOString(),
      asns: [25710]
    },
    {
      id: 'l1',
      type: 'Route leak',
      state: 'Ongoing',
      start: new Date(now - 3600000).toISOString(),
      asns: [25710]
    },
    {
      id: 'old',
      type: 'Route leak',
      state: 'Ended',
      start: new Date(now - WINDOW * 2).toISOString(),
      asns: []
    }
  ];
  const lanes = timelineLanes(report, now);
  assert.deepEqual(
    lanes.map(l => l.title.split(' · ')[0]),
    ['AS25710', 'AS32145', 'AS402280', 'Our upstreams', 'North America']
  );
  const [bar, mark] = lanes[0].items;
  assert.equal(bar.kind, 'bar');
  assert.equal(bar.left, 0.5);
  assert.equal(bar.width, 0.25);
  assert.equal(mark.kind, 'mark');
  assert.equal(mark.open, true);
  assert.equal(lanes[0].items.length, 2);
  assert.equal(lanes[2].pending, true);
});

test('timeline reports merge upstream and regional reports without duplicates', () => {
  const report = fixtureNetworkWatch();
  assert.equal(timelineReports(report).length, 13);
});

test('launch control ticks steps from live data', () => {
  const report = fixtureNetworkWatch();
  const pending = report.networks.find(n => n.asn === 402280);
  assert.deepEqual(
    launchSteps(report, pending).map(s => s.title),
    [
      'Incident feeds connected',
      'Routing security',
      'Routes announced',
      'Prefixes visible',
      'Upstreams in BGP',
      'Launch alert armed'
    ]
  );
  report.security = { 402280: fixtureRoutingSecurity() };
  assert.deepEqual(
    launchSteps(report, pending).map(s => s.state),
    ['done', 'done', 'done', 'waiting', 'waiting', 'waiting', 'done']
  );
  const live = {
    ...pending,
    announced: true,
    upstream: [174],
    bgp: { available: true, peers: 300, prefixes: ['192.0.2.0/24'] },
    launch: { phase: 'live', planned: [] }
  };
  const security = {
    ...fixtureRoutingSecurity(),
    announced: [{ prefix: '204.29.171.0/24', status: 'valid' }]
  };
  assert.deepEqual(
    launchSteps({ ...report, radarConfigured: false, security: { 402280: security } }, live).map(
      s => s.state
    ),
    ['blocked', 'done', 'done', 'done', 'done', 'done', 'done', 'done']
  );
});

test('routing security flags missing registry objects and RPKI-invalid announcements', () => {
  const security = fixtureRoutingSecurity();
  security.irr[1] = { prefix: '2602:f42b::/36', available: true, objects: [], matches: false };
  security.announced = [{ prefix: '204.29.171.0/24', status: 'invalid' }];
  const steps = securitySteps(security);
  assert.equal(steps[1].state, 'blocked');
  assert.match(steps[1].detail, /2602:f42b::\/36/);
  assert.equal(steps[2].state, 'blocked');
  assert.match(steps[2].detail, /RPKI-invalid: 204\.29\.171\.0\/24/);
  assert.equal(securitySteps({ ...security, roas: [], irr: [], announced: [] })[0].state, 'blocked');
  assert.equal(securitySteps(null)[0].state, 'waiting');
});
