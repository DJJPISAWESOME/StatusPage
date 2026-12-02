// The local server's heartbeat (dead man's switch) and the public status page's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  verifyHeartbeat,
  signHeartbeat,
  monitorState,
  publicView,
  mimeMessage,
  monitorEmail,
  silentAfterMs,
  PUBLIC_FRESH_MS
} from '../src/local-monitor.js';
import { sanitizePublic, leak, publicSentence, stateWords, clock } from '../shared/public-status.js';
import { StatusHub } from '../src/hub.js';
import worker from '../src/worker.js';

const KEY = 'heartbeat-test-key-not-for-production-0123456789';
const T0 = Date.parse('2026-12-02T14:42:00Z'); // 9:42 AM in Warren
const MIN = 60000;

globalThis.WebSocketRequestResponsePair ||= class {};

function headers(entries) {
  return new Headers(entries);
}

function doc(overrides = {}) {
  return {
    generatedAt: new Date(T0).toISOString(),
    timeZone: 'America/New_York',
    components: [
      { name: 'Internet', state: 'operational', since: null, until: null },
      { name: 'Wi-Fi', state: 'operational', since: null, until: null },
      { name: 'Phones', state: 'operational', since: null, until: null }
    ],
    buildings: [{ name: 'Warren HS', state: 'operational', since: null, until: null }],
    planned: [],
    updates: [],
    ...overrides
  };
}

/** The real Durable Object on a map, counting writes, with a fake send_email binding. */
function hubWith(env = {}) {
  const db = new Map();
  const writes = [];
  const sent = [];
  let init,
    alarm = null;
  const ctx = {
    storage: {
      async get(k) {
        return structuredClone(db.get(k));
      },
      async put(k, v) {
        const entries = typeof k === 'object' ? Object.entries(k) : [[k, v]];
        for (const [key, value] of entries) {
          writes.push(key);
          db.set(key, structuredClone(value));
        }
      },
      async getAlarm() {
        return alarm;
      },
      async setAlarm(t) {
        writes.push('alarm');
        alarm = t;
      }
    },
    blockConcurrencyWhile(fn) {
      init = fn();
      return init;
    },
    setWebSocketAutoResponse() {},
    waitUntil() {},
    getWebSockets() {
      return [];
    }
  };
  const fullEnv = {
    LOCAL_HEARTBEAT_KEY: KEY,
    LOCAL_MONITOR_EMAIL: {
      async send(message) {
        sent.push(message);
      }
    },
    LOCAL_MONITOR_EMAIL_FROM: 'signal@example.org',
    LOCAL_MONITOR_EMAIL_TO: 'it@example.org',
    ...env
  };
  const hub = new StatusHub(ctx, fullEnv);
  let now = T0;
  hub.deps = {
    now: () => now,
    awaitEmail: true,
    EmailMessage: class {
      constructor(from, to, raw) {
        Object.assign(this, { from, to, raw });
      }
    }
  };
  return {
    hub,
    db,
    writes,
    sent,
    env: fullEnv,
    ready: () => init,
    alarm: () => alarm,
    at: t => (now = t),
    beat: async (
      t,
      payload = { v: 1, version: '0.1.0+abc', uptimeSeconds: 60, health: { status: 'ok' } }
    ) => {
      now = t;
      const r = await hub.heartbeat({ timestamp: Math.floor(t / 1000), payload });
      return { status: r.status, body: await r.json() };
    }
  };
}

// ------------------------------------------------------------------ signing

test('a heartbeat signed with the key inside the window is accepted', async () => {
  const body = '{"v":1}';
  const ts = Math.floor(T0 / 1000);
  const signature = await signHeartbeat(KEY, ts, body);
  // Same as the local server computes: HMAC-SHA-256 over "<timestamp>.<body>", hex.
  assert.equal(signature, `sha256=${createHmac('sha256', KEY).update(`${ts}.${body}`).digest('hex')}`);
  const h = headers({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': signature });
  assert.equal(await verifyHeartbeat(h, body, KEY, T0), ts);
  // The same vector is in the local server's tests (server/src/cloud/link.rs).
  assert.equal(
    await signHeartbeat(KEY, 1796222520, body),
    'sha256=db0b2b0f9cd0c7259ede8b02dd4db4e98e097afecfd20fab9187116673eb0d92'
  );
  assert.equal(await verifyHeartbeat(h, body, KEY, T0 + 4 * MIN), ts);
});

test('wrong keys, tampered bodies, old or future timestamps and junk headers are refused', async () => {
  const body = '{"v":1}';
  const ts = Math.floor(T0 / 1000);
  const good = await signHeartbeat(KEY, ts, body);
  const refuse = async (h, b = body, key = KEY, now = T0) =>
    assert.equal((await verifyHeartbeat(headers(h), b, key, now).catch(e => e)).status, 401);
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': good }, '{"v":2}');
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': good }, body, `${KEY}x`);
  await refuse({ 'X-Signal-Timestamp': String(ts + 1), 'X-Signal-Signature': good });
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': good }, body, KEY, T0 + 6 * MIN);
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': good }, body, KEY, T0 - 6 * MIN);
  await refuse({ 'X-Signal-Timestamp': 'soon', 'X-Signal-Signature': good });
  await refuse({ 'X-Signal-Timestamp': String(ts) });
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': good.slice(7) });
  await refuse({ 'X-Signal-Timestamp': String(ts), 'X-Signal-Signature': `sha256=${'0'.repeat(64)}` });
  // No key: the route is off.
  assert.equal((await verifyHeartbeat(headers({}), body, null).catch(e => e)).status, 503);
});

test('the Durable Object refuses a replayed or older timestamp', async () => {
  const h = hubWith();
  await h.ready();
  assert.equal((await h.beat(T0)).status, 200);
  assert.equal((await h.beat(T0)).status, 409, 'the same timestamp again');
  assert.equal((await h.beat(T0 - 30000)).status, 409, 'an older one');
  assert.equal((await h.beat(T0 + MIN)).status, 200);
  // Junk payloads are refused without touching the record.
  const before = h.db.get('localMonitor').lastSeenAt;
  assert.equal((await h.beat(T0 + 2 * MIN, { v: 9 })).status, 400);
  assert.equal(h.db.get('localMonitor').lastSeenAt, before);
});

test('only the version, uptime and health counts are kept from a heartbeat', async () => {
  const h = hubWith();
  await h.ready();
  await h.beat(T0, {
    v: 1,
    version: '0.1.0+abc',
    uptimeSeconds: 3600,
    health: { status: 'degraded', problems: 1, attention: 2, reasons: ['Bristol UPS on battery'] },
    hostname: 'signal01.district.example'
  });
  const record = h.db.get('localMonitor');
  assert.deepEqual(record.health, { status: 'degraded', problems: 1, attention: 2 });
  assert.equal(JSON.stringify(record).includes('district.example'), false);
  assert.equal(JSON.stringify(record).includes('Bristol'), false);
});

// ------------------------------------------------------------------ silence, alert once, recovery once

test('silence past N minutes alerts once; the first check-in after it recovers once', async () => {
  const h = hubWith();
  await h.ready();
  await h.beat(T0);
  assert.equal(monitorState(h.hub.local, h.env, T0 + 4 * MIN).state, 'ok');
  await h.hub.watchLocal(T0 + 4 * MIN);
  assert.equal(h.sent.length, 0, 'not yet');
  await h.hub.watchLocal(T0 + 6 * MIN);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].raw, /Subject: The district's local monitor hasn't reported since 9:42\sAM/);
  assert.match(h.sent[0].raw, /^From: Signal <signal@example\.org>\r\nTo: it@example\.org\r\n/);
  assert.match(h.sent[0].raw, /Message-ID: <[\w-]+@example\.org>/);
  const silent = monitorState(h.hub.local, h.env, T0 + 6 * MIN);
  assert.equal(silent.state, 'silent');
  assert.equal(silent.since, new Date(T0).toISOString());
  assert.equal(silent.email.alertSentAt, new Date(T0 + 6 * MIN).toISOString());
  // The cron keeps running: no second alert.
  for (let m = 11; m <= 60; m += 5) await h.hub.watchLocal(T0 + m * MIN);
  assert.equal(h.sent.length, 1);
  // Back: one recovery email, and the state is ok again.
  await h.beat(T0 + 61 * MIN);
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[1].raw, /Subject: The district's local monitor is reporting again/);
  assert.equal(monitorState(h.hub.local, h.env, T0 + 61 * MIN).state, 'ok');
  assert.ok(h.hub.local.recovery.sentAt);
  await h.beat(T0 + 62 * MIN);
  await h.hub.watchLocal(T0 + 63 * MIN);
  assert.equal(h.sent.length, 2, 'no more email while it reports');
});

test('without the send_email binding, nothing is sent and the API says why', async () => {
  const h = hubWith({ LOCAL_MONITOR_EMAIL: undefined });
  await h.ready();
  await h.beat(T0);
  await h.hub.watchLocal(T0 + 10 * MIN);
  const state = monitorState(h.hub.local, h.env, T0 + 10 * MIN);
  assert.equal(state.state, 'silent');
  assert.equal(state.email.configured, false);
  assert.match(state.email.reason, /No send_email binding/);
  assert.match(h.hub.local.alert.skipped, /No send_email binding/);
});

test('a failing send is recorded, not retried in a loop', async () => {
  const h = hubWith({
    LOCAL_MONITOR_EMAIL: {
      async send() {
        throw new Error('destination address not verified');
      }
    }
  });
  await h.ready();
  await h.beat(T0);
  await h.hub.watchLocal(T0 + 10 * MIN);
  await h.hub.watchLocal(T0 + 15 * MIN);
  assert.match(monitorState(h.hub.local, h.env, T0 + 15 * MIN).email.lastError, /not verified/);
  assert.equal(h.hub.local.alert.error, 'destination address not verified');
});

test('the silence threshold is configurable and bounded', () => {
  assert.equal(silentAfterMs({}), 5 * MIN);
  assert.equal(silentAfterMs({ LOCAL_SILENT_MINUTES: '15' }), 15 * MIN);
  assert.equal(silentAfterMs({ LOCAL_SILENT_MINUTES: '0' }), 5 * MIN);
  assert.equal(silentAfterMs({ LOCAL_SILENT_MINUTES: 'soon' }), 5 * MIN);
  assert.equal(monitorState({}, {}).state, 'off');
  assert.equal(monitorState({}, { LOCAL_HEARTBEAT_KEY: KEY }).state, 'waiting');
});

test('budget: a day of check-ins is one row a minute; the public summary is written only when it changes', async () => {
  const h = hubWith();
  await h.ready();
  const publicDoc = doc();
  for (let m = 0; m < 1440; m++) {
    // The summary rides along every fifth minute, as the local server sends it.
    const payload = { v: 1, version: '1', uptimeSeconds: m * 60, health: { status: 'ok' } };
    if (m % 5 === 0)
      payload.public =
        m === 720
          ? doc({ components: [{ ...publicDoc.components[0], state: 'outage', since: null }] })
          : publicDoc;
    const r = await h.beat(T0 + m * MIN, payload);
    assert.equal(r.status, 200);
    if (m % 5 === 0) await h.hub.watchLocal(T0 + m * MIN + 1000);
    // The silence alarm fires when due, as Cloudflare runs it.
    if (h.alarm() && h.alarm() <= T0 + m * MIN + 30000) {
      h.at(h.alarm());
      await h.hub.alarm();
    }
  }
  const count = key => h.writes.filter(w => w === key).length;
  assert.equal(count('localMonitor'), 1440);
  // First summary, the change at noon and the change back.
  assert.equal(count('public'), 3);
  assert.equal(count('snapshot'), 0);
  // Well within the Free plan's 100,000 rows a day, beside the rest of Signal (< 12,000).
  // The silence alarm: written about once per LOCAL_SILENT_MINUTES (288 a day at 5 minutes).
  assert.ok(count('alarm') <= 300, `${count('alarm')} alarm writes`);
  assert.ok(h.writes.length < 1800);
  assert.equal(h.sent.length, 0);
});

// ------------------------------------------------------------------ the public summary

test('the public summary is checked field by field and refused whole on any surprise', () => {
  assert.deepEqual(sanitizePublic(doc()).components[0], {
    name: 'Internet',
    state: 'operational',
    since: null,
    until: null
  });
  const bad = [
    doc({ extra: 1 }),
    doc({ components: [{ name: 'Internet', state: 'fine' }] }),
    doc({ components: [{ name: 'Internet', state: 'outage', reason: 'Link A is down' }] }),
    doc({ components: [{ name: 'core-sw1.district.example', state: 'outage' }] }),
    doc({ components: [{ name: 'Wi-Fi 10.20.0.1', state: 'outage' }] }),
    doc({ components: [{ name: 'Uplink Te1/1/1', state: 'outage' }] }),
    doc({ components: [{ name: '<b>Wi-Fi</b>', state: 'outage' }] }),
    doc({ components: [{ name: 'x'.repeat(61), state: 'outage' }] }),
    doc({ timeZone: 'America/New_York; rm' }),
    doc({
      updates: [
        {
          id: 1,
          title: 'Wi-Fi trouble',
          state: 'investigating',
          components: ['Wi-Fi'],
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          entries: [
            { at: new Date(T0).toISOString(), state: 'investigating', body: 'See https://status.example' }
          ]
        }
      ]
    }),
    doc({
      updates: [
        {
          id: 1,
          title: 'Wi-Fi trouble',
          state: 'investigating',
          components: ['Cafeteria printer'],
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          entries: [{ at: new Date(T0).toISOString(), state: 'investigating', body: 'Looking into it.' }]
        }
      ]
    }),
    null,
    []
  ];
  for (const d of bad) assert.throws(() => sanitizePublic(d));
  assert.equal(leak('Planned work until 4:00 a.m. at Harbor High School, e.g. Wi-Fi.'), null);
  assert.equal(leak('Contact it@example.org'), 'an email address');
  assert.equal(leak('AS402280 is down'), 'a network number');
  assert.equal(leak('aa:bb:cc:dd:ee:ff'), 'a hardware address');
});

test('the public view blanks states once the local server is silent or the summary is stale', () => {
  const stored = { receivedAt: new Date(T0).toISOString(), doc: sanitizePublic(doc()) };
  const record = { lastSeenAt: new Date(T0).toISOString(), publicSeenAt: new Date(T0).toISOString() };
  const fresh = publicView(stored, record, {}, T0 + MIN);
  assert.equal(fresh.delayed, false);
  assert.equal(fresh.components[0].state, 'operational');
  const silent = publicView(stored, record, {}, T0 + 6 * MIN);
  assert.equal(silent.delayed, true);
  assert.ok(
    silent.components.every(c => c.state === 'unknown'),
    'never stale green'
  );
  const stale = publicView(
    stored,
    { ...record, lastSeenAt: new Date(T0 + 20 * MIN).toISOString() },
    {},
    T0 + 20 * MIN
  );
  assert.equal(stale.delayed, true, `the summary is older than ${PUBLIC_FRESH_MS / MIN} minutes`);
  assert.equal(publicView(null, {}, {}).configured, false);
  // Updates older than 30 days fall off.
  const old = new Date(T0 - 31 * 86400000).toISOString();
  const withOld = {
    ...stored,
    doc: {
      ...stored.doc,
      updates: [
        {
          id: 1,
          title: 'Old',
          state: 'resolved',
          components: [],
          createdAt: old,
          updatedAt: old,
          entries: []
        }
      ]
    }
  };
  assert.equal(publicView(withOld, record, {}, T0 + MIN).updates.length, 0);
});

test('a rejected summary is not stored and the heartbeat still counts', async () => {
  const h = hubWith();
  await h.ready();
  const r = await h.beat(T0, {
    v: 1,
    health: {},
    public: doc({ components: [{ name: '192.0.2.10', state: 'outage' }] })
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.public, 'rejected');
  assert.match(r.body.publicReason, /IP address/);
  assert.equal(r.body.publicReason.includes('192.0.2.10'), false, 'never echoes the text');
  assert.equal(h.db.has('public'), false);
  assert.equal(h.hub.local.publicRejected, r.body.publicReason);
});

test('the public page says one plain sentence', () => {
  const now = T0 + MIN;
  const view = d => ({ configured: true, delayed: false, updatedAt: new Date(T0).toISOString(), ...d });
  assert.equal(publicSentence(view(doc()), now).headline, 'Everything is working.');
  const wifi = view(
    doc({
      components: [{ name: 'Wi-Fi', state: 'outage', since: new Date(T0).toISOString(), at: ['Warren HS'] }],
      buildings: [{ name: 'Warren HS', state: 'outage', since: null }]
    })
  );
  const said = publicSentence(wifi, now);
  assert.equal(said.headline, 'Wi-Fi is having problems at Warren HS.');
  assert.equal(said.field, 'problem');
  assert.match(said.detail, /^Since 9:42/);
  assert.equal(
    publicSentence(view(doc({ components: [{ name: 'Phones', state: 'degraded' }] })), now).headline,
    'Phones is slower than usual.'
  );
  assert.equal(
    publicSentence(view(doc({ components: [], buildings: [{ name: 'Bristol MS', state: 'outage' }] })), now)
      .headline,
    'There are problems at Bristol MS.'
  );
  const planned = publicSentence(
    view(doc({ components: [{ name: 'Aspen', state: 'maintenance', until: '2026-12-02T21:00:00Z' }] })),
    now
  );
  assert.match(planned.headline, /^Planned work on Aspen until 4:00/);
  assert.equal(planned.field, 'calm');
  const delayed = publicSentence(
    { ...view(doc()), delayed: true, lastUpdatedAt: new Date(T0).toISOString() },
    now
  );
  assert.equal(delayed.headline, 'Status updates are delayed.');
  assert.equal(delayed.field, 'neutral');
  assert.match(delayed.detail, /since 9:42/);
  assert.equal(publicSentence(null).headline, 'Status information isn’t available yet.');
  assert.match(
    stateWords({ state: 'maintenance', until: '2026-12-02T21:00:00Z' }, 'America/New_York', now),
    /^Planned work until 4:00/
  );
  assert.equal(stateWords({ state: 'operational' }), 'Working normally');
  assert.match(clock('2026-12-01T14:42:00Z', 'America/New_York', now), /^Tue 9:42/);
});

// ------------------------------------------------------------------ email and routes

test('the email is a plain RFC 5322 message with CRLF line ends', () => {
  const raw = mimeMessage({
    from: 'signal@example.org',
    to: 'it@example.org',
    subject: 'Tést',
    text: 'One\nTwo',
    date: new Date(T0),
    id: 'abc'
  });
  assert.match(raw, /^From: Signal <signal@example\.org>\r\n/);
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.match(raw, /Message-ID: <abc@example\.org>\r\n/);
  assert.match(raw, /\r\n\r\nOne\r\nTwo\r\n$/);
  assert.equal(raw.includes('\n\n'), false);
  const { subject } = monitorEmail('alert', { lastSeenAt: new Date(T0).toISOString() }, {}, T0 + 6 * MIN);
  assert.match(subject, /^The district's local monitor hasn't reported since 9:42/);
});

function workerEnv(h) {
  return {
    ...h.env,
    STATUS_HUB: {
      idFromName: () => 'id',
      get: () => ({ fetch: (input, init) => h.hub.fetch(new Request(input, init)) })
    },
    ASSETS: { fetch: () => new Response('asset') }
  };
}

test('the Worker routes: signed POST /api/heartbeat and open GET /api/public', async () => {
  const h = hubWith();
  await h.ready();
  const env = workerEnv(h);
  const now = Date.now();
  h.at(now);
  const body = JSON.stringify({
    v: 1,
    version: '1',
    uptimeSeconds: 5,
    health: { status: 'ok' },
    public: doc()
  });
  const ts = Math.floor(now / 1000);
  const post = async (signature, payload = body) =>
    worker.fetch(
      new Request('https://signal.test/api/heartbeat', {
        method: 'POST',
        headers: {
          'X-Signal-Timestamp': String(ts),
          'X-Signal-Signature': signature,
          Origin: 'https://elsewhere.example'
        },
        body: payload
      }),
      env
    );
  assert.equal((await post('sha256=' + '0'.repeat(64))).status, 401);
  const ok = await post(await signHeartbeat(KEY, ts, body));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).public, 'stored');
  assert.equal((await post(await signHeartbeat(KEY, ts, body))).status, 409, 'replay');
  assert.equal(
    (await worker.fetch(new Request('https://signal.test/api/heartbeat'), env)).status,
    405,
    'GET is not a heartbeat'
  );
  const off = { ...env };
  delete off.LOCAL_HEARTBEAT_KEY;
  assert.equal(
    (
      await post(await signHeartbeat(KEY, ts, body)).then(() =>
        worker.fetch(new Request('https://signal.test/api/heartbeat', { method: 'POST', body: '{}' }), off)
      )
    ).status,
    503
  );

  const r = await worker.fetch(
    new Request('https://signal.test/api/public', { headers: { Origin: 'https://www.district.example' } }),
    env
  );
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(r.headers.get('Cache-Control'), /public, max-age=30/);
  const data = await r.json();
  assert.equal(data.delayed, false);
  assert.deepEqual(
    data.components.map(c => c.name),
    ['Internet', 'Wi-Fi', 'Phones']
  );
  // Nothing internal: no key, no version, no health in the public answer.
  const text = JSON.stringify(data);
  for (const secret of [KEY, 'uptime', 'version', 'health'])
    assert.equal(text.includes(secret), false, secret);
  assert.equal(
    (await worker.fetch(new Request('https://signal.test/api/public', { method: 'POST' }), env)).status,
    405
  );
  // The dashboard's snapshot names the local monitor's state.
  const status = await (await worker.fetch(new Request('https://signal.test/api/status'), env)).json();
  assert.equal(status.localMonitor.state, 'ok');
});

test('an alarm at the silence deadline sends the email on time, without waiting for the cron', async () => {
  const h = hubWith();
  await h.ready();
  await h.beat(T0);
  assert.equal(h.alarm(), T0 + 5 * MIN + 1000, 'due when it would count as silent');
  // Later check-ins only read the alarm.
  const alarms = () => h.writes.filter(w => w === 'alarm').length;
  await h.beat(T0 + MIN);
  await h.beat(T0 + 2 * MIN);
  assert.equal(alarms(), 1);
  // It fires while check-ins still arrive: nothing is sent; it moves to the new deadline.
  h.at(T0 + 5 * MIN + 1000);
  await h.hub.alarm();
  assert.equal(h.sent.length, 0);
  assert.equal(h.alarm(), T0 + 7 * MIN + 1000);
  // Then silence: the alarm fires on time and the one email goes out.
  h.at(T0 + 7 * MIN + 1000);
  await h.hub.alarm();
  assert.equal(h.sent.length, 1);
  assert.equal(monitorState(h.hub.local, h.env, T0 + 7 * MIN + 1000).state, 'silent');
  // About one alarm write per silence period: ~288 rows a day at the default 5 minutes.
  assert.equal(alarms(), 2);
});

test('the page title comes along when the district sets one', () => {
  assert.equal(sanitizePublic(doc({ title: 'Harbor Schools status' })).title, 'Harbor Schools status');
  assert.equal('title' in sanitizePublic(doc()), false);
  assert.throws(() => sanitizePublic(doc({ title: 'status.district.example' })));
  const stored = {
    receivedAt: new Date(T0).toISOString(),
    doc: sanitizePublic(doc({ title: 'Harbor Schools status' }))
  };
  assert.equal(
    publicView(stored, { lastSeenAt: new Date(T0).toISOString() }, {}, T0 + MIN).title,
    'Harbor Schools status'
  );
});
