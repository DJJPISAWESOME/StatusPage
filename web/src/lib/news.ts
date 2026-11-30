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
