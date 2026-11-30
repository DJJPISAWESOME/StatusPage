import test from 'node:test';
import assert from 'node:assert/strict';
import { pathASNs, upstreamsFromPaths, addressBlock, bgpForASN } from '../src/bgp.js';
import { networkWatch, browserRoute } from '../src/network-watch.js';

const rows = paths => paths.map(as_path => ({ as_path, prefix: '198.51.100.0/24' }));

test('AS paths collapse prepends and reject AS-sets', () => {
  assert.deepEqual(pathASNs('3356 174 174 174 402280'), [3356, 174, 402280]);
  assert.equal(pathASNs('3356 {174,7018}'), null);
  assert.equal(pathASNs(''), null);
});

test('upstreams are the AS before the origin, counted by collector peers', () => {
  const result = upstreamsFromPaths(
    rows([
      '3333 1299 25710 402280',
      '6939 25710 402280',
      '2914 32145 402280 402280',
      '1299 32145 402280',
      '7018 402280',
      '9002 4 402280',
      '13030 25710 402280'
    ]),
    402280
  );
  assert.equal(result.peers, 7);
  assert.deepEqual(
    result.upstreams,
    [
      { asn: 25710, peers: 3 },
      { asn: 32145, peers: 2 }
    ],
    'single-peer paths are dropped once several peers report'
  );
  assert.equal(
    upstreamsFromPaths(rows(['174 64500', '3356 64500', '64500'])).origin,
    64500,
    'origin defaults to the most common last hop'
  );
  assert.deepEqual(
    upstreamsFromPaths(rows(['174 64500', '3356 64500', '64500'])).upstreams.map(u => u.asn),
    [174, 3356]
  );
});

test('only the network block of an address is ever used', () => {
  assert.equal(addressBlock('203.0.113.77'), '203.0.113.0');
  assert.equal(addressBlock('2001:db8:abcd:12::5'), '2001:db8:abcd::');
  assert.equal(addressBlock('::1'), '0:0:0::');
  for (const bad of ['', '300.1.1.1', 'example.com', '1:2:3', '1::2::3'])
    assert.equal(addressBlock(bad), null, bad);
});

function ripe({ launched = false } = {}) {
  const seen = [];
  const fetcher = async url => {
    const u = new URL(url);
    seen.push(u.pathname.split('/')[2] + ' ' + (u.searchParams.get('resource') || ''));
    const asn = Number(u.searchParams.get('resource')?.replace('AS', ''));
    if (u.hostname !== 'stat.ripe.net')
      return Response.json({ success: true, result: { annotations: [], events: [] } });
    if (u.pathname.includes('as-overview'))
      return Response.json({
        status: 'ok',
        data: { holder: `Network ${asn}`, announced: asn !== 402280 || launched }
      });
    if (u.pathname.includes('asn-neighbours'))
      return Response.json({
        status: 'ok',
        data: {
          neighbours: asn === 402280 ? [] : [{ asn: 65002, type: 'left' }],
          query_endtime: new Date().toISOString()
        }
      });
    if (u.pathname.includes('announced-prefixes'))
      return Response.json({ status: 'ok', data: { prefixes: [{ prefix: '198.51.100.0/24' }] } });
    if (u.pathname.includes('looking-glass'))
      return Response.json({
        status: 'ok',
        data: {
          rrcs: [
            {
              rrc: 'RRC00',
              peers: rows(['3333 1299 25710 402280', '6939 25710 402280', '2914 32145 402280'])
            }
          ]
        }
      });
    throw Error('unexpected ' + url);
  };
  return { fetcher, seen };
}

test('before launch no BGP lookups run and all three networks are watched', async () => {
  const { fetcher, seen } = ripe();
  const report = await networkWatch({}, fetcher, null);
  assert.deepEqual(
    report.networks.map(n => n.asn),
    [25710, 32145, 402280]
  );
  assert.deepEqual(report.retired, []);
  assert.ok(!seen.some(x => /looking-glass|announced-prefixes/.test(x)));
});

test('at launch the replaced networks leave the watch and upstreams come from BGP', async () => {
  const { fetcher, seen } = ripe({ launched: true });
  const report = await networkWatch({ RADAR_API_TOKEN: 't' }, fetcher, null);
  assert.deepEqual(
    report.networks.map(n => n.asn),
    [402280]
  );
  assert.deepEqual(report.retired, [25710, 32145]);
  const network = report.networks[0];
  assert.equal(network.launch.phase, 'live');
  assert.equal(network.upstreamSource, 'bgp');
  assert.deepEqual(network.upstream, [25710, 32145]);
  assert.deepEqual(network.bgp.prefixes, ['198.51.100.0/24']);
  assert.equal(
    report.feeds.filter(f => f.asn === 25710 || f.asn === 32145).length,
    0,
    'retired networks get no direct feeds'
  );
  assert.ok(seen.includes('looking-glass 198.51.100.0/24'));
});

test('a BGP failure keeps RIPE neighbour data instead of inventing upstreams', async () => {
  const { fetcher } = ripe({ launched: true });
  const failing = async url =>
    url.includes('looking-glass') ? new Response('', { status: 503 }) : fetcher(url);
  const report = await networkWatch({}, failing, null);
  assert.equal(report.networks[0].bgp.available, false);
  assert.equal(report.networks[0].upstreamSource, undefined);
  assert.equal(await bgpForASN(402280, failing, null).catch(() => 'failed'), 'failed');
});

test('the browser route sends only the address block to RIPE and reports its upstreams', async () => {
  const { fetcher, seen } = ripe();
  const route = await browserRoute(
    { asn: 402280, organization: 'Example district', ip: '198.51.100.23' },
    fetcher,
    null
  );
  assert.deepEqual(seen, ['looking-glass 198.51.100.0']);
  assert.equal(route.asn, 402280);
  assert.equal(route.prefix, '198.51.100.0/24');
  assert.equal(route.organization, 'Example district');
  assert.deepEqual(route.upstreams, [
    { asn: 25710, peers: 2 },
    { asn: 32145, peers: 1 }
  ]);
  assert.equal(route.available, true);
  const unknown = await browserRoute({ asn: 64500, ip: 'not-an-ip' }, fetcher, null);
  assert.equal(unknown.available, false);
  assert.equal(unknown.asn, 64500);
});
