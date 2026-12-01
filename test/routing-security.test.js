import test from 'node:test';
import assert from 'node:assert/strict';
import { routingSecurity, parseRouteObjects, parseRegistration } from '../src/routing-security.js';

const ok = data => new Response(JSON.stringify({ status: 'ok', data }), { status: 200 });
const kv = pairs => Object.entries(pairs).map(([key, value]) => ({ key, value }));

test('registration and route objects are read from RIPEstat whois records', () => {
  assert.deepEqual(
    parseRegistration({
      records: [kv({ ASNumber: '402280', ASName: 'BWRSD', RegDate: '2026-03-11', source: 'ARIN' })]
    }),
    { name: 'BWRSD', registered: '2026-03-11', registry: 'ARIN' }
  );
  const whois = {
    irr_records: [
      kv({ route: '69.87.160.0/19', origin: '26883', source: 'RADB' }),
      kv({ route: '69.87.184.0/22', origin: '32145', source: 'ARIN' })
    ]
  };
  // Only objects for exactly this prefix count; a covering /19 from someone else does not.
  assert.deepEqual(parseRouteObjects(whois, '69.87.184.0/22'), [
    { route: '69.87.184.0/22', origin: 32145, source: 'ARIN' }
  ]);
});

test('routing security combines ROAs, IRR objects and RPKI validity of announcements', async () => {
  const fetcher = async url => {
    const u = new URL(url);
    const resource = u.searchParams.get('resource');
    if (u.pathname.endsWith('/rpki-roas/data.json'))
      return ok({ roas: [{ asn: '64500', prefix: '192.0.2.0/24', maxLength: 24 }] });
    if (u.pathname.endsWith('/announced-prefixes/data.json'))
      return ok({ prefixes: [{ prefix: '192.0.2.0/24' }] });
    if (u.pathname.endsWith('/rpki-validation/data.json')) return ok({ status: 'valid' });
    if (resource === 'AS64500')
      return ok({ records: [kv({ ASNumber: '64500', ASName: 'EXAMPLE', source: 'ARIN' })] });
    return ok({ irr_records: [kv({ route: '192.0.2.0/24', origin: '64500', source: 'RADB' })] });
  };
  const result = await routingSecurity(64500, fetcher);
  assert.equal(result.available, true);
  assert.deepEqual(result.roas, [{ prefix: '192.0.2.0/24', maxLength: 24 }]);
  assert.equal(result.irr[0].matches, true);
  assert.deepEqual(result.announced, [{ prefix: '192.0.2.0/24', status: 'valid' }]);
  const down = await routingSecurity(64500, async () => new Response('', { status: 503 }));
  assert.equal(down.available, false);
});
