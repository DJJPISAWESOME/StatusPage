import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesk, firstEntries, interleave, localRank, parseNewscast, sameStory } from '../src/news.js';
import { newscastDue, slotStart, createNewscastLog } from '../public/board-newscast.js';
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

test('national breaking needs an urgent headline; only three outlets make it major', () => {
  const desk = buildDesk(
    [
      result(feed('ABC News', 'national'), [
        ['Magnitude 7.1 earthquake strikes southern California coast', 20],
        ['Senate debates spending bill', 30]
      ]),
      result(feed('CBS News', 'national'), [
        ['Strong earthquake hits southern California, buildings damaged', 15]
      ]),
      result(feed('NPR', 'national'), [['Southern California earthquake: what we know', 10]])
    ],
    NOW
  );
  const quake = desk.breaking.find(s => /earthquake/i.test(s.title));
  assert.ok(quake, 'earthquake is breaking');
  assert.equal(quake.desk, 'national');
  assert.equal(quake.outlets, 3);
  assert.equal(quake.major, true);
  assert.equal(quake.abc, true, 'ABC is covering it');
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
    [result(feed('NPR', 'national'), [['Hurricane makes landfall in Florida', 7 * 60]])],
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
      result(feed('The Verge', 'tech', 'industry'), [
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
      result(feed('NPR', 'national'), [['Live updates: tornado outbreak across the South', 6]]),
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
      result(feed('NPR', 'national'), [['NPR one', 4]]),
      result(feed('WPRI 12', 'local'), [
        ['Crash in Fall River', 1],
        ['Warren harbor dredging approved', 30],
        ['Providence budget vote', 20]
      ])
    ],
    NOW
  );
  assert.deepEqual(desk.national.map(s => s.source).slice(0, 2), ['CBS News', 'NPR']);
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

test('the ABC newscast feed yields its newest https episode', () => {
  const xml =
    '<rss><channel><item><title><![CDATA[Monday 10:00AM ET]]></title><pubDate>Mon, 30 Nov 2026 15:06:00 -0000</pubDate><itunes:duration>300</itunes:duration><enclosure url="https://www.podtrac.com/pts/redirect.mp3/x.mp3?a=1&amp;b=2" length="0" type="audio/mpeg"/></item></channel></rss>';
  assert.deepEqual(parseNewscast(xml), {
    source: 'ABC News Update',
    title: 'Monday 10:00AM ET',
    publishedAt: '2026-11-30T15:06:00.000Z',
    audio: 'https://www.podtrac.com/pts/redirect.mp3/x.mp3?a=1&b=2',
    seconds: 300
  });
  assert.equal(parseNewscast(xml.replace('https://', 'http://')), null, 'insecure audio is ignored');
  assert.equal(parseNewscast('<rss></rss>'), null);
});

test('the newscast plays at :00/:30 only for a major ABC-covered national or tech story, once', () => {
  const now = Date.parse('2026-11-30T15:10:00Z');
  const cast = {
    source: 'ABC News Update',
    title: '10:00AM',
    publishedAt: '2026-11-30T15:06:00Z',
    audio: 'https://example.com/a.mp3',
    seconds: 300
  };
  const story = {
    title: 'Earthquake',
    desk: 'national',
    major: true,
    abc: true,
    publishedAt: '2026-11-30T14:40:00Z'
  };
  assert.equal(slotStart(now), Date.parse('2026-11-30T15:00:00Z'));
  assert.equal(newscastDue({ newscast: cast, breaking: [story] }, { now }).story, story);
  assert.equal(
    newscastDue({ newscast: cast, breaking: [{ ...story, abc: false }] }, { now }),
    null,
    'ABC must be covering it'
  );
  assert.equal(
    newscastDue({ newscast: cast, breaking: [{ ...story, major: false }] }, { now }),
    null,
    'only major stories'
  );
  assert.equal(
    newscastDue({ newscast: cast, breaking: [{ ...story, desk: 'local' }] }, { now }),
    null,
    'not for local news'
  );
  assert.equal(
    newscastDue({ newscast: cast, breaking: [story] }, { now, played: [cast.audio] }),
    null,
    'once per newscast'
  );
  assert.equal(
    newscastDue({ newscast: { ...cast, publishedAt: '2026-11-30T14:36:00Z' }, breaking: [story] }, { now }),
    null,
    'an episode from the previous slot waits for the next one'
  );
  assert.equal(
    newscastDue({ newscast: cast, breaking: [story] }, { now: Date.parse('2026-11-30T15:29:00Z') }),
    null,
    'stale after 20 minutes'
  );
  const data = new Map(),
    log = createNewscastLog({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) });
  log.remember(cast.audio);
  assert.deepEqual(createNewscastLog({ getItem: k => data.get(k) ?? null }).played, [cast.audio]);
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
