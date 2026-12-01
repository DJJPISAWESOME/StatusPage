// SYNTHETIC TEST/PREVIEW DATA. This file is never deployed as a static asset.
import { SERVICES } from '../src/catalog.js';
import { CLOUD_NETWORKS } from '../src/cloud-health.js';
export function fixtureStatus() {
  const now = new Date().toISOString();
  const snapshot = {
    type: 'snapshot',
    demo: true,
    updatedAt: now,
    history: [{ id: 'preview-1', serviceId: 'openai', from: 'operational', to: 'degraded', at: now }],
    services: SERVICES.map(({ url, parser, ...s }, i) => ({
      ...s,
      componentSupport: parser === 'statuspage',
      components:
        s.id === 'openai'
          ? [
              { id: 'us', name: 'United States', status: 'operational' },
              { id: 'eu', name: 'Europe', status: 'degraded' }
            ]
          : [],
      sourceType: parser,
      nextCheckAt: new Date(Date.now() + 300000).toISOString(),
      consecutiveFailures: 0,
      status: s.id === 'openai' ? 'degraded' : 'operational',
      incidents:
        s.id === 'openai'
          ? [
              {
                title: 'Example incident — synthetic preview',
                body: 'This is demonstration data, not a real service incident.'
              }
            ]
          : [],
      checkedAt: now,
      lastSuccessAt: now,
      mode: i % 3 === 0 ? 'webhook' : 'scheduled',
      staleAfterMs: 720000
    }))
  };
  const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString(),
    ahead = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const patch = (id, values) =>
    Object.assign(
      snapshot.services.find(s => s.id === id),
      values
    );
  // Richer synthetic states so the Board preview exercises every section.
  patch('openai', {
    incidents: [
      {
        kind: 'incident',
        title: 'Example incident — synthetic preview',
        body: 'This is demonstration data, not a real service incident.',
        status: 'investigating',
        impact: 'degraded',
        startedAt: ago(95),
        updatedAt: ago(12),
        components: ['API', 'ChatGPT'],
        componentCount: 2,
        url: null
      }
    ],
    affected: [{ name: 'API', status: 'degraded' }],
    affectedCount: 1
  });
  patch('cloudflare', {
    status: 'outage',
    incidents: [
      {
        kind: 'incident',
        title: 'Synthetic outage — preview only',
        body: 'Demonstration data: elevated errors for a sample product.',
        status: 'identified',
        impact: 'outage',
        startedAt: ago(40),
        updatedAt: ago(5),
        components: ['Workers', 'Queues'],
        componentCount: 2,
        url: null
      }
    ],
    notices: [{ kind: 'pop', title: '2 US data centers rerouted (synthetic)', body: 'Preview data.' }]
  });
  patch('duo', {
    status: 'maintenance',
    incidents: [
      {
        kind: 'maintenance',
        title: 'Synthetic maintenance window',
        body: 'Preview data.',
        status: 'in_progress',
        impact: 'maintenance',
        startedAt: ago(20),
        components: ['Admin Panel'],
        componentCount: 1
      }
    ]
  });
  patch('akamai', {
    status: 'degraded',
    held: true,
    error: 'status.example.test returned HTTP 503; its status page is having trouble.',
    lastSuccessAt: ago(6),
    incidents: [
      {
        kind: 'incident',
        title: 'Synthetic degradation (held)',
        body: 'Preview data shown from the last confirmed check.',
        status: 'monitoring',
        impact: 'degraded',
        startedAt: ago(300),
        updatedAt: ago(30),
        components: ['Edge Delivery'],
        componentCount: 1
      }
    ]
  });
  patch('ibm-cloud', {
    status: 'unknown',
    error: 'cloud.ibm.example did not answer within 12 seconds.',
    lastSuccessAt: ago(25),
    consecutiveFailures: 5
  });
  patch('quad9', {
    notices: [{ kind: 'region', title: 'Synthetic notice outside the US', body: 'Preview data.' }]
  });
  patch('fastly', {
    upcoming: [
      {
        kind: 'maintenance',
        title: 'Synthetic scheduled maintenance',
        impact: 'maintenance',
        scheduledFor: ahead(5),
        components: [],
        componentCount: 0
      }
    ]
  });
  return snapshot;
}

export function fixtureWeather() {
  const start = Math.floor(Date.now() / 3600000) * 3600;
  const times = Array.from({ length: 120 }, (_, i) => start + i * 3600);
  return {
    conditions: {
      current: {
        temperature_2m: 68,
        apparent_temperature: 67,
        wind_speed_10m: 6,
        relative_humidity_2m: 62,
        weather_code: 2,
        wind_direction_10m: 225,
        wind_gusts_10m: 14,
        dew_point_2m: 55,
        cloud_cover: 40,
        pressure_msl: 1018.6,
        visibility: 16093,
        uv_index: 1.4
      },
      hourly: {
        time: times,
        temperature_2m: times.map((_, i) => 68 + 5 * Math.sin(i / 4)),
        weather_code: times.map((_, i) => (i < 3 ? 2 : 61)),
        wind_speed_10m: times.map(() => 6),
        precipitation_probability: times.map((_, i) => (i < 5 ? 60 : 10)),
        precipitation: times.map((_, i) => (i < 5 ? 0.02 : 0)),
        wind_gusts_10m: times.map(() => 14)
      },
      timezone: 'America/New_York',
      fetchedAt: new Date().toISOString(),
      daily: {
        time: Array.from({ length: 7 }, (_, i) => start + i * 86400),
        temperature_2m_max: [71, 73, 69, 65, 68, 52, 47],
        temperature_2m_min: [56, 58, 55, 52, 54, 38, 30],
        weather_code: [2, 0, 3, 61, 1, 63, 0],
        precipitation_probability_max: [10, 5, 20, 65, 15, 85, 0],
        precipitation_sum: [0, 0, 0.1, 0.3, 0, 0.9, 0],
        wind_gusts_10m_max: [14, 18, 22, 38, 12, 30, 10],
        uv_index_max: [2, 3, 2, 1, 3, 1, 2],
        daylight_duration: Array(7).fill(33600),
        sunrise: Array.from({ length: 7 }, (_, i) => start + i * 86400),
        sunset: Array.from({ length: 7 }, (_, i) => start + 12 * 3600 + i * 86400)
      }
    },
    alerts: { available: true, items: [] },
    air: { available: true, aqi: 32, pm2_5: 6, ozone: 40 },
    // Synthetic 15-day AI model runs: they agree on snow on day 3, split on rain on day 6.
    models: [0, 1].map(m => {
      const hours = Array.from({ length: 15 * 24 }, (_, i) => start + i * 3600);
      const day = i => Math.floor(i / 24);
      return {
        id: ['ecmwf_aifs025_single', 'ncep_aigfs025'][m],
        name: ['ECMWF AIFS', 'NOAA AIGFS'][m],
        kind: 'AI',
        available: true,
        fetchedAt: new Date().toISOString(),
        hourly: {
          time: hours,
          temperature_2m: hours.map((_, i) => 40 + m - day(i) * 0.6 + 8 * Math.sin(i / 4)),
          precipitation: hours.map((_, i) => (day(i) === 3 ? 0.03 : day(i) === 6 && m === 0 ? 0.02 : 0)),
          snowfall: hours.map((_, i) => (day(i) === 3 ? 0.08 + m * 0.03 : 0)),
          wind_speed_10m: hours.map(() => 6 + m),
          wind_gusts_10m: hours.map(() => null),
          cloud_cover: hours.map((_, i) => (day(i) === 3 ? 100 : 40))
        }
      };
    })
  };
}

export function fixtureNetworkRoute() {
  return {
    available: true,
    asn: 25710,
    organization: 'Example network AS25710',
    block: '198.51.100.0',
    prefix: '198.51.100.0/22',
    peers: 312,
    upstreams: [
      { asn: 65002, peers: 204 },
      { asn: 65010, peers: 88 }
    ],
    checkedAt: new Date().toISOString()
  };
}

export function fixtureNetworkWatch() {
  const event = {
    id: 'demo-outage',
    type: 'Internet outage',
    description: 'Synthetic ISP disruption — preview only',
    asns: [65002],
    countries: ['US'],
    state: 'Ongoing',
    start: new Date().toISOString()
  };
  const events = Array.from({ length: 13 }, (_, i) => ({
    ...event,
    id: `demo-${i}`,
    description: `Synthetic ISP disruption ${i + 1} — preview only`
  }));
  return {
    names: {
      25710: 'Example network AS25710',
      32145: 'Example network AS32145',
      402280: 'Example network AS402280',
      65002: 'Example upstream'
    },
    checkedAt: new Date().toISOString(),
    radarConfigured: true,
    networks: [25710, 32145, 402280]
      .map(asn => ({
        asn,
        name: `Example network AS${asn}`,
        routingAvailable: true,
        announced: true,
        routingAt: new Date().toISOString(),
        neighboursAvailable: true,
        upstream: [65002],
        events: [event],
        eventsAvailable: true,
        limited: false
      }))
      .map(n =>
        n.asn === 402280
          ? { ...n, announced: false, upstream: [], events: [], launch: { phase: 'pending', planned: [] } }
          : n
      ),
    upstream: {
      available: true,
      limited: false,
      events: events.map(event => ({ ...event, via: [{ parent: 25710, asn: 65002 }] }))
    },
    northAmerica: { available: true, limited: false, events },
    feeds: [],
    window: '7 days'
  };
}

// SYNTHETIC preview headlines for the Signal Desk. Not real news.
export function fixtureNews() {
  const at = hours => new Date(Date.now() - hours * 3600000).toISOString();
  const story = (title, category, source, hours, vendors = [], summary = '') => ({
    title,
    url: `https://example.com/preview/${encodeURIComponent(title.slice(0, 40))}`,
    source,
    category,
    publishedAt: at(hours),
    summary,
    vendors,
    breaking: false
  });
  return {
    lead: {
      ...story(
        'Example: browser emergency update fixes an exploited flaw (preview)',
        'security',
        'Preview Wire',
        3,
        ['Google'],
        'Synthetic preview story so the Signal Desk layout can be checked without live feeds.'
      ),
      breaking: true
    },
    breaking: [
      {
        ...story(
          'Example: browser emergency update fixes an exploited flaw (preview)',
          'security',
          'Preview Wire',
          3,
          ['Google']
        ),
        breaking: true,
        desk: 'tech',
        major: false,
        outlets: 1
      }
    ],
    sections: {
      security: [
        story('Example: router flaw exploited in attacks (preview)', 'security', 'Preview Security Wire', 20),
        story('Example ransomware story (preview)', 'security', 'Preview Security Daily', 30),
        story(
          'Example: vendor security advisory for a wireless access point (preview)',
          'security',
          'Preview Vendor Advisories',
          40,
          ['Cisco']
        )
      ],
      updates: [
        story('Example operating system update rolls out (preview)', 'updates', 'Preview Releases', 12, [
          'Apple'
        ]),
        story('Example stable channel update (preview)', 'updates', 'Preview Releases', 26, ['Google']),
        story('Example: admin console adds a classroom setting (preview)', 'updates', 'Preview Updates', 30, [
          'Google'
        ])
      ],
      vendor: [
        story(
          'Example: device management vendor explains new OS support (preview)',
          'vendor',
          'Preview Vendor Blog',
          8,
          ['Jamf']
        )
      ]
    },
    national: [
      ['Example national headline about a winter storm (preview)', 'Preview Network A', 1],
      ['Example national story about Congress (preview)', 'Preview Network B', 2],
      ['Example national story about travel (preview)', 'Preview Network C', 3]
    ].map(([title, source, hours]) => ({
      title,
      url: 'https://example.com/national',
      source,
      publishedAt: at(hours),
      summary:
        'Synthetic preview summary: a sentence or two from the feed describing the story, so the page can be checked without live news.',
      desk: 'national',
      breaking: false
    })),
    local: [
      ['Example Warren harbor story (preview)', 'Preview Local', 1, true],
      ['Example Providence city council story (preview)', 'Preview Current', 2, false],
      ['Example statewide school story (preview)', 'Preview Local', 4, false]
    ].map(([title, source, hours, home]) => ({
      title,
      url: 'https://example.com/local',
      source,
      publishedAt: at(hours),
      summary: 'Synthetic preview summary of a Rhode Island story, shown under the headline.',
      desk: 'local',
      breaking: false,
      home
    })),
    patchTuesday: '2026-12-08',
    total: 15,
    sources: [
      { name: 'Preview Wire', id: 'a', ok: true, count: 5 },
      { name: 'Preview Daily', id: 'b', ok: true, count: 4 },
      { name: 'Preview Releases', id: 'c', ok: false, count: 0, error: 'timeout' }
    ],
    fetchedAt: new Date().toISOString()
  };
}

// SYNTHETIC closings for the preview: one East Bay delay and one elsewhere. Not real.
export function fixtureClosings() {
  const entries = [
    {
      section: 'SCHOOLS - PUBLIC',
      town: 'Bristol',
      name: 'Example Bristol Warren schools (preview)',
      status: '2 Hour Delay',
      kind: 'delayed',
      home: true
    },
    {
      section: 'SCHOOLS - PUBLIC',
      town: 'Cranston',
      name: 'Example Cranston schools (preview)',
      status: 'Closed',
      kind: 'closed',
      home: false
    }
  ];
  return {
    available: true,
    source: 'Rhode Island Broadcasters Association',
    url: 'https://www.ribroadcasters.com/news_and_events/closings_delays/',
    updated: 'MONDAY, NOV 30 AT 6:09 AM',
    count: entries.length,
    schoolCount: 2,
    home: entries.filter(e => e.home),
    entries,
    checkedAt: new Date().toISOString()
  };
}

// Thirty days of observation intervals for every service, shaped like History.query() in
// src/history.js (filters, totals, 100-row pages with a `before` cursor). Mostly operational,
// with a few incidents, maintenance windows and a failing source, so uptime views have
// something to show.
export function fixtureHistory({ days = 7, service = '', status = '', before = 0, now = Date.now() } = {}) {
  const HOUR = 3600000,
    since = now - days * 86400000,
    start = now - 30 * 86400000;
  // [hours from now, length in hours, state]
  const events = {
    openai: [
      [-30, 2, 'degraded'],
      [-1.5, 1.5, 'degraded']
    ],
    cloudflare: [
      [-100, 3, 'outage'],
      [-0.7, 0.7, 'outage']
    ],
    akamai: [[-50, 6, 'degraded']],
    duo: [[-2, 2, 'maintenance']],
    fastly: [[-140, 4, 'maintenance']],
    aws: [[-75, 0.5, 'degraded']],
    'ibm-cloud': [[-20, 20, 'unknown']],
    clever: [[-120, 1, 'outage']]
  };
  const intervals = [];
  for (const { id: serviceId } of SERVICES) {
    let at = start;
    const marks = (events[serviceId] || [])
      .map(([offset, hours, state]) => [now + offset * HOUR, now + (offset + hours) * HOUR, state])
      .sort((a, b) => a[0] - b[0]);
    for (const [from, to, state] of marks) {
      if (from > at) intervals.push([serviceId, at, from, 'operational', 'observed']);
      intervals.push([serviceId, from, to, state, state === 'unknown' ? 'source_error' : 'observed']);
      at = to;
    }
    if (at < now) intervals.push([serviceId, at, now, 'operational', 'observed']);
  }
  const rows = intervals.map(([service_id, start_ms, end, state, reason], i) => {
    const ongoing = end >= now;
    return {
      id: i + 1,
      service_id,
      start_ms,
      end_ms: ongoing ? null : end,
      last_seen_ms: ongoing ? now - 60000 : end,
      ttl_ms: ongoing ? 600000 : 0,
      status: state,
      reason,
      effectiveEndMs: Math.min(now, end),
      ongoing
    };
  });
  const inWindow = rows.filter(
    r => r.start_ms <= now && r.effectiveEndMs > since && (!service || r.service_id === service)
  );
  const totals = new Map();
  for (const r of inWindow) {
    const key = `${r.service_id}|${r.status}`;
    totals.set(key, (totals.get(key) || 0) + Math.max(0, r.effectiveEndMs - Math.max(r.start_ms, since)));
  }
  const found = inWindow
    .filter(r => (!status || r.status === status) && (!before || r.id < before))
    .sort((a, b) => b.id - a.id)
    .slice(0, 101);
  const page = found.slice(0, 100);
  return {
    rows: page,
    nextCursor: found.length > 100 ? page.at(-1).id : null,
    totals: [...totals].map(([key, duration_ms]) => {
      const [service_id, state] = key.split('|');
      return { service_id, status: state, duration_ms };
    }),
    since,
    until: now,
    retentionDays: 30
  };
}

// Routing security as RIPEstat reported it for AS402280 before launch (November 2026).
export function fixtureRoutingSecurity() {
  return {
    asn: 402280,
    available: true,
    registration: { name: 'BWRSD', registered: '2026-03-11', registry: 'ARIN' },
    roasAvailable: true,
    roas: [
      { prefix: '204.29.171.0/24', maxLength: 24 },
      { prefix: '2602:f42b::/36', maxLength: 36 }
    ],
    irr: [
      {
        prefix: '204.29.171.0/24',
        available: true,
        objects: [{ route: '204.29.171.0/24', origin: 402280, source: 'ARIN' }],
        matches: true
      },
      {
        prefix: '2602:f42b::/36',
        available: true,
        objects: [{ route: '2602:f42b::/36', origin: 402280, source: 'ARIN' }],
        matches: true
      }
    ],
    announcedAvailable: true,
    announced: [],
    checkedAt: new Date().toISOString()
  };
}

// SYNTHETIC cloud network health: Radar sees Azure's network disrupted, so the degraded
// OpenAI (which runs on Azure) shows a possible cause. Not real events.
export function fixtureCloudHealth() {
  const now = Date.now();
  return {
    available: true,
    configured: true,
    checkedAt: new Date(now).toISOString(),
    providers: CLOUD_NETWORKS.map(network => {
      const active = network.id === 'azure';
      return {
        ...network,
        active,
        events: active
          ? [
              {
                kind: 'anomaly',
                description: 'Traffic anomaly on MICROSOFT-CORP (synthetic preview)',
                start: new Date(now - 40 * 60000).toISOString(),
                end: null,
                ongoing: true
              }
            ]
          : []
      };
    })
  };
}

// SYNTHETIC CISA KEV entries: two in the district's software, one not. Not real CVEs.
export function fixtureKev() {
  const day = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  return {
    available: true,
    catalogVersion: 'preview',
    checkedAt: new Date().toISOString(),
    items: [
      {
        cveID: 'CVE-2026-90001',
        vendor: 'Google',
        product: 'Chromium V8',
        name: 'Example type confusion (preview)',
        dateAdded: day(-1),
        dueDate: day(20),
        ransomware: false,
        ours: true
      },
      {
        cveID: 'CVE-2026-90002',
        vendor: 'Example Vendor',
        product: 'Example CMS',
        name: 'Example injection (preview)',
        dateAdded: day(-2),
        dueDate: day(19),
        ransomware: true,
        ours: false
      },
      {
        cveID: 'CVE-2026-90003',
        vendor: 'Cisco',
        product: 'Meraki MX',
        name: 'Example authentication bypass (preview)',
        dateAdded: day(-5),
        dueDate: day(16),
        ransomware: false,
        ours: true
      }
    ]
  };
}

// SYNTHETIC local monitoring (/api/local, the Rust server's [[checks]]): documentation names and
// addresses only (example.org, 192.0.2.x). Scenarios:
// - default: two things to look at (an upstream resolver is down, a certificate expires soon),
//   neither outranking the cloud outage in the status fixture;
// - battery: the Bristol building is on battery power and Aspen is down from inside;
// - calm: everything on our network is fine;
// - routes: the route to an upstream resolver takes a detour through Chicago and Microsoft 365 is
//   slow from here although its status page is green.
// Reach results come as a "From here" group, traceroutes as `paths`. Upstream names are generic
// ("Resolver B") and every hop uses documentation addresses and example.net router names.
export function fixtureLocal(scenario = 'default') {
  const now = Date.now();
  const at = minutes => new Date(now - minutes * 60000).toISOString();
  const wave = (base, spread, n = 30) =>
    Array.from({ length: n }, (_, i) => Math.round((base + spread * Math.sin(i / 3) + (i % 4)) * 10) / 10);
  const check = (name, kind, group, fields) => ({
    name,
    kind,
    group,
    state: 'ok',
    reason: '',
    headline: null,
    cause: null,
    dependsOn: null,
    since: at(26 * 60),
    checkedAt: at(0.3),
    confirming: false,
    latencyMs: null,
    certDaysLeft: null,
    details: [],
    samples: [],
    sampleUnit: 'ms',
    intervalSeconds: 60,
    recent: [],
    ...fields
  });
  const calm = scenario === 'calm';
  const routes = scenario === 'routes';
  const battery = scenario === 'battery';
  const checks = [
    check('Core switch', 'tcp', 'Core', {
      reason: 'Connected to 192.0.2.1:22 in 2 ms.',
      latencyMs: 1.8,
      samples: wave(2, 0.6),
      details: [{ label: 'Connect', value: '2 ms' }]
    }),
    check('Resolvers', 'dnsdist', 'Core', {
      ...(calm
        ? {
            reason: 'Cloudflare and Quad9 answering; 0.8% SERVFAIL.',
            details: [
              { label: 'Cloudflare', value: 'Up · 10 ms', tone: 'ok' },
              { label: 'Quad9', value: 'Up · 11 ms', tone: 'ok' },
              { label: 'SERVFAIL', value: '0.8%', tone: 'ok' },
              { label: 'Cache hits', value: '41%', tone: 'ok' },
              { label: 'Queries', value: '182/s' }
            ]
          }
        : {
            state: 'attention',
            since: at(4 * 60),
            headline: 'Quad9 is down; Cloudflare is answering for us.',
            reason: 'dnsdist’s health checks mark Quad9 down; Cloudflare is answering for us.',
            details: [
              { label: 'Cloudflare', value: 'Up · 10 ms', tone: 'ok' },
              { label: 'Quad9', value: 'Down', tone: 'problem' },
              { label: 'SERVFAIL', value: '1.2%', tone: 'ok' },
              { label: 'Cache hits', value: '41%', tone: 'ok' },
              { label: 'Queries', value: '182/s' }
            ],
            recent: [
              { at: at(4 * 60), state: 'attention', reason: 'dnsdist’s health checks mark Quad9 down.' }
            ]
          }),
      latencyMs: 3.1,
      samples: wave(180, 25),
      sampleUnit: 'queries/s'
    }),
    check('Outside names', 'dns', 'Core', {
      reason: 'www.example.org resolved (1 record) in 9 ms.',
      dependsOn: 'Resolvers',
      latencyMs: 9.4,
      samples: wave(10, 3),
      details: [
        { label: 'Answer', value: 'NOERROR' },
        { label: 'Time', value: '9 ms' }
      ]
    }),
    check('Blocklist', 'dns', 'Core', {
      reason: 'blocked.example.org is blocked as it should be (NXDOMAIN) in 4 ms.',
      dependsOn: 'Resolvers',
      latencyMs: 4.2,
      samples: wave(4, 1),
      details: [{ label: 'Answer', value: 'NXDOMAIN' }]
    }),
    check('DNSSEC validation', 'dns', 'Core', {
      reason: 'Validation is on: the broken name dnssec-failed.example.org fails as it should.',
      dependsOn: 'Resolvers',
      latencyMs: 38,
      samples: wave(36, 6),
      details: [{ label: 'Answer', value: 'SERVFAIL' }]
    }),
    check('Bristol UPS', 'ups', 'Building', {
      ...(battery
        ? {
            state: 'problem',
            since: at(12),
            headline: 'The Bristol building is on battery power.',
            reason:
              'Utility power is out at the Bristol building: 38 min of battery left (81%), on battery for 12 min.',
            details: [
              { label: 'Power', value: 'Battery', tone: 'problem' },
              { label: 'Runtime', value: '38 min' },
              { label: 'Charge', value: '81%' },
              { label: 'Load', value: '34%' }
            ],
            recent: [
              { at: at(12), state: 'problem', reason: 'Utility power is out at the Bristol building.' }
            ]
          }
        : {
            reason: 'On utility power; 1 h 35 min of battery left (100%).',
            details: [
              { label: 'Power', value: 'Utility power', tone: 'ok' },
              { label: 'Runtime', value: '1 h 35 min' },
              { label: 'Charge', value: '100%' },
              { label: 'Load', value: '31%' }
            ]
          }),
      dependsOn: 'Core switch',
      latencyMs: 14,
      samples: wave(14, 2)
    }),
    check('Warren UPS', 'ups', 'Building', {
      reason: 'On utility power; 58 min of battery left (100%).',
      dependsOn: 'Core switch',
      latencyMs: 16,
      samples: wave(16, 2),
      details: [
        { label: 'Power', value: 'Utility power', tone: 'ok' },
        { label: 'Runtime', value: '58 min' },
        { label: 'Charge', value: '100%' },
        { label: 'Load', value: '52%' }
      ]
    }),
    check('Bristol switch', 'tcp', 'Building', {
      reason: 'Connected to 192.0.2.21:22 in 3 ms.',
      dependsOn: 'Core switch',
      latencyMs: 2.9,
      samples: wave(3, 0.8)
    }),
    check('Aspen', 'http', 'Apps', {
      ...(battery
        ? {
            state: 'problem',
            since: at(5),
            headline: 'Aspen is down from inside the district.',
            reason: 'Answered HTTP 503 in 212 ms.',
            details: [
              { label: 'Answer', value: 'HTTP 503' },
              { label: 'Time', value: '212 ms' },
              { label: 'Certificate', value: '74 days left' }
            ]
          }
        : {
            reason: 'Answered HTTP 200 in 412 ms.',
            details: [
              { label: 'Answer', value: 'HTTP 200' },
              { label: 'Time', value: '412 ms' },
              { label: 'Certificate', value: '74 days left' }
            ]
          }),
      latencyMs: battery ? 212 : 412,
      certDaysLeft: 74,
      samples: wave(400, 60)
    }),
    check('Staff portal', 'http', 'Apps', {
      ...(calm
        ? { reason: 'Answered HTTP 200 in 88 ms.', certDaysLeft: 212 }
        : {
            state: 'attention',
            since: at(40),
            headline: 'Staff portal’s certificate expires in 9 days.',
            reason: 'Its certificate expires in 9 days. Renew it before then.',
            certDaysLeft: 9
          }),
      dependsOn: 'Core switch',
      latencyMs: 88,
      samples: wave(90, 15),
      details: [
        { label: 'Answer', value: 'HTTP 200' },
        { label: 'Time', value: '88 ms' },
        { label: 'Certificate', value: calm ? '212 days left' : '9 days left' }
      ]
    }),
    check('Library catalog', 'http', 'Apps', {
      reason: 'Answered HTTP 302 in 140 ms.',
      latencyMs: 140,
      certDaysLeft: 51,
      samples: wave(140, 20),
      details: [
        { label: 'Answer', value: 'HTTP 302' },
        { label: 'Time', value: '140 ms' }
      ]
    }),
    ...[
      ['Microsoft 365', 'login.microsoftonline.com', routes ? 2400 : 61, 186],
      ['Google Workspace', 'accounts.google.com', 48, 122],
      ['Clever', 'clever.com', 55, 140],
      ['Cloudflare', 'www.cloudflare.com', 22, 64]
    ].map(([name, host, tls, firstByte]) => {
      const slow = tls > 1000;
      const says = name === 'Cloudflare' ? `${name} says it’s down, but it works from here.` : '';
      const sentence = slow
        ? `${name}’s status page is green, but it’s slow from here (TLS ${(tls / 1000).toFixed(1)} s).`
        : says || `${name} works from here.`;
      return check(name, 'reach', 'From here', {
        state: slow ? 'attention' : 'ok',
        since: slow ? at(20) : at(26 * 60),
        reason: sentence,
        headline: slow ? sentence : null,
        latencyMs: 12 + 18 + tls + firstByte,
        intervalSeconds: 180,
        details: [
          { label: 'Host', value: host },
          { label: 'DNS', value: '12 ms' },
          { label: 'Connect', value: '18 ms' },
          { label: 'TLS', value: tls >= 1000 ? `${(tls / 1000).toFixed(1)} s` : `${tls} ms` },
          { label: 'First byte', value: `${firstByte} ms` }
        ]
      });
    })
  ];
  // Hops along documentation addresses with example.net router names.
  const hop = (ttl, address, name, city, asn, holder, rttMs, reached = false) => ({
    ttl,
    address,
    rttMs,
    reached,
    ...(name ? { name } : {}),
    ...(city ? { city } : {}),
    ...(asn ? { asn, holder } : {})
  });
  const usualHops = last => [
    hop(1, '10.20.0.1', null, null, null, null, 0.6),
    hop(2, '192.0.2.1', 'core1.prvdri.district.example.net', 'Providence', 64500, 'EXAMPLE-DISTRICT', 1.4),
    hop(3, '198.51.100.1', 'ae1.bos01.regional.example.net', 'Boston', 64501, 'EXAMPLE-REGIONAL', 4.1),
    hop(4, '198.51.100.9', 'ae2.bos02.regional.example.net', 'Boston', 64501, 'EXAMPLE-REGIONAL', 4.6),
    hop(5, null, null, null, null, null, null),
    hop(6, '203.0.113.5', 'xe-0-1.nyc03.backbone.example.net', 'New York', 64510, 'EXAMPLE-BACKBONE', 9.2),
    hop(7, '203.0.113.6', 'xe-0-2.nyc03.backbone.example.net', 'New York', 64510, 'EXAMPLE-BACKBONE', 9.6),
    hop(8, '203.0.113.40', null, null, 64511, last, 10.1),
    hop(9, '203.0.113.53', null, null, 64511, last, 10.4, true)
  ];
  const detourHops = [
    ...usualHops('EXAMPLE-RESOLVER').slice(0, 4),
    hop(5, '198.51.100.77', 'ae5.chi01.backbone.example.net', 'Chicago', 64510, 'EXAMPLE-BACKBONE', 21.3),
    hop(6, '198.51.100.78', 'ae6.ord02.backbone.example.net', 'Chicago', 64510, 'EXAMPLE-BACKBONE', 22.0),
    hop(7, null, null, null, null, null, null),
    hop(8, '198.51.100.90', 'et-1.chi01.regional.example.net', 'Chicago', 64501, 'EXAMPLE-REGIONAL', 25.4),
    hop(9, '203.0.113.5', 'xe-0-1.nyc03.backbone.example.net', 'New York', 64510, 'EXAMPLE-BACKBONE', 30.1),
    hop(10, '203.0.113.6', 'xe-0-2.nyc03.backbone.example.net', 'New York', 64510, 'EXAMPLE-BACKBONE', 30.8),
    hop(11, '203.0.113.21', null, null, 64512, 'EXAMPLE-EXCHANGE', 31.2),
    hop(12, '203.0.113.40', null, null, 64511, 'EXAMPLE-RESOLVER', 31.9),
    hop(13, '203.0.113.53', null, null, 64511, 'EXAMPLE-RESOLVER', 32.4, true)
  ];
  const usual = {
    cities: ['Providence', 'Boston', 'New York'],
    networks: ['Example Regional', 'Example Backbone'],
    hopCount: 9,
    rttMs: 10.4,
    samples: 96
  };
  const detourWhat = 'is taking the long way: through Chicago via Example Exchange (+22 ms)';
  const target = (name, subject, host, address, resolver, fields) => ({
    name,
    subject,
    host,
    resolver,
    address,
    state: 'ok',
    error: null,
    checkedAt: at(6),
    hops: usualHops(resolver ? 'EXAMPLE-RESOLVER' : 'EXAMPLE-SERVICE'),
    cities: usual.cities,
    networks: [...usual.networks, resolver ? 'Example Resolver' : 'Example Service'],
    hopCount: usual.hopCount,
    rttMs: usual.rttMs,
    reached: true,
    baseline: { ...usual, networks: [...usual.networks, resolver ? 'Example Resolver' : 'Example Service'] },
    active: null,
    events: [],
    ...fields
  });
  const event = (minutes, since, what, recovered, subject = 'DNS to Resolver B') => ({
    at: at(minutes),
    since: at(since),
    kind: 'detour',
    what,
    recovered,
    text: `${subject} ${what}.`
  });
  const paths = {
    supported: true,
    intervalSeconds: 900,
    retired: calm
      ? []
      : [{ name: 'Resolver C', at: at(5 * 60), text: 'Resolver C was removed from the resolvers.' }],
    targets: [
      target(
        'Microsoft 365',
        'Traffic to Microsoft 365',
        'login.microsoftonline.com',
        '203.0.113.120',
        false
      ),
      target(
        'Google Workspace',
        'Traffic to Google Workspace',
        'accounts.google.com',
        '203.0.113.140',
        false,
        {
          rttMs: 11.2
        }
      ),
      target(
        'Resolver B',
        'DNS to Resolver B',
        '198.51.100.53',
        '198.51.100.53',
        true,
        routes
          ? {
              state: 'attention',
              hops: detourHops,
              cities: ['Providence', 'Boston', 'Chicago', 'New York'],
              networks: ['Example Regional', 'Example Backbone', 'Example Exchange', 'Example Resolver'],
              hopCount: 13,
              rttMs: 32.4,
              active: {
                kind: 'detour',
                what: detourWhat,
                since: at(35),
                text: `DNS to Resolver B ${detourWhat}.`
              },
              events: [
                event(20, 35, detourWhat, false),
                event(26 * 60, 26 * 60, 'is back to the usual route through New York', true)
              ]
            }
          : calm
            ? {}
            : {
                events: [
                  event(3 * 60, 3 * 60, 'is back to the usual route through New York', true),
                  event(4 * 60, 4 * 60 + 15, detourWhat, false)
                ]
              }
      )
    ]
  };
  const rank = { problem: 0, attention: 1 };
  const rootCauses = checks
    .filter(c => c.state in rank)
    .sort((a, b) => rank[a.state] - rank[b.state] || a.since.localeCompare(b.since))
    .map(c => ({
      name: c.name,
      group: c.group,
      kind: c.kind,
      state: c.state,
      headline: c.headline,
      reason: c.reason,
      since: c.since,
      affects: []
    }))
    .concat(
      paths.targets
        .filter(t => t.active)
        .map(t => ({
          name: t.name,
          group: 'Routes',
          kind: 'path',
          state: 'attention',
          headline: t.active.text,
          reason: 'Usually 9 hops and 10 ms through Providence → Boston → New York.',
          since: t.active.since,
          affects: []
        }))
    )
    .sort((a, b) => rank[a.state] - rank[b.state] || a.since.localeCompare(b.since));
  const count = state => checks.filter(c => c.state === state).length;
  const groups = [];
  for (const c of checks) {
    const group = groups.find(g => g.name === c.group);
    if (group) group.checks.push(c);
    else groups.push({ name: c.group, checks: [c] });
  }
  return {
    configured: true,
    checkedAt: at(0.3),
    summary: {
      ok: count('ok'),
      attention: count('attention'),
      problem: count('problem'),
      unknown: count('unknown')
    },
    rootCauses,
    groups,
    paths
  };
}
