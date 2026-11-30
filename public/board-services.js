import { boardStatus } from './board-status.js';

export function servicePages(services, size, now = Date.now()) {
  const priority = ['outage', 'degraded', 'maintenance', 'operational', 'unknown'];
  const sorted = [...services].sort(
    (a, b) =>
      priority.indexOf(boardStatus(a, now)) - priority.indexOf(boardStatus(b, now)) ||
      a.name.localeCompare(b.name)
  );
  const known = sorted.filter(service => boardStatus(service, now) !== 'unknown');
  const unknown = sorted.filter(service => boardStatus(service, now) === 'unknown');
  const pages = [];
  // Unconfirmed services get their own final page(s), never omitted or crowded.
  for (const group of [known, unknown])
    for (let i = 0; i < group.length; i += size) pages.push(group.slice(i, i + size));
  return pages.length ? pages : [[]];
}
// How many times the Services channel cycles through its issues in one airing. The spotlight shows
// one issue per page, so each issue gets one longer turn (and one progress segment) per airing.
export const SERVICE_ROUNDS = 1;
export const servicePageDuration = (duration, pages) => duration / (Math.max(1, pages) * SERVICE_ROUNDS);
export const serviceSlot = (elapsed, duration, pages) =>
  Math.min(
    Math.max(1, pages) * SERVICE_ROUNDS - 1,
    Math.max(0, Math.floor(elapsed / servicePageDuration(duration, pages)))
  );

const ISSUE_ORDER = ['outage', 'degraded', 'maintenance'];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Everything the Services channel shows on one screen: a verdict, the services
 * that need attention with their incidents, sources whose checks are failing,
 * scheduled work and notices that do not affect US users.
 */
export function boardSummary(services, now = Date.now()) {
  const list = services.map(service => ({ service, state: boardStatus(service, now) }));
  const count = state => list.filter(x => x.state === state).length;
  const counts = {
    operational: count('operational'),
    degraded: count('degraded'),
    outage: count('outage'),
    maintenance: count('maintenance'),
    unknown: count('unknown')
  };
  const issues = list
    .filter(x => ISSUE_ORDER.includes(x.state))
    .sort(
      (a, b) =>
        ISSUE_ORDER.indexOf(a.state) - ISSUE_ORDER.indexOf(b.state) ||
        a.service.name.localeCompare(b.service.name)
    );
  const unconfirmed = list.filter(x => x.state === 'unknown');
  const held = list.filter(x => x.service.held && x.state !== 'unknown');
  const upcoming = services
    .flatMap(service => (service.upcoming || []).map(item => ({ service, item })))
    .sort(
      (a, b) =>
        Date.parse(a.item.scheduledFor || a.item.startedAt) -
        Date.parse(b.item.scheduledFor || b.item.startedAt)
    );
  const notices = services.flatMap(service => (service.notices || []).map(item => ({ service, item })));
  const problems = counts.outage + counts.degraded;
  const verdict = !services.length
    ? { tone: 'unknown', title: 'Connecting to the status feed…' }
    : counts.outage
      ? {
          tone: 'outage',
          title: `${plural(counts.outage, 'outage')}${counts.degraded ? ` and ${plural(counts.degraded, 'degraded service')}` : ''}`
        }
      : counts.degraded
        ? { tone: 'degraded', title: `${plural(counts.degraded, 'service')} degraded` }
        : counts.maintenance
          ? {
              tone: 'maintenance',
              title: `All clear · ${plural(counts.maintenance, 'service')} in maintenance`
            }
          : counts.unknown === services.length
            ? { tone: 'unknown', title: 'Status can’t be confirmed right now' }
            : counts.unknown
              ? { tone: 'unknown', title: `No known issues · ${counts.unknown} unconfirmed` }
              : { tone: 'operational', title: 'All services operational' };
  verdict.detail = !services.length
    ? ''
    : counts.unknown === services.length
      ? 'No service has a recent successful check. The dashboard may have lost its connection to the status feed.'
      : problems || counts.maintenance
        ? `${counts.operational} of ${services.length} operational for US users`
        : `${counts.operational} of ${services.length} services confirmed operational${counts.unknown ? '' : ' · issues outside the US are listed as notices'}`;
  return { counts, issues, unconfirmed, held, upcoming, notices, verdict, total: services.length };
}

/** Most relevant provider incident for a service's effective state. */
export function leadIncident(service, state = boardStatus(service)) {
  const incidents = service.incidents || [];
  return (
    incidents.find(item => item.impact === state) ||
    incidents.find(item => item.impact !== 'operational') ||
    incidents[0]
  );
}

/** Splits issue cards into pages that fit the left column. */
export function issuePages(issues, size) {
  const pages = [];
  for (let i = 0; i < issues.length; i += size) pages.push(issues.slice(i, i + size));
  return pages.length ? pages : [[]];
}

/** "3 min ago", "2 h ago", "4 days ago" from an ISO time. */
export function ago(value, now = Date.now()) {
  const ms = now - Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** "in 3 h", "Tue 2:00 AM" for upcoming work. */
export function until(value, now = Date.now(), timeZone) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const ms = time - now;
  if (ms <= 0) return 'now';
  if (ms < 3600000) return `in ${Math.max(1, Math.round(ms / 60000))} min`;
  if (ms < 12 * 3600000) return `in ${Math.round(ms / 3600000)} h`;
  // A bare weekday is ambiguous a week or more out, so add the date.
  return new Date(time).toLocaleString([], {
    weekday: 'short',
    ...(ms > 6 * 86400000 ? { month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {})
  });
}

// The Services channel's layer stack, top to bottom: what people use down to how traffic
// leaves the building. A layer shows where trouble sits, not proven cause: Signal does not
// know which apps run on which cloud or CDN.
export const LAYERS = Object.freeze([
  {
    id: 'apps',
    name: 'Classroom apps',
    detail: 'What students and teachers use',
    ids: ['i-ready', 'hmh', 'follett', 'incidentiq', 'clever', 'seesaw', 'imagine-learning', 'finalsite']
  },
  {
    id: 'identity',
    name: 'Identity, devices & productivity',
    detail: 'Sign-in, device management, mail and docs',
    ids: [
      'jamf',
      'duo',
      'adobe-cc',
      'google-workspace',
      'apple-services',
      'apple-developer',
      'openai',
      'dexcom'
    ]
  },
  {
    id: 'cloud',
    name: 'Cloud, CDN & email',
    detail: 'Where apps are hosted and delivered from',
    ids: [
      'aws',
      'azure',
      'google-cloud',
      'oracle-cloud',
      'ibm-cloud',
      'akamai',
      'fastly',
      'bunny-net',
      'cachefly',
      'mimecast',
      'wasabi'
    ]
  },
  {
    id: 'network',
    name: 'Network & DNS',
    detail: 'How traffic leaves the building',
    ids: ['cloudflare', 'tailscale', 'quad9', 'dnsfilter', 'meraki']
  }
]);
/** The layer a service belongs to; services not listed fall back by catalog category. */
export function layerOf(service) {
  return (
    LAYERS.find(layer => layer.ids.includes(service.id)) ||
    LAYERS[service.category === 'infrastructure' ? 2 : 1]
  );
}
/** Services grouped by layer, in layer order, each layer keeping the catalog's order. */
export function servicesByLayer(services) {
  return LAYERS.map(layer => ({ layer, services: services.filter(service => layerOf(service) === layer) }));
}
/** A layer can contain both an active incident and services with unconfirmed status. */
export function layerCondition(services, now = Date.now()) {
  const { issues, counts } = boardSummary(services, now);
  const attention = issues.length ? `${issues.length} need${issues.length === 1 ? 's' : ''} attention` : '';
  const unknown = counts.unknown ? `${counts.unknown} unconfirmed` : '';
  return {
    tone: issues[0]?.state || (counts.unknown ? 'unknown' : 'operational'),
    label: [attention, unknown].filter(Boolean).join(' · ') || `${counts.operational} operational`
  };
}
/** "3h 12m" for an elapsed time, "45m" under an hour, "2d 4h" over a day. */
export function elapsed(value, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}
