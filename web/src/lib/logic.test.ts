import { describe, expect, it } from 'vitest';
import { createNetworkAlarm, spokenNetwork, HOLD_MS } from './network-alarm';
import { dailyUptime, weekBar, weekTotals, resolvedThisWeek, startOfLocalDay } from './uptime';
import { vendorGroups, kevItems } from './news';
import { causeResolver, causeText } from './causes';
import { pageAssets } from './hot-swap';
import { modelSeries } from './weather';
import { tickerItems } from './board/ticker';

describe('network alarm', () => {
  it('announces once after three minutes of bad, and once on recovery', () => {
    const alarm = createNetworkAlarm();
    expect(alarm.update('bad', 0)).toBeNull();
    expect(alarm.update('bad', HOLD_MS - 1)).toBeNull();
    expect(alarm.update('bad', HOLD_MS)).toEqual({ kind: 'down', since: 0 });
    expect(alarm.update('bad', HOLD_MS * 5)).toBeNull();
    expect(alarm.update('unknown', HOLD_MS * 6)).toBeNull();
    expect(alarm.update('watch', HOLD_MS * 7)).toEqual({ kind: 'recovered', since: 0 });
    expect(alarm.update('ok', HOLD_MS * 8)).toBeNull();
  });
  it('stays quiet for a short blip', () => {
    const alarm = createNetworkAlarm();
    alarm.update('bad', 0);
    expect(alarm.update('ok', 60000)).toBeNull();
    expect(alarm.update('bad', 70000)).toBeNull();
    expect(alarm.update('bad', 70000 + HOLD_MS - 1)).toBeNull();
  });
  it('speaks plainly', () => {
    expect(
      spokenNetwork(
        { kind: 'down', since: 0 },
        'Problem at this display',
        'Latency to Signal: 900 ms',
        180000
      )
    ).toBe('Network alert. Problem at this display. Latency to Signal: 900 ms. For 3 minutes.');
    expect(spokenNetwork({ kind: 'recovered', since: 0 }, '', '', 600000)).toBe(
      'Network recovered after 10 minutes.'
    );
  });
});

describe('uptime', () => {
  const DAY = 86400000;
  const until = Date.UTC(2026, 11, 1, 17); // noon in New York
  it('totals and bars never count unknown time as uptime', () => {
    const totals = weekTotals({
      totals: [
        { service_id: 'a', status: 'operational', duration_ms: 90 },
        { service_id: 'a', status: 'outage', duration_ms: 10 },
        { service_id: 'a', status: 'unknown', duration_ms: 100 }
      ]
    });
    expect(weekBar(totals.a).label).toBe('90%');
    expect(weekBar(undefined)).toEqual({ segments: [], label: '—' });
  });
  it('lists problems resolved this week', () => {
    const totals = { a: { operational: 1, outage: 10 * 60000 }, b: { operational: 1, degraded: 60000 } };
    const list = resolvedThisWeek([{ id: 'a' }, { id: 'b' }], totals, () => 'operational');
    expect(list.map(x => x.service.id)).toEqual(['a']);
  });
  it('splits intervals into local days', () => {
    const tz = 'America/New_York';
    const today = startOfLocalDay(until, tz);
    expect(new Date(today).toISOString()).toBe('2026-12-01T05:00:00.000Z');
    const rows = [
      {
        id: 1,
        service_id: 'a',
        status: 'operational' as const,
        start_ms: until - 8 * DAY,
        effectiveEndMs: until - 3600000
      },
      { id: 2, service_id: 'a', status: 'outage' as const, start_ms: until - 3600000, effectiveEndMs: until }
    ];
    const days = dailyUptime(rows, { until, timeZone: tz, ids: ['a', 'b'] });
    const a = days.get('a')!;
    expect(a).toHaveLength(7);
    expect(a[0].worst).toBe('operational');
    expect(a[6].worst).toBe('outage');
    expect(a[6].uptime).toBeCloseTo(11 / 12, 2);
    expect(days.get('b')!.every(d => d.worst === 'none' && d.uptime === null)).toBe(true);
  });
});

describe('news helpers', () => {
  it('groups vendor news by vendor, newest first', () => {
    const groups = vendorGroups({
      vendorNews: [
        { vendor: 'Jamf', title: 'Old', publishedAt: '2026-11-01' },
        { vendor: 'Google', title: 'New', publishedAt: '2026-11-30' },
        { vendor: 'Jamf', title: 'Newer', publishedAt: '2026-11-20' }
      ]
    });
    expect(groups.map(g => [g.vendor, g.items.map(i => i.title)])).toEqual([
      ['Google', ['New']],
      ['Jamf', ['Newer', 'Old']]
    ]);
  });
  it('puts exploited flaws in software we run first', () => {
    const items = kevItems({
      available: true,
      items: [
        { cveID: '1', dateAdded: '2026-11-30', ours: false },
        { cveID: '2', dateAdded: '2026-11-01', ours: true }
      ]
    });
    expect(items.map(i => i.cveID)).toEqual(['2', '1']);
    expect(kevItems({ available: false })).toEqual([]);
  });
  it('names a possible cause: a troubled app on a troubled cloud', () => {
    const services = [
      { id: 'openai', name: 'OpenAI', status: 'degraded', runsOn: ['azure'] },
      { id: 'azure', name: 'Azure', status: 'outage', incidents: [{ title: 'East US errors' }] },
      { id: 'clever', name: 'Clever', status: 'degraded', runsOn: ['aws'] },
      { id: 'aws', name: 'AWS', status: 'operational' }
    ];
    const cloud = {
      providers: [
        {
          id: 'aws',
          name: 'Amazon (AWS)',
          active: true,
          events: [{ ongoing: true, description: 'Traffic anomaly' }]
        }
      ]
    };
    const causeOf = causeResolver(services, cloud, s => s.status);
    expect(causeText(causeOf(services[0]))).toBe('Possible cause: Azure · East US errors');
    expect(causeOf(services[2])).toMatchObject({
      name: 'AWS',
      title: 'Traffic anomaly',
      source: 'Cloudflare Radar'
    });
    expect(causeOf(services[3])).toBeNull();
  });
  it('builds the ticker with exploited flaws and vendor news', () => {
    const items = tickerItems(
      { vendorNews: [{ vendor: 'Jamf', title: 'Jamf Pro released', publishedAt: '2026-12-01' }] },
      null,
      [],
      {
        available: true,
        items: [{ cveID: 'CVE-1', vendor: 'Google', product: 'Chrome', ours: true, dueDate: '2026-12-21' }]
      }
    );
    expect(items.map(i => i.text)).toEqual([
      'EXPLOITED · SOFTWARE YOU RUN',
      'Google Chrome · CVE-1 · patch by 2026-12-21',
      'VENDOR NEWS',
      'Jamf · Jamf Pro released'
    ]);
  });
});

describe('hot swap', () => {
  it('finds the new page’s stylesheet and entry script', () => {
    expect(
      pageAssets(
        '<html><head><link rel="stylesheet" crossorigin href="/assets/style-B.css"><script type="module" crossorigin src="/assets/index-B.js"></script></head><body></body></html>'
      )
    ).toEqual({ styles: ['/assets/style-B.css'], entry: '/assets/index-B.js' });
  });
});

describe('weather series', () => {
  it('takes any number of models and keeps gaps', () => {
    const hourly = { time: [0, 3600, 7200], temperature_2m: [1, null, 3], precipitation: [0, 0.1, 0] };
    const series = modelSeries(
      [
        { name: 'A', available: true, hourly },
        { name: 'B', available: true, hourly: { time: [0], temperature_2m: [2] } },
        { name: 'C', available: false }
      ],
      0,
      2
    );
    expect(series.map(s => s.points.length)).toEqual([3, 1, 0]);
    expect(series[0].points[1]).toEqual([3600, null]);
    expect(series[0].precipitation).toHaveLength(3);
    expect(series[1].precipitation).toEqual([]);
  });
});
