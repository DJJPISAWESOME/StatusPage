import { initRequestRadio } from './request-radio.js';
import { createRadioControl } from './radio-control.js';
import { initEnhancements } from './enhancements.js';
import { RadioRecovery } from './radio-player.js';
import { STATIONS } from './stations.js';
import { initTV } from './tv.js';
import { weatherIcon, weatherInfo } from './weather-icons.js';
import { createPageMotion } from './motion.js';
import { initDashboardExtras, updateReportGroups } from './dashboard-extras.js';
import { installTrain } from './easter-train.js';
import { acceptsSnapshot } from './status-snapshot.js';

// Loading these sheets must not hold up the dashboard. A Board entrance, however,
// needs both sets of rules in place before measuring its panels or playing the cut.
const boardStyles = [...document.querySelectorAll('link[data-board-css]')];
function boardStyleLoaded(link) {
  // A failed fetch can still leave an opaque sheet object on the link. Both
  // Board styles are same-origin and contain layout rules when successfully loaded.
  try {
    return !!link.sheet?.cssRules.length;
  } catch {
    return false;
  }
}
const stylesReady = Promise.all(
  boardStyles.map(sheet => {
    sheet.media = 'all';
    if (sheet.sheet || document.readyState === 'complete') return boardStyleLoaded(sheet);
    return new Promise(resolve => {
      function finish() {
        sheet.removeEventListener('load', finish);
        sheet.removeEventListener('error', finish);
        window.removeEventListener('load', finish);
        resolve(boardStyleLoaded(sheet));
      }
      sheet.addEventListener('load', finish);
      sheet.addEventListener('error', finish);
      // Also settle a link whose error event fired before this module ran.
      window.addEventListener('load', finish);
    });
  })
);
const $ = id => document.getElementById(id);
// Sections remain native anchor destinations. Enter each group when it comes into view;
// the reading map is independent of DOM nodes replaced by the next data refresh.
const dashboardSections = {
  overview: '.page-heading, .hero-grid > .panel',
  services: '.section-heading, .filter-row, .service-card',
  forecast: '.section-heading, .forecast-panel, .daily-panel > .panel-heading, .daily-row, .sky-panel',
  news: '.section-heading, .news-lead, .news-watch, .news-column',
  'connection-panels': ':scope > .panel',
  'network-watch': ':scope > .panel',
  'integration-health': ':scope > h2, #health-controls, #health-results tr',
  'incident-history': ':scope > h2, #history-controls, .history-actions, #history-results tr'
};
function dashboardEntrance(element, index) {
  // The observer can fire just after the card is painted. Keep scroll targets
  // in their actual positions while the surface settles underneath the pointer.
  if (!element.classList.contains('daily-row'))
    return { frames: [{ opacity: 0.94 }, { opacity: 1 }], timing: { duration: 240, delay: 0 } };
  return {
    frames: [
      { transform: 'perspective(540px) translateY(2px) rotateX(-20deg)', transformOrigin: '50% 75%' },
      { transform: 'perspective(540px) translateY(0px) rotateX(0deg)', transformOrigin: '50% 75%' }
    ],
    timing: { duration: 420, delay: Math.min(index, 6) * 22 }
  };
}
const dashboardMotion = new Map(
  Object.keys(dashboardSections).map(id => [id, createPageMotion($(id), { entrance: dashboardEntrance })])
);
const shownGroups = new Map(Object.keys(dashboardSections).map(id => [id, new Set()]));
const observedGroups = new Map();
const visitedSections = new Set(),
  visibleSections = new Set(),
  populatedGroups = new Set();
let anchorDestination, pinnedAnchor, anchorTop, anchorTimer;
function onDashboard() {
  return !document.hidden && !document.body.classList.contains('board-mode');
}
function inViewport(element) {
  const { top, bottom, height } = element.getBoundingClientRect();
  return height > 0 && bottom > 0 && top < innerHeight;
}
// Remember report slots across polling renders, including data that arrived below
// the fold. A service keeps its own entrance when sorting changes its position.
function watchDashboardGroups(id) {
  const groups = $(id).querySelectorAll(dashboardSections[id]);
  const seen = shownGroups.get(id);
  for (const [element, entry] of observedGroups) {
    if (entry.id === id && !element.isConnected) {
      groupObserver.unobserve(element);
      observedGroups.delete(element);
    }
  }
  for (const [index, element] of groups.entries()) {
    const key = element.dataset.motionKey || element.id || `${element.className}:${index}`;
    if (seen.has(key) || observedGroups.has(element)) continue;
    observedGroups.set(element, { id, key });
    groupObserver.observe(element);
  }
}
function revealDashboardGroups(elements) {
  if (!onDashboard() || anchorDestination) return;
  const batches = new Map();
  for (const element of elements) {
    const entry = observedGroups.get(element);
    if (!entry || !visibleSections.has(entry.id) || !element.isConnected) continue;
    groupObserver.unobserve(element);
    observedGroups.delete(element);
    const seen = shownGroups.get(entry.id);
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    if (!batches.has(entry.id)) batches.set(entry.id, []);
    batches.get(entry.id).push(element);
  }
  for (const [id, groups] of batches) dashboardMotion.get(id).reveal(groups);
}
const groupObserver = new IntersectionObserver(entries => {
  revealDashboardGroups(entries.filter(entry => entry.isIntersecting).map(entry => entry.target));
});
function motionValues(section) {
  const values = new Map();
  for (const field of section.querySelectorAll('[data-reading]')) {
    values.set(
      field.dataset.reading,
      field.hasAttribute('data-reading-value') ? { element: field, value: field.dataset.readingValue } : field
    );
  }
  return values;
}
function refreshDashboard(...ids) {
  if (!onDashboard()) return;
  for (const id of ids) {
    if (visibleSections.has(id)) {
      watchDashboardGroups(id);
      dashboardMotion.get(id).refresh(id, { values: motionValues($(id)) });
    }
  }
}
function baselineDashboard(id) {
  if (onDashboard() && visibleSections.has(id)) {
    watchDashboardGroups(id);
    dashboardMotion.get(id).seed(id, { values: motionValues($(id)) });
  }
}
// The shell can arrive a few frames or several seconds before its readings. Reveal the
// first populated group once, leaving any heading or neighboring animation in flight.
function presentDashboard(id, selector) {
  if (populatedGroups.has(selector)) return refreshDashboard(id);
  const section = $(id);
  if (!section.querySelector(selector)) return;
  populatedGroups.add(selector);
  baselineDashboard(id);
  if (onDashboard() && !anchorDestination && visitedSections.has(id) && visibleSections.has(id)) {
    // If the shell already landed, introduce the readings that just filled it.
    // A group already queued for its own entrance must only move once.
    const structuralGroups = [...section.querySelectorAll(dashboardSections[id])];
    const arrived = [...section.querySelectorAll(selector)].filter(element => {
      if (!inViewport(element)) return false;
      for (let group = element; group && group !== section; group = group.parentElement) {
        if (observedGroups.has(group) || group.getAnimations().some(a => a.id === 'page-enter')) return false;
      }
      return !structuralGroups.some(group => element.contains(group));
    });
    dashboardMotion.get(id).reveal(arrived);
  }
}
function enterDashboard(id) {
  if (!onDashboard() || anchorDestination || $(id).hidden) return;
  if (!visitedSections.has(id)) {
    visitedSections.add(id);
    dashboardMotion.get(id).enter(id, { values: motionValues($(id)) });
  }
  watchDashboardGroups(id);
  const visible = [];
  for (const [element, entry] of observedGroups)
    if (entry.id === id && inViewport(element)) visible.push(element);
  revealDashboardGroups(visible);
}
const sectionObserver = new IntersectionObserver(
  entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        visibleSections.add(target.id);
        if (visitedSections.has(target.id)) baselineDashboard(target.id);
        enterDashboard(target.id);
      } else visibleSections.delete(target.id);
    }
  },
  { rootMargin: '0px 0px -90px 0px' }
);
for (const id of Object.keys(dashboardSections)) sectionObserver.observe($(id));
const store = {
  get(key, fallback = null) {
    try {
      const value = localStorage.getItem(`signal:${key}`);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`signal:${key}`, JSON.stringify(value));
    } catch {}
  },
  delete(key) {
    try {
      localStorage.removeItem(`signal:${key}`);
    } catch {}
  }
};
const state = {
  services: [],
  history: [],
  filter: 'all',
  expanded: false,
  search: '',
  favorites: new Set(Array.isArray(store.get('favorites', [])) ? store.get('favorites', []) : []),
  place: null,
  forecast: null,
  socket: null,
  reconnect: null,
  fallback: null,
  attempts: 0,
  weatherVersion: 0
};
const labels = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  maintenance: 'Maintenance',
  unknown: 'Unconfirmed'
};
const rank = { outage: 0, degraded: 1, maintenance: 2, unknown: 3, operational: 4 };
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function replace(id, ...nodes) {
  $(id).replaceChildren(...nodes);
}
function num(value, suffix = '', digits = 0) {
  return Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : '—';
}
function time(value, options = {}) {
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: state.forecast?.conditions?.timezone || state.place?.timezone || undefined,
        ...options
      })
    : '—';
}
function age(value) {
  const min = Math.floor((Date.now() - Date.parse(value)) / 60000);
  return !Number.isFinite(min)
    ? 'Not checked'
    : min < 1
      ? 'Just now'
      : min < 60
        ? `${min}m ago`
        : `${Math.floor(min / 60)}h ago`;
}
function notify(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}
async function api(path, { signal } = {}) {
  const r = await fetch(path, { signal: signal || AbortSignal.timeout(25000), cache: 'no-store' });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
function effective(s) {
  return s.checkedAt && Date.now() - Date.parse(s.checkedAt) > s.staleAfterMs ? 'unknown' : s.status;
}
function statusLabel(s) {
  return effective(s) !== s.status
    ? 'Stale · unconfirmed'
    : s.held
      ? `${labels[s.status] || 'Unconfirmed'} · check failed`
      : s.error
        ? 'Source unavailable'
        : s.note
          ? 'Update feed'
          : labels[s.status] || 'Unconfirmed';
}
function renderSummary() {
  const count = key => state.services.filter(s => effective(s) === key).length;
  const issues = count('outage') + count('degraded') + count('maintenance');
  const unknown = count('unknown');
  const healthy = count('operational');
  $('healthy-count').textContent = healthy;
  $('issue-count').textContent = issues;
  $('unknown-count').textContent = unknown;
  $('health-title').textContent = !state.services.length
    ? 'Getting the picture.'
    : issues
      ? `${issues} signal${issues === 1 ? '' : 's'} to watch.`
      : unknown
        ? 'Quiet, with a few unknowns.'
        : 'Everything is looking good.';
  $('health-description').textContent =
    `${healthy} operational · ${issues} reporting issues or maintenance · ${unknown} unconfirmed. Open a service for context.`;
  $('health-badge').textContent = !state.services.length
    ? 'Awaiting data'
    : issues
      ? 'Attention needed'
      : unknown
        ? 'Partial visibility'
        : 'All operational';
  $('nav-count').textContent = state.services.length;
}
function createServiceCard(id) {
  const card = el('article', 'service-card');
  card.dataset.motionKey = id;
  const button = el('button', 'service-open');
  button.dataset.focus = `open-${id}`;
  const detail = el('span');
  detail.dataset.reading = id;
  detail.append(el('i', 'dot'), document.createTextNode(''));
  button.append(el('span', 'service-name'), detail);
  button.addEventListener('click', () => showService(id));
  const star = el('button', 'star');
  star.dataset.focus = `star-${id}`;
  star.addEventListener('click', () => {
    state.favorites.has(id) ? state.favorites.delete(id) : state.favorites.add(id);
    store.set('favorites', [...state.favorites]);
    renderServices();
    baselineDashboard('services');
  });
  card.append(button, star);
  return card;
}
function renderServices() {
  if (!state.rawSnapshot) return;
  const focus = document.activeElement?.dataset?.focus;
  const rows = state.services
    .filter(s => {
      const f = state.filter;
      return (
        (f === 'all' ||
          (f === 'attention' && effective(s) !== 'operational') ||
          (f === 'favorites' && state.favorites.has(s.id)) ||
          f === s.category) &&
        `${s.name} ${statusLabel(s)}`.toLowerCase().includes(state.search)
      );
    })
    .sort((a, b) => rank[effective(a)] - rank[effective(b)] || a.name.localeCompare(b.name));
  const limited =
    state.filter === 'all' &&
    !state.search &&
    !state.expanded &&
    !document.body.classList.contains('board-mode');
  $('services-more').hidden =
    state.filter !== 'all' ||
    !!state.search ||
    rows.length <= 12 ||
    document.body.classList.contains('board-mode');
  $('services-more').textContent = state.expanded
    ? 'Show fewer services'
    : `Show all ${rows.length} services ↓`;
  $('services-more').setAttribute('aria-expanded', String(state.expanded));
  const visible = limited ? rows.slice(0, 12) : rows;
  const total = state.services.length;
  const count = visible.length === total ? `${total} shown` : `${visible.length} of ${total} shown`;
  if ($('service-total').textContent !== count) $('service-total').textContent = count;
  const grid = $('service-grid');
  const previous = new Map([...grid.children].map(card => [card.dataset.motionKey, card]));
  const cards = visible.map(s => {
    const card = previous.get(s.id) || createServiceCard(s.id);
    const [button, star] = card.children;
    const [name, detail] = button.children;
    const label = statusLabel(s);
    const statusClass = `service-status status-${effective(s)}`;
    const starred = state.favorites.has(s.id);
    if (name.textContent !== s.name) {
      name.textContent = s.name;
      star.setAttribute('aria-label', `Star ${s.name}`);
    }
    if (detail.className !== statusClass) detail.className = statusClass;
    if (detail.lastChild.nodeValue !== label) detail.lastChild.nodeValue = label;
    const description = `${s.name}: ${label}. View details`;
    if (button.getAttribute('aria-label') !== description) button.setAttribute('aria-label', description);
    if (star.getAttribute('aria-pressed') !== String(starred)) {
      star.setAttribute('aria-pressed', String(starred));
      star.textContent = starred ? '★' : '☆';
    }
    return card;
  });
  let emptyText = 'No services match this view.';
  if (!total)
    emptyText = state.rawSnapshot.services.length
      ? 'Select services in dashboard settings to show them here.'
      : 'Waiting for the first status check.';
  else if (state.search) emptyText = 'No matching services. Try another search or filter.';
  else if (state.filter === 'favorites')
    emptyText = 'No starred services. Select a star beside a service to add it here.';
  else if (state.filter === 'attention') emptyText = 'No services currently need attention.';
  const next = cards.length ? cards : [el('p', 'empty', emptyText)];
  if (!cards.length && grid.firstElementChild?.isEqualNode(next[0])) return;
  const kept = new Set(next);
  for (const child of [...grid.children]) if (!kept.has(child)) child.remove();
  for (const [index, card] of next.entries()) {
    const current = grid.children[index];
    if (card === current) continue;
    if (grid.moveBefore && card.parentElement === grid) grid.moveBefore(card, current || null);
    else grid.insertBefore(card, current || null);
  }
  if (focus && document.activeElement?.dataset?.focus !== focus)
    document.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
function showService(id) {
  const s = state.services.find(x => x.id === id);
  if (!s) return;
  $('service-dialog-title').textContent = s.name;
  const body = $('service-dialog-body');
  body.replaceChildren(
    el('p', `status-${effective(s)}`, statusLabel(s)),
    el(
      'p',
      'fine-print',
      `Last check: ${s.checkedAt ? new Date(s.checkedAt).toLocaleString() : 'Awaiting first check'}. ${s.mode === 'webhook' ? 'Webhook notifications with hourly reconciliation.' : 'Shared scheduled collection every five minutes.'}`
    )
  );
  if (s.lastSuccessAt)
    body.append(
      el('p', 'fine-print', `Last successful fetch: ${new Date(s.lastSuccessAt).toLocaleString()}`)
    );
  if (s.scope) body.append(el('p', 'fine-print', `Coverage: ${s.scope}`));
  if (s.held)
    body.append(
      el(
        'p',
        'fine-print',
        `The latest check failed, so this is the last confirmed status (${age(s.lastSuccessAt)}). It becomes Unconfirmed if checks keep failing.`
      )
    );
  if (s.error || s.note) body.append(el('p', 'fine-print', s.error || s.note));
  if (s.affected?.length)
    body.append(
      el(
        'p',
        'fine-print',
        `Affected components: ${s.affected.map(c => `${c.name} (${labels[c.status] || c.status})`).join(', ')}${s.affectedCount > s.affected.length ? `, +${s.affectedCount - s.affected.length} more` : ''}`
      )
    );
  for (const item of s.incidents || []) {
    const row = el('section', 'incident-detail');
    row.append(el('h3', '', item.title));
    const facts = [
      item.kind === 'maintenance' ? 'Maintenance' : null,
      item.status ? item.status[0].toUpperCase() + item.status.slice(1) : null,
      item.startedAt ? `started ${new Date(item.startedAt).toLocaleString()}` : null,
      item.updatedAt ? `updated ${age(item.updatedAt)}` : null
    ].filter(Boolean);
    if (facts.length) row.append(el('p', 'fine-print', facts.join(' · ')));
    if (item.body) row.append(el('p', '', item.body));
    if (item.components?.length)
      row.append(
        el(
          'p',
          'fine-print',
          `Affects: ${item.components.join(', ')}${item.componentCount > item.components.length ? ` +${item.componentCount - item.components.length} more` : ''}`
        )
      );
    if (item.url) {
      const link = el('a', 'detail-link', 'Incident page ↗');
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      row.append(link);
    }
    body.append(row);
  }
  if (!s.incidents?.length)
    body.append(
      el(
        'p',
        'fine-print',
        s.status === 'operational'
          ? 'The provider reports no active incidents affecting the US.'
          : 'No incident details are currently available.'
      )
    );
  for (const item of s.upcoming || [])
    body.append(
      el(
        'p',
        'fine-print',
        `Scheduled: ${item.title}${item.scheduledFor || item.startedAt ? ` · ${new Date(item.scheduledFor || item.startedAt).toLocaleString()}` : ''}`
      )
    );
  for (const item of s.notices || [])
    body.append(
      el('p', 'fine-print', `Not affecting the US — ${item.title}${item.body ? `: ${item.body}` : ''}`)
    );
  const a = el('a', 'detail-link', 'Open provider status page ↗');
  a.href = s.homepage;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  body.append(a);
  $('service-dialog').showModal();
}
function renderActivity() {
  replace(
    'activity',
    ...state.history.slice(0, 6).map(x => {
      const row = el('div', 'activity-row');
      row.append(
        el('span', '', state.services.find(s => s.id === x.serviceId)?.name || x.serviceId),
        el('small', '', age(x.at)),
        el('small', `status-${x.to}`, `${labels[x.from]} → ${labels[x.to]}`)
      );
      row.lastElementChild.dataset.reading = `activity-${x.serviceId}-${x.at}`;
      return row;
    })
  );
  if (!state.history.length)
    replace(
      'activity',
      el('p', 'muted small', 'No changes recorded yet. New status changes will appear here.')
    );
}
function receive(snapshot) {
  if (!acceptsSnapshot(state.rawSnapshot, snapshot)) return;
  if (snapshot.demo)
    notify('DESIGN PREVIEW · Synthetic service and weather data. Run with Cloudflare for live data.');
  state.rawSnapshot = snapshot;
  snapshot = enhancements.processSnapshot(snapshot);
  state.services = snapshot.services;
  state.history = snapshot.history || [];
  state.updatedAt = snapshot.updatedAt;
  tv?.update({
    snapshot: {
      ...state.rawSnapshot,
      services: state.rawSnapshot.services.map(
        service => snapshot.services.find(scoped => scoped.id === service.id) || service
      )
    }
  });
  renderSummary();
  renderServices();
  renderActivity();
  extras.servicesChanged();
  presentDashboard('overview', '.health-copy, .health-stats');
  presentDashboard('services', '.service-card');
  presentDashboard('connection-panels', '#activity > *');
  presentDashboard('integration-health', '#health-results tbody tr');
  $('last-updated').textContent = snapshot.updatedAt
    ? `Checked ${age(snapshot.updatedAt)}`
    : 'First collection in progress';
}
async function loadStatus() {
  try {
    receive(await api('/api/status'));
  } catch {
    $('connection-detail').textContent = 'Status feed unavailable';
  }
}
function connection(live, text) {
  $('connection-dot').classList.toggle('live', live);
  $('connection-label').textContent = text;
  $('connection-detail').textContent = live
    ? 'Updates pushed as they arrive'
    : 'One shared fallback request / minute';
}
function connect() {
  if (
    (document.hidden && !enhancements.backgroundAlerts()) ||
    state.socket?.readyState === WebSocket.OPEN ||
    state.socket?.readyState === WebSocket.CONNECTING
  )
    return;
  clearTimeout(state.reconnect);
  const socket = new WebSocket(
    `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/live`
  );
  state.socket = socket;
  socket.addEventListener('open', () => {
    state.attempts = 0;
    connection(true, 'Live connection');
    clearInterval(state.fallback);
    state.fallback = null;
  });
  socket.addEventListener('message', event => {
    if (event.data === 'pong') return;
    try {
      const d = JSON.parse(event.data);
      if (d.type === 'snapshot') receive(d);
    } catch {}
  });
  socket.addEventListener('close', () => {
    if (state.socket !== socket) return;
    state.socket = null;
    connection(false, document.hidden ? 'Paused in background' : 'Reconnecting');
    if (!document.hidden || enhancements.backgroundAlerts()) {
      state.reconnect = setTimeout(
        connect,
        Math.min(60000, 1000 * 2 ** state.attempts++) + Math.random() * 1000
      );
      if (!state.fallback) state.fallback = setInterval(loadStatus, 60000);
    }
  });
  socket.addEventListener('error', () => socket.close());
}
function renderWeather() {
  const w = state.forecast;
  if (!w) return;
  const c = w.conditions.current || {};
  $('temperature').textContent = num(c.temperature_2m);
  const currentIcon = $('current-weather-icon');
  const iconKey = `${c.weather_code}-${c.is_day}`;
  if (currentIcon.dataset.condition !== iconKey) {
    currentIcon.replaceChildren(weatherIcon(c.weather_code, 'dashboard-weather-art', c.is_day));
    currentIcon.dataset.condition = iconKey;
  }
  $('weather-condition').textContent = weatherInfo(c.weather_code).label;
  $('feels-like').textContent = num(c.apparent_temperature, '°');
  $('wind').textContent = num(c.wind_speed_10m, ' mph');
  $('humidity').textContent = num(c.relative_humidity_2m, '%');
  $('weather-freshness').textContent =
    w.conditions.error || `Model estimate · fetched ${age(w.conditions.fetchedAt)}`;
  replace('weather-alerts');
  if (!w.alerts.available)
    $('weather-alerts').append(
      el(
        'p',
        'fine-print',
        'NWS alerts unavailable. This does not mean there are no alerts. Check weather.gov for official guidance.'
      )
    );
  for (const alert of w.alerts.items) {
    const d = el('details', 'weather-alert');
    d.append(
      el('summary', '', `${alert.event} · ${alert.severity}`),
      el('p', '', alert.headline),
      el('p', '', alert.description),
      el('p', '', alert.instruction)
    );
    $('weather-alerts').append(d);
  }
  const days = w.conditions.daily;
  updateReportGroups(
    $('daily-forecast'),
    ...(days?.time || []).slice(0, 7).map((stamp, i) => {
      const day = el('div', 'daily-row');
      day.dataset.motionKey = String(stamp);
      const range = el('span', '', num(days.temperature_2m_max?.[i], '°'));
      range.dataset.reading = `temperature-${stamp}`;
      range.append(el('small', '', num(days.temperature_2m_min?.[i], '°')));
      day.append(
        el(
          'span',
          '',
          i === 0
            ? 'Today'
            : new Date(stamp * 1000).toLocaleDateString([], {
                weekday: 'short',
                timeZone: w.conditions.timezone
              })
        ),
        weatherIcon(days.weather_code?.[i], 'daily-weather-art'),
        el('span', '', num(days.precipitation_probability_max?.[i], '% rain')),
        range
      );
      day.children[1].dataset.reading = `conditions-${stamp}`;
      day.children[1].dataset.readingValue = weatherInfo(days.weather_code?.[i]).label;
      day.children[2].dataset.reading = `precipitation-${stamp}`;
      return day;
    })
  );
  if (!days?.time?.length) replace('daily-forecast', el('p', 'empty', 'Daily forecast unavailable.'));
  renderChart();
  enhancements.weatherDetails(w, state.place);
  extras.weather(w, state.place);
  presentDashboard('overview', '.temperature, .weather-metrics');
  presentDashboard('forecast', '#forecast-chart, #daily-forecast, .sky-grid');
}
function svgElement(tag, attrs, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
function renderChart() {
  const models = state.forecast.models;
  const start = Math.floor(Date.now() / 3600000) * 3600;
  const end = start + 48 * 3600;
  const series = models.map(m => ({
    ...m,
    points: m.available
      ? m.hourly.time.map((t, i) => [t, m.hourly.temperature_2m[i]]).filter(([t]) => t >= start && t <= end)
      : []
  }));
  const values = series.flatMap(m => m.points.map(p => p[1])).filter(Number.isFinite);
  if (!values.length)
    replace(
      'forecast-chart',
      el('p', 'empty', 'AI model forecasts are unavailable. No synthetic forecast is displayed.')
    );
  else {
    const low = Math.floor(Math.min(...values) / 5) * 5 - 2;
    const high = Math.ceil(Math.max(...values) / 5) * 5 + 2;
    const svg = svgElement('svg', {
      viewBox: '0 0 600 185',
      role: 'img',
      'aria-label': '48-hour AI temperature comparison. Exact values in the table below.'
    });
    const x = t => 32 + ((t - start) / (end - start)) * 548,
      y = v => 145 - ((v - low) / (high - low)) * 125;
    for (let i = 0; i < 4; i++) {
      const v = low + ((high - low) * i) / 3;
      const yy = y(v);
      svg.append(
        svgElement('line', { x1: 32, y1: yy, x2: 580, y2: yy, class: 'gridline' }),
        svgElement('text', { x: 0, y: yy + 4 }, `${Math.round(v)}°`)
      );
    }
    for (let i = 0; i < 5; i++) {
      const t = start + i * 12 * 3600;
      svg.append(
        svgElement(
          'text',
          { x: x(t), y: 177, 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' },
          time(t, { minute: undefined })
        )
      );
    }
    series.forEach((m, i) => {
      let path = '';
      let pen = false;
      for (const [t, v] of m.points) {
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        path += `${pen ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)} `;
        pen = true;
      }
      if (path)
        svg.append(
          svgElement('path', {
            d: path,
            'data-reading': `curve-${m.name}`,
            'data-reading-value': m.points.map(([, v]) => num(v, '', 1)).join(','),
            fill: 'none',
            stroke: i === 0 ? 'var(--accent)' : 'var(--blue)',
            'stroke-width': '2.5',
            'stroke-dasharray': i === 0 ? 'none' : '5 4',
            'stroke-linecap': 'round'
          })
        );
    });
    replace('forecast-chart', svg);
  }
  replace(
    'model-notes',
    ...series.map(m => {
      const p = el('p');
      p.append(
        el('strong', '', m.name + ' '),
        document.createTextNode(m.available ? `· ${m.kind} · fetched ${age(m.fetchedAt)}` : '· unavailable')
      );
      return p;
    })
  );
  const table = el('table');
  const tr = el('tr');
  tr.append(el('th', '', 'Local time'), ...models.map(m => el('th', '', m.name)));
  const head = el('thead');
  head.append(tr);
  table.append(head);
  const body = el('tbody');
  for (let t = start; t <= end; t += 3 * 3600) {
    const row = el('tr');
    row.append(
      el(
        'th',
        '',
        new Date(t * 1000).toLocaleString([], {
          weekday: 'short',
          hour: 'numeric',
          timeZone: state.forecast.conditions.timezone || state.place.timezone
        })
      )
    );
    for (const m of series) {
      const reading = el('td', '', num(m.points.find(p => p[0] === t)?.[1], '°F'));
      reading.dataset.reading = `model-${m.name}-${t}`;
      row.append(reading);
    }
    body.append(row);
  }
  table.append(body);
  replace('forecast-table', table);
}
function validPlace(p) {
  return (
    p &&
    typeof p.latitude === 'number' &&
    Number.isFinite(p.latitude) &&
    Math.abs(p.latitude) <= 90 &&
    typeof p.longitude === 'number' &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.longitude) <= 180 &&
    typeof p.label === 'string'
  );
}
async function choosePlace(place, persist = false) {
  if (!validPlace(place)) return;
  state.place = {
    ...place,
    latitude: Math.round(place.latitude * 100) / 100,
    longitude: Math.round(place.longitude * 100) / 100
  };
  tv?.update({ place: state.place });
  if (persist) store.set('place', state.place);
  $('location-name').textContent = place.label;
  $('weather-title').textContent = place.label;
  $('location-source').textContent =
    {
      cloudflare: 'Approximate IP location · Cloudflare',
      manual: 'Your saved location',
      device: 'Device location · chosen by you',
      fallback: 'Rhode Island default · IP location unavailable'
    }[place.source] || 'Selected location';
  $('location-dialog').close();
  await loadWeather({ showLoading: true });
}
async function loadWeather({ showLoading = false } = {}) {
  if (!state.place) return;
  const version = ++state.weatherVersion;
  const { latitude, longitude } = state.place;
  if (showLoading || !state.forecast) $('weather-condition').textContent = 'Updating forecast…';
  try {
    const data = await api(`/api/weather?lat=${latitude}&lon=${longitude}`);
    if (version !== state.weatherVersion) return;
    state.forecast = data;
    tv?.update({ forecast: data });
    renderWeather();
  } catch {
    if (version !== state.weatherVersion) return;
    state.forecast = null;
    tv?.update({ forecast: null });
    document.getElementById('local-outlook')?.remove();
    $('temperature').textContent = '—';
    $('weather-condition').textContent = 'Weather unavailable';
    $('current-weather-icon').replaceChildren();
    delete $('current-weather-icon').dataset.condition;
    $('weather-freshness').textContent = 'Could not retrieve forecast';
    for (const id of ['feels-like', 'wind', 'humidity']) $(id).textContent = '—';
    replace('forecast-chart', el('p', 'empty', 'Forecast unavailable. Retry by selecting your location.'));
    replace('model-notes');
    replace('forecast-table');
    replace('daily-forecast', el('p', 'empty', 'Forecast unavailable.'));
    replace('weather-alerts', el('p', 'fine-print', 'NWS alerts could not be checked.'));
    refreshDashboard('overview', 'forecast');
  }
}
async function useIP() {
  store.delete('place');
  try {
    await choosePlace(await api('/api/location'));
  } catch {
    await choosePlace({
      latitude: 41.82,
      longitude: -71.41,
      label: 'Providence, RI',
      source: 'fallback',
      timezone: 'America/New_York'
    });
  }
}
$('location-button').addEventListener('click', () => $('location-dialog').showModal());
$('use-ri').addEventListener('click', () =>
  choosePlace(
    {
      latitude: 41.82,
      longitude: -71.41,
      label: 'Providence, RI',
      source: 'manual',
      timezone: 'America/New_York'
    },
    true
  )
);
$('use-ip').addEventListener('click', useIP);
$('use-gps').addEventListener('click', () => {
  if (!navigator.geolocation) {
    replace('place-results', el('p', 'fine-print', 'Device location is unavailable. Choose a city.'));
    return;
  }
  navigator.geolocation.getCurrentPosition(
    pos => {
      store.delete('place');
      choosePlace({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        label: 'Device location',
        source: 'device',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      });
    },
    () =>
      replace(
        'place-results',
        el(
          'p',
          'fine-print',
          'Device location was unavailable or permission was denied. Your current location choice is unchanged.'
        )
      ),
    { timeout: 10000, maximumAge: 0 }
  );
});
$('place-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  replace('place-results', el('p', 'fine-print', 'Searching…'));
  try {
    const d = await api(`/api/places?q=${encodeURIComponent($('place-query').value.trim())}`);
    replace(
      'place-results',
      ...d.results.map(p => {
        const b = el('button', 'place-result', p.label);
        b.addEventListener('click', () => choosePlace(p, true));
        return b;
      })
    );
    if (!d.results.length)
      replace('place-results', el('p', 'fine-print', 'No locations found. Try a nearby city.'));
  } catch (error) {
    replace('place-results', el('p', 'fine-print', error.message));
  } finally {
    button.disabled = false;
  }
});
$('services-more').addEventListener('click', () => {
  state.expanded = !state.expanded;
  renderServices();
  baselineDashboard('services');
});
$('service-search').addEventListener('input', e => {
  state.search = e.target.value.trim().toLowerCase();
  renderServices();
  baselineDashboard('services');
});
for (const b of document.querySelectorAll('[data-filter]'))
  b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    for (const other of document.querySelectorAll('[data-filter]'))
      other.setAttribute('aria-pressed', String(other === b));
    renderServices();
    baselineDashboard('services');
  });
const savedTheme = store.get('theme');
document.documentElement.dataset.theme = ['light', 'dark'].includes(savedTheme)
  ? savedTheme
  : matchMedia('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
$('theme').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  store.set('theme', theme);
});
// The theme control remains reachable on compact layouts through a keyboard shortcut-free button.
const mobileTheme = $('theme').cloneNode(true);
mobileTheme.id = 'mobile-theme';
mobileTheme.className = 'outline-button';
mobileTheme.textContent = '◐';
mobileTheme.setAttribute('aria-label', 'Switch theme');
mobileTheme.addEventListener('click', () => $('theme').click());
document.querySelector('.top-actions').prepend(mobileTheme);
function clearBoardURL() {
  const url = new URL(location.href);
  if (url.searchParams.get('view') !== 'board') return false;
  url.searchParams.delete('view', 'board');
  history.replaceState(history.state, '', url);
  return true;
}
function setBoard(on, { silent = false } = {}) {
  const resumeRadio = on && !silent && recovery.active;
  if (resumeRadio) recovery.stop();
  document.dispatchEvent(new Event('request-radio-layout'));
  document.body.classList.toggle('board-mode', on);
  renderServices();
  $('board').setAttribute('aria-pressed', String(on));
  $('board').textContent = on ? '↙ Exit board' : '↗ Board view';
  if (on) {
    tv.start({ silent });
    requestRadio.select(true);
    requestRadio.setVolume(Number($('volume').value));
    if (resumeRadio) requestRadio.toggle();
  } else {
    if (clearBoardURL() && location.hash) navigateToSection();
    requestRadio.select(false);
    tv.stop();
    radioOut.reset();
    radioOut.setVolume(Number($('volume').value));
    setStation();
    paintPlay(false);
  }
}
let pendingBoard;
function cancelBoardEntry() {
  if (!pendingBoard) return;
  const manual = !pendingBoard.silent;
  pendingBoard = null;
  $('board').textContent = '↗ Board view';
  clearBoardURL();
  if (manual && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
function openBoard(silent = false) {
  if (boardStyles.every(boardStyleLoaded)) {
    pendingBoard = null;
    setBoard(true, { silent });
    return;
  }
  const intent = { silent };
  pendingBoard = intent;
  if (!silent) {
    tv.unlockAudio();
    $('board').textContent = 'Cancel opening Board';
  }
  void stylesReady.then(loaded => {
    if (pendingBoard !== intent) return;
    if (loaded.every(Boolean)) {
      pendingBoard = null;
      setBoard(true, { silent });
    } else {
      cancelBoardEntry();
      notify('Board styles could not load. Reload this page to try again.');
    }
  });
}
for (const event of ['pointerdown', 'keydown', 'input', 'wheel']) {
  document.addEventListener(
    event,
    e => {
      if (pendingBoard && (e.key === 'Escape' || !e.target.closest?.('#board'))) cancelBoardEntry();
    },
    { passive: true }
  );
}
$('board').addEventListener('click', async () => {
  if (pendingBoard && !pendingBoard.silent) return cancelBoardEntry();
  if (!inBoard()) {
    openBoard();
    try {
      await document.documentElement.requestFullscreen();
      // The visitor may have cancelled while the browser was entering fullscreen.
      if (!pendingBoard && !inBoard() && document.fullscreenElement) await document.exitFullscreen();
    } catch {}
  } else {
    setBoard(false);
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  }
});
$('tv-exit').addEventListener('click', async () => {
  setBoard(false);
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
});
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) return;
  if (inBoard()) setBoard(false);
  else if (pendingBoard && !pendingBoard.silent) cancelBoardEntry();
});
function selectSection() {
  const section = location.hash || '#overview';
  for (const link of document.querySelectorAll('.nav-link[href^="#"]')) {
    const selected = link.hash === section;
    link.classList.toggle('selected', selected);
    if (selected) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
// Native fragment scrolling may travel through several sections. Play the entrance
// at the destination once scrolling settles, including fragments loaded directly.
function alignAnchor() {
  if (!pinnedAnchor || !onDashboard()) return;
  const top = Math.round(pinnedAnchor.getBoundingClientRect().top + scrollY);
  if (top === anchorTop) return;
  anchorTop = top;
  pinnedAnchor.scrollIntoView({ block: 'start', behavior: 'instant' });
}
function settleAnchor() {
  clearTimeout(anchorTimer);
  const destination = anchorDestination;
  alignAnchor();
  anchorDestination = null;
  if (destination) enterDashboard(destination.id);
  for (const id of visibleSections) enterDashboard(id);
}
function awaitAnchor() {
  if (!anchorDestination) return;
  clearTimeout(anchorTimer);
  anchorTimer = setTimeout(settleAnchor, 140);
}
function releaseAnchor(event) {
  if (anchorDestination && event?.target?.closest?.('main > section') === anchorDestination) {
    visitedSections.add(anchorDestination.id);
    baselineDashboard(anchorDestination.id);
  }
  pinnedAnchor = null;
  anchorTop = undefined;
  if (anchorDestination) {
    anchorDestination = null;
    settleAnchor();
  }
}
function navigateToSection() {
  const target = $(location.hash.slice(1));
  const panel = target?.closest('main > section');
  if (!panel || !dashboardMotion.has(panel.id)) return releaseAnchor();
  pinnedAnchor = target;
  anchorTop = undefined;
  anchorDestination = panel;
  visitedSections.delete(panel.id);
  shownGroups.get(panel.id).clear();
  dashboardMotion.get(panel.id).reset();
  awaitAnchor();
}
// Loading services and forecasts above a deep link can move its target by entire
// screenfuls after the browser has restored the fragment. Yield as soon as the
// visitor scrolls or interacts; live updates must never wrest away their position.
const anchorLayout = new ResizeObserver(() => {
  if (!anchorDestination) alignAnchor();
});
for (const id of Object.keys(dashboardSections)) anchorLayout.observe($(id));
for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'input'])
  addEventListener(event, releaseAnchor, { passive: true });
document.addEventListener('click', event => {
  if (
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const link = event.target.closest('a[href^="#"]');
  if (link?.hash && link.hash === location.hash) navigateToSection();
});
addEventListener('scroll', awaitAnchor, { passive: true });
document.addEventListener('scrollend', () => {
  if (anchorDestination) settleAnchor();
});
addEventListener('hashchange', () => {
  cancelBoardEntry();
  selectSection();
  navigateToSection();
});
selectSection();
if (location.hash) navigateToSection();
async function loadNetwork() {
  try {
    const d = await api('/api/network');
    tv?.update({ network: d });
    replace(
      'network-details',
      ...[
        ['Cloudflare edge', d.colo],
        ['Network', d.asOrganization],
        ['Protocol', d.protocol],
        ['Encryption', d.tls]
      ].map(([name, value]) => {
        const row = el('div', 'network-detail');
        const reading = el('strong', '', value || 'Not available locally');
        reading.dataset.reading = name;
        row.append(el('span', '', name), reading);
        return row;
      })
    );
  } catch {
    replace('network-details', el('p', 'muted', 'Connection information unavailable.'));
  }
  presentDashboard('connection-panels', '.network-detail');
}
$('test-connection').addEventListener('click', async () => {
  const b = $('test-connection');
  b.disabled = true;
  $('latency-result').textContent = 'Checking connection…';
  try {
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      await api(`/api/ping?sample=${Date.now()}`);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    $('latency-result').textContent =
      `${Math.round(samples[2])} ms median · 5 requests · includes server time`;
  } catch {
    $('latency-result').textContent = 'Connection check failed. Try again.';
  } finally {
    b.disabled = false;
    refreshDashboard('connection-panels');
  }
});
const audio = $('audio');
for (const s of STATIONS) {
  const o = el('option', '', s.name);
  o.value = s.id;
  $('station').append(o);
}
const savedStation = store.get('station');
$('station').value = STATIONS.some(s => s.id === savedStation)
  ? savedStation
  : store.get('radioFallback', 'river');
if (!$('station').value) $('station').value = 'river';
function selectedStation() {
  return STATIONS.find(s => s.id === $('station').value) || STATIONS[0];
}
const inBoard = () => document.body.classList.contains('board-mode');
const radioState = $('radio-state');
const songSize = new ResizeObserver(sizeSongTitle);
function sizeSongTitle() {
  const title = radioState.firstElementChild;
  if (!title) return;
  const distance = title.offsetWidth - radioState.clientWidth;
  const overflows = radioState.clientWidth > 0 && distance > 1;
  radioState.toggleAttribute('data-overflow', overflows);
  if (overflows) {
    radioState.tabIndex = 0;
    title.style.setProperty('--song-shift', `-${distance}px`);
    title.style.setProperty('--song-duration', `${Math.max(4, distance / 30 + 2)}s`);
  } else radioState.removeAttribute('tabindex');
}
function showRadioState(message, song = false) {
  const boardSong = song && inBoard();
  if (radioState.textContent === message && !!radioState.firstElementChild === boardSong) return;
  songSize.disconnect();
  radioState.removeAttribute('tabindex');
  radioState.removeAttribute('data-overflow');
  radioState.scrollLeft = 0;
  if (boardSong) {
    const title = el('span', 'song-title', message);
    radioState.replaceChildren(title);
    songSize.observe(radioState);
    songSize.observe(title);
    sizeSongTitle();
  } else radioState.textContent = message;
}
let metadataFor = null,
  radioTrack = null;
function paintStation() {
  for (const option of $('station').options) {
    option.textContent =
      option.value === $('station').value && requestRadio.requestPlaying
        ? 'Song Request'
        : STATIONS.find(station => station.id === option.value).name;
  }
}
function setStation() {
  const s = selectedStation();
  radioTrack = null;
  store.set('station', s.id);
  $('station-site').href = s.site;
  $('station-site').textContent = 'Station ↗';
  document
    .querySelector('.radio-art')
    .replaceChildren(document.createTextNode(s.id === 'river' ? 'r' : '♫'), el('span', '', s.frequency));
  paintStation();
  if (inBoard()) requestRadio.changeStation();
  else if (recovery.active) recovery.start(s);
  else showRadioState('Ready when you are');
}
const radioOut = createRadioControl(audio);
function paintPlay(on) {
  $('radio-play').textContent = on ? 'Ⅱ' : '▶';
  $('radio-play').setAttribute(
    'aria-label',
    on ? 'Stop playback' : inBoard() ? 'Play radio and song requests' : 'Play radio'
  );
}
const recovery = new RadioRecovery(
  audio,
  message => {
    showRadioState(message);
    document.querySelector('.radio-bar').dataset.playing = String(recovery.active);
    if (!inBoard()) paintPlay(recovery.active);
  },
  {
    onConnecting: () => (inBoard() ? requestRadio.radioConnecting() : radioOut.connecting()),
    onPlaying: () => (inBoard() ? requestRadio.radioPlaying() : radioOut.playing())
  }
);
const requestRadio = initRequestRadio({
  container: document.querySelector('.radio-bar'),
  audio,
  getRadio: () => ({
    station: selectedStation().id,
    title: radioTrack?.title,
    artist: radioTrack?.artist,
    song: radioTrack?.song,
    playing: recovery.active && !audio.paused
  }),
  onStation: id => {
    $('station').value = id;
    setStation();
  },
  onVolume: value => {
    $('volume').value = value;
    store.set('volume', value);
  },
  startFallback: () => {
    paintStation();
    recovery.start(selectedStation());
  },
  stopFallback: () => recovery.stop(),
  onState: (message, playing, song) => {
    if (!inBoard()) return;
    $('tv-queue-here').disabled = playing;
    showRadioState(message, song);
    paintPlay(playing);
    paintStation();
  }
});
$('tv-queue-here').addEventListener('click', () => requestRadio.takeover());
$('radio-play').addEventListener('click', () => {
  if (inBoard()) {
    requestRadio.toggle();
    return;
  }
  if (recovery.active) {
    recovery.stop();
    radioOut.reset();
    document.querySelector('.radio-bar').dataset.playing = 'false';
    showRadioState('Stopped');
  } else recovery.start(selectedStation());
  paintPlay(recovery.active);
});
$('station').addEventListener('change', setStation);
function setVolume(value) {
  if (inBoard()) {
    requestRadio.setVolume(value);
    return;
  }
  radioOut.setVolume(value);
  store.set('volume', radioOut.volume);
  $('volume').value = radioOut.volume;
}
const volume = store.get('volume', 0.4);
setVolume(Number.isFinite(volume) ? volume : 0.4);
$('volume').addEventListener('input', e => setVolume(Number(e.target.value)));
function playingStation() {
  return recovery.active && (!inBoard() || requestRadio.fallbackActive) ? selectedStation() : null;
}
async function nowPlaying() {
  const station = playingStation();
  if (!station || audio.paused || document.hidden || metadataFor === station.id) return;
  const id = station.id;
  metadataFor = id;
  try {
    const d = await api(`/api/radio?station=${encodeURIComponent(id)}`);
    if (playingStation()?.id === id && !audio.paused) {
      radioTrack = d.available ? d : null;
      showRadioState(
        d.available ? d.title : `${station.name} · Live radio · track info unavailable`,
        d.available
      );
    }
  } catch {
    if (playingStation()?.id === id && !audio.paused) {
      radioTrack = null;
      showRadioState(`${station.name} · Live radio · track info unavailable`);
    }
  } finally {
    if (metadataFor === id) metadataFor = null;
  }
}
setInterval(nowPlaying, 60000);
audio.addEventListener('playing', () => {
  void nowPlaying();
});
setStation();

function tick() {
  $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = new Date().toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  });
}
setInterval(tick, 30000);
tick();
setInterval(() => {
  if (document.hidden && !enhancements.backgroundAlerts()) return;
  if (state.socket?.readyState === WebSocket.OPEN) state.socket.send('ping');
  renderSummary();
  renderServices();
  refreshDashboard('overview', 'services');
  if (state.updatedAt) $('last-updated').textContent = `Checked ${age(state.updatedAt)}`;
}, 60000);
setInterval(() => {
  if (!document.hidden) loadWeather();
}, 15 * 60000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !enhancements.backgroundAlerts()) {
    clearTimeout(state.reconnect);
    clearInterval(state.fallback);
    state.fallback = null;
    state.socket?.close(1000, 'Background');
  } else {
    for (const id of visibleSections) enterDashboard(id);
    loadStatus();
    connect();
    loadWeather();
  }
});
window.addEventListener('offline', () => notify('You are offline. Displayed data may be out of date.'));
window.addEventListener('online', () => {
  notify('');
  loadStatus();
  connect();
  loadWeather();
});
const enhancements = initEnhancements({
  api,
  onHistory: reset => {
    if (reset) baselineDashboard('incident-history');
    presentDashboard('incident-history', '#history-results tbody tr');
  },
  onHealthFilter: () => baselineDashboard('integration-health'),
  onChange: () => {
    if (state.rawSnapshot) receive(state.rawSnapshot);
    connect();
  }
});
const tv = initTV({ api, setAudioDuck: value => requestRadio.setDuckGain(value) });
const extras = initDashboardExtras({
  api,
  presentDashboard,
  services: () => state.services,
  stateOf: effective,
  labels,
  notify
});
installTrain({
  cars: () =>
    state.services
      .filter(s => ['outage', 'degraded'].includes(effective(s)))
      .sort((a, b) => rank[effective(a)] - rank[effective(b)])
      .map(s => s.name),
  logo: [document.querySelector('.brand'), document.querySelector('.tv-brand')],
  sound: () =>
    !document.body.classList.contains('board-mode') || $('tv-audio').getAttribute('aria-pressed') === 'true',
  announce: text => {
    $('announcer').textContent = text;
  }
});
if (new URLSearchParams(location.search).get('view') === 'board') openBoard(true);
loadStatus();
connect();
loadNetwork();
const savedPlace = store.get('place');
if (validPlace(savedPlace) && savedPlace.source === 'manual') choosePlace(savedPlace);
else useIP();
