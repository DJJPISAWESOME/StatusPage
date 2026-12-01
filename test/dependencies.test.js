import test from 'node:test';
import assert from 'node:assert/strict';
import { possibleCause, causeText } from '../shared/dependencies.js';
import { cloudHealth, groupCloudEvents } from '../src/cloud-health.js';
import { SERVICES } from '../src/catalog.js';

const service = (id, status, extra = {}) => ({
  ...SERVICES.find(s => s.id === id),
  status,
  incidents: [],
  ...extra
});

test('every runsOn entry names an infrastructure service in the catalog, with a source', () => {
  for (const s of SERVICES.filter(s => s.runsOn)) {
    assert.ok(s.runsOnSource, `${s.id} cites a source`);
    for (const id of s.runsOn)
      assert.equal(SERVICES.find(x => x.id === id)?.category, 'infrastructure', `${s.id} → ${id}`);
  }
});

test('a troubled app whose cloud has an incident gets a possible cause', () => {
  const services = [
    service('clever', 'degraded'),
    service('aws', 'degraded', {
      incidents: [{ kind: 'incident', title: 'Increased error rates in us-east-1' }]
    }),
    service('follett', 'outage')
  ];
  const cause = possibleCause(services[0], services);
  assert.deepEqual(cause, {
    id: 'aws',
    name: 'AWS',
    title: 'Increased error rates in us-east-1',
    source: 'status page'
  });
  assert.equal(causeText(cause), 'Possible cause: AWS · Increased error rates in us-east-1');
  assert.equal(possibleCause(services[2], services), null, 'unknown hosting gives no cause');
  assert.equal(possibleCause(service('clever', 'operational'), services), null, 'healthy apps need none');
  assert.equal(
    possibleCause(services[0], [services[0], service('aws', 'operational')]),
    null,
    'a healthy cloud is not a cause'
  );
});

test('Radar network disruptions on a cloud ASN are a possible cause too', () => {
  const now = Date.parse('2026-12-01T15:00:00Z');
  const providers = groupCloudEvents(
    [{ asns: [8075], description: 'Microsoft network outage', startDate: '2026-12-01T14:00:00Z' }],
    [
      {
        asnDetails: { asn: 16509, name: 'AMAZON-02' },
        status: 'VERIFIED',
        startDate: '2026-11-30T10:00:00Z',
        endDate: '2026-11-30T12:00:00Z'
      },
      { asnDetails: { asn: 64500, name: 'OTHER' }, startDate: '2026-12-01T14:00:00Z' }
    ],
    now
  );
  const azure = providers.find(p => p.id === 'azure'),
    aws = providers.find(p => p.id === 'aws');
  assert.equal(azure.active, true);
  assert.equal(aws.active, false, 'an ended anomaly is history, not a cause');
  assert.equal(aws.events.length, 1);
  assert.equal(
    providers.reduce((n, p) => n + p.events.length, 0),
    2,
    'other networks are ignored'
  );
  const openai = service('openai', 'degraded');
  const cause = possibleCause(openai, [openai, service('azure', 'operational')], { cloud: { providers } });
  assert.equal(cause.source, 'Cloudflare Radar');
  assert.equal(cause.title, 'Microsoft network outage');
});

test('cloud health needs a Radar token and makes two requests', async () => {
  const none = await cloudHealth({}, async () => assert.fail('no request without a token'));
  assert.equal(none.configured, false);
  assert.equal(none.providers.length, 8);
  const urls = [];
  const health = await cloudHealth({ RADAR_API_TOKEN: 't' }, async url => {
    urls.push(new URL(url).pathname);
    return Response.json({
      success: true,
      result: url.includes('annotations')
        ? {
            annotations: [
              { asns: [13335], description: 'Cloudflare outage', startDate: new Date().toISOString() }
            ]
          }
        : { trafficAnomalies: [] }
    });
  });
  assert.deepEqual(urls.sort(), [
    '/client/v4/radar/annotations/outages',
    '/client/v4/radar/traffic_anomalies'
  ]);
  assert.equal(health.available, true);
  assert.equal(health.providers.find(p => p.id === 'cloudflare').active, true);
  const failed = await cloudHealth({ RADAR_API_TOKEN: 't' }, async () => new Response('no', { status: 500 }));
  assert.equal(failed.available, false);
});
