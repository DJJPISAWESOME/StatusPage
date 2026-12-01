import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesk, categorize, vendorsIn, nextPatchTuesday, techNews, FEEDS } from '../src/news.js';
import { parseFeed } from '../src/providers.js';

const now = Date.parse('2026-11-29T16:00:00Z');
const feed = (id, category = 'industry') => ({ id, name: id, category });
const entry = (title, hoursAgo, extra = {}) => ({
  title,
  link: `https://example.test/${encodeURIComponent(title)}`,
  at: new Date(now - hoursAgo * 3600000).toISOString(),
  body: '',
  ...extra
});

test('stories are sorted into security, release notes and vendor news', () => {
  assert.equal(categorize({ title: 'Hackers exploit VPN flaw', summary: '' }, 'vendor'), 'security');
  assert.equal(categorize({ title: 'iOS 26.2 is rolling out', summary: '' }, 'updates'), 'updates');
  assert.equal(categorize({ title: 'Jamf at the summit', summary: '' }, 'vendor'), 'vendor');
  assert.equal(categorize({ title: 'Anything', summary: '' }, 'security'), 'security');
});

test('vendor matches use brand names, not ordinary words', () => {
  assert.deepEqual(vendorsIn('Cisco patches Meraki and Duo Security flaws'), ['Cisco']);
  assert.deepEqual(vendorsIn('A clever duo of researchers'), []);
  assert.deepEqual(vendorsIn('Chrome emergency update for Chromebooks'), ['Google']);
});

test('the desk picks a breaking lead, dedupes and skips stale, future or undated stories', () => {
  const results = [
    {
      feed: feed('a', 'security'),
      entries: [
        entry('Chrome zero-day exploited in attacks', 3),
        entry('Old ransomware story', 24 * 20),
        entry('Future story', -5),
        { title: 'No date', link: 'https://example.test/x', at: null }
      ]
    },
    {
      feed: feed('b', 'updates'),
      entries: [
        entry('Chrome zero-day exploited in attacks', 2),
        entry('Gemini for Workspace adds classroom tools', 5),
        entry('Jamf ships a new release', 8)
      ]
    }
  ];
  const desk = buildDesk(results, now);
  assert.equal(desk.lead.title, 'Chrome zero-day exploited in attacks');
  assert.deepEqual(desk.lead.vendors, ['Google']);
  assert.equal(desk.breaking.length, 1);
  assert.equal(desk.total, 3);
  assert.equal(desk.sections.updates[0].title, 'Gemini for Workspace adds classroom tools');
  assert.equal(desk.sections.security.length, 0, 'the lead is not repeated in its section');
  assert.deepEqual(Object.keys(desk.sections), ['security', 'updates', 'vendor']);
});

test('official vendor feeds tag their vendor, filter titles and cap stories per source', () => {
  const chrome = {
    id: 'chrome',
    name: 'Chrome Releases',
    category: 'updates',
    vendor: 'Google',
    only: /Stable Channel Update/
  };
  const jamf = { id: 'jamf', name: 'Jamf Blog', category: 'vendor', vendor: 'Jamf' };
  const desk = buildDesk(
    [
      {
        feed: chrome,
        entries: [
          entry('Stable Channel Update for Desktop', 1, {
            body: 'Google is aware that an exploit for CVE-2026-1234 exists in the wild.'
          }),
          entry('Beta Channel Update for Desktop', 2),
          entry('Stable Channel Update for ChromeOS', 3)
        ]
      },
      { feed: jamf, entries: [1, 2, 3, 4].map(n => entry(`Jamf post ${n}`, n)) }
    ],
    now
  );
  const stable = desk.breaking[0];
  assert.equal(stable.title, 'Stable Channel Update for Desktop');
  assert.equal(stable.major, true, 'the vendor itself says it is exploited');
  assert.deepEqual(stable.vendors, ['Google']);
  assert.ok(![desk.lead, ...desk.sections.updates].some(i => /Beta/.test(i.title)), 'Beta posts are dropped');
  assert.equal(desk.sections.vendor.length, 2, 'two stories per source at most');
  assert.ok(desk.sections.vendor.every(i => i.vendors[0] === 'Jamf' && i.official));
});

test('feed links must be https and Atom alternate links are used', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Stable Channel Update</title><link rel="replies" href="https://example.test/comments"/><link rel="alternate" href="https://example.test/post"/><published>2026-11-29T10:00:00Z</published></entry></feed>`;
  assert.equal(parseFeed(atom)[0].link, 'https://example.test/post');
  const rss = `<rss><channel><item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Sun, 29 Nov 2026 10:00:00 +0000</pubDate></item></channel></rss>`;
  assert.equal(parseFeed(rss)[0].link, null);
  assert.equal(buildDesk([{ feed: feed('x'), entries: parseFeed(rss) }], now).total, 0);
});

test('next Patch Tuesday is the second Tuesday of the month', () => {
  assert.equal(nextPatchTuesday(now), '2026-12-08');
  assert.equal(nextPatchTuesday(Date.parse('2026-12-08T12:00:00Z')), '2026-12-08');
  assert.equal(nextPatchTuesday(Date.parse('2026-12-09T00:00:00Z')), '2027-01-12');
});

test('one failing feed does not break the desk, and failures are reported', async () => {
  const rss = `<rss><channel><item><title>Apple releases iOS 26.2</title><link>https://example.test/ios</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
  const desk = await techNews(
    {},
    async url => (url.includes('apple') ? new Response(rss) : new Response('nope', { status: 503 })),
    null
  );
  assert.equal(desk.sources.length, FEEDS.length);
  assert.equal(desk.sources.filter(s => s.ok).length, 1);
  assert.equal(desk.sources.find(s => !s.ok).error, 'HTTP 503');
  assert.equal(desk.lead.title, 'Apple releases iOS 26.2');
  assert.equal(desk.lead.category, 'updates');
});

import { weather } from '../src/weather.js';
test('air quality is optional', async () => {
  const forecast = await weather(
    { latitude: 41.73, longitude: -71.28 },
    {},
    async url =>
      url.includes('air-quality')
        ? new Response('down', { status: 503 })
        : url.includes('weather.gov')
          ? Response.json({ features: [] })
          : Response.json({ current: { temperature_2m: 50 }, hourly: { time: [1], temperature_2m: [50] } }),
    null
  );
  assert.equal(forecast.air.available, false);
  assert.equal(forecast.conditions.current.temperature_2m, 50);
});

test('Chrome Releases keeps the channels a school runs', async () => {
  const { FEEDS } = await import('../src/news.js');
  const only = FEEDS.find(f => f.id === 'chrome').only;
  for (const title of [
    'Stable Channel Update for Desktop',
    'Stable Channel Update for ChromeOS / ChromeOS Flex',
    'Extended Stable Update for Desktop',
    'Long Term Support Channel Update for ChromeOS'
  ])
    assert.match(title, only);
  for (const title of [
    'Early Stable Update for Desktop',
    'Chrome Beta for Desktop Update',
    'Chrome for Android Update'
  ])
    assert.doesNotMatch(title, only);
});
