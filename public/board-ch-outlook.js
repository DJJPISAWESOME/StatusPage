import { reliabilityRows, reliabilitySummary, uptimeText, agenda } from './board-outlook.js';
import { BOARD_EVENTS } from './board-events.js';
import { WARREN } from './board-weather.js';
import { until } from './board-services.js';
import { node, duration } from './board-dom.js';

// The Outlook channel: how reliable each service has been this week, and what is coming up.
export function createOutlookChannel(core) {
  const { store, screen, content, title, summary } = core;
  // Outlook: how reliable each service has been this week, and what is coming up.
  const outlookPages = ['Reliability this week', 'Coming up'];
  const DAY_LABELS = {
    operational: 'operational',
    degraded: 'degraded',
    outage: 'outage',
    maintenance: 'maintenance',
    unknown: 'unconfirmed',
    none: 'no data'
  };
  function outlook() {
    delete screen.dataset.conditions;
    title(
      outlookPages[core.page()],
      core.page() === 0
        ? 'Last 7 days, oldest day first · least reliable at the top'
        : 'Maintenance, Patch Tuesday and your own dates'
    );
    (core.page() === 0 ? reliabilityPage : aheadPage)();
  }
  function reliabilityPage() {
    const list = store.snapshot?.services || [];
    if (!store.daily) {
      content.append(
        node(
          'p',
          'tv-muted',
          store.week === null ? 'Loading the 7-day history…' : 'Daily history is not available right now.'
        )
      );
      return;
    }
    const rows = reliabilityRows(list, store.daily),
      stats = reliabilitySummary(rows);
    const lead = node('p', 'tv-outlook-lead');
    lead.textContent = stats.known
      ? `${stats.perfect} of ${stats.known} services had a clean week${stats.lostMs ? ` · ${duration(stats.lostMs)} of outages and degradation in all` : ''}`
      : 'No history has been recorded yet.';
    const days = Array.from({ length: 7 }, (_, i) =>
      new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString([], {
        weekday: 'narrow',
        timeZone: WARREN.timezone
      })
    );
    const grid = node('div', 'tv-outlook-grid');
    grid.setAttribute('role', 'table');
    grid.setAttribute('aria-label', 'Reliability by service for the last seven days');
    const half = Math.ceil(Math.min(rows.length, 34) / 2);
    for (const part of [rows.slice(0, half), rows.slice(half)]) {
      const column = node('div', 'tv-outlook-column');
      const head = node('div', 'tv-outlook-row tv-outlook-head');
      head.setAttribute('role', 'row');
      const strip = node('span', 'tv-outlook-days');
      for (const label of days) strip.append(node('i', '', label));
      head.append(node('span', '', 'Service'), strip, node('span', 'tv-outlook-uptime', 'Up'));
      column.append(head);
      for (const row of part) {
        const line = node('div', `tv-outlook-row${row.badDays ? ' tv-outlook-bad' : ''}`);
        line.setAttribute('role', 'row');
        const cells = node('span', 'tv-outlook-days');
        row.cells.forEach((state, i) => {
          const cell = node('i', `tv-day tv-day-${state}`);
          cell.title = `${days[i]} · ${DAY_LABELS[state]}`;
          cell.append(
            node(
              'b',
              '',
              { outage: '!', degraded: '!', maintenance: '↻', operational: '✓', unknown: '?', none: '·' }[
                state
              ]
            )
          );
          cells.append(cell);
        });
        line.append(
          node('span', 'tv-outlook-name', row.service.name),
          cells,
          node('span', 'tv-outlook-uptime', uptimeText(row.uptime))
        );
        line
          .querySelector('.tv-outlook-days')
          .setAttribute('aria-label', row.cells.map(c => DAY_LABELS[c]).join(', '));
        column.append(line);
      }
      grid.append(column);
    }
    content.append(lead, grid);
  }
  function aheadPage() {
    const view = summary();
    const items = agenda({
      upcoming: view.upcoming,
      patchTuesday: store.news?.patchTuesday,
      events: BOARD_EVENTS
    });
    if (!items.length) {
      content.append(node('p', 'tv-outlook-lead', 'Nothing scheduled in the next three weeks.'));
      return;
    }
    const list = node('ol', 'tv-agenda');
    const KIND = { maintenance: 'Maintenance', patch: 'Patch', event: 'Date' };
    let lastDay = '';
    for (const item of items.slice(0, 9)) {
      const day = new Date(item.at).toLocaleDateString([], {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: WARREN.timezone
      });
      const row = node('li', `tv-agenda-item tv-agenda-${item.kind}`);
      const when = node('div', 'tv-agenda-when');
      if (day !== lastDay) when.append(node('strong', '', day));
      when.append(
        node(
          'span',
          '',
          item.allDay
            ? until(new Date(item.at).toISOString(), Date.now(), WARREN.timezone)?.replace(
                /^now$/,
                'today'
              ) || ''
            : until(new Date(item.at).toISOString(), Date.now(), WARREN.timezone) || ''
        )
      );
      lastDay = day;
      const what = node('div', 'tv-agenda-what');
      what.append(node('span', 'tv-agenda-kind', KIND[item.kind]), node('strong', '', item.title));
      if (item.detail) what.append(node('span', '', item.detail));
      row.append(when, what);
      list.append(row);
    }
    content.append(list);
  }

  return { id: 'outlook', label: 'Outlook', pages: () => outlookPages, visible: () => true, render: outlook };
}
