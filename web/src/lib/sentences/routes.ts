// What "Routes from here" says, from /api/local's `paths` (the Rust server's traceroutes). The
// server compares each trace with the target's usual route and keeps the changes that lasted;
// here they become sentences with a time: "DNS to Resolver B is taking the long way: through
// Chicago via Example Exchange (+22 ms), since 9:42 AM." and "… is back to the usual route
// through New York at 11:05 AM." A resolver removed from dnsdist is a quiet note, never a fault.
import type { Json } from '../api';
import type { Sentence } from './types';

/** "9:42 AM" in the given time zone. */
export function clock(value: string, timeZone?: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })
    : '';
}

const strip = (text: string): string => text.replace(/\.$/, '');

/** An ongoing change with its start: "…(+22 ms), since 9:42 AM." */
export function activeText(target: Json, timeZone?: string): string {
  const a = target.active;
  if (!a) return '';
  const at = clock(a.since, timeZone);
  return `${strip(a.text)}${at ? `, since ${at}` : ''}.`;
}

/** A history line: a change or its end, with when. */
export function eventText(event: Json, timeZone?: string): string {
  const at = clock(event.recovered ? event.at : event.since, timeZone);
  return `${strip(event.text)}${at ? ` ${event.recovered ? 'at' : 'from'} ${at}` : ''}.`;
}

/** "Resolver C was removed from the resolvers at 2:10 PM." */
export function retiredText(entry: Json, timeZone?: string): string {
  const at = clock(entry.at, timeZone);
  return `${strip(entry.text)}${at ? ` at ${at}` : ''}.`;
}

/** The route in words: "Providence → Boston → New York · 9 hops · 10 ms". */
export function routeLine(target: Json): string {
  if (target.error) return target.error;
  if (!target.hopCount) return 'Not traced yet';
  const parts = [
    target.cities?.length ? target.cities.join(' → ') : '',
    `${target.hopCount} ${target.hopCount === 1 ? 'hop' : 'hops'}`,
    Number.isFinite(target.rttMs) ? `${Math.round(target.rttMs)} ms` : ''
  ];
  return parts.filter(Boolean).join(' · ');
}

/** The usual route in words, or that it is still being learned. */
export function usualLine(target: Json): string {
  const b = target.baseline;
  if (!b) return target.state === 'learning' ? 'Learning the usual route' : '';
  return `Usually ${b.cities?.length ? `${b.cities.join(' → ')} · ` : ''}${b.hopCount} hops · ${Math.round(b.rttMs ?? 0)} ms`;
}

/** The networks a route crosses: "via Example Regional and Example Backbone". */
export function viaLine(target: Json): string {
  const n: string[] = target.networks || [];
  if (!n.length) return '';
  return `via ${n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`}`;
}

/** The page's sentence. */
export function routesSentence(paths: Json, timeZone?: string): Sentence {
  const kicker = 'Routes from here';
  const targets: Json[] = paths?.targets || [];
  if (paths && paths.supported === false)
    return {
      field: 'neutral',
      kicker,
      headline: 'Traceroute isn’t supported here.',
      detail: 'Signal traces routes only when its server runs on Linux.'
    };
  if (!targets.length)
    return {
      field: 'neutral',
      kicker,
      headline: 'No routes to trace yet.',
      detail: 'Targets appear once the resolvers and services to trace are known.'
    };
  const changed = targets.filter(t => t.active);
  if (changed.length)
    return {
      field: 'attention',
      kicker: `${kicker} · ${changed.length} ${changed.length === 1 ? 'route has' : 'routes have'} changed`,
      headline: strip(changed[0].active.text) + '.',
      detail: [
        changed[0].active.since ? `Since ${clock(changed[0].active.since, timeZone)}.` : '',
        usualLine(changed[0]) ? `${usualLine(changed[0])}.` : '',
        changed[1] ? `Also: ${strip(changed[1].active.text)}.` : ''
      ]
        .filter(Boolean)
        .join(' ')
    };
  const learning = targets.filter(t => t.state === 'learning').length;
  const unknown = targets.filter(t => t.state === 'unknown').length;
  const usual = targets.length - learning - unknown;
  return {
    field: usual ? 'calm' : 'neutral',
    kicker,
    headline: usual ? 'Traffic takes its usual routes.' : 'Learning the usual routes.',
    detail: [
      `${targets.length} ${targets.length === 1 ? 'route is' : 'routes are'} traced every ${Math.round((paths.intervalSeconds || 900) / 60)} minutes.`,
      learning ? `${learning} still learning what is usual.` : '',
      unknown ? `${unknown} couldn’t be traced last time.` : ''
    ]
      .filter(Boolean)
      .join(' ')
  };
}

/**
 * Route changes for the Board's routing timeline, shaped like its other reports so they list
 * beside them. Only ongoing changes: an ended detour is history, not news.
 */
export function timelineReports(paths: Json): Json[] {
  return ((paths?.targets || []) as Json[])
    .filter(t => t.active)
    .map(t => ({
      id: `route-${t.name}-${t.active.since}`,
      type: `Route change · ${t.name}`,
      state: 'Seen from here',
      description: strip(t.active.text) + '.',
      start: t.active.since,
      asns: [],
      countries: [],
      via: []
    }));
}

/** New, raised route changes not seen yet (keys remembered in `seen`); none on the first call. */
export function freshChanges(paths: Json, seen: Set<string> | null): { keys: Set<string>; fresh: Json[] } {
  const keys = new Set<string>();
  const fresh: Json[] = [];
  for (const t of (paths?.targets || []) as Json[]) {
    if (!t.active) continue;
    const key = `${t.name}|${t.active.since}`;
    keys.add(key);
    if (seen && !seen.has(key)) fresh.push(t);
  }
  return { keys: new Set([...(seen || []), ...keys]), fresh };
}
