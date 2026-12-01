// What the Board's ticker carries: breaking news (with the status page of a named vendor),
// closings (East Bay first, then a statewide count), exploited flaws in software you run (CISA
// KEV), vendor announcements, then national (NPR) and Rhode Island (WPRI 12) top stories.
// Service status never becomes breaking news.
import { relatedServices } from '$shared/news-desk.js';
import { closingsSummary, closingText } from '$shared/closings.js';
import { boardStatus } from '$shared/board-status.js';
import { LABELS } from '../format';
import { kevItems, vendorGroups } from '../news';
import type { Json } from '../api';

export interface TickerItem {
  label?: boolean;
  urgent?: boolean;
  text: string;
}

export function tickerItems(news: Json, closings: Json, services: Json[], kev: Json = null): TickerItem[] {
  const items: TickerItem[] = [];
  const ok = news && !news.error ? news : null;
  const urgent = ok?.breaking?.[0] || null;
  if (urgent) {
    items.push({ label: true, urgent: true, text: urgent.desk === 'local' ? 'BREAKING · RI' : 'BREAKING' });
    items.push({ text: `${urgent.title} · ${urgent.source}` });
    for (const related of relatedServices(urgent, services, s => boardStatus(s), LABELS))
      items.push({ text: `Your status page · ${related.text}` });
  }
  const shut = closingsSummary(closings);
  if (shut?.count) {
    items.push({ label: true, urgent: shut.home.length > 0, text: 'CLOSINGS' });
    for (const entry of shut.home.slice(0, 4)) items.push({ text: closingText(entry) });
    const rest = shut.count - shut.home.length;
    if (rest)
      items.push({
        text: `${rest} ${shut.home.length ? 'more ' : ''}${rest === 1 ? 'closing or delay' : 'closings and delays'} statewide`
      });
  }
  const exploited = kevItems(kev, 3).filter(item => item.ours);
  if (exploited.length) {
    items.push({ label: true, urgent: true, text: 'EXPLOITED · SOFTWARE YOU RUN' });
    for (const item of exploited)
      items.push({
        text: `${item.vendor} ${item.product} · ${item.cveID}${item.dueDate ? ` · patch by ${item.dueDate}` : ''}`
      });
  }
  const notUrgent = (item: Json) => !urgent || item.url !== urgent.url;
  const vendors = vendorGroups(ok, 1).filter(group => notUrgent(group.items[0]));
  items.push({ label: true, text: 'VENDOR NEWS' });
  if (!vendors.length && !urgent) {
    items.push({ text: news?.error ? 'headlines unavailable right now' : 'loading headlines…' });
    return items;
  }
  for (const group of vendors.slice(0, 6)) items.push({ text: `${group.vendor} · ${group.items[0].title}` });
  for (const [label, list] of [
    ['NATIONAL', ok?.national],
    ['RHODE ISLAND', ok?.local]
  ] as const) {
    const top = ((list || []) as Json[]).filter(notUrgent).slice(0, 2);
    if (top.length) {
      items.push({ label: true, text: label });
      for (const item of top) items.push({ text: item.title });
    }
  }
  return items;
}
