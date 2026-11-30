import { reportPage, asnLabel, networkReportState, launchPending } from './network-report.js';
import {
  displayRows,
  networkRows,
  beyondRows,
  networkVerdict,
  pathHops,
  timelineLanes,
  timelineDays,
  timelineReports,
  launchSteps,
  ongoing
} from './network-board.js';
const node = (tag, cls, text) => {
  const el = document.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
const date = value =>
  value
    ? new Date(value).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      })
    : 'Time unavailable';
const link = (label, url) => {
  const el = node('a', 'tv-map-link', label);
  el.href = url;
  el.target = '_blank';
  el.rel = 'noopener noreferrer';
  return el;
};
export function feedDiagnostic(feed) {
  if (!feed) return 'Missing feed';
  const reasons = {
    http_401: 'Authentication rejected (401)',
    http_403: 'Access denied (403)',
    http_429: 'Rate limited (429)',
    timeout: 'Source timed out',
    invalid_response: 'Invalid source response',
    response_too_large: 'Source response too large',
    request_failed: 'Source request failed',
    worker_request_limit: 'Worker request budget exceeded'
  };
  return reasons[feed.detail] || feed.reason || 'Unavailable';
}
const feedNames = { outages: 'Outage reports', leaks: 'Route leaks', hijacks: 'Potential hijacks' };
function emptyReport(report, section) {
  const state = networkReportState(report, section),
    panel = node('article', 'tv-watch-empty');
  panel.dataset.state = state;
  const scope = 'UPSTREAMS AND NORTH AMERICA';
  const messages = {
    loading: ['Gathering network reports', 'The Board will update automatically when the sources respond.'],
    error: [
      'Network reports temporarily unavailable',
      'The next refresh will retry automatically. Current network health is unknown.'
    ],
    disconnected: [
      'Report feeds are not connected',
      'Routing observations are separate from outage coverage. No incident assessment is available.'
    ],
    stale: [
      'Waiting for a fresh report',
      'A fresh report is overdue. Previous observations are retained; current coverage is unconfirmed.'
    ],
    incomplete: [
      'Report coverage is incomplete',
      'Coverage is unknown for the sources or networks listed below. Available reports cannot establish current health.'
    ],
    partial: [
      'More reports are still loading',
      'No matches in the reports loaded so far. The remaining seven-day history is still being checked.'
    ],
    empty: [
      'No relevant recent detections',
      'No current reports matched our networks, their upstreams, or regional outage context.'
    ]
  };
  const [heading, detail] = messages[state] || messages.incomplete;
  panel.append(
    node('span', 'tv-watch-kicker', scope),
    node('h2', '', heading),
    node('p', '', detail),
    node('p', 'tv-watch-empty-note', 'Report coverage is not an uptime test.')
  );
  return panel;
}
function coverage(report, asn = 0) {
  const feeds = report.feeds?.filter(feed => feed.asn === asn) || [];
  if (!feeds.length) return null;
  const grid = node('div', 'tv-watch-coverage');
  for (const [kind, label] of Object.entries(feedNames)) {
    const feed = feeds.find(feed => feed.kind === kind),
      item = node('div', '');
    item.append(
      node('span', '', label),
      node(
        'strong',
        '',
        !report.radarConfigured
          ? 'Not connected'
          : !feed?.available
            ? feedDiagnostic(feed)
            : feed.loadFailed
              ? 'History failed'
              : feed.nextPage
                ? 'Loading history'
                : 'Available'
      )
    );
    grid.append(item);
  }
  return grid;
}
function viaText(report, via = []) {
  const names = list => [...new Set(list.map(v => asnLabel(report, v.parent)))].join(', ');
  const observed = via.filter(v => !v.planned),
    planned = via.filter(v => v.planned);
  return (
    (observed.length ? ` · observer-side neighbour of ${names(observed)}` : '') +
    (planned.length ? ` · planned upstream of ${names(planned)}` : '')
  );
}
const GLYPH = { ok: '✓', watch: '!', bad: '✕', wait: '…', unknown: '?' };
function statusRow({ label, detail, value, tone }) {
  const row = node('div', 'net-row');
  row.dataset.tone = tone;
  const text = node('div', 'net-row-text');
  text.append(node('strong', '', label), node('span', '', detail));
  row.append(node('i', 'net-dot'), text, node('b', 'net-value', value));
  return row;
}
function sources(report) {
  const el = node('div', 'tv-watch-sources');
  el.append(
    link('Outage Center ↗', 'https://radar.cloudflare.com/outage-center'),
    link('Routing anomalies ↗', 'https://radar.cloudflare.com/routing/anomalies'),
    node(
      'span',
      'tv-muted',
      report && !report.error
        ? `Last report ${date(report.checkedAt)} · refreshes every 5 minutes`
        : 'Refreshes every 5 minutes'
    )
  );
  return el;
}
function staleWarning(report) {
  if (report?.refreshFailed || (report?.checkedAt && Date.now() - Date.parse(report.checkedAt) > 600000))
    return node(
      'p',
      'tv-watch-warning',
      'Report is stale · showing previous observations. Retrying automatically.'
    );
  return null;
}

/** Page 1 · one-glance verdict: this display, our networks, and what lies beyond them. */
export function renderVerdict(content, report, diag, context) {
  const groups = [
    { title: 'This display', rows: displayRows(diag, context) },
    { title: 'Our networks', rows: networkRows(report) },
    { title: 'Upstreams & region', rows: beyondRows(report) }
  ];
  const verdict = networkVerdict(groups);
  const banner = node('section', 'net-verdict');
  banner.dataset.tone = verdict.tone;
  banner.setAttribute('role', 'status');
  const text = node('div', '');
  text.append(node('h2', '', verdict.title), node('p', '', verdict.detail));
  banner.append(node('span', 'net-verdict-mark', GLYPH[verdict.tone]), text);
  const columns = node('div', 'net-columns');
  for (const group of groups) {
    const box = node('section', 'net-group');
    box.append(node('h3', '', group.title));
    if (!group.rows.length) box.append(node('p', 'mc-quiet', 'Waiting for the network report…'));
    group.rows.forEach(row => box.append(statusRow(row)));
    columns.append(box);
  }
  const warning = staleWarning(report);
  content.append(banner, ...(warning ? [warning] : []), columns);
  content.append(
    node(
      'p',
      'tv-muted net-note',
      'Latency is measured from this display every 5 seconds; DNS and reachability every 5 minutes. Routing comes from RIPE RIS and incident reports from Cloudflare Radar. Reports do not prove local impact.'
    )
  );
}

/** Page 2 · the path from this display to the internet, hop by hop. */
export function renderPath(content, report, diag, context) {
  const path = node('ol', 'net-path');
  path.setAttribute('aria-label', 'Route from this display to the internet');
  for (const hop of pathHops(report, diag, context)) {
    const item = node('li', 'net-hop');
    item.dataset.tone = hop.tone;
    item.dataset.kind = hop.kind;
    item.append(node('span', 'net-hop-title', hop.title), node('b', 'net-hop-value', hop.value));
    if (hop.list?.length) {
      const list = node('ul', 'net-hop-list');
      for (const up of hop.list) {
        const li = node('li', up.flagged ? 'net-flagged' : '');
        li.append(node('span', '', up.name), node('b', '', up.share));
        list.append(li);
      }
      item.append(list);
    }
    if (hop.detail) item.append(node('small', '', hop.detail));
    path.append(item);
  }
  const notes = node('div', 'net-notes');
  const upstream = (report?.upstream?.events || [])[0];
  const note = (tone, heading, detail) => {
    const box = node('section', 'net-note-card');
    box.dataset.tone = tone;
    box.append(node('h3', '', heading), node('p', '', detail));
    notes.append(box);
  };
  if (!report || report.error)
    note(
      'unknown',
      'Network report unavailable',
      'Routing and incident reports will appear here once the report loads.'
    );
  else {
    if (upstream)
      note(
        ongoing(upstream) ? 'watch' : 'ok',
        `${upstream.type} · ${upstream.asns
          .slice(0, 2)
          .map(asn => asnLabel(report, asn))
          .join(', ')}`,
        `${upstream.state} · first seen ${date(upstream.start)}. Local impact unconfirmed.`
      );
    else
      note(
        report.upstream?.available ? 'ok' : 'unknown',
        'No upstream reports',
        report.upstream?.available
          ? 'Nothing in the last 7 days names our upstreams.'
          : 'Upstream report coverage is incomplete right now.'
      );
    const live = (report.networks || []).filter(n => !launchPending(n));
    const open = live.filter(n => (n.events || []).some(ongoing));
    note(
      open.length ? 'watch' : live.every(n => n.announced) ? 'ok' : 'bad',
      open.length
        ? `Reports name ${open.map(n => `AS${n.asn}`).join(', ')}`
        : 'Our networks announce normally',
      live.map(n => asnLabel(report, n.asn)).join(' · ') || 'No networks configured'
    );
    for (const n of (report.networks || []).filter(launchPending))
      note(
        'wait',
        `AS${n.asn} launch pending`,
        'Its upstreams will appear in the path once routes are announced.'
      );
  }
  const log = diag?.events?.[0];
  if (log)
    note(
      'watch',
      'Seen by this display',
      `${new Date(log.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: context.timeZone })} · ${log.text}`
    );
  content.append(
    path,
    notes,
    node(
      'p',
      'tv-muted net-note',
      'Browsers cannot run traceroute: the network and upstream hops come from BGP paths seen by RIPE RIS, with each upstream’s share of collector paths. The other hops are measured by this display.'
    )
  );
}

function eventRow(report, event) {
  const row = node('article', 'tv-watch-event');
  if (event.relevance)
    row.append(
      node(
        'p',
        'tv-watch-impact',
        event.relevance === 'Regional outage context'
          ? 'Regional context · local impact unconfirmed'
          : event.relevance === 'Direct monitored-ASN report'
            ? 'Our network involved · local impact unconfirmed'
            : event.relevance === 'Recent direct recovery'
              ? 'Recent reported recovery · circuit health unconfirmed'
              : event.relevance === 'Planned upstream named as incident actor/victim'
                ? 'Planned upstream context · before or during launch'
                : 'Upstream context · local impact unconfirmed'
      )
    );
  row.append(
    node('span', 'tv-watch-state', event.state),
    node('h2', '', event.type),
    node(
      'p',
      '',
      event.description.replace(/AS(\d+)/g, (_, asn) => asnLabel(report, asn))
    ),
    node(
      'small',
      'tv-muted',
      `${date(event.start)} · ${event.asns.map(a => asnLabel(report, a)).join(', ') || event.countries.join(', ')}${viaText(report, event.via)}`
    )
  );
  return row;
}

/** A combined section for the timeline's report list and its empty states. */
export function timelineSection(report) {
  return {
    available: !!report?.upstream?.available && !!report?.northAmerica?.available,
    limited: !!report?.upstream?.limited || !!report?.northAmerica?.limited,
    events: timelineReports(report)
  };
}

/** Page 3 · seven days of routing events as lanes, with the reports themselves beneath. */
export function renderTimeline(content, report, { index = 0, size = 2, onTurn = () => {}, timeZone } = {}) {
  if (!report || report.error) {
    content.append(emptyReport(report, null), sources(report));
    return;
  }
  const warning = staleWarning(report);
  if (warning) content.append(warning);
  if (!report.radarConfigured)
    content.append(
      node(
        'p',
        'tv-watch-warning',
        'Incident feeds are not connected. Routing observations remain available separately.'
      )
    );
  const now = Date.now();
  const chart = node('section', 'net-timeline');
  chart.setAttribute('aria-label', 'Routing events in the last 7 days');
  for (const lane of timelineLanes(report, now)) {
    const row = node('div', 'net-lane');
    if (lane.pending) row.classList.add('net-lane-pending');
    const label = node('div', 'net-lane-label');
    label.append(node('strong', '', lane.title), node('span', '', lane.detail));
    const track = node('div', 'net-track');
    for (const item of lane.items) {
      const mark = node('span', `net-${item.kind}${item.open ? ' net-open' : ''}`);
      mark.style.left = `${(item.left * 100).toFixed(2)}%`;
      if (item.kind === 'bar') mark.style.width = `${(item.width * 100).toFixed(2)}%`;
      mark.title = item.label;
      track.append(mark);
    }
    if (lane.pending) track.append(node('span', 'net-track-note', 'Not yet announced'));
    else if (!lane.items.length) track.append(node('span', 'net-track-note', 'No reports'));
    row.append(label, track);
    chart.append(row);
  }
  const axis = node('div', 'net-axis');
  axis.append(node('span', '', ''));
  const days = node('div', 'net-days');
  for (const day of timelineDays(now, timeZone)) days.append(node('span', '', day));
  days.append(node('span', 'net-now', 'Now'));
  axis.append(days);
  chart.append(axis);
  const legend = node('div', 'net-legend');
  for (const [cls, text] of [
    ['net-bar', 'Outage'],
    ['net-mark', 'Route leak or possible hijack'],
    ['net-bar net-open', 'Still open']
  ]) {
    const item = node('span', '');
    item.append(node('i', cls), document.createTextNode(text));
    legend.append(item);
  }
  chart.append(legend);
  content.append(chart);
  const section = timelineSection(report);
  const events = section.events;
  const slice = reportPage(events, index, size);
  if (slice.pages > 1) {
    const paging = node('div', 'tv-paging tv-report-paging');
    paging.append(
      node(
        'span',
        '',
        `PAGE ${slice.page + 1} OF ${slice.pages} · ${events.length} reports · changes every 15 seconds`
      )
    );
    for (const [label, direction, glyph] of [
      ['Previous report page', -1, '←'],
      ['Next report page', 1, '→']
    ]) {
      const button = node('button', '', glyph);
      button.type = 'button';
      button.setAttribute('aria-label', label);
      button.onclick = () => onTurn(direction);
      paging.append(button);
    }
    content.append(paging);
  }
  const list = node('div', 'tv-watch-events');
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'Network reports');
  slice.events.forEach(event => list.append(eventRow(report, event)));
  if (!events.length) list.append(emptyReport(report, section));
  content.append(list);
  if (!events.length || report.feeds?.some(f => f.asn === 0 && (!f.available || f.nextPage))) {
    const feeds = coverage(report);
    if (feeds) content.append(feeds);
  }
  if (report.retired?.length)
    content.append(
      node(
        'p',
        'tv-muted',
        `${report.retired.map(a => `AS${a}`).join(' and ')} no longer monitored: the new network has launched.`
      )
    );
  content.append(sources(report));
}

/** Page 4 · launch control for a network that is not announced yet. */
export function renderLaunch(content, report) {
  const network = (report?.networks || []).find(n => n.launch) || null;
  if (!network) {
    content.append(emptyReport(report, null));
    return;
  }
  const steps = node('ol', 'net-steps');
  for (const step of launchSteps(report, network)) {
    const item = node('li', 'net-step');
    item.dataset.state = step.state;
    const text = node('div', '');
    text.append(node('strong', '', step.title), node('span', '', step.detail));
    item.append(
      node('i', 'net-step-mark', step.state === 'done' ? '✓' : step.state === 'blocked' ? '!' : '…'),
      text,
      node('b', '', step.value)
    );
    steps.append(item);
  }
  const change = node('section', 'net-change');
  change.append(node('h3', '', 'What changes at launch'));
  const columns = node('div', 'net-change-columns');
  const side = (heading, items) => {
    const box = node('div', 'net-change-side');
    box.append(node('span', 'net-change-kicker', heading));
    items.forEach(text => box.append(node('p', '', text)));
    return box;
  };
  const replaced = network.launch.replaces?.length
    ? network.launch.replaces
    : (report.networks || []).filter(n => n !== network).map(n => n.asn);
  columns.append(
    side('Today', [
      ...replaced.map(asn => asnLabel(report, asn)),
      `${asnLabel(report, network.asn)} pending`
    ]),
    node('span', 'net-change-arrow', '→'),
    side('After launch', [
      `${asnLabel(report, network.asn)} with upstreams from BGP`,
      replaced.length ? `${replaced.map(a => `AS${a}`).join(' and ')} no longer watched` : 'Nothing retired'
    ])
  );
  change.append(columns);
  const registration = report.security?.[network.asn]?.registration;
  if (registration?.registered)
    change.append(
      node(
        'p',
        'tv-muted',
        `${registration.name || `AS${network.asn}`} registered with ${registration.registry || 'its registry'} on ${registration.registered}.`
      )
    );
  const route = report.route;
  if (route?.asn)
    change.append(
      node(
        'p',
        'tv-muted',
        `This display today: ${asnLabel(report, route.asn)}${route.prefix ? ` · ${route.prefix}` : ''}. After launch it should move to the ${asnLabel(report, network.asn).replace(/^AS\d+ · /, '')} block.`
      )
    );
  const layout = node('div', 'net-launch');
  layout.append(steps, change);
  content.append(layout, sources(report));
}
