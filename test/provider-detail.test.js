import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES } from '../src/catalog.js';
import { parseProvider, collectService, describeFailure, text } from '../src/providers.js';
import { foreignOnly, componentRelevant, awsRegionRelevant } from '../src/relevance.js';
import { mergeResult, HOLD_MS } from '../src/hub.js';
import { readLimited } from '../src/security.js';
import { parseGraphHealth, parsePublicHealth, m365State } from '../src/m365.js';
const svc = id => SERVICES.find(s => s.id === id);
const now = Date.parse('2026-11-29T16:00:00Z');

test('US relevance ignores foreign places and keeps unplaced or US text', () => {
  assert.equal(foreignOnly('Quad9 No Longer Serving French Users. Contact us with questions.'), true);
  assert.equal(foreignOnly('Ahmedabad, India - (AMD)'), true);
  assert.equal(foreignOnly('Edge Delivery Issues'), false);
  assert.equal(foreignOnly('Degraded performance in Europe and US East'), false);
  assert.equal(foreignOnly('North America with Possible Impact'), false);
  assert.equal(componentRelevant({ name: 'Guatemala City, Guatemala - (GUA)' }, 'North America'), false);
  assert.equal(componentRelevant({ name: 'Norfolk, United States - (ORF)' }, 'North America'), true);
  assert.equal(componentRelevant({ name: 'Workers' }, 'Cloudflare Sites and Services'), true);
  assert.equal(awsRegionRelevant('me-central-1', 'UAE'), false);
  assert.equal(awsRegionRelevant('us-east-1', 'N. Virginia'), true);
  assert.equal(awsRegionRelevant('', 'Global'), true);
});

test('Statuspage incidents carry detail, and foreign or data-center issues become notices', () => {
  const groups = [
    { id: 'na', name: 'North America', group: true, status: 'partial_outage' },
    { id: 'as', name: 'Asia', group: true, status: 'partial_outage' },
    { id: 'core', name: 'Cloudflare Sites and Services', group: true, status: 'operational' }
  ];
  const components = [
    ...groups,
    { id: 'abq', name: 'Albuquerque, United States - (ABQ)', status: 'partial_outage', group_id: 'na' },
    { id: 'amd', name: 'Ahmedabad, India - (AMD)', status: 'partial_outage', group_id: 'as' },
    { id: 'w', name: 'Workers', status: 'operational', group_id: 'core' }
  ];
  const page = { status: { indicator: 'minor' }, components, incidents: [], scheduled_maintenances: [] };
  const quiet = parseProvider(svc('cloudflare'), JSON.stringify(page), now);
  assert.equal(quiet.status, 'operational');
  assert.deepEqual(
    quiet.notices.map(n => n.kind),
    ['pop', 'region']
  );
  assert.match(quiet.notices[0].body, /Albuquerque/);
  const incident = {
    id: 'x',
    name: '**Workers errors**',
    status: 'identified',
    impact: 'major',
    created_at: '2026-11-29T15:00:00Z',
    updated_at: '2026-11-29T15:30:00Z',
    shortlink: 'https://stspg.io/abc',
    components: [{ id: 'w', name: 'Workers' }],
    incident_updates: [
      { status: 'identified', body: 'Fix &amp; rollout under way', display_at: '2026-11-29T15:30:00Z' },
      { status: 'investigating', body: 'Looking', display_at: '2026-11-29T15:00:00Z' }
    ]
  };
  const loud = parseProvider(svc('cloudflare'), JSON.stringify({ ...page, incidents: [incident] }), now);
  assert.equal(loud.status, 'outage');
  const [item] = loud.incidents;
  assert.equal(item.title, 'Workers errors');
  assert.equal(item.body, 'Fix & rollout under way');
  assert.equal(item.status, 'identified');
  assert.equal(item.startedAt, '2026-11-29T15:00:00.000Z');
  assert.equal(item.url, 'https://stspg.io/abc');
  assert.deepEqual(item.components, ['Workers']);
  assert.equal(item.updates.length, 2);
  const abroad = parseProvider(
    svc('cloudflare'),
    JSON.stringify({
      ...page,
      incidents: [{ ...incident, name: 'Rerouting in Mumbai', components: [{ id: 'amd' }] }]
    }),
    now
  );
  assert.equal(abroad.status, 'operational');
  assert.equal(abroad.incidents.length, 0);
  assert.ok(abroad.notices.some(n => n.title === 'Rerouting in Mumbai'));
  const soon = parseProvider(
    svc('duo'),
    JSON.stringify({
      status: { indicator: 'none' },
      components: [{ id: 'a', name: 'Admin Panel', status: 'operational' }],
      incidents: [],
      scheduled_maintenances: [
        {
          id: 'm',
          name: 'Database upgrade',
          status: 'scheduled',
          scheduled_for: '2026-11-30T03:00:00Z',
          scheduled_until: '2026-11-30T05:00:00Z',
          components: [{ id: 'a', name: 'Admin Panel' }]
        }
      ]
    }),
    now
  );
  assert.equal(soon.status, 'operational');
  assert.equal(soon.upcoming[0].scheduledFor, '2026-11-30T03:00:00.000Z');
});

test('Better Stack notices outside the US do not change status', () => {
  const page = {
    data: { attributes: { aggregate_state: 'maintenance' } },
    included: [
      { type: 'status_page_resource', id: '1', attributes: { status: 'maintenance' } },
      {
        type: 'status_report',
        id: '9',
        attributes: {
          title: 'Quad9 No Longer Serving French Users',
          report_type: 'maintenance',
          starts_at: '2026-11-24T08:00:00Z',
          aggregate_state: 'maintenance',
          affected_resources: [{ status_page_resource_id: '1', status: 'maintenance' }]
        }
      }
    ]
  };
  const result = parseProvider(svc('quad9'), JSON.stringify(page), now);
  assert.equal(result.status, 'operational');
  assert.equal(result.notices[0].title, 'Quad9 No Longer Serving French Users');
  page.included[1].attributes.title = 'Resolver latency for all users';
  assert.equal(parseProvider(svc('quad9'), JSON.stringify(page), now).status, 'maintenance');
  // A foreign notice must not hide downtime on a resource it doesn't cover.
  page.included[1].attributes.title = 'Resolver issues in Frankfurt';
  page.included.push({ type: 'status_page_resource', id: '2', attributes: { status: 'downtime' } });
  page.data.attributes.aggregate_state = 'downtime';
  assert.equal(parseProvider(svc('quad9'), JSON.stringify(page), now).status, 'outage');
});

test('relevance handles sentence-ending "US." and US places that share foreign names', () => {
  assert.equal(foreignOnly('Degraded performance for customers in Europe and the US.'), false);
  assert.equal(foreignOnly('Outage affecting New Mexico and New England customers'), false);
  assert.equal(foreignOnly('Mexico City data center rerouted'), true);
  assert.equal(awsRegionRelevant('', 'Europe (Frankfurt)'), false);
});

test('provider text keeps plain < and > comparisons and ignores prototype-named values', () => {
  assert.equal(
    text('Latency < 200 ms for most users; errors > 5% in us-east-1'),
    'Latency < 200 ms for most users; errors > 5% in us-east-1'
  );
  assert.equal(text('<p>Fixed</p>'), 'Fixed');
  assert.equal(text('&constructor; ok'), '&constructor; ok');
  const page = {
    status: { indicator: 'none' },
    components: [{ id: 'a', name: 'API', status: 'constructor' }],
    incidents: [],
    scheduled_maintenances: []
  };
  const result = parseProvider(svc('openai'), JSON.stringify(page), now);
  assert.equal(typeof result.status, 'string');
  assert.equal(result.components[0].status, 'unknown');
  assert.doesNotThrow(() => structuredClone(result));
});

test('a hostile field cannot make text cleanup slow', () => {
  const start = Date.now();
  text('<'.repeat(200000));
  text('< '.repeat(100000));
  text('&a'.repeat(100000));
  assert.ok(Date.now() - start < 500, `took ${Date.now() - start} ms`);
});

test('Apple: scheduled events are upcoming, not active, and foreign-only events are notices', () => {
  const day = 86400000;
  const feed = {
    services: [
      {
        serviceName: 'iCloud Drive',
        events: [
          {
            eventStatus: 'upcoming',
            statusType: 'Maintenance',
            epochStartDate: now + day,
            message: 'Scheduled maintenance'
          }
        ]
      },
      {
        serviceName: 'Apple School Manager',
        events: [
          {
            eventStatus: 'ongoing',
            statusType: 'Issue',
            epochStartDate: now - 3600000,
            message: 'Some users may be affected',
            usersAffected: 'Users in China mainland'
          }
        ]
      }
    ]
  };
  const result = parseProvider(svc('apple-services'), `jsonCallback(${JSON.stringify(feed)});`, now);
  assert.equal(result.status, 'operational');
  assert.equal(result.upcoming[0].title, 'iCloud Drive');
  assert.equal(result.notices[0].title, 'Apple School Manager');
});

test('AWS Health events decide status by region, including UTF-16 responses', async () => {
  const events = [
    {
      date: '1772369485',
      arn: 'arn:aws:health:me-central-1::event/X',
      region_name: 'UAE',
      status: '3',
      service_name: 'Multiple services',
      summary: 'Region Availability',
      event_log: [
        { summary: 'Increased Error Rates', message: 'Investigating', status: 1, timestamp: 1772369485 }
      ],
      impacted_services: { a: { service_name: 'Amazon S3' } }
    }
  ];
  const abroad = parseProvider(svc('aws'), JSON.stringify(events), now);
  assert.equal(abroad.status, 'operational');
  assert.match(abroad.notices[0].title, /UAE/);
  events[0].arn = 'arn:aws:health:us-east-1::event/Y';
  events[0].region_name = 'N. Virginia';
  const home = parseProvider(svc('aws'), JSON.stringify(events), now);
  assert.equal(home.status, 'outage');
  assert.deepEqual(home.incidents[0].components, ['Amazon S3']);
  const body = '﻿' + JSON.stringify(events);
  const be = new Uint8Array(body.length * 2);
  for (let i = 0; i < body.length; i++) {
    be[i * 2] = body.charCodeAt(i) >> 8;
    be[i * 2 + 1] = body.charCodeAt(i) & 255;
  }
  const result = await collectService(
    svc('aws'),
    async () => new Response(be, { headers: { 'Content-Type': 'application/json;charset=utf-16' } })
  );
  assert.equal(result.status, 'outage');
  assert.equal(
    await readLimited(new Response(new Uint8Array([0xff, 0xfe, 0x6f, 0, 0x6b, 0])), 100, 'utf-16'),
    'ok'
  );
});

test('Azure, IBM and Fastly feeds report health instead of always unknown', () => {
  assert.equal(
    parseProvider(
      svc('azure'),
      '<rss version="2.0"><channel><title>Azure Status</title></channel></rss>',
      now
    ).status,
    'operational'
  );
  assert.equal(
    parseProvider(
      svc('azure'),
      '<rss version="2.0"><channel><item><title>Virtual Machines - East US</title><description>Mitigating</description></item></channel></rss>',
      now
    ).status,
    'degraded'
  );
  const ibm = items => `<rss version="2.0"><channel>${items}</channel></rss>`;
  assert.equal(
    parseProvider(
      svc('ibm-cloud'),
      ibm(
        '<item><title>RESOLVED: Provisioning</title><category>incident</category><description>done</description></item><item><title>New feature</title><category>release_note</category></item>'
      ),
      now
    ).status,
    'operational'
  );
  assert.equal(
    parseProvider(
      svc('ibm-cloud'),
      ibm(
        '<item><title>Users cannot log in</title><category>incident</category><description>2026-11-29 15:00 UTC - INVESTIGATING - Working</description></item>'
      ),
      now
    ).status,
    'degraded'
  );
  const fastly = items => `<rss version="2.0"><channel>${items}</channel></rss>`;
  const open = fastly(
    '<item><title>API Errors</title><description>&lt;p&gt;Investigating elevated errors&lt;/p&gt;</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>'
  );
  const result = parseProvider(svc('fastly'), open, now);
  assert.equal(result.status, 'degraded');
  assert.equal(result.incidents[0].body, 'Investigating elevated errors');
  const closed = fastly(
    '<item><title>API Errors</title><description>This incident has been resolved.</description><pubDate>Sun, 29 Nov 2026 15:50:00 +0000</pubDate></item><item><title>API Errors</title><description>Investigating</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>'
  );
  assert.equal(parseProvider(svc('fastly'), closed, now).status, 'operational');
  const pop = parseProvider(
    svc('fastly'),
    fastly(
      '<item><title>Sofia (SOF) Degraded Performance</title><description>Investigating</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>'
    ),
    now
  );
  assert.equal(pop.status, 'operational');
  assert.equal(pop.notices[0].kind, 'pop');
});

test('HTML in provider text is decoded and stripped, even when escaped twice', () => {
  assert.equal(
    text('&lt;p&gt;&lt;span&gt;Fixed&lt;/span&gt; &amp;amp; verified&lt;/p&gt;'),
    'Fixed & verified'
  );
  assert.equal(text('Line one<br>Line two'), 'Line one\nLine two');
});

test('failures explain what went wrong in plain words', () => {
  const s = svc('openai');
  assert.match(
    describeFailure(Object.assign(new Error('Upstream HTTP 301'), { location: 'new.example.com' }), s, 12000)
      .error,
    /redirected the check to new\.example\.com/
  );
  assert.match(describeFailure(new Error('Upstream HTTP 503'), s, 12000).error, /returned HTTP 503/);
  assert.match(
    describeFailure(Object.assign(new Error('aborted'), { name: 'AbortError' }), s, 12000).error,
    /did not answer within 12 seconds/
  );
  assert.match(
    describeFailure(Object.assign(new Error('Body too large'), { status: 413 }), s, 12000).error,
    /safety limit/
  );
  assert.match(
    describeFailure(new TypeError('fetch failed'), s, 12000).error,
    /Could not connect to status\.openai\.com/
  );
});

test('a brief failure holds the confirmed status; a long one becomes unknown', () => {
  const t0 = Date.parse('2026-11-29T15:00:00Z');
  const previous = {
    status: 'degraded',
    lastSuccessAt: new Date(t0).toISOString(),
    incidents: [{ title: 'Slow logins' }]
  };
  const failure = {
    id: 'x',
    status: 'unknown',
    incidents: [],
    error: 'status.example.com returned HTTP 503',
    checkedAt: new Date(t0 + 300000).toISOString()
  };
  const held = mergeResult(previous, failure, 'scheduled', t0 + 300000);
  assert.equal(held.status, 'degraded');
  assert.equal(held.held, true);
  assert.equal(held.incidents[0].title, 'Slow logins');
  assert.equal(held.error, failure.error);
  assert.equal(held.failingSince, failure.checkedAt);
  const later = t0 + 300000 + HOLD_MS + 1;
  const expired = mergeResult(
    held,
    { ...failure, checkedAt: new Date(later).toISOString() },
    'scheduled',
    later
  );
  assert.equal(expired.status, 'unknown');
  assert.equal(expired.held, undefined);
  assert.equal(expired.failingSince, failure.checkedAt);
  assert.equal(expired.consecutiveFailures, 2);
  // Webhook-mode services are re-checked hourly; their first failure is still held.
  const hourly = mergeResult(
    { ...previous, lastSuccessAt: new Date(t0 - 61 * 60000).toISOString() },
    failure,
    'webhook',
    t0 + 300000
  );
  assert.equal(hourly.held, true);
  // A confirmed status that was already stale when checks began failing is not held.
  const stale = mergeResult(
    { ...previous, lastSuccessAt: new Date(t0 - 3 * 3600000).toISOString() },
    failure,
    'scheduled',
    t0 + 300000
  );
  assert.equal(stale.status, 'unknown');
});

test('Microsoft 365: tenant health from Graph, else the public enterprise post', async () => {
  const m365 = svc('microsoft-365');
  const graph = parseGraphHealth(m365, {
    value: [
      {
        id: 'Exchange',
        service: 'Exchange Online',
        status: 'serviceDegradation',
        issues: [
          {
            id: 'EX1',
            title: 'Delayed mail',
            impactDescription: 'Users may see delays',
            classification: 'incident',
            status: 'serviceDegradation',
            isResolved: false
          },
          { id: 'EX0', title: 'Old', classification: 'incident', isResolved: true }
        ]
      },
      {
        id: 'Intune',
        service: 'Microsoft Intune',
        status: 'serviceOperational',
        issues: [{ id: 'IT1', title: 'Report lag', classification: 'advisory', isResolved: false }]
      },
      { id: 'Dyn', service: 'Dynamics 365 Apps', status: 'serviceInterruption', issues: [] }
    ]
  });
  assert.equal(graph.status, 'degraded');
  assert.deepEqual(
    graph.components.map(c => c.name),
    ['Exchange Online', 'Microsoft Intune']
  );
  assert.equal(graph.incidents[0].title, 'Exchange Online: Delayed mail');
  assert.equal(graph.notices[0].kind, 'advisory');
  assert.equal(m365State('serviceInterruption'), 'outage');
  assert.throws(() => parseGraphHealth(m365, {}));
  // Without credentials one public request; with them a token request and one Graph request.
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push([url, init.method]);
    if (url.includes('status.cloud.microsoft')) return Response.json({ Status: 'Available', Title: '' });
    if (url.includes('login.microsoftonline.com')) return Response.json({ access_token: 'token' });
    return Response.json({
      value: [{ id: 'Teams', service: 'Microsoft Teams', status: 'serviceOperational' }]
    });
  };
  assert.equal((await collectService(m365, fetcher)).scope, 'public');
  const env = { M365_TENANT_ID: 'contoso-tenant', M365_CLIENT_ID: 'id', M365_CLIENT_SECRET: 'secret' };
  const tenant = await collectService(m365, fetcher, env);
  assert.equal(tenant.scope, 'tenant');
  assert.equal(tenant.status, 'operational');
  assert.deepEqual(
    calls.slice(1).map(([url, method]) => [new URL(url).host, method]),
    [
      ['login.microsoftonline.com', 'POST'],
      ['graph.microsoft.com', 'GET']
    ]
  );
  const outage = parsePublicHealth(m365, {
    Status: 'Degraded',
    Title: 'Sign-in fails',
    Message: '<p>Looking</p>'
  });
  assert.equal(outage.status, 'degraded');
  assert.equal(outage.incidents[0].body, 'Looking');
});

test('Webex lists open US incidents, Calling first; other regions are notices', () => {
  const item = (title, body) =>
    `<item><title>${title}</title><description>${body}</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>`;
  const feed = items => `<rss version="2.0"><channel>${items}</channel></rss>`;
  const result = parseProvider(
    svc('webex'),
    feed(
      item(
        'Meetings join delays',
        '&lt;strong&gt;Regions:&lt;/strong&gt; AMER &lt;br /&gt;Change #: X &lt;strong&gt;investigating&lt;/strong&gt; - Looking'
      ) +
        item('Webex Calling outage', 'Regions: AMER, EMEA Change #: Y identified - Calls fail') +
        item('Calling maintenance', 'Regions: APAC Change #: Z scheduled - Planned work') +
        item('Old issue', 'Regions: AMER Change #: W resolved - Fixed')
    )
  );
  assert.equal(result.status, 'degraded');
  assert.equal(result.incidents.length, 2);
  assert.deepEqual(result.incidents[0].components, ['Webex Calling']);
  assert.equal(result.incidents[0].status, 'identified');
  assert.equal(result.notices.length, 1);
  assert.equal(parseProvider(svc('webex'), feed('')).status, 'operational');
});
