// News for the Board's News channel and the dashboard. Three desks:
// - tech: sorted into AI, Security, Software updates and Industry; stories that mention
//   the vendors this dashboard watches are flagged; outages and exploited flaws are breaking.
// - national and local (Rhode Island): top stories, with their own breaking rules.
// Feed text is untrusted; it is reduced to plain text and https links only.
import { upstream } from './security.js';
import { parseFeed, text } from './providers.js';
import { cachedJSON } from './weather.js';

export const FEEDS = [
  {
    id: 'cisa',
    name: 'CISA',
    url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml',
    category: 'security'
  },
  {
    id: 'bleepingcomputer',
    name: 'BleepingComputer',
    url: 'https://www.bleepingcomputer.com/feed/',
    category: 'security'
  },
  {
    id: 'thehackernews',
    name: 'The Hacker News',
    url: 'https://feeds.feedburner.com/TheHackersNews',
    category: 'security'
  },
  { id: 'krebs', name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/', category: 'security' },
  {
    id: 'securityweek',
    name: 'SecurityWeek',
    url: 'https://www.securityweek.com/feed/',
    category: 'security'
  },
  {
    id: 'verge-ai',
    name: 'The Verge',
    url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    category: 'ai'
  },
  { id: 'verge', name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', category: 'industry' },
  {
    id: 'ars',
    name: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    category: 'industry'
  },
  { id: 'techcrunch', name: 'TechCrunch', url: 'https://techcrunch.com/feed/', category: 'industry' },
  {
    id: 'register',
    name: 'The Register',
    url: 'https://api.theregister.com/api/v1/article?orderBy=published&site_id=2&remapper=rss&content=node',
    category: 'industry'
  },
  { id: 'edsurge', name: 'EdSurge', url: 'https://www.edsurge.com/articles_rss', category: 'industry' },
  {
    id: 'chrome',
    name: 'Chrome Releases',
    url: 'https://chromereleases.googleblog.com/feeds/posts/default',
    category: 'updates'
  },
  {
    id: 'workspace',
    name: 'Google Workspace Updates',
    url: 'https://feeds.feedburner.com/GoogleAppsUpdates',
    category: 'updates'
  },
  {
    id: 'apple',
    name: 'Apple Developer',
    url: 'https://developer.apple.com/news/releases/rss/releases.rss',
    category: 'updates'
  },
  { id: 'npr', name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml', desk: 'national' },
  { id: 'abc', name: 'ABC News', url: 'https://abcnews.com/abcnews/topstories', desk: 'national' },
  { id: 'cbs', name: 'CBS News', url: 'https://www.cbsnews.com/latest/rss/main', desk: 'national' },
  { id: 'nbc', name: 'NBC News', url: 'https://feeds.nbcnews.com/nbcnews/public/news', desk: 'national' },
  { id: 'pbs', name: 'PBS News', url: 'https://www.pbs.org/newshour/feeds/rss/headlines', desk: 'national' },
  { id: 'wpri', name: 'WPRI 12', url: 'https://www.wpri.com/news/local-news/feed/', desk: 'local' },
  {
    id: 'ricurrent',
    name: 'Rhode Island Current',
    url: 'https://rhodeislandcurrent.com/feed/',
    desk: 'local'
  }
];
export const DESKS = ['tech', 'national', 'local'];
export const CATEGORIES = ['ai', 'security', 'updates', 'industry'];

// "AI" is matched case-sensitively so that words like "said" or "aid" never count.
const AI_STRICT =
  /\b(?:AI|A\.I\.|LLMs?|GPT[-\w.]*|ChatGPT|Gemini|Claude|Copilot|OpenAI|Anthropic|DeepSeek)\b/;
const AI_WORDS = /\b(?:artificial intelligence|machine learning|chatbots?|language models?)\b/i;
const SECURITY =
  /\b(?:vulnerabilit(?:y|ies)|exploit(?:ed|s)?|zero[- ]day|CVE-\d{4}-\d{3,7}|ransomware|breach(?:es|ed)?|malware|phishing|hack(?:ers?|ed)|backdoor|botnet|data leak|spyware|cyberattack)\b/i;
const UPDATES =
  /\b(?:updates?|released?|releases|patch(?:es|ed)?|rolls? out|rolling out|Patch Tuesday|security fixes|stable channel|beta \d+|RC \d+)\b/i;
// National and local stories count as breaking only while fresh (6 hours) and only for
// clearly urgent headlines, so ordinary politics, crime and crash coverage never shows.
const NATIONAL_BREAKING =
  /\b(?:breaking|live updates?|earthquake|tsunami|hurricane|tornado|explosion|mass shooting|active shooter|terror(?:ist)? attack|evacuat\w*|state of emergency|plane crash|derail\w*)\b/i;
// Local breaking is limited to community safety and school disruption.
const LOCAL_BREAKING =
  /\b(?:schools? (?:closings?|closures?|closed|cancell?ed|delays?)|delayed opening|early dismissal|lockdown|shelter[- ]in[- ]place|evacuat\w*|boil[- ]water|snow emergency|state of emergency|amber alert)\b/i;
// "Major" stories are the only ones that play the sounder. A national story must be reported
// by at least three outlets, and a tech story must name a watched vendor and be reported by
// at least two, within three hours. One outlet's headline is never enough.
const STOP = new Set(
  'after about again against amid among area been before being from have into just more most news over said says than that their them then there these they this those through under were what when where which while with would your live updates update breaking watch video'.split(
    ' '
  )
);
const words = title =>
  new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(' ')
      .filter(w => w.length >= 4 && !STOP.has(w))
      .map(w => w.replace(/s$/, ''))
  );
/** True when two headlines share at least two key words and were published within three hours. */
export function sameStory(a, b) {
  if (Math.abs(time(a) - time(b)) > 3 * 3600000) return false;
  const mine = words(a.title);
  let shared = 0;
  for (const w of words(b.title)) if (mine.has(w) && ++shared >= 2) return true;
  return false;
}
/** How many different outlets reported the same story within three hours. */
export function outletsReporting(item, items) {
  const sources = new Set([item.source]);
  for (const other of items) if (other !== item && sameStory(item, other)) sources.add(other.source);
  return sources.size;
}
// Rhode Island's 39 cities and towns. WPRI also covers southeastern Massachusetts, so local
// stories that name a Rhode Island place rank first, and the East Bay (home) ranks highest.
const HOME = /\b(?:Warren|Bristol|Barrington|East Providence|Seekonk|Swansea)\b/;
const RHODE_ISLAND =
  /\b(?:Rhode Island|R\.I\.|RIDE|RIPTA|RIDOT|Providence|Warwick|Cranston|Pawtucket|Woonsocket|Newport|Middletown|Portsmouth|Tiverton|Little Compton|Jamestown|Narragansett|South Kingstown|North Kingstown|Westerly|Charlestown|Hopkinton|Richmond|Exeter|West Greenwich|East Greenwich|Coventry|West Warwick|Johnston|North Providence|Smithfield|North Smithfield|Lincoln|Cumberland|Central Falls|Burrillville|Glocester|Foster|Scituate|Block Island|New Shoreham)\b/;
export const localRank = item => {
  const words = `${item.title} ${item.summary}`;
  return HOME.test(words) ? 0 : RHODE_ISLAND.test(words) || item.source === 'Rhode Island Current' ? 1 : 2;
};
/** The newest stories, taken from each source in turn so one busy outlet can't fill the list. */
export function interleave(list, count) {
  const bySource = new Map();
  for (const item of list) {
    if (!bySource.has(item.source)) bySource.set(item.source, []);
    bySource.get(item.source).push(item);
  }
  const queues = [...bySource.values()],
    out = [];
  while (out.length < count && queues.some(q => q.length))
    for (const q of queues) if (q.length && out.length < count) out.push(q.shift());
  return out;
}
const FRESH = { tech: 36 * 3600000, national: 6 * 3600000, local: 6 * 3600000 };
const BREAKING =
  /\b(?:outages?|is down|went down|goes down|down for|offline|disruptions?|zero[- ]day|actively exploited|exploited in (?:the wild|attacks)|emergency (?:update|patch|fix)|critical (?:vulnerability|flaw))\b/i;

// Vendors behind the services on the Services channel. Brand names are matched
// case-sensitively so ordinary words ("clever", "duo") don't count.
export const VENDORS = [
  ['Apple', /\b(?:Apple|iOS|iPadOS|macOS|iPhones?|iPads?|Safari)\b/],
  ['Google', /\b(?:Google|Chrome|ChromeOS|Chromebooks?|Android|Gmail|Gemini)\b/],
  ['Microsoft', /\b(?:Microsoft|Windows|Azure|Microsoft 365|Office 365|Exchange Online|Outlook|Entra)\b/],
  ['Cisco', /\b(?:Cisco|Duo Security|Meraki|Webex)\b/],
  ['Amazon', /\b(?:AWS|Amazon Web Services)\b/],
  ['Cloudflare', /\bCloudflare\b/],
  ['OpenAI', /\b(?:OpenAI|ChatGPT)\b/],
  ['Adobe', /\bAdobe\b/],
  ['Akamai', /\bAkamai\b/],
  ['Fastly', /\bFastly\b/],
  ['Oracle', /\bOracle\b/],
  ['IBM', /\bIBM\b/],
  ['Jamf', /\bJamf\b/],
  ['Tailscale', /\bTailscale\b/],
  ['Mimecast', /\bMimecast\b/],
  ['Quad9', /\bQuad9\b/],
  ['Clever', /\bClever(?: Inc\.?| SSO| Badges)\b/],
  ['PowerSchool', /\bPowerSchool\b/],
  ['Follett', /\bFollett\b/],
  ['HMH', /\b(?:HMH|Houghton Mifflin)\b/],
  ['Curriculum Associates', /\b(?:i-Ready|Curriculum Associates)\b/]
];

export function vendorsIn(value) {
  return VENDORS.filter(([, pattern]) => pattern.test(value)).map(([name]) => name);
}

export function categorize(item, fallback) {
  const words = `${item.title} ${item.summary}`;
  if (fallback === 'security' || fallback === 'updates') return fallback;
  if (SECURITY.test(item.title)) return 'security';
  if (AI_STRICT.test(words) || AI_WORDS.test(words)) return 'ai';
  if (UPDATES.test(item.title)) return 'updates';
  return fallback;
}

const key = title =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 80);
const time = item => Date.parse(item.publishedAt) || 0;

/** The next Microsoft Patch Tuesday (second Tuesday of the month) on or after `now`, as YYYY-MM-DD. */
export function nextPatchTuesday(now = Date.now()) {
  const today = new Date(now);
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  for (let offset = 0; offset < 2; offset++) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
    const day = 1 + ((2 - first.getUTCDay() + 7) % 7) + 7;
    const date = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), day);
    if (date >= start) return new Date(date).toISOString().slice(0, 10);
  }
  return null;
}

/** Normalizes raw feed results into the Signal Desk front page plus national and local top stories. */
export function buildDesk(results, now = Date.now()) {
  const seen = new Set(),
    items = [];
  for (const { feed, entries } of results) {
    const desk = feed.desk || 'tech';
    for (const entry of entries || []) {
      const title = text(entry.title, 240);
      if (!title || !entry.link) continue;
      const k = key(title);
      if (seen.has(k)) continue;
      seen.add(k);
      const at = Date.parse(entry.at);
      // Skip undated stories and anything dated in the future or older than two weeks.
      if (!Number.isFinite(at) || at > now + 3600000 || now - at > 14 * 86400000) continue;
      const item = {
        title,
        url: entry.link,
        source: feed.name,
        publishedAt: new Date(at).toISOString(),
        summary: text(entry.body, 280),
        desk
      };
      const rule = desk === 'tech' ? BREAKING : desk === 'national' ? NATIONAL_BREAKING : LOCAL_BREAKING;
      item.breaking = now - at < FRESH[desk] && rule.test(item.title);
      if (desk === 'tech') {
        item.category = categorize(item, feed.category);
        item.vendors = vendorsIn(`${item.title} ${item.summary}`);
      }
      items.push(item);
    }
  }
  items.sort((a, b) => time(b) - time(a));
  const tech = items.filter(i => i.desk === 'tech');
  const techBreaking = tech
    .filter(i => i.breaking)
    .sort((a, b) => (b.vendors.length > 0) - (a.vendors.length > 0) || time(b) - time(a));
  for (const item of items)
    if (item.breaking) {
      const outlets = outletsReporting(item, items);
      item.outlets = outlets;
      item.major =
        item.desk === 'local'
          ? localRank(item) <= 1
          : item.desk === 'national'
            ? outlets >= 3
            : item.vendors.length > 0 && outlets >= 2;
      // ABC News coverage of the same story allows the ABC newscast to play on the hour.
      item.abc =
        item.source === 'ABC News' ||
        items.some(other => other.source === 'ABC News' && sameStory(item, other));
    }
  // Local news first, then national, then tech: the closer to home, the more it matters right now.
  const breaking = [
    ...items
      .filter(i => i.breaking && i.desk === 'local')
      .sort((a, b) => localRank(a) - localRank(b) || time(b) - time(a)),
    ...items.filter(i => i.breaking && i.desk === 'national'),
    ...techBreaking
  ].slice(0, 4);
  const security = tech.filter(i => i.category === 'security');
  const lead =
    techBreaking.find(i => i.vendors.length) ||
    security.find(i => i.vendors.length && now - time(i) < 72 * 3600000) ||
    techBreaking[0] ||
    security[0] ||
    tech[0] ||
    null;
  const used = new Set(lead ? [lead.url] : []);
  const sections = Object.fromEntries(
    CATEGORIES.map(category => [
      category,
      tech.filter(i => i.category === category && !used.has(i.url)).slice(0, 4)
    ])
  );
  return {
    lead,
    breaking,
    sections,
    national: interleave(
      items.filter(i => i.desk === 'national' && now - time(i) < 36 * 3600000),
      6
    ),
    local: localStories(items, now),
    patchTuesday: nextPatchTuesday(now),
    total: items.length
  };
}

/** Rhode Island first (East Bay highest), then everything else, newest first within each tier. */
function localStories(items, now) {
  const recent = items.filter(i => i.desk === 'local' && now - time(i) < 72 * 3600000);
  const ranked = [0, 1, 2].flatMap(tier =>
    interleave(
      recent.filter(i => localRank(i) === tier),
      6
    )
  );
  return ranked.slice(0, 6).map(i => ({ ...i, home: localRank(i) === 0 }));
}

// ABC News Update: ABC Audio's newscast, refreshed at the top of the hour, as a one-episode podcast.
export const NEWSCAST = { name: 'ABC News Update', url: 'https://feeds.megaphone.fm/ESP9792844572' };
/** The newest newscast episode: title, publish time, https audio URL and length in seconds. */
export function parseNewscast(raw) {
  const item = /<item\b[\s\S]*?<\/item>/i.exec(raw)?.[0];
  if (!item) return null;
  const field = name =>
    new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i')
      .exec(item)?.[1]
      ?.replace(/<!\[CDATA\[|\]\]>/g, '')
      .trim();
  const audio = /<enclosure\b[^>]*\burl="(https:\/\/[^"\s<>]+)"/i.exec(item)?.[1]?.replace(/&amp;/g, '&');
  const at = Date.parse(field('pubDate')),
    seconds = Number(field('itunes:duration'));
  if (!audio || !Number.isFinite(at)) return null;
  return {
    source: NEWSCAST.name,
    title: text(field('title') || NEWSCAST.name, 120),
    publishedAt: new Date(at).toISOString(),
    audio,
    seconds: Number.isFinite(seconds) && seconds > 0 && seconds < 900 ? seconds : null
  };
}

/** Keeps a feed's first `count` entries before parsing, so a full-text feed costs little CPU. */
export function firstEntries(raw, count = 25) {
  const close = /<\/(item|entry)>/gi;
  let match,
    seen = 0,
    cut = -1,
    tag = '';
  while ((match = close.exec(raw))) {
    if (++seen === count) {
      cut = match.index + match[0].length;
      tag = match[1].toLowerCase();
      break;
    }
  }
  if (cut < 0) return raw;
  return raw.slice(0, cut) + (tag === 'entry' ? '</feed>' : '</channel></rss>');
}

export async function techNews(
  env = {},
  fetcher = fetch,
  cache = globalThis.caches?.default,
  now = () => Date.now()
) {
  return cachedJSON(
    'news-v2',
    180,
    async () => {
      const newscast = upstream(NEWSCAST.url, {
        fetcher,
        timeout: 8000,
        limit: 256 * 1024,
        accept: 'application/rss+xml, application/xml'
      }).then(parseNewscast, () => null);
      const results = await Promise.all(
        FEEDS.map(async feed => {
          try {
            const raw = await upstream(feed.url, {
              fetcher,
              timeout: 8000,
              limit: 3 * 1024 * 1024,
              accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml'
            });
            return { feed, entries: parseFeed(firstEntries(raw)).slice(0, 25), ok: true };
          } catch (error) {
            return {
              feed,
              entries: [],
              ok: false,
              error: /Timeout|Abort/.test(error.name)
                ? 'timeout'
                : /Upstream HTTP (\d{3})/.exec(error.message)?.[1]
                  ? `HTTP ${/Upstream HTTP (\d{3})/.exec(error.message)[1]}`
                  : 'unavailable'
            };
          }
        })
      );
      const desk = buildDesk(results, now());
      return {
        ...desk,
        newscast: await newscast,
        sources: results.map(r => ({
          name: r.feed.name,
          id: r.feed.id,
          desk: r.feed.desk || 'tech',
          ok: r.ok,
          count: r.entries.length,
          ...(r.error ? { error: r.error } : {})
        }))
      };
    },
    cache
  );
}
