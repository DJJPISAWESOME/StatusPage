// The Board's newer features, laid out for the everyday dashboard: breaking news and the
// Signal Desk, expanded weather, live network diagnostics and the network watch
// (including the AS402280 launch state and this browser's upstream in BGP).
import { DESK, relatedServices, daysUntil } from './news-desk.js';
import { createDiagnostics } from './diagnostics.js';
import {
  asnLabel,
  launchPending,
  missingPlanned,
  routeSummary,
  launchTransitions,
  visibleNetworkASNs
} from './network-report.js';

const $ = id => document.getElementById(id);
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
const safeUrl = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};
// Report groups contain only markup. Preserve unchanged groups and their active
// entrances when a poll updates an adjacent column or forecast day.
export function updateReportGroups(parent, ...groups) {
  for (const [index, fresh] of groups.entries()) {
    const current = parent.children[index];
    if (!current) parent.append(fresh);
    else if (!current.isEqualNode(fresh)) current.replaceWith(fresh);
  }
  while (parent.children.length > groups.length) parent.lastElementChild.remove();
}
function storyLink(item, className = '', section = className) {
  const url = safeUrl(item.url);
  const link = el(url ? 'a' : 'strong', className, item.title);
  link.dataset.reading = `${section}-${url || item.title}-${item.title}`;
  if (url) {
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  return link;
}
function ago(value) {
  const min = Math.floor((Date.now() - Date.parse(value)) / 60000);
  return !Number.isFinite(min)
    ? ''
    : min < 1
      ? 'just now'
      : min < 60
        ? `${min}m ago`
        : min < 1440
          ? `${Math.floor(min / 60)}h ago`
          : `${Math.floor(min / 1440)}d ago`;
}
const num = (value, digits = 0) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const metric = (label, value, key = label) => {
  const d = el('div'),
    reading = el('strong', '', value);
  if (key) reading.dataset.reading = key;
  d.append(el('span', '', label), reading);
  return d;
};
const storyMeta = item =>
  [
    item.source,
    item.publishedAt ? ago(item.publishedAt) : null,
    item.vendors?.length ? `Your vendor: ${item.vendors.join(', ')}` : null
  ]
    .filter(Boolean)
    .join(' · ');
const PROVIDENCE = { latitude: 41.807, longitude: -71.401 };
function kmBetween(a, b) {
  const rad = x => (x * Math.PI) / 180,
    dLat = rad(b.latitude - a.latitude),
    dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const aqiLabel = aqi =>
  !Number.isFinite(aqi)
    ? 'Unavailable'
    : `${Math.round(aqi)} · ${aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy for sensitive groups' : aqi <= 200 ? 'Unhealthy' : 'Very unhealthy'}`;

export function initDashboardExtras({
  api,
  services = () => [],
  stateOf = s => s.status,
  labels = {},
  notify = () => {},
  presentDashboard = () => {}
}) {
  let news = null,
    watch = null,
    route = null,
    tides = null,
    newsTimer = null,
    watchTimer = null,
    diagOn = false,
    panelVisible = false;
  const visible = () => !document.hidden && !document.body.classList.contains('board-mode');

  // ---- News ------------------------------------------------------------------------
  function renderBreaking() {
    const box = $('breaking'),
      story = news && !news.error ? news.breaking?.[0] : null;
    $('nav-breaking').hidden = !story;
    box.hidden = !story;
    if (!story) {
      box.replaceChildren();
      return;
    }
    const head = el('div', 'breaking-head');
    head.append(
      el('b', 'breaking-label', story.desk === 'local' ? 'BREAKING · RHODE ISLAND' : 'BREAKING'),
      storyLink(story, 'breaking-title')
    );
    box.replaceChildren(head, el('small', 'breaking-meta', storyMeta(story)));
    const related = relatedServices(story, services(), stateOf, labels);
    if (related.length) {
      const row = el('div', 'breaking-related');
      row.append(el('span', 'tiny-label', 'YOUR STATUS PAGES'));
      for (const item of related) row.append(el('span', `breaking-service status-${item.state}`, item.text));
      box.append(row);
    }
  }
  function renderNews() {
    renderBreaking();
    const desk = $('news-desk');
    if (!news || news.error || !news.lead) {
      desk.replaceChildren(
        el(
          'p',
          'x-note',
          !news ? 'Loading headlines…' : 'News is unavailable right now. Feeds are retried every few minutes.'
        )
      );
      $('news-updated').textContent = news ? 'Unavailable' : 'Loading';
      return;
    }
    const top = el('div', 'news-top');
    const lead = el('article', 'panel news-lead');
    lead.append(
      el(
        'span',
        `news-kicker news-${news.lead.category}`,
        `${DESK[news.lead.category] || 'News'} · Lead story`
      ),
      storyLink(news.lead, 'news-lead-title')
    );
    lead.querySelector('.news-lead-title').dataset.reading = 'lead';
    if (news.lead.summary) lead.append(el('p', 'x-note', news.lead.summary));
    lead.append(el('small', 'news-meta', storyMeta(news.lead)));
    const watchList = el('aside', 'panel news-watch');
    watchList.append(el('span', 'eyebrow', 'WATCH LIST'));
    const items = [news.lead, ...Object.keys(DESK).flatMap(key => news.sections?.[key] || [])].filter(
      Boolean
    );
    for (const item of items.filter(i => i !== news.lead && i.vendors?.length).slice(0, 3)) {
      const row = el('div', 'news-watch-item');
      row.append(el('b', '', item.vendors.join(', ')), storyLink(item, '', 'watch-list'));
      watchList.append(row);
    }
    const days = daysUntil(news.patchTuesday);
    if (days !== null) {
      const row = el('div', 'news-watch-item');
      row.append(
        el('b', '', 'Patch Tuesday'),
        el(
          'span',
          '',
          `${new Date(`${news.patchTuesday}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · ${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`
        )
      );
      watchList.append(row);
    }
    top.append(lead, watchList);
    const sections = el('div', 'news-sections');
    for (const [key, label] of Object.entries(DESK)) {
      const column = el('section', `panel news-column news-${key}`);
      column.append(el('h3', '', label));
      const list = news.sections?.[key] || [];
      if (!list.length) column.append(el('p', 'x-note', 'No new stories.'));
      for (const item of list.slice(0, 4)) {
        const story = el('div', 'news-story');
        story.append(storyLink(item, '', key), el('small', 'news-meta', storyMeta(item)));
        column.append(story);
      }
      sections.append(column);
    }
    const world = el('div', 'news-world');
    for (const [key, label, list] of [
      ['national', 'National', news.national || []],
      ['local', 'Rhode Island', news.local || []]
    ]) {
      const column = el('section', `panel news-column news-${key}`);
      column.append(el('h3', '', label));
      if (!list.length) column.append(el('p', 'x-note', 'No stories right now.'));
      for (const item of list.slice(0, 5)) {
        const story = el('div', 'news-story');
        story.append(
          storyLink(item, '', key),
          el(
            'small',
            'news-meta',
            [item.home ? 'East Bay' : null, item.source, item.publishedAt ? ago(item.publishedAt) : null]
              .filter(Boolean)
              .join(' · ')
          )
        );
        column.append(story);
      }
      world.append(column);
    }
    const ok = (news.sources || []).filter(s => s.ok).length,
      failed = [...new Set((news.sources || []).filter(s => !s.ok).map(s => s.name))];
    const active = document.activeElement;
    const focusedStory = desk.contains(active) ? active.closest('a') : null;
    updateReportGroups(
      desk,
      top,
      sections,
      world,
      el(
        'p',
        'fine-print',
        `${ok} of ${news.sources?.length || 0} sources${failed.length ? ` · unavailable: ${failed.join(', ')}` : ''}. Breaking stories come only from these official and news sources, never from service status.`
      )
    );
    if (focusedStory && !focusedStory.isConnected) {
      const links = [...desk.querySelectorAll('a')];
      const replacement =
        links.find(
          link => link.dataset.reading === focusedStory.dataset.reading && link.href === focusedStory.href
        ) ?? links.find(link => link.href === focusedStory.href);
      replacement?.focus({ preventScroll: true });
    }
    $('news-updated').textContent = news.fetchedAt ? `Updated ${ago(news.fetchedAt)}` : 'Updated';
  }
  async function refreshNews() {
    if (!visible()) return;
    try {
      news = await api('/api/news');
    } catch {
      news = news && !news.error ? news : { error: true };
    }
    renderNews();
    presentDashboard('news', '.news-lead, .news-watch, .news-column');
  }

  // ---- Weather ---------------------------------------------------------------------
  function weather(w, place) {
    const c = w?.conditions?.current || {},
      d = w?.conditions?.daily || {},
      tz = w?.conditions?.timezone;
    const time = s =>
      Number.isFinite(s)
        ? new Date(s * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })
        : '—';
    const hours = s =>
      Number.isFinite(s) ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : '—';
    $('weather-more').replaceChildren(
      metric('Gusts', Number.isFinite(c.wind_gusts_10m) ? `${num(c.wind_gusts_10m)} mph` : '—'),
      metric('Dew point', Number.isFinite(c.dew_point_2m) ? `${num(c.dew_point_2m)}°` : '—'),
      metric('Pressure', Number.isFinite(c.pressure_msl) ? `${num(c.pressure_msl)} hPa` : '—'),
      metric('Visibility', Number.isFinite(c.visibility) ? `${num(c.visibility / 1609.34, 1)} mi` : '—'),
      metric('UV index', num(c.uv_index, 1)),
      metric('Air quality', w?.air?.available ? aqiLabel(w.air.aqi) : 'Unavailable')
    );
    $('sky-panel')?.remove();
    const sky = el('section', 'panel sky-panel');
    sky.id = 'sky-panel';
    sky.append(el('span', 'eyebrow', 'SKY, AIR & COAST'));
    const grid = el('div', 'weather-metrics sky-grid');
    grid.append(
      metric('Sunrise', time(d.sunrise?.[0])),
      metric('Sunset', time(d.sunset?.[0])),
      metric('Daylight', hours(d.daylight_duration?.[0])),
      metric('UV max today', num(d.uv_index_max?.[0], 1)),
      metric(
        'Rain today',
        Number.isFinite(d.precipitation_sum?.[0]) ? `${num(d.precipitation_sum[0], 2)} in` : '—'
      ),
      metric(
        'Gusts up to',
        Number.isFinite(d.wind_gusts_10m_max?.[0]) ? `${num(d.wind_gusts_10m_max[0])} mph` : '—'
      )
    );
    sky.append(grid);
    const tideBox = el('div', 'tides');
    sky.append(tideBox);
    $('forecast').append(sky);
    // NOAA tide predictions are for the Providence station, so show them only nearby.
    const near = place && Number.isFinite(place.latitude) && kmBetween(place, PROVIDENCE) < 60;
    if (!near) {
      tideBox.append(
        el(
          'p',
          'fine-print',
          'Tide predictions cover Narragansett Bay (NOAA Providence station) and appear for nearby locations.'
        )
      );
      return;
    }
    const paint = () => {
      const upcoming = (tides?.predictions || []).filter(p => Date.parse(p.at) > Date.now()).slice(0, 4);
      tideBox.replaceChildren(el('h3', '', `Tides · NOAA ${tides?.station?.name || 'Providence'} station`));
      if (!upcoming.length) {
        tideBox.append(el('p', 'fine-print', tides ? 'Tide predictions unavailable.' : 'Loading tides…'));
        return;
      }
      const row = el('div', 'tide-row');
      for (const p of upcoming)
        row.append(
          metric(
            p.type === 'high' ? 'High tide' : 'Low tide',
            `${new Date(p.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })}${Number.isFinite(p.height) ? ` · ${num(p.height, 1)} ft` : ''}`,
            `tide-${p.type}-${p.at}`
          )
        );
      tideBox.append(row);
    };
    paint();
    if (!tides)
      api('/api/tides')
        .then(
          data => {
            tides = data;
          },
          () => {
            tides = { predictions: [] };
          }
        )
        .then(() => {
          paint();
          if (sky.isConnected) presentDashboard('forecast', '.tide-row');
        });
  }

  // ---- Diagnostics -----------------------------------------------------------------
  const diagnostics = createDiagnostics({ interval: 10000, onChange: paintDiagnostics });
  function paintDiagnostics() {
    const { stats, resolvers, endpoints, drift, events, samples } = diagnostics.state;
    const ms = v => (Number.isFinite(v) ? `${Math.round(v)} ms` : '—');
    const facts = el('div', 'weather-metrics diag-facts');
    facts.append(
      metric('Median', ms(stats.median)),
      metric('95th percentile', ms(stats.p95)),
      metric('Jitter', ms(stats.jitter)),
      metric(
        'Loss',
        Number.isFinite(stats.loss) ? `${stats.loss.toFixed(stats.loss && stats.loss < 10 ? 1 : 0)}%` : '—'
      ),
      metric(
        'Clock drift',
        Number.isFinite(drift) ? `${drift > 0 ? '+' : ''}${(drift / 1000).toFixed(1)} s` : '—',
        null
      ),
      metric('Samples', `${stats.replies}/${stats.count}`, null)
    );
    const spark = el('div', 'diag-spark');
    spark.setAttribute('aria-hidden', 'true');
    const finite = samples.filter(s => Number.isFinite(s.ms)),
      top = Math.max(50, ...finite.map(s => s.ms));
    for (const s of samples.slice(-40)) {
      const bar = el('i', Number.isFinite(s.ms) ? '' : 'lost');
      bar.style.height = `${Number.isFinite(s.ms) ? Math.max(6, (s.ms / top) * 100) : 100}%`;
      spark.append(bar);
    }
    const checks = el('div', 'diag-checks');
    for (const [title, list] of [
      ['DNS over HTTPS', resolvers],
      ['Reachability', endpoints]
    ]) {
      const group = el('div');
      group.append(el('h3', '', title));
      if (!list.length) group.append(el('p', 'x-note', 'Checking…'));
      for (const item of list) {
        const row = el('p', `diag-check ${item.ok ? 'status-operational' : 'status-outage'}`);
        row.append(
          el('i', 'dot'),
          document.createTextNode(` ${item.name} · ${item.ok ? ms(item.ms) : 'no answer'}`)
        );
        row.dataset.reading = `${title}-${item.name}`;
        group.append(row);
      }
      checks.append(group);
    }
    const log = el('div', 'diag-log');
    log.append(el('h3', '', 'Seen since this panel opened'));
    if (!events.length) log.append(el('p', 'x-note', 'Nothing unusual.'));
    for (const e of events)
      log.append(
        el(
          'p',
          'x-text',
          `${new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${e.text}`
        )
      );
    $('diagnostics').replaceChildren(facts, spark, checks, log);
    presentDashboard('network-watch', '#diagnostics > *');
  }
  function syncDiagnostics() {
    const want = panelVisible && visible();
    if (want === diagOn) return;
    diagOn = want;
    $('diagnostics-state').textContent = want ? 'Live' : 'Paused';
    want ? diagnostics.start() : diagnostics.stop();
  }
  if ('IntersectionObserver' in globalThis)
    new IntersectionObserver(entries => {
      panelVisible = entries.some(e => e.isIntersecting);
      syncDiagnostics();
    }).observe(document.querySelector('.diagnostics-panel'));

  // ---- Network watch ---------------------------------------------------------------
  const report = () => (watch && !watch.error ? { ...watch, route } : null);
  function renderWatch() {
    const r = report(),
      box = $('watch');
    if (!r) {
      box.replaceChildren(
        el(
          'p',
          'x-note',
          watch?.error
            ? 'Network reports are temporarily unavailable. The next refresh retries automatically.'
            : 'Loading routing observations…'
        )
      );
      $('watch-state').textContent = watch?.error ? 'Unavailable' : 'Loading';
      return;
    }
    const parts = [];
    const summary = routeSummary(r);
    if (summary) {
      const strip = el('div', 'watch-route');
      strip.append(el('strong', '', summary.title), el('span', 'x-text', summary.detail));
      parts.push(strip);
    }
    for (const n of r.networks || []) {
      const card = el('article', `watch-network${launchPending(n) ? ' watch-launch' : ''}`);
      const live = n.launch?.phase === 'live',
        pending = launchPending(n);
      card.append(el('div', 'watch-network-head'));
      card.firstChild.append(
        el('strong', '', asnLabel(r, n.asn)),
        el(
          'span',
          `badge ${pending ? 'neutral' : ''}`,
          pending
            ? 'Launch pending'
            : live
              ? 'Launched'
              : n.routingAvailable
                ? n.announced
                  ? 'Routes visible'
                  : 'No routes visible'
                : 'Routing unknown'
        )
      );
      const ids = n.upstream || [];
      if (pending)
        card.append(
          el(
            'p',
            'x-text',
            n.launch?.planned?.length
              ? `Planned upstreams: ${n.launch.planned.map(a => asnLabel(r, a)).join(' · ')}`
              : 'Not announced yet. Upstreams will be read from BGP once its routes appear.'
          )
        );
      else if (n.upstreamSource === 'bgp')
        card.append(
          el(
            'p',
            'x-text',
            `Upstreams in BGP: ${n.bgp.upstreams
              .slice(0, 3)
              .map(u => `${asnLabel(r, u.asn)}${n.bgp.peers ? ` (${u.peers} of ${n.bgp.peers} paths)` : ''}`)
              .join(' · ')}`
          )
        );
      else
        card.append(
          el(
            'p',
            'x-text',
            n.neighboursStale
              ? 'Routing observations are stale; current upstreams are unknown.'
              : !n.neighboursAvailable
                ? 'Adjacent network observations unavailable.'
                : ids.length
                  ? `Observer-side neighbours: ${ids
                      .slice(0, 3)
                      .map(a => asnLabel(r, a))
                      .join(' · ')}${ids.length > 3 ? ` +${ids.length - 3}` : ''}`
                  : 'No observer-side neighbours seen.'
          )
        );
      const missing = missingPlanned(n);
      if (missing.length)
        card.append(
          el(
            'p',
            'x-text status-degraded',
            `Planned upstream not in BGP: ${missing.map(a => asnLabel(r, a)).join(', ')}`
          )
        );
      card.append(
        el(
          'small',
          'x-note',
          !r.radarConfigured
            ? 'Incident feeds not connected'
            : `${n.events?.length || 0} incident report${n.events?.length === 1 ? '' : 's'} in 7 days`
        )
      );
      card.querySelector('.watch-network-head .badge').dataset.reading = `asn-${n.asn}`;
      parts.push(card);
    }
    if (r.retired?.length)
      parts.push(
        el(
          'p',
          'fine-print',
          `${r.retired.map(a => `AS${a}`).join(' and ')} ${r.retired.length === 1 ? 'is' : 'are'} no longer monitored now that ${
            (r.networks || [])
              .filter(n => n.launch?.phase === 'live')
              .map(n => `AS${n.asn}`)
              .join(', ') || 'the new network'
          } has launched.`
        )
      );
    const nearby = (r.upstream?.events || []).filter(e => e.state === 'Ongoing').length;
    parts.push(
      el(
        'p',
        'x-note',
        `${nearby} ongoing upstream report${nearby === 1 ? '' : 's'} · ${(r.northAmerica?.events || []).length} North American context report${(r.northAmerica?.events || []).length === 1 ? '' : 's'} · Board view has the full report.`
      )
    );
    box.replaceChildren(...parts);
    $('watch-state').textContent = r.checkedAt ? `Checked ${ago(r.checkedAt)}` : 'Checked';
    presentDashboard('network-watch', '#watch > *');
  }
  async function loadNames() {
    const r = report();
    if (!r) return;
    const ids = [
      ...new Set([
        ...visibleNetworkASNs(r, 2),
        ...(r.networks || []).flatMap(n => n.bgp?.upstreams?.map(u => u.asn) || [])
      ])
    ]
      .filter(id => !r.names?.[id])
      .slice(0, 20);
    if (!ids.length) return;
    try {
      const data = await api(`/api/asn-names?asns=${ids.join(',')}`);
      watch.names = { ...watch.names, ...data.names };
      renderWatch();
    } catch {}
  }
  async function refreshWatch() {
    if (!visible()) return;
    const [data, browser] = await Promise.all([
      api('/api/network-watch').catch(() => null),
      api('/api/network-route').catch(() => null)
    ]);
    if (data) {
      const routeNames = browser?.asn && browser.organization ? { [browser.asn]: browser.organization } : {};
      watch = { ...data, names: { ...watch?.names, ...routeNames, ...data.names } };
      // The dashboard remembers launches separately from the Board, so each announces once.
      for (const n of launchTransitions(
        data.networks,
        globalThis.localStorage,
        'signal:launch-phase-dashboard'
      ))
        notify(
          `Network launch · AS${n.asn} is now announced in BGP. Its upstreams are read from live routing data${n.launch?.replaces?.length ? `; ${n.launch.replaces.map(a => `AS${a}`).join(' and ')} are no longer monitored` : ''}.`
        );
    } else if (!watch) watch = { error: true };
    if (browser) route = browser;
    renderWatch();
    void loadNames();
  }

  // ---- Scheduling ------------------------------------------------------------------
  let running = false;
  function schedule() {
    syncDiagnostics();
    const want = visible();
    if (want === running) return;
    running = want;
    clearInterval(newsTimer);
    clearInterval(watchTimer);
    newsTimer = watchTimer = null;
    if (!want) return;
    void refreshNews();
    void refreshWatch();
    newsTimer = setInterval(refreshNews, 2 * 60000);
    watchTimer = setInterval(refreshWatch, 5 * 60000);
  }
  document.addEventListener('visibilitychange', schedule);
  new MutationObserver(schedule).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  schedule();
  return {
    weather,
    servicesChanged: () => {
      if (news) renderBreaking();
    }
  };
}
