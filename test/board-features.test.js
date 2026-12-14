import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { History } from '../src/history.js';
import { artworkFor, radioMetadata } from '../src/radio.js';
import { boardSummary } from '../public/board-services.js';
import {
  incidentMode,
  incidentState,
  snoozeFor,
  incidentBanner,
  SNOOZE_MS
} from '../public/board-incident.js';
import {
  dataFreshness,
  watchdogAction,
  pixelShift,
  afterHours,
  ageText,
  STALE_MS,
  DEAD_MS,
  FROZEN_MS,
  RELOAD_COOLDOWN_MS
} from '../public/board-health.js';
import { readDisplay, toggleDisplay, displayClasses } from '../public/board-display.js';
import {
  dayState,
  reliabilityRows,
  reliabilitySummary,
  uptimeText,
  agenda
} from '../public/board-outlook.js';
import { failoverStation } from '../public/board-radio.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const svc = (id, status, extra = {}) => ({ id, name: id.toUpperCase(), status, incidents: [], ...extra });

test('incident mode pins on any outage or three degraded services, and a snooze ends when things get worse', () => {
  const calm = boardSummary([svc('a', 'operational'), svc('b', 'degraded'), svc('c', 'degraded')], NOW);
  assert.equal(incidentMode(calm).active, false);
  const three = boardSummary([svc('a', 'degraded'), svc('b', 'degraded'), svc('c', 'degraded')], NOW);
  assert.equal(incidentMode(three).active, true);
  const down = boardSummary([svc('a', 'outage'), svc('b', 'operational')], NOW);
  assert.equal(incidentState(down, null, NOW).pinned, true);
  const snooze = snoozeFor(down, NOW);
  assert.equal(snooze.until - NOW, SNOOZE_MS);
  assert.equal(incidentState(down, snooze, NOW + 60_000).pinned, false, 'snoozed');
  assert.equal(incidentState(down, snooze, NOW + SNOOZE_MS + 1).pinned, true, 'snooze expired');
  const worse = boardSummary([svc('a', 'outage'), svc('b', 'outage')], NOW);
  assert.equal(incidentState(worse, snooze, NOW + 60_000).pinned, true, 'a second outage ends the snooze');
});

test('incident banner names what is down and how long the longest incident has been open', () => {
  const view = boardSummary(
    [
      svc('a', 'outage', { incidents: [{ startedAt: '2026-12-14T11:30:00Z', impact: 'outage' }] }),
      svc('b', 'degraded')
    ],
    NOW
  );
  assert.deepEqual(incidentBanner(view, NOW), {
    headline: '1 outage · 1 degraded',
    where: 'A',
    open: 'open 30 min'
  });
});

test('data freshness, watchdog and burn-in helpers', () => {
  assert.equal(dataFreshness('2026-12-14T11:55:00Z', NOW).level, 'ok');
  assert.equal(dataFreshness(NOW - STALE_MS, NOW).level, 'stale');
  assert.equal(dataFreshness(NOW - DEAD_MS, NOW).level, 'dead');
  assert.equal(dataFreshness(undefined, NOW).level, 'unknown');
  assert.equal(ageText(12 * 60_000), '12 min');
  assert.equal(ageText(3 * 3600_000), '3 h');
  const dead = dataFreshness(NOW - DEAD_MS, NOW);
  assert.equal(watchdogAction({ now: NOW, lastTickAt: NOW - 1000, freshness: dead }), 'reload');
  assert.equal(
    watchdogAction({
      now: NOW,
      lastTickAt: NOW - 1000,
      freshness: dead,
      lastReloadAt: NOW - RELOAD_COOLDOWN_MS + 1
    }),
    null,
    'no reload loop'
  );
  assert.equal(
    watchdogAction({ now: NOW, lastTickAt: NOW - FROZEN_MS, freshness: { level: 'ok' } }),
    'resync'
  );
  assert.equal(watchdogAction({ now: NOW, lastTickAt: 0, freshness: { level: 'ok' } }), null);
  const shifts = new Set(Array.from({ length: 9 }, (_, i) => JSON.stringify(pixelShift(i * 5 * 60_000))));
  assert.equal(shifts.size, 9);
  assert.ok(Math.abs(pixelShift(NOW).x) <= 3 && Math.abs(pixelShift(NOW).y) <= 3);
  const zone = { timeZone: 'America/New_York' };
  assert.equal(afterHours(Date.parse('2026-12-14T04:00:00Z'), zone), true, '11 PM in Rhode Island');
  assert.equal(afterHours(Date.parse('2026-12-14T17:00:00Z'), zone), false, 'noon');
  assert.equal(afterHours(Date.parse('2026-12-14T09:00:00Z'), zone), true, '4 AM');
});

test('display options come from the address or storage and ignore unknown names', () => {
  assert.deepEqual(readDisplay('?display=large,bogus,contrast', ['colorblind']), ['large', 'contrast']);
  assert.deepEqual(readDisplay('', ['colorblind', 'nope']), ['colorblind']);
  assert.deepEqual(readDisplay('?display=', ['large']), [], 'an empty ?display= turns everything off');
  assert.deepEqual(toggleDisplay(['large'], 'contrast'), ['large', 'contrast']);
  assert.deepEqual(toggleDisplay(['large', 'contrast'], 'large'), ['contrast']);
  assert.deepEqual(toggleDisplay(['large'], 'x'), ['large']);
  assert.deepEqual(displayClasses(['large']), ['tv-opt-large']);
});

test('day cells ignore blips shorter than five minutes and never invent uptime without data', () => {
  assert.equal(dayState(undefined), 'none');
  assert.equal(dayState({}), 'none');
  assert.equal(dayState({ operational: 86_000_000, outage: 120_000 }), 'operational');
  assert.equal(dayState({ operational: 80_000_000, outage: 600_000, degraded: 9_000_000 }), 'outage');
  assert.equal(dayState({ operational: 1000, degraded: 600_000 }), 'degraded');
  assert.equal(dayState({ unknown: 86_400_000 }), 'unknown');
});

test('reliability rows list the least reliable services first and summarize the week', () => {
  const day = { operational: 86_400_000 };
  const rows = reliabilityRows(
    [svc('ok', 'operational'), svc('bad', 'operational'), svc('none', 'operational')],
    { ok: [day, day], bad: [day, { operational: 43_200_000, outage: 43_200_000 }] },
    2
  );
  assert.deepEqual(
    rows.map(r => r.service.id),
    ['bad', 'ok', 'none']
  );
  assert.deepEqual(rows[0].cells, ['operational', 'outage']);
  assert.equal(rows[0].uptime, 0.75);
  assert.equal(rows[2].uptime, null);
  assert.deepEqual(reliabilitySummary(rows), { known: 2, perfect: 1, lostMs: 43_200_000 });
  assert.equal(uptimeText(1), '100%');
  assert.equal(uptimeText(0.9976), '99.76%');
  assert.equal(uptimeText(0.9), '90.0%');
  assert.equal(uptimeText(null), '—');
});

test('the agenda merges maintenance, Patch Tuesday and hand-written dates inside the horizon, soonest first', () => {
  const items = agenda({
    now: NOW,
    upcoming: [
      { service: svc('duo', 'operational'), item: { title: 'Window', scheduledFor: '2026-12-15T03:00:00Z' } }
    ],
    patchTuesday: '2026-12-08',
    events: [
      { date: '2026-12-20', title: 'Certificate expires', detail: 'Renew' },
      { date: '2027-03-01', title: 'Too far away' }
    ]
  });
  assert.deepEqual(
    items.map(i => [i.kind, i.title]),
    [
      ['maintenance', 'DUO'],
      ['event', 'Certificate expires']
    ],
    'last week’s Patch Tuesday has passed'
  );
  const patch = agenda({ now: NOW, patchTuesday: '2026-12-16' });
  assert.deepEqual(
    patch.map(i => i.kind),
    ['patch']
  );
});

test('radio failover moves to the next station that has not failed, then stops', () => {
  const stations = ['a', 'b', 'c'].map(id => ({ id }));
  assert.equal(failoverStation(stations, 'a', ['a']).id, 'b');
  assert.equal(failoverStation(stations, 'c', ['c']).id, 'a');
  assert.equal(failoverStation(stations, 'b', ['a', 'b']).id, 'c');
  assert.equal(failoverStation(stations, 'c', ['a', 'b', 'c']), null);
});

test('history keeps time per state in each of the last days, split across midnight buckets', () => {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const s = db.prepare(query);
      return /^SELECT/i.test(query) ? s.all(...args) : (s.run(...args), []);
    }
  };
  const h = new History(sql);
  const DAY = 86400000,
    now = 10 * DAY;
  // Operational for 5 days, then an outage straddling the boundary between the last two buckets.
  h.record({ id: 'a', status: 'operational' }, 5 * DAY, 5 * DAY);
  h.record({ id: 'a', status: 'outage' }, 3600_000, now - DAY - 1800_000);
  h.record({ id: 'a', status: 'operational' }, 7 * DAY, now - DAY + 1800_000);
  const daily = h.daily(3, now).a;
  assert.equal(daily.length, 3);
  assert.equal(daily[1].outage, 1800_000);
  assert.equal(daily[2].outage, 1800_000);
  assert.equal(h.query({ days: 3, daily: true }, now).daily.a.length, 3);
  assert.equal(h.query({ days: 3 }, now).daily, undefined);
  db.close();
});

test('cover art is used only when the song and artist both match, and only from Apple’s image hosts', async () => {
  const result = (trackName, artistName, artworkUrl100) => async () =>
    new Response(JSON.stringify({ results: [{ trackName, artistName, artworkUrl100 }] }), {
      headers: { 'Content-Type': 'application/json' }
    });
  const art = 'https://is1-ssl.mzstatic.com/image/thumb/Music/x/100x100bb.jpg';
  const track = { artist: 'Paul Simon', song: 'Kodachrome' };
  assert.equal(
    await artworkFor(track, result('Kodachrome (Remastered)', 'Paul Simon', art)),
    'https://is1-ssl.mzstatic.com/image/thumb/Music/x/300x300bb.jpg'
  );
  assert.equal(await artworkFor(track, result('Kodachrome', 'Someone Else', art)), null);
  assert.equal(await artworkFor(track, result('Another Song', 'Paul Simon', art)), null);
  assert.equal(
    await artworkFor(track, result('Kodachrome', 'Paul Simon', 'https://evil.example/a/100x100bb.jpg')),
    null
  );
  assert.equal(await artworkFor({ artist: null, song: null }, result('x', 'y', art)), null);
  assert.equal(
    await artworkFor(track, async () => {
      throw Error('offline');
    }),
    null
  );
  // End to end: the stream's now-playing text gains the cover when one is found.
  const stream = async url =>
    String(url).includes('itunes')
      ? result('Kodachrome', 'Paul Simon', art)()
      : new Response(
          new ReadableStream({
            start(controller) {
              const meta = new TextEncoder().encode("StreamTitle='Kodachrome - Paul Simon';");
              const block = new Uint8Array(Math.ceil(meta.length / 16) * 16 + 1);
              block[0] = block.length >> 4;
              block.set(meta, 1);
              controller.enqueue(new Uint8Array(16384));
              controller.enqueue(block);
              controller.close();
            }
          }),
          { headers: { 'icy-metaint': '16384' } }
        );
  const now = await radioMetadata('wocn', stream, null, track => artworkFor(track, stream));
  assert.equal(now.title, 'Paul Simon — Kodachrome');
  assert.match(now.artwork, /300x300bb\.jpg$/);
});
