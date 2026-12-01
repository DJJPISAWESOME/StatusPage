// Seven days of observation history (/api/history?days=7, see src/history.js) shaped for the
// Board: a share bar per service, problems resolved this week, and per-day uptime for the
// Uptime page. Missing observations are never counted as uptime: uptime is the operational
// share of *confirmed* time, and coverage is reported separately.
import { localParts } from '$shared/board-weather.js';

export const STATES = ['operational', 'degraded', 'outage', 'maintenance', 'unknown'] as const;
export type State = (typeof STATES)[number];
export type Totals = Record<string, Partial<Record<State, number>>>;
export interface HistoryRow {
  id: number;
  service_id: string;
  status: State;
  start_ms: number;
  effectiveEndMs: number;
}
const DAY = 86400000;

/** Milliseconds in each state per service, from the response's totals. */
export function weekTotals(data: {
  totals?: { service_id: string; status: State; duration_ms: number }[];
}): Totals {
  const totals: Totals = {};
  for (const row of data.totals || []) (totals[row.service_id] ||= {})[row.status] = row.duration_ms;
  return totals;
}

/** Proportional segments for a 7-day bar and the operational share of confirmed time. */
export function weekBar(totals?: Partial<Record<State, number>>): {
  segments: { state: State; share: number }[];
  label: string;
} {
  const sum = totals ? STATES.reduce((total, state) => total + (totals[state] || 0), 0) : 0;
  if (!totals || !sum) return { segments: [], label: '—' };
  const segments = STATES.filter(s => (totals[s] || 0) > 0).map(state => ({
    state,
    share: (totals[state] || 0) / sum
  }));
  const confirmed = sum - (totals.unknown || 0);
  return {
    segments,
    label: confirmed > 0 ? `${Math.round(((totals.operational || 0) / confirmed) * 100)}%` : '—'
  };
}

/** Services operational now that spent at least five minutes in an outage or degraded this week. */
export function resolvedThisWeek<T extends { id: string }>(
  services: T[],
  week: Totals | null,
  stateOf: (s: T) => string
): { service: T; state: 'outage' | 'degraded'; ms: number }[] {
  if (!week) return [];
  return services
    .filter(service => stateOf(service) === 'operational')
    .map(service => {
      const totals = week[service.id] || {};
      return {
        service,
        state: (totals.outage ? 'outage' : 'degraded') as 'outage' | 'degraded',
        ms: (totals.outage || 0) + (totals.degraded || 0)
      };
    })
    .filter(item => item.ms >= 5 * 60000)
    .sort((a, b) => b.ms - a.ms);
}

/** The start of the local calendar day containing `ms` in a time zone. */
export function startOfLocalDay(ms: number, timeZone: string): number {
  const parts = localParts(Math.floor(ms / 1000), timeZone);
  const seconds = Math.floor(ms / 1000) % 60;
  return ms - (((parts.hour * 60 + parts.minute) * 60 + seconds) * 1000 + (ms % 1000));
}

export interface DayCell {
  start: number;
  end: number;
  weekday: string;
  ms: Record<State, number>;
  /** Operational share of confirmed time, 0–1, or null when nothing was confirmed. */
  uptime: number | null;
  /** Observed share of the day, 0–1. */
  coverage: number;
  /** The worst state seen that day ('unknown' only when nothing was confirmed). */
  worst: State | 'none';
}

/** Seven local days, oldest first, ending today, for each service with history (and each of `ids`). */
export function dailyUptime(
  rows: HistoryRow[],
  { until, timeZone, days = 7, ids = [] }: { until: number; timeZone: string; days?: number; ids?: string[] }
): Map<string, DayCell[]> {
  const today = startOfLocalDay(until, timeZone);
  const starts = Array.from({ length: days }, (_, i) =>
    startOfLocalDay(today - (days - 1 - i) * DAY + DAY / 2, timeZone)
  );
  const windows = starts.map((start, i) => ({ start, end: i + 1 < starts.length ? starts[i + 1] : until }));
  const byService = new Map<string, DayCell[]>();
  const cellsFor = (id: string) => {
    let cells = byService.get(id);
    if (!cells) {
      cells = windows.map(w => ({
        ...w,
        weekday: localParts(Math.floor((w.start + 3600000) / 1000), timeZone).weekday,
        ms: { operational: 0, degraded: 0, outage: 0, maintenance: 0, unknown: 0 },
        uptime: null,
        coverage: 0,
        worst: 'none' as const
      }));
      byService.set(id, cells);
    }
    return cells;
  };
  // Services with no observations this week still get seven (empty) days.
  for (const id of ids) cellsFor(id);
  for (const row of rows) {
    const cells = cellsFor(row.service_id);
    for (const cell of cells) {
      const overlap = Math.min(row.effectiveEndMs, cell.end) - Math.max(row.start_ms, cell.start);
      if (overlap > 0 && STATES.includes(row.status)) cell.ms[row.status] += overlap;
    }
  }
  for (const cells of byService.values())
    for (const cell of cells) {
      const total = STATES.reduce((sum, s) => sum + cell.ms[s], 0);
      const confirmed = total - cell.ms.unknown;
      cell.uptime = confirmed > 0 ? cell.ms.operational / confirmed : null;
      cell.coverage = cell.end > cell.start ? Math.min(1, total / (cell.end - cell.start)) : 0;
      cell.worst = !total
        ? 'none'
        : cell.ms.outage
          ? 'outage'
          : cell.ms.degraded
            ? 'degraded'
            : cell.ms.maintenance
              ? 'maintenance'
              : confirmed > 0
                ? 'operational'
                : 'unknown';
    }
  return byService;
}

/** "≈ 3 h" or "≈ 12 min" for a duration. */
export const roughDuration = (ms: number): string =>
  ms >= 3600000 ? `≈ ${Math.round(ms / 3600000)} h` : `≈ ${Math.max(1, Math.round(ms / 60000))} min`;
