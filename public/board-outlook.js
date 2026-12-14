// The Outlook channel: how reliable each service has been this week, and what is coming up.
const DAY = 86400000;
const MIN_DAY_MS = 5 * 60_000; // less than five minutes in a state does not color a day
const SERVER_STATES = ['operational', 'degraded', 'outage', 'maintenance', 'unknown'];

/** The state that describes one day: the worst one that lasted long enough, or none without any data. */
export function dayState(bucket) {
  if (!bucket) return 'none';
  const ms = state => bucket[state] || 0;
  const total = SERVER_STATES.reduce((sum, state) => sum + ms(state), 0);
  if (!total) return 'none';
  for (const state of ['outage', 'degraded', 'maintenance']) if (ms(state) >= MIN_DAY_MS) return state;
  return ms('operational') > 0 ? 'operational' : 'unknown';
}

/**
 * One row per service, sorted with the least reliable first: seven day cells (oldest first), the share of
 * confirmed time that was operational, and how much time was lost. Services without history are listed last.
 */
export function reliabilityRows(services, daily, days = 7) {
  return services
    .map(service => {
      const buckets = daily?.[service.id] || null;
      const cells = Array.from({ length: days }, (_, i) => dayState(buckets?.[i]));
      const sum = state => (buckets || []).reduce((total, b) => total + (b[state] || 0), 0);
      const confirmed = SERVER_STATES.filter(s => s !== 'unknown').reduce((t, s) => t + sum(s), 0);
      return {
        service,
        cells,
        uptime: confirmed ? sum('operational') / confirmed : null,
        lostMs: sum('outage') + sum('degraded'),
        badDays: cells.filter(c => c === 'outage' || c === 'degraded').length
      };
    })
    .sort(
      (a, b) =>
        (a.uptime ?? 2) - (b.uptime ?? 2) ||
        b.lostMs - a.lostMs ||
        a.service.name.localeCompare(b.service.name)
    );
}
export function reliabilitySummary(rows) {
  const known = rows.filter(r => r.uptime !== null);
  return {
    known: known.length,
    perfect: known.filter(r => r.lostMs < MIN_DAY_MS && r.badDays === 0).length,
    lostMs: known.reduce((total, r) => total + r.lostMs, 0)
  };
}
export const uptimeText = value =>
  value === null ? '—' : value >= 0.9995 ? '100%' : `${(value * 100).toFixed(value >= 0.99 ? 2 : 1)}%`;

/**
 * Everything coming up in the next `horizonDays`, soonest first: scheduled maintenance from the services, the
 * next Patch Tuesday and the hand-written events in board-events.js. Dates are YYYY-MM-DD in the board's zone.
 */
export function agenda({
  upcoming = [],
  patchTuesday = null,
  events = [],
  now = Date.now(),
  horizonDays = 21
}) {
  const items = [];
  for (const { service, item } of upcoming) {
    const at = Date.parse(item.scheduledFor || item.startedAt);
    if (Number.isFinite(at)) items.push({ at, kind: 'maintenance', title: service.name, detail: item.title });
  }
  const dated = (date, kind, title, detail = '') => {
    const at = Date.parse(`${date}T09:00:00`);
    if (Number.isFinite(at)) items.push({ at, kind, title, detail, allDay: true });
  };
  if (patchTuesday) dated(patchTuesday, 'patch', 'Patch Tuesday', 'Microsoft security updates');
  for (const event of events) dated(event.date, 'event', event.title, event.detail);
  const start = now - 3600_000;
  return items
    .filter(item => item.at >= start && item.at <= now + horizonDays * DAY)
    .sort((a, b) => a.at - b.at);
}
