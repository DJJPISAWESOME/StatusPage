// How news stories are described on the dashboard and the Board.
import { DESK } from '$legacy/news-desk.js';
import { ago } from '$legacy/board-services.js';
import { storyAge } from './format';
import type { Json } from './api';

/** "Source · 12m ago · Your vendor: Google". */
export function storyMeta(item: Json, board = false): string {
  return [
    item.source,
    item.publishedAt ? (board ? ago(item.publishedAt) : storyAge(item.publishedAt)) : null,
    item.vendors?.length ? `Your vendor: ${item.vendors.join(', ')}` : null
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "East Bay · Source · 3h ago" for national and Rhode Island stories. */
export function worldMeta(item: Json, board = false): string {
  return [
    item.home ? 'East Bay' : null,
    item.source,
    item.publishedAt ? (board ? ago(item.publishedAt) : storyAge(item.publishedAt)) : null
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The lead and every section's stories, in desk order. */
export function deskItems(news: Json): Json[] {
  return news && !news.error
    ? [news.lead, ...Object.keys(DESK).flatMap(key => news.sections?.[key] || [])].filter(Boolean)
    : [];
}

/** "N of M sources (unavailable: a, b)". */
export function sourcesLine(news: Json): { ok: number; total: number; failed: string[] } {
  const sources: Json[] = news?.sources || [];
  return {
    ok: sources.filter(s => s.ok).length,
    total: sources.length,
    failed: [...new Set(sources.filter(s => !s.ok).map(s => s.name as string))]
  };
}

/**
 * Vendor news: what the vendors behind your services announced, grouped by vendor (newest
 * first). Reads `news.vendorNews` when the server provides it, else the desk's stories that name
 * a vendor. Stories naming no vendor are left out.
 */
export function vendorGroups(news: Json, limit = 3): { vendor: string; items: Json[] }[] {
  const items: Json[] = Array.isArray(news?.vendorNews) ? news.vendorNews : deskItems(news);
  const groups = new Map<string, Json[]>();
  const sorted = [...items].sort(
    (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)
  );
  for (const item of sorted) {
    const vendor: string | undefined = item.vendor || item.vendors?.[0];
    if (!vendor) continue;
    const list = groups.get(vendor) || [];
    if (!list.some(x => x.url === item.url && x.title === item.title)) list.push(item);
    groups.set(vendor, list);
  }
  return [...groups].map(([vendor, list]) => ({ vendor, items: list.slice(0, limit) }));
}

/**
 * CISA Known Exploited Vulnerabilities (/api/kev): entries for software you run first, then the
 * newest. `ours` marks a vendor or product Signal watches.
 */
export function kevItems(kev: Json, limit = 5): Json[] {
  if (!kev?.available) return [];
  return [...(kev.items || [])]
    .sort(
      (a, b) => Number(!!b.ours) - Number(!!a.ours) || String(b.dateAdded).localeCompare(String(a.dateAdded))
    )
    .slice(0, limit);
}
