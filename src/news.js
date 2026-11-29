// Tech news for the Board's Signal Desk channel: a few public feeds, sorted into
// AI, Security, Software updates and Industry, with stories that mention the
// vendors this dashboard watches flagged and urgent stories marked as breaking.
// Feed text is untrusted; it is reduced to plain text and https links only.
import { upstream } from './security.js';
import { parseFeed, text } from './providers.js';
import { cachedJSON } from './weather.js';

export const FEEDS = [
  { id: 'cisa', name: 'CISA', url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml', category: 'security' },
  { id: 'bleepingcomputer', name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', category: 'security' },
  { id: 'thehackernews', name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews', category: 'security' },
  { id: 'verge-ai', name: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', category: 'ai' },
  { id: 'verge', name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', category: 'industry' },
  { id: 'ars', name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', category: 'industry' },
  { id: 'chrome', name: 'Chrome Releases', url: 'https://chromereleases.googleblog.com/feeds/posts/default', category: 'updates' },
  { id: 'apple', name: 'Apple Developer', url: 'https://developer.apple.com/news/releases/rss/releases.rss', category: 'updates' }
];
export const CATEGORIES = ['ai', 'security', 'updates', 'industry'];

// "AI" is matched case-sensitively so that words like "said" or "aid" never count.
const AI_STRICT = /\b(?:AI|A\.I\.|LLMs?|GPT[-\w.]*|ChatGPT|Gemini|Claude|Copilot|OpenAI|Anthropic|DeepSeek)\b/;
const AI_WORDS = /\b(?:artificial intelligence|machine learning|chatbots?|language models?)\b/i;
const SECURITY = /\b(?:vulnerabilit(?:y|ies)|exploit(?:ed|s)?|zero[- ]day|CVE-\d{4}-\d{3,7}|ransomware|breach(?:es|ed)?|malware|phishing|hack(?:ers?|ed)|backdoor|botnet|data leak|spyware|cyberattack)\b/i;
const UPDATES = /\b(?:updates?|released?|releases|patch(?:es|ed)?|rolls? out|rolling out|Patch Tuesday|security fixes|stable channel|beta \d+|RC \d+)\b/i;
const BREAKING = /\b(?:outages?|is down|went down|goes down|down for|offline|disruptions?|zero[- ]day|actively exploited|exploited in (?:the wild|attacks)|emergency (?:update|patch|fix)|critical (?:vulnerability|flaw))\b/i;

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

export function vendorsIn(value) { return VENDORS.filter(([, pattern]) => pattern.test(value)).map(([name]) => name); }

export function categorize(item, fallback) {
  const words = `${item.title} ${item.summary}`;
  if (fallback === 'security' || fallback === 'updates') return fallback;
  if (SECURITY.test(item.title)) return 'security';
  if (AI_STRICT.test(words) || AI_WORDS.test(words)) return 'ai';
  if (UPDATES.test(item.title)) return 'updates';
  return fallback;
}

const key = title => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
const time = item => Date.parse(item.publishedAt) || 0;

/** The next Microsoft Patch Tuesday (second Tuesday of the month) on or after `now`, as YYYY-MM-DD. */
export function nextPatchTuesday(now = Date.now()) {
  const today = new Date(now); const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  for (let offset = 0; offset < 2; offset++) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
    const day = 1 + ((2 - first.getUTCDay() + 7) % 7) + 7;
    const date = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), day);
    if (date >= start) return new Date(date).toISOString().slice(0, 10);
  }
  return null;
}

/** Normalizes raw feed results into the Signal Desk front page. */
export function buildDesk(results, now = Date.now()) {
  const seen = new Set(), items = [];
  for (const { feed, entries } of results) {
    for (const entry of entries || []) {
      const title = text(entry.title, 240);
      if (!title || !entry.link) continue;
      const k = key(title); if (seen.has(k)) continue; seen.add(k);
      const at = Date.parse(entry.at);
      // Skip undated stories and anything dated in the future or older than two weeks.
      if (!Number.isFinite(at) || at > now + 3600000 || now - at > 14 * 86400000) continue;
      const item = { title, url: entry.link, source: feed.name, publishedAt: new Date(at).toISOString(), summary: text(entry.body, 280) };
      item.category = categorize(item, feed.category);
      item.vendors = vendorsIn(`${item.title} ${item.summary}`);
      item.breaking = now - at < 36 * 3600000 && BREAKING.test(item.title);
      items.push(item);
    }
  }
  items.sort((a, b) => time(b) - time(a));
  const breaking = items.filter(i => i.breaking).sort((a, b) => (b.vendors.length > 0) - (a.vendors.length > 0) || time(b) - time(a)).slice(0, 3);
  const security = items.filter(i => i.category === 'security');
  const lead = breaking.find(i => i.vendors.length) || security.find(i => i.vendors.length && now - time(i) < 72 * 3600000) || breaking[0] || security[0] || items[0] || null;
  const used = new Set(lead ? [lead.url] : []);
  const sections = Object.fromEntries(CATEGORIES.map(category => [category, items.filter(i => i.category === category && !used.has(i.url)).slice(0, 4)]));
  return { lead, breaking, sections, patchTuesday: nextPatchTuesday(now), total: items.length };
}

export async function techNews(env = {}, fetcher = fetch, cache = globalThis.caches?.default, now = () => Date.now()) {
  return cachedJSON('news-v1', 900, async () => {
    const results = await Promise.all(FEEDS.map(async feed => {
      try {
        const raw = await upstream(feed.url, { fetcher, timeout: 8000, limit: 3 * 1024 * 1024, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
        return { feed, entries: parseFeed(raw).slice(0, 40), ok: true };
      } catch (error) {
        return { feed, entries: [], ok: false, error: /Timeout|Abort/.test(error.name) ? 'timeout' : /Upstream HTTP (\d{3})/.exec(error.message)?.[1] ? `HTTP ${/Upstream HTTP (\d{3})/.exec(error.message)[1]}` : 'unavailable' };
      }
    }));
    const desk = buildDesk(results, now());
    return { ...desk, sources: results.map(r => ({ name: r.feed.name, id: r.feed.id, ok: r.ok, count: r.entries.length, ...(r.error ? { error: r.error } : {}) })) };
  }, cache);
}
