import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalPower, powerRegion, powerStatus } from '../src/power.js';

test('only Rhode Island has a utility source', async () => {
  assert.equal(powerRegion({ latitude: 41.68, longitude: -71.27 }), 'RI');
  assert.equal(powerRegion({ latitude: 42.1, longitude: -71.2 }), null, 'Massachusetts is not covered');
  assert.equal(powerRegion({ latitude: 35, longitude: -80 }), null);
  const elsewhere = await powerStatus(
    { latitude: 42.1, longitude: -71.2 },
    '',
    async () => {
      throw new Error('no fetch expected');
    },
    null
  );
  assert.equal(elsewhere.available, false);
  assert.equal(elsewhere.region, null);
});

test('unavailable or redesigned utility response never implies zero or active outages', async () => {
  const response = await powerStatus(
    { latitude: 41.68, longitude: -71.27 },
    'RI',
    async () => new Response('<p>Map unavailable</p>', { headers: { 'content-type': 'text/html' } }),
    null
  );
  assert.equal(response.available, false);
  assert.equal(response.active, false);
  assert.equal(response.count, null);
  const active = await powerStatus(
    { latitude: 41.68, longitude: -71.27 },
    'RI',
    async url =>
      new Response(
        JSON.stringify(
          url.includes('Tabular')
            ? {
                data: [
                  {
                    nm: 'Bristol',
                    mun: [
                      { nm: 'Warren', nc: 5 },
                      { nm: 'Bristol', nc: 7 }
                    ]
                  }
                ]
              }
            : [{ mun: 'WARREN', cty: 'BRISTOL', a: '41.73', o: '-71.28', nc: 5 }]
        )
      ),
    null
  );
  assert.equal(active.active, true);
  assert.equal(active.provider, 'Rhode Island Energy');
});

test('local power totals exclude other towns and missing data is not zero', () => {
  assert.deepEqual(
    parseLocalPower({
      data: [
        {
          nm: 'Bristol',
          mun: [
            { nm: 'Warren', nc: 0 },
            { nm: 'Bristol', nc: 2 },
            { nm: 'Barrington', nc: 100 }
          ]
        }
      ]
    }),
    {
      towns: [
        { name: 'Warren', count: 0 },
        { name: 'Bristol', count: 2 }
      ],
      count: 2
    }
  );
  assert.throws(() => parseLocalPower({ data: [] }));
  assert.throws(() =>
    parseLocalPower({
      data: [
        {
          nm: 'Bristol',
          mun: [
            { nm: 'Warren', nc: null },
            { nm: 'Bristol', nc: 0 }
          ]
        }
      ]
    })
  );
});
