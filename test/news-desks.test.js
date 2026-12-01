import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesk, firstEntries, interleave, localRank, sameStory } from '../src/news.js';
import { spokenBreaking, STINGS, stingLength, MOTIF } from '../public/board-alerts.js';

const NOW = Date.parse('2026-11-30T15:10:00Z');
const ago = minutes => new Date(NOW - minutes * 60000).toUTCString();
const feed = (name, desk, category) => ({ id: name, name, url: 'https://example.com', desk, category });
const result = (f, entries) => ({
  feed: f,
  ok: true,
  entries: entries.map(([title, minutes, body = '']) => ({
    title,
    link: `https://example.com/${encodeURIComponent(title)}`,
    at: ago(minutes),
    body
  }))
});

test('national breaking needs an urgent headline; two networks make it major', () => {
  const desk = buildDesk(
    [
      result(feed('ABC News', 'national'), [
        ['Magnitude 7.1 earthquake strikes southern California coast', 20],
        ['Senate debates spending bill', 30]
      ]),
      result(feed('CBS News', 'national'), [
        ['Strong earthquake hits southern California, buildings damaged', 15]
      ]),
      result(feed('NBC News', 'national'), [['Southern California earthquake: what we know', 10]])
    ],
    NOW
  );
  const quake = desk.breaking.find(s => /earthquake/i.test(s.title));
  assert.ok(quake, 'earthquake is breaking');
  assert.equal(quake.desk, 'national');
  assert.equal(quake.outlets, 3);
  assert.equal(quake.major, true);
  assert.ok(!desk.breaking.some(s => /Senate/.test(s.title)), 'ordinary news is never breaking');
});

test('one outlet alone is breaking on screen but not major', () => {
  const desk = buildDesk(
    [result(feed('CBS News', 'national'), [['Tornado warning issued for parts of Kansas', 10]])],
    NOW
  );
  assert.equal(desk.breaking.length, 1);
  assert.equal(desk.breaking[0].major, false);
});

test('national breaking expires after six hours', () => {
  const desk = buildDesk(
    [result(feed('NBC News', 'national'), [['Hurricane makes landfall in Florida', 7 * 60]])],
    NOW
  );
  assert.equal(desk.breaking.length, 0);
});

test('local breaking is limited to safety and school disruption in Rhode Island', () => {
  const desk = buildDesk(
    [
      result(feed('WPRI 12', 'local'), [
        ['Bristol Warren schools announce delayed opening Tuesday', 20],
        ['Fall River schools closed after water main break', 25],
        ['One seriously injured after Freetown crash', 10],
        ['Fire displaces residents of Providence group home', 12]
      ])
    ],
    NOW
  );
  const titles = desk.breaking.map(s => s.title);
  assert.deepEqual(titles, [
    'Bristol Warren schools announce delayed opening Tuesday',
    'Fall River schools closed after water main break'
  ]);
  assert.equal(desk.breaking[0].major, true, 'East Bay school delay is major');
  assert.equal(desk.breaking[1].major, false, 'Massachusetts school news is shown but not sounded');
});

test('tech breaking is major only for a watched vendor reported by two outlets', () => {
  const desk = buildDesk(
    [
      result(feed('BleepingComputer', 'tech', 'security'), [
        ['Microsoft Outlook outage disrupts email worldwide', 30],
        ['Obscure router zero-day exploited', 20]
      ]),
      result(feed('SecurityWeek', 'tech', 'security'), [
        ['Outlook outage leaves Microsoft email users stranded worldwide', 25]
      ])
    ],
    NOW
  );
  const outlook = desk.breaking.find(s => /Outlook outage disrupts/.test(s.title));
  assert.equal(outlook.major, true);
  assert.equal(desk.breaking.find(s => /router/.test(s.title)).major, false);
});

test('breaking order is Rhode Island, then national, then tech', () => {
  const desk = buildDesk(
    [
      result(feed('BleepingComputer', 'tech', 'security'), [['Chrome zero-day actively exploited', 5]]),
      result(feed('ABC News', 'national'), [['Live updates: tornado outbreak across the South', 6]]),
      result(feed('WPRI 12', 'local'), [['Shelter in place ordered in Warren', 50]])
    ],
    NOW
  );
  assert.deepEqual(
    desk.breaking.map(s => s.desk),
    ['local', 'national', 'tech']
  );
});

test('national stories rotate between outlets; Rhode Island stories rank before Massachusetts', () => {
  const desk = buildDesk(
    [
      result(feed('CBS News', 'national'), [
        ['CBS one', 1],
        ['CBS two', 2],
        ['CBS three', 3]
      ]),
      result(feed('NBC News', 'national'), [['NBC one', 4]]),
      result(feed('WPRI 12', 'local'), [
        ['Crash in Fall River', 1],
        ['Warren harbor dredging approved', 30],
        ['Providence budget vote', 20]
      ])
    ],
    NOW
  );
  assert.deepEqual(desk.national.map(s => s.source).slice(0, 2), ['CBS News', 'NBC News']);
  assert.deepEqual(
    desk.local.map(s => s.title),
    ['Warren harbor dredging approved', 'Providence budget vote', 'Crash in Fall River']
  );
  assert.equal(desk.local[0].home, true);
  assert.equal(localRank({ title: 'Seekonk road work', summary: '' }), 0);
  assert.deepEqual(
    interleave([{ source: 'a' }, { source: 'a' }, { source: 'b' }], 3).map(s => s.source),
    ['a', 'b', 'a']
  );
});

test('same story needs two shared key words within three hours', () => {
  const a = { title: 'Earthquake rattles Alaska coast', publishedAt: new Date(NOW).toISOString() };
  assert.equal(
    sameStory(a, {
      title: 'Alaska earthquake triggers tsunami warning',
      publishedAt: new Date(NOW).toISOString()
    }),
    true
  );
  assert.equal(
    sameStory(a, { title: 'Alaska Airlines adds flights', publishedAt: new Date(NOW).toISOString() }),
    false
  );
  assert.equal(
    sameStory(a, {
      title: 'Alaska earthquake recap',
      publishedAt: new Date(NOW - 4 * 3600000).toISOString()
    }),
    false
  );
});

test('feeds are trimmed to their first entries before parsing', () => {
  const rss = `<rss><channel><title>x</title>${Array.from({ length: 40 }, (_, i) => `<item><title>${i}</title></item>`).join('')}</channel></rss>`;
  const cut = firstEntries(rss, 25);
  assert.equal((cut.match(/<item>/g) || []).length, 25);
  assert.ok(cut.endsWith('</channel></rss>'));
  const atom = `<feed>${'<entry><title>a</title></entry>'.repeat(30)}</feed>`;
  assert.ok(firstEntries(atom, 3).endsWith('</entry></feed>'));
  assert.equal(firstEntries('<rss><channel></channel></rss>'), '<rss><channel></channel></rss>');
});

test('the spoken intro names the desk, and the sounder is a news theme', () => {
  assert.match(
    spokenBreaking({ desk: 'local', title: 'T', source: 'WPRI 12' }),
    /^Breaking local news\. T\. Reported by WPRI 12\.$/
  );
  assert.match(spokenBreaking({ desk: 'national', title: 'T', source: 'NPR' }), /^Breaking news\./);
  assert.match(spokenBreaking({ title: 'T', source: 'X' }), /^Breaking from the Signal Desk\./);
  const length = stingLength('full');
  // The Signal motif opens the sounder alone, then returns at the end.
  const first = STINGS.full
    .filter(n => n.at < 1.1 && n.type === 'sine' && n.peak > 0.1)
    .map(n => Math.round(n.frequency));
  assert.deepEqual([...new Set(first)], [587, 440, 659], 'D5, A4, E5 first');
  assert.deepEqual(
    MOTIF.map(m => m[0]),
    ['D5', 'A4', 'E5']
  );
  assert.ok(
    !STINGS.full.some(n => n.type === 'sawtooth' && n.at < 1.1 && n.peak > 0.04),
    'nothing loud covers the motif'
  );
  assert.ok(
    STINGS.full.some(n => n.frequency === 659.3 && n.at > length - 3),
    'the motif returns at the end'
  );
  assert.ok(length > 5 && length < 9, `length ${length}`);
  assert.ok(
    STINGS.full.filter(n => n.type === 'sawtooth' && n.frequency === 440).length >= 2,
    'a brass fanfare reaching A4'
  );
  assert.ok(STINGS.full.filter(n => n.type === 'sine' && n.frequency < 80).length >= 8, 'timpani and a roll');
  assert.ok(
    STINGS.full.filter(n => n.length <= 0.1 && n.type === 'sawtooth').length >= 40,
    'driving staccato strings'
  );
});
