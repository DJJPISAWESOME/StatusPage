import {
  servicePageDuration,
  servicePages,
  SERVICE_ROUNDS,
  serviceSlot,
  boardSummary,
  leadIncident,
  ago,
  until,
  servicesByLayer,
  layerCondition,
  layerOf,
  elapsed
} from './board-services.js';
import { renderPowerMap } from './power-map.js';
import { appendNetworkFeed, visibleNetworkASNs, asnLabel, launchTransitions } from './network-report.js';
import {
  WARREN,
  currentHour,
  localDayIndex,
  localConditions,
  weatherEffect,
  restOfDay,
  modelDailyHighs,
  weekWatch
} from './board-weather.js';
import { renderNetworkWatch } from './network-channel.js';
import { createDiagnostics } from './diagnostics.js';
import { breakingMode, createBreakingGate } from './board-sound.js';
import { newscastDue, createNewscastLog } from './board-newscast.js';
import { createBoardAlerts } from './board-alerts.js';
import { boardStatus, boardChanges } from './board-status.js';
import { weatherInfo, weatherIcon } from './weather-icons.js';
import { DESK, relatedServices as storyServices } from './news-desk.js';
const $ = id => document.getElementById(id);
const SCENES = [
  { id: 'services', ms: 3 * 60_000 },
  { id: 'weather', ms: 3 * 60_000 },
  { id: 'power', ms: 3 * 60_000 },
  { id: 'network', ms: 3 * 60_000 },
  { id: 'news', ms: 3 * 60_000 }
];
const names = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  maintenance: 'Maintenance',
  unknown: 'Unconfirmed'
};
const node = (tag, className, value) => {
  const element = document.createElement(tag);
  element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
};
const number = (value, suffix = '') => (Number.isFinite(value) ? `${Math.round(value)}${suffix}` : '—');
const condition = code => weatherInfo(code).label;

export function initTV({ api, setAudioDuck }) {
  let coast = null,
    active = false,
    sceneId = 'services',
    deadline = 0,
    timer,
    ticker,
    powerRefresh,
    powerVersion = 0,
    snapshot,
    forecast,
    place,
    network,
    power,
    powerTest = false;
  const screen = $('tv-board'),
    content = $('tv-content');
  const radio = document.querySelector('.radio-bar'),
    radioHome = radio.parentNode;
  const radioAnchor = document.createComment('radio home');
  radio.before(radioAnchor);
  let idleTimer,
    noticeTimer,
    previousStates,
    weatherRefresh,
    weatherVersion = 0,
    renderedWeatherHour,
    watchReport,
    watchRefresh,
    watchVersion = 0,
    watchMoreTimer,
    nameTimer,
    namesBusy = false;
  const attemptedNames = new Set();
  function wake() {
    if (!active) return;
    screen.classList.remove('tv-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => screen.classList.add('tv-idle'), 4000);
  }
  for (const event of ['pointermove', 'pointerdown', 'keydown', 'focusin'])
    document.addEventListener(event, wake, { passive: true });
  const audio = $('audio');
  const sound = createBoardAlerts({
    setDuckGain: setAudioDuck,
    button: $('tv-audio'),
    onNewscast: cast => showNewscast(cast)
  });
  function radioState() {
    radio.dataset.playing = String(!audio.paused && !audio.ended && audio.readyState >= 3);
  }
  for (const event of ['playing', 'pause', 'waiting', 'ended', 'emptied', 'error'])
    audio.addEventListener(event, radioState);
  const equalizer = node('div', 'tv-equalizer');
  equalizer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 5; i++) equalizer.append(node('i', ''));
  radio.append(equalizer);
  function announce(changes, test = false) {
    if (!active || !changes.length) return;
    sound.announce(changes);
    const priority = ['outage', 'degraded', 'unknown', 'maintenance', 'operational'];
    const state = priority.find(status => changes.some(change => change.to === status)) || 'unknown';
    const panel = node('article', `tv-notice tv-notice-${state}`);
    panel.dataset.status = state;
    const heading = node('div', 'tv-notice-heading'),
      icon = node(
        'span',
        'tv-notice-icon',
        { outage: '!', degraded: '!', unknown: '?', maintenance: '↻', operational: '✓' }[state]
      );
    icon.setAttribute('aria-hidden', 'true');
    const label = node('div', '');
    label.append(
      node('span', 'tv-notice-kicker', test ? 'TEST ALERT' : 'SERVICE UPDATE'),
      node(
        'strong',
        'tv-notice-title',
        {
          outage: 'Service outage',
          degraded: 'Service degraded',
          unknown: 'Status unconfirmed',
          maintenance: 'Maintenance update',
          operational: 'Service restored'
        }[state]
      )
    );
    heading.append(icon, label);
    panel.append(heading);
    for (const change of changes.slice(0, 3)) {
      const row = node('div', `tv-notice-row tv-${change.to}`);
      row.style.setProperty('--notice-order', panel.querySelectorAll('.tv-notice-row').length);
      row.append(
        node('strong', '', change.name),
        node('span', '', `${names[change.from] || 'Unconfirmed'} → ${names[change.to] || 'Unconfirmed'}`)
      );
      panel.append(row);
    }
    if (changes.length > 3)
      panel.append(
        node('p', '', `+ ${changes.length - 3} other services changed. See the Services channel.`)
      );
    const close = node('button', 'tv-notice-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss service update');
    close.onclick = () => dismissNotice(panel);
    panel.append(close);
    const progress = node('div', 'tv-notice-lifetime');
    progress.setAttribute('aria-hidden', 'true');
    panel.append(progress);
    $('tv-notifications').replaceChildren(panel);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => dismissNotice(panel), 18000);
  }
  function launchNotice(network) {
    if (!active) return;
    const label = asnLabel(watchReport, network.asn);
    sound.announce([
      {
        name: `AS${network.asn}`,
        from: 'unknown',
        to: 'operational',
        spoken: `Network launch. A S ${network.asn} is now announced and visible to route observers.`
      }
    ]);
    const panel = node('article', 'tv-notice tv-notice-operational');
    panel.dataset.status = 'operational';
    const heading = node('div', 'tv-notice-heading'),
      icon = node('span', 'tv-notice-icon', '✓');
    icon.setAttribute('aria-hidden', 'true');
    const text = node('div', '');
    text.append(
      node('span', 'tv-notice-kicker', 'NETWORK LAUNCH'),
      node('strong', 'tv-notice-title', `AS${network.asn} is live`)
    );
    heading.append(icon, text);
    panel.append(heading);
    const row = node('div', 'tv-notice-row tv-operational');
    const retired = network.launch?.replaces || [];
    row.append(
      node('strong', '', label),
      node(
        'span',
        '',
        `Routes now visible in BGP · upstreams are read from live AS paths${retired.length ? ` · ${retired.map(a => `AS${a}`).join(' and ')} no longer monitored` : ''}`
      )
    );
    panel.append(row);
    const close = node('button', 'tv-notice-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss network launch');
    close.onclick = () => dismissNotice(panel);
    panel.append(close);
    const progress = node('div', 'tv-notice-lifetime');
    progress.setAttribute('aria-hidden', 'true');
    panel.append(progress);
    $('tv-notifications').replaceChildren(panel);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => dismissNotice(panel), 18000);
  }
  function dismissNotice(panel) {
    if (!panel.isConnected || panel.dataset.leaving) return;
    panel.dataset.leaving = 'true';
    clearTimeout(noticeTimer);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      panel.remove();
      return;
    }
    const exit = panel.animate(
      [
        { opacity: 1, transform: 'translateY(0) scale(1)' },
        { opacity: 0, transform: 'translateY(-24px) scale(.98)' }
      ],
      { duration: 280, easing: 'ease-in', fill: 'forwards' }
    );
    exit.finished.then(() => panel.remove()).catch(() => panel.remove());
  }
  const testStates = ['outage', 'degraded', 'maintenance', 'operational', 'unknown'];
  let testIndex = 0;
  $('tv-test-alert').title =
    'Click again to test outage, degradation, maintenance, recovery, and unconfirmed alerts';
  $('tv-test-breaking').addEventListener('click', () =>
    sound.breaking(
      { title: 'This is a test of the Signal Desk breaking news sound', source: 'Signal' },
      'full'
    )
  );
  $('tv-test-alert').addEventListener('click', () => {
    const to = testStates[testIndex++ % testStates.length];
    announce([{ name: 'Test service', from: to === 'operational' ? 'outage' : 'operational', to }], true);
  });
  let servicePage = 0,
    serviceTimelineSlot = 0,
    cardPage = 0,
    cardTimelineSlot = 0,
    lastCardCount = 0;
  let showLayerMap = false,
    mobileUpdateOpen = false;
  try {
    showLayerMap = localStorage.getItem('signal:board-service-view') === 'layers';
  } catch {}
  const summary = () => boardSummary(snapshot?.services || []);
  const requestPanel = radio.querySelector('.request-panel');
  function directoryPages() {
    const shortDisplay = innerHeight < 850;
    const besideVideo = innerWidth > 1100 && shortDisplay && requestPanel && !requestPanel.hidden;
    const size = innerWidth < 700 || besideVideo ? 4 : shortDisplay ? 6 : 8;
    return servicePages(snapshot?.services || [], size);
  }
  const pageCount = () => summary().issues.length || (showLayerMap ? 1 : directoryPages().length);
  const airingSlot = count => serviceSlot(current().ms - (deadline - Date.now()), current().ms, count);
  function showIssue(index) {
    servicePage = index;
    services();
    updatePageProgress();
  }
  function ribbon() {
    const list = snapshot?.services || [],
      view = summary(),
      pill = $('tv-overview');
    const names = view.issues.map(x => x.service.name);
    pill.dataset.tone = !list.length ? 'unknown' : view.verdict.tone;
    pill.textContent = !list.length
      ? 'Services · connecting'
      : names.length
        ? `${names.length} need${names.length === 1 ? 's' : ''} attention · ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
        : view.counts.unknown
          ? `No known issues · ${view.counts.unknown} unconfirmed`
          : `All ${list.length} services operational`;
    $('tv-local-weather').textContent = forecast?.conditions?.current
      ? `${number(forecast.conditions.current.temperature_2m)}°F · ${condition(forecast.conditions.current.weather_code)}`
      : 'Weather · unavailable';
  }
  function available() {
    return SCENES.filter(scene => scene.id !== 'power' || powerTest || (power?.available && power.active));
  }
  function current() {
    return available().find(scene => scene.id === sceneId) || available()[0];
  }
  const status = boardStatus;
  function title(text, subtext) {
    delete screen.dataset.conditions;
    const heading = node('div', 'tv-heading');
    heading.append(node('h1', 'tv-title', text), node('p', 'tv-subtitle', subtext));
    content.replaceChildren(heading);
  }
  const STATUS_ICON = { outage: '!', degraded: '!', maintenance: '↻', unknown: '?', operational: '✓' };
  const sentence = value => (value ? value[0].toUpperCase() + value.slice(1) : '');
  function noteBox(title, tone, rows, more) {
    const box = node('section', `tv-note tv-note-${tone}`);
    box.append(node('h3', '', title));
    const list = node('ul', '');
    for (const [name, textValue] of rows) {
      const row = node('li', '');
      row.append(node('strong', '', name), node('span', '', textValue));
      list.append(row);
    }
    box.append(list);
    if (more) box.append(node('p', 'tv-note-more', more));
    return box;
  }
  // 7-day history per service for the reliability bars. Missing history is shown as no data, never as uptime.
  let week = null,
    weekVersion = 0,
    weekRefresh;
  async function refreshWeek() {
    if (!active) return;
    const version = ++weekVersion;
    try {
      const data = await api('/api/history?days=7');
      if (!active || version !== weekVersion) return;
      const totals = {};
      for (const row of data.totals || []) (totals[row.service_id] ||= {})[row.status] = row.duration_ms;
      week = totals;
      if (sceneId === 'services') services();
    } catch {}
  }
  const WEEK_STATES = ['operational', 'degraded', 'outage', 'maintenance', 'unknown'];
  function weekBar(id) {
    const totals = week?.[id],
      bar = node('span', 'mc-week');
    bar.setAttribute('aria-hidden', 'true');
    const sum = totals ? WEEK_STATES.reduce((total, state) => total + (totals[state] || 0), 0) : 0;
    if (!sum) return { bar, label: '—' };
    for (const state of WEEK_STATES) {
      const share = (totals[state] || 0) / sum;
      if (share <= 0) continue;
      const segment = node('i', `mc-week-${state}`);
      segment.style.width = `${share * 100}%`;
      bar.append(segment);
    }
    const confirmed = sum - (totals.unknown || 0);
    return {
      bar,
      label: confirmed > 0 ? `${Math.round(((totals.operational || 0) / confirmed) * 100)}%` : '—'
    };
  }
  const duration = ms =>
    ms >= 3600000 ? `≈ ${Math.round(ms / 3600000)} h` : `≈ ${Math.max(1, Math.round(ms / 60000))} min`;
  function resolvedThisWeek(list) {
    if (!week) return [];
    return list
      .filter(service => status(service) === 'operational')
      .map(service => {
        const totals = week[service.id] || {};
        return {
          service,
          state: totals.outage ? 'outage' : 'degraded',
          ms: (totals.outage || 0) + (totals.degraded || 0)
        };
      })
      .filter(item => item.ms >= 5 * 60000)
      .sort((a, b) => b.ms - a.ms);
  }
  function servicePager(label, index, total, selectPage) {
    const paging = node('div', 'tv-paging');
    paging.append(node('span', 'service-position', `${index + 1} / ${total}`));
    for (const [step, symbol, direction] of [
      [-1, '←', 'Previous'],
      [1, '→', 'Next']
    ]) {
      const button = node('button', '', symbol);
      button.type = 'button';
      button.setAttribute('aria-label', direction + ' ' + label);
      button.dataset.serviceControl = direction + label;
      button.onclick = () => selectPage((index + step + total) % total);
      paging.append(button);
    }
    return paging;
  }
  function serviceDirectory(list, view, pages, focus) {
    const section = node('section', 'service-directory');
    section.setAttribute('aria-label', 'Service directory');
    const head = node('header', 'service-panel-head');
    const heading = node('h2', '', 'Service directory');
    heading.append(node('span', 'service-total', String(view.total)));
    const toggle = node('button', 'service-map-toggle', 'Layer map');
    toggle.type = 'button';
    toggle.dataset.serviceControl = 'layer-map';
    toggle.setAttribute('aria-pressed', String(showLayerMap));
    toggle.onclick = () => {
      showLayerMap = !showLayerMap;
      try {
        localStorage.setItem('signal:board-service-view', showLayerMap ? 'layers' : 'cards');
      } catch {}
      services();
    };
    head.append(heading, toggle);
    if (!showLayerMap && pages.length > 1)
      head.append(
        servicePager('service page', cardPage, pages.length, i => {
          cardPage = i;
          services();
          updatePageProgress();
        })
      );
    section.append(head);
    if (!list.length) {
      section.append(node('p', 'tv-empty', 'Waiting for the first service check.'));
      return section;
    }
    if (showLayerMap) {
      section.append(layerMap(view, list, focus?.service.id));
      return section;
    }
    const grid = node('div', 'tv-services');
    for (const service of pages[cardPage]) {
      const state = status(service),
        index = view.issues.findIndex(item => item.service.id === service.id);
      const label = names[state] + (service.held && state !== 'unknown' ? ' · last known' : '');
      const card = node(index < 0 ? 'article' : 'button', 'tv-service tv-' + state);
      card.dataset.serviceId = service.id;
      if (index >= 0) {
        card.type = 'button';
        card.dataset.serviceControl = 'focus-' + service.id;
        card.setAttribute('aria-label', 'Show incident for ' + service.name);
        card.setAttribute('aria-pressed', String(service.id === focus?.service.id));
        card.setAttribute('aria-controls', 'tv-service-spotlight');
        card.setAttribute('aria-description', label + ' · ' + layerOf(service).name);
        card.onclick = () => showIssue(index);
      }
      const history = weekBar(service.id);
      const foot = node('div', 'service-card-meta');
      const trend = node('span', 'service-week-label');
      trend.append(node('small', '', '7d ' + history.label));
      if (history.label !== '—') trend.append(history.bar);
      foot.append(node('small', '', layerOf(service).name), trend);
      const historyText =
        history.label === '—' ? 'No confirmed 7-day history' : `7-day uptime ${history.label}`;
      trend.title = historyText;
      trend.setAttribute('role', 'img');
      trend.setAttribute('aria-label', historyText);
      card.append(node('strong', '', service.name), node('span', 'service-card-state', label), foot);
      grid.append(card);
    }
    section.append(grid);
    return section;
  }
  function layerMap(view, list, spotId) {
    // Left: the layer stack. A layer lights up when anything in it is affected.
    const issueOf = new Map(view.issues.map(issue => [issue.service.id, issue]));
    const stack = node('section', 'mc-stack');
    stack.setAttribute('aria-label', 'Services by layer');
    for (const { layer, services: members } of servicesByLayer(list)) {
      if (!members.length) continue;
      const affected = members.filter(service => issueOf.has(service.id));
      const unknown = members.filter(service => status(service) === 'unknown');
      const worst = ['outage', 'degraded', 'maintenance'].find(state =>
        affected.some(service => issueOf.get(service.id).state === state)
      );
      const row = node('section', `mc-layer${worst ? ` mc-layer-hot tv-${worst}` : ''}`);
      row.dataset.layer = layer.id;
      const head = node('header', 'mc-layer-head');
      head.append(node('h2', '', layer.name), node('small', '', layer.detail));
      row.append(head);
      const chips = node('ul', 'mc-chips-row');
      for (const service of members) {
        const state = status(service),
          chip = node('li', `tv-tile mc-chip-svc tv-${state}${service.id === spotId ? ' mc-spot' : ''}`);
        const dot = node('i', 'mc-dot', STATUS_ICON[state]);
        dot.setAttribute('aria-hidden', 'true');
        const history = weekBar(service.id);
        chip.append(dot, node('span', 'tv-tile-name', service.name), history.bar);
        chip.title = `${names[state]}${history.label ? ` · 7 days ${history.label}` : ''}${service.incidents?.[0]?.title ? ` · ${service.incidents[0].title}` : ''}`;
        chips.append(chip);
      }
      row.append(chips);
      const lead = service => {
        const issue = issueOf.get(service.id),
          incident = leadIncident(service, issue.state);
        return `${service.name}: ${incident?.title || names[issue.state]}`;
      };
      const summaryText = affected.length
        ? affected.map(lead).join(' · ')
        : unknown.length === members.length
          ? `All ${members.length} unconfirmed`
          : unknown.length
            ? `${unknown.map(s => s.name).join(', ')} unconfirmed · others operational`
            : `All ${members.length} operational`;
      row.append(
        node(
          'p',
          `mc-layer-why${affected.length ? '' : unknown.length ? ' mc-why-unknown' : ' mc-why-ok'}`,
          summaryText
        )
      );
      stack.append(row);
    }
    stack.append(
      node(
        'p',
        'mc-foot',
        week
          ? 'Layers show where trouble sits, not proven cause. Bars under each name: the last 7 days.'
          : 'Layers show where trouble sits, not proven cause. Loading 7-day history…'
      )
    );

    return stack;
  }
  function services() {
    delete screen.dataset.conditions;
    const activeControl = content.contains(document.activeElement)
      ? document.activeElement.dataset.serviceControl
      : null;
    const view = summary(),
      list = snapshot?.services || [],
      pages = directoryPages();
    const turns = view.issues.length || (showLayerMap ? 1 : pages.length);
    if (pages.length !== lastCardCount) {
      cardTimelineSlot = airingSlot(pages.length);
      lastCardCount = pages.length;
    }
    cardPage %= pages.length;
    servicePage %= turns;
    if (
      document.querySelector('[data-tv-channel=services] .tv-channel-progress')?.childElementCount !==
      turns * SERVICE_ROUNDS
    ) {
      serviceTimelineSlot = airingSlot(turns);
      cardTimelineSlot = airingSlot(pages.length);
      buildChannelProgress();
    }
    const focus = view.issues[servicePage];
    const wall = node('div', 'mc-services mc-stack-view service-report');
    const verdict = node('header', `tv-heading tv-verdict tv-tone-${view.verdict.tone}`);
    const icon = node('span', 'tv-verdict-icon', STATUS_ICON[view.verdict.tone]);
    icon.setAttribute('aria-hidden', 'true');
    const words = node('div', 'tv-verdict-words');
    const checked = list.map(s => Date.parse(s.lastSuccessAt)).filter(Number.isFinite);
    const freshest = checked.length ? new Date(Math.max(...checked)).toISOString() : null;
    words.append(
      node('h1', 'tv-title', view.verdict.title),
      node(
        'p',
        'tv-subtitle',
        [view.verdict.detail, freshest ? `checked ${ago(freshest)}` : null].filter(Boolean).join(' · ')
      )
    );
    verdict.append(icon, words);
    const directory = serviceDirectory(list, view, pages, focus);
    const spot = node('section', 'mc-spotlight tv-issues');
    spot.id = 'tv-service-spotlight';
    const spotHead = node('header', 'service-panel-head');
    spotHead.append(node('h2', '', focus ? 'Incident spotlight' : 'Layer health'));
    if (view.issues.length > 1)
      spotHead.append(servicePager('issue', servicePage, view.issues.length, showIssue));
    spot.append(spotHead);
    spot.setAttribute('aria-label', focus ? 'Incident spotlight' : 'Layer health');
    if (focus) {
      const { service, state } = focus,
        lead = leadIncident(service, state);
      const card = node('article', `tv-issue mc-focus tv-${state}`);
      const top = node('header', 'mc-focus-top');
      top.append(node('strong', 'tv-issue-service', service.name), node('span', 'tv-pill', names[state]));
      card.append(top, node('p', 'mc-focus-layer', `${layerOf(service).name} layer`));
      const affectedNames = (service.affected || []).map(c => c.name);
      card.append(
        node(
          'h3',
          'tv-issue-title',
          lead?.title ||
            (affectedNames.length
              ? `${affectedNames.slice(0, 3).join(', ')} ${state === 'maintenance' ? 'in maintenance' : 'affected'}`
              : `${names[state]} reported by the provider`)
        )
      );
      const body =
        lead?.body ||
        (lead
          ? ''
          : affectedNames.length
            ? `The provider marks ${affectedNames.join(', ')} as ${names[state].toLowerCase()} but has not posted an incident.`
            : 'The provider has not posted details yet.');
      const facts = node('dl', 'mc-focus-facts');
      const fact = (label, value) => {
        if (!value) return;
        const item = node('div', '');
        item.append(node('dt', '', label), node('dd', '', value));
        facts.append(item);
      };
      fact(
        lead?.kind === 'maintenance' ? 'Window' : 'Open for',
        lead?.startedAt ? elapsed(lead.startedAt) : null
      );
      fact('Stage', sentence(lead?.status));
      const parts = lead?.components?.length ? lead.components : affectedNames;
      const total = lead?.componentCount || service.affectedCount || parts.length;
      fact(
        'Affects',
        parts.length
          ? `${parts.slice(0, 3).join(', ')}${total > Math.min(3, parts.length) ? ` +${total - Math.min(3, parts.length)}` : ''}`
          : null
      );
      fact(
        'Updated',
        lead?.updatedAt
          ? ago(lead.updatedAt)
          : service.lastSuccessAt
            ? `checked ${ago(service.lastSuccessAt)}`
            : null
      );
      if (service.held) fact('Check', `failed · status from ${ago(service.lastSuccessAt)}`);
      if (body || facts.childElementCount) {
        const compact = innerWidth < 700;
        const detail = node(compact ? 'details' : 'div', 'spot-update');
        if (compact) {
          const summary = node('summary', '', 'Provider update');
          summary.dataset.serviceControl = 'provider-update';
          detail.append(summary);
          detail.open = mobileUpdateOpen;
          detail.ontoggle = () => {
            if (detail.isConnected) mobileUpdateOpen = detail.open;
          };
        }
        if (body) detail.append(node('blockquote', 'tv-issue-body mc-quote', body));
        if (facts.childElementCount) detail.append(facts);
        card.append(detail);
      }
      spot.append(card);
    } else {
      if (list.length) {
        const health = node('ul', 'board-layer-health');
        for (const { layer, services: members } of servicesByLayer(list)) {
          if (!members.length) continue;
          const { tone, label } = layerCondition(members);
          const row = node('li', 'tv-' + tone);
          row.append(node('strong', '', layer.name), node('span', '', label));
          health.append(row);
        }
        spot.append(health);
      } else {
        spot.append(node('p', 'tv-empty', 'Layer health appears after the first service check.'));
      }
    }
    if (view.issues.length > 1) {
      const queue = node('ol', 'mc-queue');
      queue.setAttribute('aria-label', `Issues · ${servicePage + 1} of ${view.issues.length}`);
      view.issues.forEach(({ service, state }, i) => {
        const item = node('li', `tv-${state}${i === servicePage ? ' mc-queue-current' : ''}`);
        const button = node('button', '');
        button.type = 'button';
        button.setAttribute('aria-label', `Show ${service.name}, ${names[state]}`);
        button.append(node('i', 'mc-dot', STATUS_ICON[state]), node('span', '', service.name));
        button.dataset.serviceControl = 'queue-' + service.id;
        button.setAttribute('aria-pressed', String(i === servicePage));
        button.onclick = () => showIssue(i);
        item.append(button);
        queue.append(item);
      });
      spot.append(queue);
    }

    // Bottom: context that explains the picture.
    const notes = node('aside', 'mc-context tv-notes');
    const more = (count, shown) => (count > shown ? `+${count - shown} more` : '');
    if (view.upcoming.length)
      notes.append(
        noteBox(
          'Coming up',
          'maintenance',
          view.upcoming
            .slice(0, 2)
            .map(({ service, item }) => [
              service.name,
              `${item.title} · ${until(item.scheduledFor || item.startedAt, Date.now(), WARREN.timezone) || 'time not given'}`
            ]),
          more(view.upcoming.length, 2)
        )
      );
    if (view.unconfirmed.length)
      notes.append(
        noteBox(
          `Can't confirm · ${view.unconfirmed.length}`,
          'unknown',
          view.unconfirmed
            .slice(0, 2)
            .map(({ service }) => [
              service.name,
              `${service.error || 'Last check is too old to trust.'}${service.lastSuccessAt ? ` Last confirmed ${ago(service.lastSuccessAt)}.` : ''}`
            ]),
          more(view.unconfirmed.length, 2)
        )
      );
    const resolved = resolvedThisWeek(list);
    if (resolved.length)
      notes.append(
        noteBox(
          'Resolved this week',
          'resolved',
          resolved
            .slice(0, 2)
            .map(({ service, state, ms }) => [service.name, `${names[state]} ${duration(ms)}`]),
          more(resolved.length, 2)
        )
      );
    if (view.notices.length)
      notes.append(
        noteBox(
          'Outside the US · not counted',
          'abroad',
          view.notices.slice(0, 2).map(({ service, item }) => [service.name, item.title]),
          more(view.notices.length, 2)
        )
      );
    wall.append(verdict, directory, spot);
    if (notes.childElementCount) wall.append(notes);
    content.replaceChildren(wall);
    if (activeControl)
      content
        .querySelector(`[data-service-control="${CSS.escape(activeControl)}"]`)
        ?.focus({ preventScroll: true });
    // Displays differ in size and scaling: shorten the quoted update until the spotlight fits.
    for (const step of ['tv-tight', 'tv-tighter']) {
      if (!active || spot.scrollHeight <= spot.clientHeight + 1) break;
      spot.classList.add(step);
    }
  }

  // The Signal Desk: tech news from /api/news. Breaking stories come only from official and
  // news sources; service outages are shown on the Services channel and in alerts instead.
  let news = null,
    newsVersion = 0,
    newsRefresh;
  const breakingGate = createBreakingGate(),
    newscastLog = createNewscastLog();
  // While ABC's newscast plays, an on-air panel names it, the story behind it, and offers Stop.
  let newscastPanel = null;
  function showNewscast(cast) {
    newscastPanel?.remove();
    newscastPanel = null;
    if (!cast) return;
    const panel = node('article', 'tv-notice tv-notice-newscast');
    panel.dataset.status = 'newscast';
    const heading = node('div', 'tv-notice-heading'),
      icon = node('span', 'tv-notice-icon', '●');
    icon.setAttribute('aria-hidden', 'true');
    const label = node('div', '');
    label.append(
      node('span', 'tv-notice-kicker', 'ON AIR · RADIO MUTED'),
      node('strong', 'tv-notice-title', cast.source)
    );
    heading.append(icon, label);
    panel.append(heading);
    const row = node('div', 'tv-notice-row');
    row.append(node('strong', '', cast.title), node('span', '', `ABC News is covering: ${cast.story.title}`));
    panel.append(row);
    const stop = node('button', 'outline-button tv-newscast-stop', 'Stop newscast');
    stop.type = 'button';
    stop.onclick = () => sound.stopNewscast();
    panel.append(stop);
    $('tv-notifications').append(panel);
    newscastPanel = panel;
  }
  async function refreshNews() {
    if (!active) return;
    const version = ++newsVersion;
    try {
      const data = await api('/api/news');
      if (!active || version !== newsVersion) return;
      news = data;
      // Only major breaking stories get the sounder, within sound hours and limits.
      const story = breakingGate.pick((news.breaking || []).filter(item => item.major)),
        mode = breakingMode();
      if (story && mode !== 'silent') sound.breaking(story, mode);
      // ABC News on the hour and half hour while ABC covers a major national or tech story.
      const cast = newscastDue(news, { played: newscastLog.played });
      if (cast && mode === 'full' && sound.newscast(cast)) newscastLog.remember(cast.audio);
    } catch {
      if (!active || version !== newsVersion) return;
      news = news && !news.error ? { ...news, refreshFailed: true } : { error: true };
    }
    paintTicker();
    if (sceneId === 'news') newsDesk();
  }
  const relatedServices = item => storyServices(item, snapshot?.services || [], status, names);
  function deskItems() {
    return news && !news.error
      ? [news.lead, ...Object.keys(DESK).flatMap(key => news.sections?.[key] || [])].filter(Boolean)
      : [];
  }
  function paintTicker() {
    // Breaking news comes only from official and news sources, never from service status.
    const ticker = $('tv-ticker');
    ticker.replaceChildren();
    const urgent = news && !news.error ? news.breaking?.[0] : null;
    if (urgent) {
      ticker.append(
        node('b', 'mc-breaking-label', urgent.desk === 'local' ? 'BREAKING · RI' : 'BREAKING'),
        node('span', '', `${urgent.title} · ${urgent.source}`)
      );
      for (const related of relatedServices(urgent))
        ticker.append(node('span', '', `Your status page · ${related.text}`));
    }
    const items = deskItems().filter(item => item.url !== urgent?.url);
    ticker.append(node('b', '', 'TECH NEWS'));
    if (!items.length && !urgent) {
      ticker.append(node('span', '', news?.error ? 'headlines unavailable right now' : 'loading headlines…'));
      return;
    }
    for (const item of items.slice(0, 6))
      ticker.append(node('span', '', `${DESK[item.category]} · ${item.title}`));
    for (const [label, list] of [
      ['NATIONAL', news?.national],
      ['RHODE ISLAND', news?.local]
    ]) {
      const top = (list || []).filter(item => item.url !== urgent?.url).slice(0, 2);
      if (top.length) {
        ticker.append(node('b', '', label));
        for (const item of top) ticker.append(node('span', '', item.title));
      }
    }
  }
  const storyMeta = item =>
    [
      item.source,
      item.publishedAt ? ago(item.publishedAt) : null,
      item.vendors?.length ? `Your vendor: ${item.vendors.join(', ')}` : null
    ]
      .filter(Boolean)
      .join(' · ');
  function newsDesk() {
    delete screen.dataset.conditions;
    screen.dataset.newsPage = String(newsPage);
    if (newsPage === 1) {
      newsWorld();
      return;
    }
    const paper = node('div', 'mc-paper');
    const masthead = node('header', 'tv-heading mc-masthead');
    masthead.append(
      node('h1', 'tv-title', 'The Signal Desk'),
      node(
        'p',
        'tv-subtitle',
        `Tech briefing for IT · ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: WARREN.timezone })}`
      )
    );
    const chips = node('div', 'mc-chips');
    for (const [key, label] of Object.entries(DESK))
      chips.append(node('span', `mc-chip mc-chip-${key}`, label));
    masthead.append(chips);
    paper.append(masthead);
    const breaking = news && !news.error ? news.breaking?.[0] : null;
    if (breaking) {
      const strip = node('div', 'mc-breaking');
      strip.append(
        node('b', '', 'BREAKING'),
        node('span', '', breaking.title),
        node('small', '', storyMeta(breaking))
      );
      paper.append(strip);
      // What the vendor's own status page says, alongside the reporting.
      const related = relatedServices(breaking);
      if (related.length) {
        const context = node('div', 'mc-related');
        context.append(node('b', '', 'Status pages'));
        for (const item of related) context.append(node('span', `mc-related-${item.state}`, item.text));
        paper.append(context);
      }
    }
    deskFront(paper);
    content.replaceChildren(paper);
  }
  // National and Rhode Island top stories, with any non-tech breaking story on top.
  function newsWorld() {
    const paper = node('div', 'mc-paper mc-world');
    const masthead = node('header', 'tv-heading mc-masthead');
    masthead.append(
      node('h1', 'tv-title', 'National & Rhode Island'),
      node('p', 'tv-subtitle', 'NPR · ABC · CBS · NBC · PBS · WPRI 12 · Rhode Island Current')
    );
    paper.append(masthead);
    const urgent = news && !news.error ? (news.breaking || []).find(item => item.desk !== 'tech') : null;
    if (urgent) {
      const strip = node('div', 'mc-breaking');
      strip.append(
        node('b', '', urgent.desk === 'local' ? 'BREAKING · RHODE ISLAND' : 'BREAKING'),
        node('span', '', urgent.title),
        node('small', '', storyMeta(urgent))
      );
      paper.append(strip);
    }
    if (!news || news.error) {
      paper.append(
        node(
          'p',
          'tv-empty mc-paper-empty',
          !news ? 'Loading the news…' : 'News is unavailable right now. Feeds are retried every few minutes.'
        )
      );
      content.replaceChildren(paper);
      return;
    }
    const columns = node('div', 'mc-world-columns');
    for (const [key, label, list] of [
      ['national', 'National', news.national || []],
      ['local', 'Rhode Island', news.local || []]
    ]) {
      const column = node('section', `mc-section mc-world-${key}`);
      column.append(node('h3', '', label));
      if (!list.length) column.append(node('p', 'mc-none', 'No stories right now.'));
      for (const item of list.slice(0, 5)) {
        const story = node('div', `mc-story${item.home ? ' mc-home' : ''}`);
        story.append(
          node('strong', '', item.title),
          node(
            'small',
            '',
            [item.home ? 'East Bay' : null, item.source, item.publishedAt ? ago(item.publishedAt) : null]
              .filter(Boolean)
              .join(' · ')
          )
        );
        column.append(story);
      }
      columns.append(column);
    }
    paper.append(columns);
    content.replaceChildren(paper);
  }
  function deskFront(paper) {
    if (!news || news.error || !news.lead) {
      paper.append(
        node(
          'p',
          'tv-empty mc-paper-empty',
          !news ? 'Loading the news…' : 'News is unavailable right now. Feeds are retried every few minutes.'
        )
      );
      return;
    }
    const top = node('div', 'mc-front');
    const lead = node('article', 'mc-lead');
    lead.append(
      node('span', `mc-kicker mc-kicker-${news.lead.category}`, `${DESK[news.lead.category]} · Lead story`),
      node('h2', '', news.lead.title)
    );
    if (news.lead.summary) lead.append(node('p', '', news.lead.summary));
    lead.append(node('small', '', storyMeta(news.lead)));
    const watch = node('aside', 'mc-watch');
    watch.append(node('h3', '', 'Watch list'));
    const watched = deskItems()
      .filter(item => item !== news.lead && item.vendors?.length)
      .slice(0, 3);
    for (const item of watched) {
      const row = node('div', 'mc-watch-item');
      row.append(node('b', '', item.vendors.join(', ')), node('span', '', item.title));
      watch.append(row);
    }
    if (news.patchTuesday) {
      const day = Date.parse(`${news.patchTuesday}T12:00:00`),
        days = Math.round((day - Date.now()) / 86400000);
      const row = node('div', 'mc-watch-item');
      row.append(
        node('b', '', 'Patch Tuesday'),
        node(
          'span',
          '',
          `${new Date(day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: WARREN.timezone })} · ${days <= 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`
        )
      );
      watch.append(row);
    }
    if (watch.childElementCount === 1)
      watch.append(node('p', '', 'No stories mention your vendors right now.'));
    top.append(lead, watch);
    paper.append(top);
    const sections = node('div', 'mc-sections');
    for (const [key, label] of Object.entries(DESK)) {
      const column = node('section', `mc-section mc-section-${key}`);
      column.append(node('h3', '', label));
      const items = news.sections?.[key] || [];
      if (!items.length) column.append(node('p', 'mc-none', 'No new stories.'));
      for (const item of items.slice(0, 3)) {
        const story = node('div', 'mc-story');
        story.append(node('strong', '', item.title), node('small', '', storyMeta(item)));
        column.append(story);
      }
      sections.append(column);
    }
    paper.append(sections);
    const ok = (news.sources || []).filter(source => source.ok).length,
      failed = (news.sources || []).filter(source => !source.ok).map(source => source.name);
    paper.append(
      node(
        'p',
        'mc-paper-foot',
        `${news.refreshFailed ? 'Refresh failed · showing earlier headlines · ' : ''}${ok} of ${news.sources?.length || 0} sources${failed.length ? ` (unavailable: ${[...new Set(failed)].join(', ')})` : ''} · updated ${news.fetchedAt ? new Date(news.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'recently'} · refreshes every 15 minutes`
      )
    );
  }

  const weatherPages = [
    'Local conditions',
    'Hour by hour',
    'AI temperature outlook',
    'The week ahead',
    'Alerts, coast & sky'
  ];
  const newsPages = ['Tech front page', 'National & Rhode Island'];
  let newsPage = 0,
    newsDeadline = 0;
  let weatherPage = 0,
    weatherDeadline = 0,
    networkResult = null,
    probeVersion = 0,
    networkPage = 0,
    networkDeadline = 0,
    reportDeadline = 0;
  const reportPages = { 2: 0, 3: 0 };
  const reportSize = () =>
    window.innerWidth < 700 || networkPage === 2 ? 2 : window.innerHeight < 850 ? 2 : 4;
  const networkPages = ['Your connection', 'Your ASNs', 'Upstream watch', 'North America'];
  function channelStep(id) {
    const duration = SCENES.find(scene => scene.id === id).ms;
    if (id === 'services') return servicePageDuration(duration, pageCount());
    return duration / channelPages(id).length;
  }
  function channelPages(id) {
    if (id === 'services') {
      const { issues } = summary();
      if (issues.length) return issues.map(({ service }) => service.name);
      return Array.from(
        { length: showLayerMap ? 1 : directoryPages().length },
        (_, i) => `Service page ${i + 1}`
      );
    }
    return { weather: weatherPages, network: networkPages, news: newsPages, power: ['Local outages'] }[id];
  }
  function buildChannelProgress() {
    document.querySelectorAll('[data-tv-channel]').forEach(channel => {
      const id = channel.dataset.tvChannel,
        scene = SCENES.find(s => s.id === id),
        pages = channelPages(id);
      const select = node(
        'button',
        'tv-channel-name',
        { news: 'News' }[id] || id[0].toUpperCase() + id.slice(1)
      );
      select.type = 'button';
      select.setAttribute('aria-label', `Show ${id} channel`);
      select.setAttribute('aria-pressed', String(id === sceneId));
      select.onclick = () => {
        if (!active || id === sceneId) return;
        if (sceneId === 'network') rememberNextReport();
        if (powerTest && id !== 'power') powerTest = false;
        sceneId = id;
        draw();
        channel.querySelector('.tv-channel-name').focus();
        wake();
      };
      channel.replaceChildren(select);
      const track = node('div', 'tv-channel-progress');
      track.setAttribute('aria-label', `${id} channel timeline`);
      track.dataset.duration = String(scene.ms);
      for (
        let i = 0;
        i < (id === 'services' ? pages.length * SERVICE_ROUNDS : Math.ceil(scene.ms / channelStep(id)));
        i++
      ) {
        const segment = node('button', 'tv-channel-segment');
        segment.type = 'button';
        segment.disabled = id !== sceneId;
        segment.setAttribute('aria-label', `${String(i + 1).padStart(2, '0')} ${pages[i % pages.length]}`);
        segment.title = pages[i % pages.length];
        segment.append(node('span', ''));
        segment.onclick = () => {
          const now = Date.now(),
            step = channelStep(id);
          deadline = now + scene.ms - i * step;
          clearTimeout(timer);
          timer = setTimeout(next, deadline - now);
          if (id === 'weather') {
            weatherPage = i % pages.length;
            weatherDeadline = now + step;
            changePage(weather);
          }
          if (id === 'network') {
            rememberNextReport();
            networkPage = i % pages.length;
            networkDeadline = now + step;
            reportDeadline = now + 15000;
            changePage(connection);
          }
          if (id === 'services') {
            servicePage = i % pages.length;
            serviceTimelineSlot = i;
            cardTimelineSlot = airingSlot(directoryPages().length);
            cardPage = cardTimelineSlot;
            changePage(services);
          }
          if (id === 'news') {
            newsPage = i % pages.length;
            newsDeadline = now + step;
            changePage(newsDesk);
          }
          updatePageProgress();
        };
        track.append(segment);
      }
      channel.append(track);
    });
  }
  function updatePageProgress() {
    const now = Date.now();
    document.querySelectorAll('[data-tv-channel]').forEach(channel => {
      const id = channel.dataset.tvChannel,
        scene = SCENES.find(s => s.id === id),
        airingElapsed = id === sceneId ? Math.max(0, scene.ms - (deadline - now)) : 0,
        step = channelStep(id);
      // Manual directory paging and incident selection keep the channel's scheduled end.
      let elapsed = airingElapsed;
      if (id === 'services' && sceneId === id) {
        const selected = summary().issues.length ? servicePage : showLayerMap ? 0 : cardPage;
        elapsed = selected * step + (airingElapsed % step);
      }
      channel.querySelectorAll('.tv-channel-segment').forEach((segment, i) => {
        const fill = Math.max(0, Math.min(1, (elapsed - i * step) / step));
        segment.firstChild.style.transform = `scaleX(${fill})`;
        if (id === sceneId && elapsed >= i * step && elapsed < (i + 1) * step)
          segment.setAttribute('aria-current', 'step');
        else segment.removeAttribute('aria-current');
      });
      channel.title =
        id === sceneId ? `${Math.max(0, Math.ceil((deadline - now) / 1000))} seconds remaining` : id;
    });
  }
  const localTime = stamp =>
    new Date(stamp * 1000).toLocaleTimeString([], { hour: 'numeric', timeZone: WARREN.timezone });
  let outgoing = null,
    sceneAnimations = [];
  function clearTransition() {
    for (const animation of sceneAnimations) animation.cancel();
    sceneAnimations = [];
    outgoing?.remove();
    outgoing = null;
  }
  function changePage(render) {
    clearTransition();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && content.childElementCount) {
      const bounds = content.getBoundingClientRect();
      outgoing = content.cloneNode(true);
      outgoing.removeAttribute('id');
      outgoing.classList.add('tv-outgoing');
      outgoing.setAttribute('aria-hidden', 'true');
      outgoing.inert = true;
      outgoing.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      outgoing.querySelectorAll('iframe').forEach(el => el.remove());
      Object.assign(outgoing.style, {
        position: 'fixed',
        left: `${bounds.left}px`,
        top: `${bounds.top}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        margin: '0'
      });
      screen.append(outgoing);
    }
    render();
    content.scrollTop = 0;
    if (reduced) return;
    if (outgoing) {
      const old = outgoing;
      const exit = old.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-105%)' }], {
        duration: 600,
        easing: 'cubic-bezier(.65,0,.35,1)',
        fill: 'forwards'
      });
      sceneAnimations.push(exit);
      exit.finished.then(() => old.remove()).catch(() => {});
    }
    const heading = content.querySelector('.tv-heading');
    if (heading)
      sceneAnimations.push(
        heading.animate(
          [
            { transform: 'translateX(90px)', opacity: 0 },
            { transform: 'translateX(0)', opacity: 1 }
          ],
          { duration: 650, delay: 130, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }
        )
      );
    const cards = content.querySelectorAll(
      '.tv-hour,.tv-extended-day,.tv-issue,.tv-note,.mc-section,.mc-lead,.tv-current-metrics>.tv-network-card,.tv-watch-event,.tv-asn-card'
    );
    if (cards.length)
      cards.forEach((card, i) =>
        sceneAnimations.push(
          card.animate(
            [
              { transform: 'perspective(1000px) translateX(110px) rotateY(-18deg)', opacity: 0 },
              { transform: 'perspective(1000px) translateX(0) rotateY(0)', opacity: 1 }
            ],
            { duration: 720, delay: 180 + i * 80, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }
          )
        )
      );
    else
      for (const panel of content.querySelectorAll('.tv-model-chart,.tv-route,.tv-network,.tv-probe,.tv-map'))
        sceneAnimations.push(
          panel.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], {
            duration: 750,
            delay: 120,
            easing: 'cubic-bezier(.16,1,.3,1)',
            fill: 'backwards'
          })
        );
  }
  function weatherTurn(direction = 1) {
    weatherPage = Math.max(0, Math.min(weatherPages.length - 1, weatherPage + direction));
    weatherDeadline = Date.now() + channelStep('weather');
    changePage(weather);
  }
  function metric(label, value, className = 'tv-network-card') {
    const card = node('div', className);
    card.append(node('span', '', label), node('strong', '', value));
    return card;
  }
  function weather() {
    renderedWeatherHour = Math.floor(Date.now() / 3600000);
    title(weatherPages[weatherPage], WARREN.label);
    screen.dataset.weatherPage = String(weatherPage);
    [weatherCurrent, weatherHourly, weatherModels, weatherDays, weatherCoast][weatherPage]();
    const alerts = forecast?.alerts?.items || [];
    if (alerts.length && weatherPage !== 4)
      content.append(
        node(
          'p',
          'tv-weather-alert',
          `WEATHER ALERT · ${alerts
            .slice(0, 2)
            .map(a => a.event)
            .join(' · ')}`
        )
      );
    else if (forecast?.alerts?.available === false)
      content.append(node('p', 'tv-muted', 'Weather alerts could not be checked.'));
    const stamp = forecast?.conditions?.fetchedAt;
    content.append(
      node(
        'p',
        'tv-muted',
        `${forecast?.refreshFailed ? 'Refresh unavailable · showing last received report · ' : ''}Forecast estimates · °F / mph · ${stamp ? 'updated ' + new Date(stamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'update time unavailable'} · pages change every ${channelStep('weather') / 1000} seconds`
      )
    );
  }
  const detailedTime = stamp =>
    Number.isFinite(stamp)
      ? new Date(stamp * 1000).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: WARREN.timezone
        })
      : '—';
  function weatherCurrent() {
    const resolved = localConditions(forecast?.conditions),
      data = resolved.current;
    if (!Number.isFinite(data.temperature_2m)) {
      content.append(node('p', 'tv-empty', 'Local conditions are unavailable.'));
      return;
    }
    screen.dataset.conditions = weatherEffect(data.weather_code, data.is_day);
    const effect = node('div', 'tv-weather-effects');
    effect.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 16; i++) {
      const particle = node('i', '');
      particle.style.setProperty('--i', i);
      effect.append(particle);
    }
    content.append(effect);
    if (resolved.fallbackFields.length)
      content.append(
        node('p', 'tv-muted', 'Some details use this hour’s forecast where current readings are unavailable.')
      );
    const daily = forecast.conditions.daily,
      day = localDayIndex(daily?.time, WARREN.timezone);
    const main = node('div', 'tv-current-stage'),
      hero = node('div', 'tv-weather-now');
    hero.append(
      node('span', 'tv-now-kicker', 'RIGHT NOW · WARREN, RI'),
      node('div', 'tv-temperature', number(data.temperature_2m, '°')),
      weatherIcon(data.weather_code, 'tv-weather-symbol'),
      node('h2', '', condition(data.weather_code)),
      node('p', 'tv-feels', `Feels like ${number(data.apparent_temperature, '°F')}`)
    );
    const range = node('div', 'tv-today-range');
    range.append(
      metric('Today’s high', number(daily?.temperature_2m_max?.[day], '°')),
      metric('Today’s low', number(daily?.temperature_2m_min?.[day], '°'))
    );
    hero.append(range);
    const metrics = node('div', 'tv-current-metrics');
    const wind = Number.isFinite(data.wind_direction_10m)
      ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(data.wind_direction_10m / 45) % 8]
      : '';
    const pressure = Number.isFinite(data.pressure_msl)
      ? `${(data.pressure_msl * 0.02953).toFixed(2)} in`
      : '—';
    const visibility = Number.isFinite(data.visibility)
      ? `${Math.min(10, Math.round(data.visibility / 1609.34))} mi`
      : '—';
    const uv = Number.isFinite(data.uv_index)
      ? `${Math.round(data.uv_index)} · ${data.uv_index < 3 ? 'low' : data.uv_index < 6 ? 'moderate' : data.uv_index < 8 ? 'high' : 'very high'}`
      : '—';
    metrics.append(
      metric('Wind', `${wind} ${number(data.wind_speed_10m, ' mph')}`.trim()),
      metric('Wind gusts', number(data.wind_gusts_10m, ' mph')),
      metric('Humidity', number(data.relative_humidity_2m, '%')),
      metric('Dew point', number(data.dew_point_2m, '°F')),
      metric('Pressure', pressure),
      metric('Visibility', visibility),
      metric('UV index', uv),
      metric('Cloud cover', number(data.cloud_cover, '%')),
      metric('Today’s rain chance', number(daily?.precipitation_probability_max?.[day], '%'))
    );
    const side = node('aside', 'mc-weather-side');
    const parts = restOfDay(forecast.conditions.hourly);
    if (parts.length) {
      const box = node('section', 'mc-weather-box');
      box.append(node('h3', '', 'Rest of today & tomorrow'));
      for (const part of parts) {
        const row = node('div', 'mc-part');
        row.append(
          node('span', '', part.tomorrow ? `Tomorrow ${part.name.toLowerCase()}` : part.name),
          node('b', '', condition(part.code)),
          node('strong', '', number(part.temperature, '°')),
          node('small', '', `${number(part.rain, '%')} rain`)
        );
        box.append(row);
      }
      side.append(box);
    }
    main.append(hero, metrics);
    if (side.childElementCount) main.append(side);
    content.append(main);
    const length = Number.isFinite(daily?.daylight_duration?.[day])
      ? `${Math.floor(daily.daylight_duration[day] / 3600)} h ${Math.round((daily.daylight_duration[day] % 3600) / 60)} m`
      : '—';
    const air = forecast.air?.available
      ? `${Math.round(forecast.air.aqi)} · ${forecast.air.aqi <= 50 ? 'good' : forecast.air.aqi <= 100 ? 'moderate' : forecast.air.aqi <= 150 ? 'unhealthy for sensitive groups' : 'unhealthy'}`
      : 'Unavailable';
    const daylight = node('div', 'tv-daylight');
    daylight.append(
      metric('Sunrise', detailedTime(daily?.sunrise?.[day])),
      metric('Sunset', detailedTime(daily?.sunset?.[day])),
      metric('Daylight', length),
      metric('Air quality (US AQI)', air)
    );
    content.append(daylight);
  }
  function weatherHourly() {
    const hourly = forecast?.conditions?.hourly;
    const indices = (hourly?.time || [])
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t >= Math.floor(Date.now() / 3600000) * 3600)
      .slice(0, 6);
    if (!indices.length) {
      content.append(node('p', 'tv-empty', 'Hourly forecast is unavailable.'));
      return;
    }
    const grid = node('div', 'tv-hourly');
    for (const { t, i } of indices) {
      const isNow = currentHour(t);
      const card = node('article', isNow ? 'tv-hour tv-hour-now' : 'tv-hour');
      card.dataset.hour = String(t);
      if (isNow) card.setAttribute('aria-current', 'time');
      card.append(node('span', 'tv-hour-label', isNow ? 'NOW' : 'FORECAST'));
      card.append(
        node('h2', '', localTime(t)),
        weatherIcon(hourly.weather_code?.[i] ?? hourly.weathercode?.[i]),
        node('strong', 'tv-hour-temp', number(hourly.temperature_2m?.[i], '°')),
        node('p', '', condition(hourly.weather_code?.[i] ?? hourly.weathercode?.[i])),
        node('span', '', `${number(hourly.precipitation_probability?.[i], '%')} precip.`),
        node('small', '', `Wind ${number(hourly.wind_speed_10m?.[i], ' mph')}`)
      );
      grid.append(card);
    }
    content.append(grid);
  }
  function weatherDays() {
    const daily = forecast?.conditions?.daily;
    if (!daily?.time?.length) {
      content.append(node('p', 'tv-empty', 'Daily forecast is unavailable.'));
      return;
    }
    const first = Math.max(0, localDayIndex(daily.time, WARREN.timezone)),
      days = daily.time
        .slice(first, first + 7)
        .map((stamp, offset) => ({ stamp, i: first + offset, offset }));
    const lows = days.map(d => daily.temperature_2m_min?.[d.i]).filter(Number.isFinite),
      highs = days.map(d => daily.temperature_2m_max?.[d.i]).filter(Number.isFinite);
    const floor = Math.floor((Math.min(...lows, 50) - 3) / 5) * 5,
      ceiling = Math.ceil((Math.max(...highs, 50) + 3) / 5) * 5,
      scale = v => ((v - floor) / (ceiling - floor)) * 100;
    const layout = node('div', 'mc-week-layout'),
      list = node('div', 'mc-days');
    for (const { stamp, i, offset } of days) {
      const row = node('article', offset ? 'tv-extended-day mc-day' : 'tv-extended-day mc-day mc-today');
      const lo = daily.temperature_2m_min?.[i],
        hi = daily.temperature_2m_max?.[i];
      const range = node('span', 'mc-range');
      const fill = node('i', '');
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        fill.style.left = `${scale(lo)}%`;
        fill.style.width = `${Math.max(2, scale(hi) - scale(lo))}%`;
      }
      range.append(fill);
      row.append(
        node(
          'h2',
          '',
          offset
            ? new Date(stamp * 1000).toLocaleDateString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                timeZone: WARREN.timezone
              })
            : 'Today'
        ),
        weatherIcon(daily.weather_code?.[i]),
        node('p', '', condition(daily.weather_code?.[i])),
        node('span', 'tv-day-low', number(lo, '°')),
        range,
        node('strong', 'tv-day-high', number(hi, '°')),
        node(
          'small',
          '',
          `${number(daily.precipitation_probability_max?.[i], '%')} rain${daily.precipitation_sum?.[i] >= 0.05 ? ` · ${daily.precipitation_sum[i].toFixed(2)} in` : ''}`
        ),
        node('small', 'mc-gust', `gusts ${number(daily.wind_gusts_10m_max?.[i], ' mph')}`)
      );
      list.append(row);
    }
    const side = node('aside', 'mc-weather-side'),
      box = node('section', 'mc-weather-box');
    box.append(node('h3', '', 'Watch for'));
    const notes = weekWatch({
      ...daily,
      time: days.map(d => d.stamp),
      wind_gusts_10m_max: days.map(d => daily.wind_gusts_10m_max?.[d.i]),
      temperature_2m_min: days.map(d => daily.temperature_2m_min?.[d.i]),
      precipitation_probability_max: days.map(d => daily.precipitation_probability_max?.[d.i]),
      precipitation_sum: days.map(d => daily.precipitation_sum?.[d.i]),
      uv_index_max: days.map(d => daily.uv_index_max?.[d.i])
    });
    if (notes.length)
      for (const note of notes) {
        const row = node('div', 'mc-note');
        row.append(node('b', '', note.title), node('span', '', note.detail));
        box.append(row);
      }
    else box.append(node('p', 'mc-quiet', 'Nothing unusual in the week ahead.'));
    side.append(box);
    layout.append(list, side);
    content.append(layout);
  }
  function weatherModels() {
    const start = Math.floor(Date.now() / 3600000) * 3600,
      end = start + 48 * 3600;
    const models = (forecast?.models || []).map(m => ({
      ...m,
      points: m.available
        ? (m.hourly?.time || [])
            .map((t, i) => [t, m.hourly.temperature_2m?.[i]])
            .filter(([t]) => t >= start && t <= end)
        : []
    }));
    const values = models.flatMap(m => m.points.map(p => p[1])).filter(Number.isFinite);
    const legend = node('div', 'tv-model-legend');
    models.forEach((m, i) =>
      legend.append(
        node(
          'span',
          `tv-model-${i}`,
          `${m.name} · ${m.available && m.points.some(p => Number.isFinite(p[1])) ? '48-hour forecast' : 'unavailable'}`
        )
      )
    );
    content.append(legend);
    if (!values.length) {
      content.append(node('p', 'tv-empty', 'AI forecasts are unavailable. No substitute model is shown.'));
      return;
    }
    const svg = (tag, attrs = {}, text) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const chart = svg('svg', {
      viewBox: '0 0 1100 390',
      role: 'img',
      'aria-label': 'Temperature forecast over the next 48 hours from ECMWF AIFS and NOAA AIGFS',
      class: 'tv-model-chart'
    });
    const low = Math.floor((Math.min(...values) - 4) / 5) * 5,
      high = Math.ceil((Math.max(...values) + 4) / 5) * 5;
    const x = t => 75 + ((t - start) / (end - start)) * 980,
      y = v => 325 - ((v - low) / (high - low)) * 290;
    for (let i = 0; i <= 4; i++) {
      const v = low + ((high - low) * i) / 4;
      chart.append(
        svg('line', { x1: 75, x2: 1055, y1: y(v), y2: y(v), class: 'tv-chart-grid' }),
        svg('text', { x: 60, y: y(v) + 6, 'text-anchor': 'end' }, `${Math.round(v)}°`)
      );
    }
    for (let h = 0; h <= 48; h += 12) {
      const t = start + h * 3600;
      chart.append(
        svg(
          'text',
          { x: x(t), y: 365, 'text-anchor': 'middle' },
          `${new Date(t * 1000).toLocaleDateString([], { weekday: 'short', timeZone: forecast?.conditions?.timezone })} ${localTime(t)}`
        )
      );
    }
    models.forEach((m, i) => {
      let path = '',
        pen = false,
        last = 0;
      for (const [t, v] of m.points) {
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        path += `${pen && t - last <= 3600 ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)} `;
        pen = true;
        last = t;
      }
      chart.append(svg('path', { d: path, class: `tv-model-line tv-model-${i}`, pathLength: 1 }));
    });
    chart.dataset.start = String(start);
    chart.dataset.end = String(end);
    const marker = svg('g', { class: 'tv-now-marker' });
    marker.append(
      svg('line', { x1: 0, x2: 0, y1: 35, y2: 325 }),
      svg('circle', { cx: 0, cy: 325, r: 6 }),
      svg('rect', { x: 0, y: 7, width: 170, height: 26, rx: 5 }),
      svg('text', { x: 10, y: 27 })
    );
    chart.append(marker);
    content.append(chart);
    const rows = modelDailyHighs(forecast?.models || []);
    if (rows.length) {
      const table = node('div', 'mc-model-table');
      const head = node('div', 'mc-model-row mc-model-head');
      head.append(
        node('span', '', 'Daily high'),
        ...models.map((m, i) => node('span', `tv-model-${i}`, m.name)),
        node('span', '', 'Agreement')
      );
      table.append(head);
      for (const row of rows) {
        const line = node('div', 'mc-model-row');
        line.append(
          node('b', '', row.weekday),
          ...row.highs.map(v => node('span', '', number(v, '°'))),
          node(
            'span',
            `mc-agree mc-agree-${row.agreement.toLowerCase().replace(/\s+/g, '-')}`,
            row.gap === null ? row.agreement : `${row.agreement} · ${Math.round(row.gap)}°`
          )
        );
        table.append(line);
      }
      content.append(table);
    }
    content.append(
      node(
        'p',
        'tv-muted',
        'Independent AI models · lines show predicted temperatures, not a confidence range. Gaps mean missing data. Hourly values may be interpolated.'
      )
    );
    updateWeatherTime();
  }
  function weatherCoast() {
    const layout = node('div', 'mc-coast');
    const alertsBox = node('section', 'mc-weather-box mc-alerts');
    alertsBox.append(node('h3', '', 'National Weather Service'));
    const alerts = forecast?.alerts?.items || [];
    if (alerts.length)
      for (const alert of alerts.slice(0, 3)) {
        const item = node('article', 'mc-alert');
        item.append(
          node('b', '', alert.event),
          node('span', '', alert.headline || ''),
          node(
            'small',
            '',
            [
              alert.severity,
              alert.expires
                ? `until ${new Date(alert.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone })}`
                : null
            ]
              .filter(Boolean)
              .join(' · ')
          )
        );
        alertsBox.append(item);
      }
    else
      alertsBox.append(
        node(
          'p',
          'mc-quiet',
          forecast?.alerts?.available === false
            ? 'Weather alerts could not be checked.'
            : 'No active alerts for Warren, RI.'
        )
      );
    const tideBox = node('section', 'mc-weather-box');
    tideBox.append(node('h3', '', `Tides · ${coast?.tides?.station?.name || 'Providence'} station`));
    const upcoming = (coast?.tides?.predictions || []).filter(p => Date.parse(p.at) > Date.now()).slice(0, 4);
    if (upcoming.length) {
      const grid = node('div', 'mc-tides');
      for (const p of upcoming) {
        const cell = node('div', `mc-tide mc-tide-${p.type}`);
        cell.append(
          node('small', '', p.type === 'high' ? 'High tide' : 'Low tide'),
          node(
            'b',
            '',
            new Date(p.at).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
              timeZone: WARREN.timezone
            })
          ),
          node(
            'span',
            '',
            `${p.height.toFixed(1)} ft · ${new Date(p.at).toLocaleDateString([], { weekday: 'short', timeZone: WARREN.timezone })}`
          )
        );
        grid.append(cell);
      }
      tideBox.append(grid);
    } else tideBox.append(node('p', 'mc-quiet', 'Tide predictions are unavailable right now.'));
    const waveBox = node('section', 'mc-weather-box');
    waveBox.append(node('h3', '', 'Narragansett Bay · waves'));
    const marine = coast?.marine?.hourly,
      now = Math.floor(Date.now() / 1000);
    const waveIndex = (marine?.time || []).findIndex(t => t + 3600 > now),
      next24 = (marine?.time || []).map((t, i) => ({ t, i })).filter(({ t }) => t >= now && t < now + 86400);
    if (waveIndex >= 0) {
      const max = Math.max(...next24.map(({ i }) => marine.wave_height?.[i]).filter(Number.isFinite));
      const grid = node('div', 'mc-tides');
      for (const [label, value] of [
        ['Now', `${number(marine.wave_height?.[waveIndex], ' ft')}`],
        ['Period', number(marine.wave_period?.[waveIndex], ' s')],
        ['Next 24 h max', Number.isFinite(max) ? `${max.toFixed(1)} ft` : '—']
      ]) {
        const cell = node('div', 'mc-tide');
        cell.append(node('small', '', label), node('b', '', value));
        grid.append(cell);
      }
      waveBox.append(grid);
    } else waveBox.append(node('p', 'mc-quiet', 'Coastal forecast is unavailable right now.'));
    const daily = forecast?.conditions?.daily,
      day = localDayIndex(daily?.time, WARREN.timezone);
    const skyBox = node('section', 'mc-weather-box');
    skyBox.append(node('h3', '', 'Sky & air'));
    const sky = node('div', 'mc-tides');
    for (const [label, value] of [
      ['Air quality', forecast?.air?.available ? `${Math.round(forecast.air.aqi)} AQI` : '—'],
      ['UV max today', number(daily?.uv_index_max?.[day])],
      ['Sunrise', detailedTime(daily?.sunrise?.[day])],
      ['Sunset', detailedTime(daily?.sunset?.[day])]
    ]) {
      const cell = node('div', 'mc-tide');
      cell.append(node('small', '', label), node('b', '', value));
      sky.append(cell);
    }
    skyBox.append(sky);
    layout.append(alertsBox, tideBox, waveBox, skyBox);
    content.append(layout);
  }
  function updateWeatherTime() {
    const chart = content.querySelector('.tv-model-chart'),
      marker = chart?.querySelector('.tv-now-marker');
    if (!marker) return;
    const now = Date.now() / 1000,
      start = Number(chart.dataset.start),
      end = Number(chart.dataset.end);
    marker.setAttribute('visibility', now < start || now > end ? 'hidden' : 'visible');
    marker.setAttribute('transform', `translate(${75 + ((now - start) / (end - start)) * 980},0)`);
    marker.querySelector('text').textContent = `NOW · ${detailedTime(now)}`;
  }
  function outage() {
    const report = power || {};
    title(
      'Warren & Bristol power',
      powerTest
        ? 'TEST VIEW · live data when available · no simulated outages'
        : 'Rhode Island Energy · local outage report'
    );
    const layout = node('div', 'tv-power-layout'),
      details = node('aside', 'tv-power-details');
    details.append(
      node('span', 'tv-power-label', powerTest ? 'POWER CHANNEL PREVIEW' : 'LOCAL OUTAGE REPORT'),
      node(
        'p',
        'tv-power-count',
        report.available ? `${number(report.count)} customers affected` : 'Status unavailable'
      ),
      node('p', 'tv-power-region', 'Warren & Bristol, RI')
    );
    for (const town of report.towns || [])
      details.append(node('p', 'tv-power-town', `${town.name} · ${number(town.count)} affected`));
    details.append(
      node(
        'p',
        'tv-muted',
        `Last checked ${report.checkedAt ? new Date(report.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone }) : 'unavailable'}`
      )
    );
    details.append(
      node(
        'p',
        'tv-muted',
        report.available && report.count === 0
          ? 'No outages reported in these two towns.'
          : 'Utility reports may be delayed. Markers show approximate outage locations, not individual homes.'
      )
    );
    const link = node('a', 'tv-map-link', 'Open Rhode Island Energy map ↗');
    link.href = 'https://outagemap.rienergy.com/OMAP';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(link);
    layout.append(details, renderPowerMap(report));
    content.append(layout);
  }
  async function connectionCheck() {
    const version = ++probeVersion,
      samples = [];
    let failures = 0;
    networkResult = { pending: true };
    connection();
    for (let i = 0; i < 5; i++) {
      if (!active || sceneId !== 'network' || version !== probeVersion) return;
      const start = performance.now();
      try {
        await api(`/api/ping?tv=${Date.now()}-${i}`, { signal: AbortSignal.timeout(5000) });
        samples.push(performance.now() - start);
      } catch {
        failures++;
      }
    }
    if (!active || sceneId !== 'network' || version !== probeVersion) return;
    const sorted = [...samples].sort((a, b) => a - b);
    networkResult = {
      pending: false,
      samples,
      failures,
      median: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
      min: sorted[0],
      max: sorted.at(-1),
      at: Date.now()
    };
    connection();
  }
  // Continuous diagnostics from this display; the Network channel's first page shows them.
  const diag = createDiagnostics({
    onChange: () => {
      const target = content.querySelector('.mc-diag');
      if (active && sceneId === 'network' && target) paintDiagnostics(target);
    }
  });
  function paintDiagnostics(target) {
    const state = diag.state,
      stats = state.stats;
    const facts = node('section', 'mc-weather-box mc-facts-box');
    facts.append(node('h3', '', 'This display'));
    const drift = Number.isFinite(state.drift)
      ? `${state.drift >= 0 ? '+' : '−'}${(Math.abs(state.drift) / 1000).toFixed(1)} s vs server`
      : 'Measuring…';
    for (const [label, value] of [
      ['Edge location', network?.colo ? `Cloudflare ${network.colo}` : null],
      ['Network', network?.asn ? `AS${network.asn} · ${network.asOrganization || 'name unavailable'}` : null],
      ['Approx. region', [network?.region, network?.country].filter(Boolean).join(', ')],
      ['IP version', network?.ipVersion],
      ['Protocol', [network?.protocol, network?.tls].filter(Boolean).join(' · ')],
      ['Clock drift', drift],
      ['Browser network', navigator.onLine ? 'Connected' : 'Disconnected']
    ]) {
      const row = node('div', 'mc-fact');
      row.append(node('span', '', label), node('b', '', value || 'Unavailable'));
      facts.append(row);
    }
    const latency = node('section', 'mc-weather-box mc-latency');
    latency.append(
      node(
        'h3',
        '',
        `Latency to this dashboard · last ${Math.max(1, Math.round((state.samples.length * 5) / 60))} min`
      )
    );
    const values = state.samples.map(s => s.ms),
      max = Math.max(50, ...values.filter(Number.isFinite));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 600 140');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      `Latency samples, median ${stats.median === null ? 'unknown' : Math.round(stats.median) + ' milliseconds'}`
    );
    svg.classList.add('mc-spark');
    const points = values.map((v, i) =>
      Number.isFinite(v)
        ? `${((i / Math.max(1, values.length - 1)) * 600).toFixed(1)},${(135 - (v / max) * 125).toFixed(1)}`
        : null
    );
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('points', run.join(' '));
        svg.append(line);
      }
      run = [];
    };
    points.forEach((p, i) => {
      if (p) run.push(p);
      else {
        flush();
        const mark = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        mark.setAttribute('cx', String((i / Math.max(1, values.length - 1)) * 600));
        mark.setAttribute('cy', '130');
        mark.setAttribute('r', '5');
        svg.append(mark);
      }
    });
    flush();
    latency.append(svg);
    const row = node('div', 'mc-stats');
    for (const [label, value] of [
      ['Median', stats.median === null ? '—' : `${Math.round(stats.median)} ms`],
      ['95th pct', stats.p95 === null ? '—' : `${Math.round(stats.p95)} ms`],
      ['Jitter', stats.jitter === null ? '—' : `${stats.jitter.toFixed(1)} ms`],
      ['Loss', stats.loss === null ? '—' : `${Math.round(stats.loss)}%`]
    ]) {
      const cell = node('div', '');
      cell.append(node('small', '', label), node('b', '', value));
      row.append(cell);
    }
    latency.append(row);
    const side = node('div', 'mc-diag-side');
    for (const [heading, items, note] of [
      ['DNS answer time (over HTTPS)', state.resolvers, 'Checking resolvers…'],
      ['Internet reachability', state.endpoints, 'Checking…']
    ]) {
      const box = node('section', 'mc-weather-box');
      box.append(node('h3', '', heading));
      if (!items.length) box.append(node('p', 'mc-quiet', note));
      for (const item of items) {
        const line = node('div', `mc-check ${item.ok ? 'mc-check-ok' : 'mc-check-bad'}`);
        line.append(
          node('span', '', item.name),
          node('b', '', item.ok ? `${Math.round(item.ms)} ms` : 'No answer')
        );
        box.append(line);
      }
      side.append(box);
    }
    const log = node('section', 'mc-weather-box');
    log.append(node('h3', '', 'Since this Board started'));
    if (!state.events.length) log.append(node('p', 'mc-quiet', 'No problems seen.'));
    for (const item of state.events) {
      const line = node('div', 'mc-check');
      line.append(
        node(
          'span',
          '',
          new Date(item.at).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit',
            timeZone: WARREN.timezone
          })
        ),
        node('b', '', item.text)
      );
      log.append(line);
    }
    const left = node('div', 'mc-diag-side');
    left.append(facts, log);
    target.replaceChildren(left, latency, side);
  }
  function connectionDetails() {
    title('Your connection', 'NETWORK REPORT · This display to the dashboard');
    const route = node('div', 'tv-route');
    route.append(
      node('span', '', navigator.onLine ? 'Browser network · connected' : 'Browser network · disconnected'),
      node('span', 'tv-route-line', '→'),
      node('span', '', network?.asOrganization || 'Network unavailable'),
      node('span', 'tv-route-line', '→'),
      node('span', '', `Cloudflare · ${network?.colo || 'unknown edge'}`)
    );
    content.append(route);
    const diagnostics = node('div', 'mc-diag');
    content.append(diagnostics);
    paintDiagnostics(diagnostics);
    const panel = node('div', 'tv-probe');
    const result = networkResult;
    const headline = node('div', 'tv-probe-heading');
    headline.append(
      node('h2', '', result?.pending ? 'Checking dashboard response…' : 'Dashboard response check')
    );
    const retry = node('button', '', result?.pending ? 'Checking…' : 'Run again');
    retry.type = 'button';
    retry.disabled = !!result?.pending;
    retry.onclick = () => void connectionCheck();
    headline.append(retry);
    panel.append(headline);
    const metrics = node('div', 'tv-probe-metrics');
    metrics.append(
      metric('Median round trip', number(result?.median, ' ms')),
      metric(
        'Fastest / slowest',
        result?.samples?.length ? `${number(result.min)} / ${number(result.max)} ms` : '—'
      ),
      metric(
        'Response variation',
        result?.samples?.length > 1 ? number(result.max - result.min, ' ms') : '—'
      ),
      metric('Requests completed', result && !result.pending ? `${result.samples.length} / 5` : '—')
    );
    panel.append(metrics);
    const bars = node('div', 'tv-probe-bars');
    bars.setAttribute('aria-label', 'Individual response times');
    (result?.samples || []).forEach((ms, i) => {
      const bar = node('div', 'tv-probe-sample', `${i + 1} · ${number(ms, ' ms')}`);
      bar.style.setProperty('--sample-width', `${Math.max(8, (ms / Math.max(result.max, 1)) * 100)}%`);
      bars.append(bar);
    });
    panel.append(bars);
    panel.append(
      node(
        'p',
        'tv-muted',
        result?.pending
          ? 'Sending 5 small requests…'
          : result
            ? `${result.failures} failed requests · checked ${new Date(result.at).toLocaleTimeString([], { timeZone: WARREN.timezone })} · each request times out after 5 seconds`
            : 'No check yet.'
      )
    );
    content.append(
      panel,
      node(
        'p',
        'tv-muted',
        'Latency is sampled every 5 seconds to this dashboard (includes server time). DNS and reachability are checked every 5 minutes over HTTPS; only total time is visible for other sites. No download speed test is run.'
      )
    );
  }
  function connection() {
    screen.dataset.networkPage = String(networkPage);
    if (networkPage === 0) connectionDetails();
    else {
      title(
        networkPages[networkPage],
        networkPage === 3
          ? 'RADAR · Networks involved in the last 7 days'
          : `RIPE + RADAR · ${watchReport?.networks?.length || 3} monitored network${watchReport?.networks?.length === 1 ? '' : 's'}`
      );
      renderNetworkWatch(content, watchReport, networkPage, {
        index: reportPages[networkPage] || 0,
        size: reportSize(),
        onTurn: turnReport
      });
    }
    void loadVisibleNames();
  }
  async function loadVisibleNames() {
    if (namesBusy || !active || sceneId !== 'network' || !watchReport || watchReport.error) return;
    const ids = visibleNetworkASNs(watchReport, networkPage, reportPages[networkPage] || 0, reportSize())
      .filter(asn => !watchReport.names?.[asn] && !attemptedNames.has(asn))
      .slice(0, 20);
    if (!ids.length) return;
    namesBusy = true;
    ids.forEach(asn => attemptedNames.add(asn));
    const version = watchVersion;
    try {
      const data = await api(`/api/asn-names?asns=${ids.join(',')}`);
      if (active && version === watchVersion) {
        watchReport.names = { ...watchReport.names, ...data.names };
        if (sceneId === 'network' && networkPage !== 0) connection();
      }
    } catch {
    } finally {
      namesBusy = false;
    }
    clearTimeout(nameTimer);
    if (active) nameTimer = setTimeout(() => void loadVisibleNames(), 1800);
  }
  function turnReport(direction = 1) {
    const section = networkPage === 2 ? watchReport?.upstream : watchReport?.northAmerica;
    const count = Math.max(1, Math.ceil((section?.events?.length || 0) / reportSize()));
    reportDeadline = Date.now() + 15000;
    if (count === 1) return;
    reportPages[networkPage] = ((reportPages[networkPage] || 0) + direction + count) % count;
    changePage(connection);
  }
  function rememberNextReport() {
    if (networkPage >= 2) reportPages[networkPage] = (reportPages[networkPage] || 0) + 1;
  }
  async function loadMoreWatch(version) {
    if (!active || version !== watchVersion) return;
    const feed = watchReport?.feeds?.find(f => f.nextPage && !f.loadFailed);
    if (!feed) return;
    let patch;
    try {
      patch = await api(
        `/api/network-watch-page?${new URLSearchParams({ kind: feed.kind, asn: feed.asn, page: feed.nextPage, at: watchReport.at })}`
      );
    } catch {
      patch = { kind: feed.kind, asn: feed.asn, available: false, events: [], nextPage: feed.nextPage };
    }
    if (!active || version !== watchVersion) return;
    watchReport = appendNetworkFeed(watchReport, patch);
    if (sceneId === 'network' && networkPage !== 0) connection();
    if (watchReport.loadingMore) watchMoreTimer = setTimeout(() => void loadMoreWatch(version), 1800);
  }
  async function refreshWatch() {
    if (!active) return;
    clearTimeout(watchMoreTimer);
    const version = ++watchVersion;
    try {
      const [data, route] = await Promise.all([
        api('/api/network-watch'),
        api('/api/network-route').catch(() => null)
      ]);
      if (!active || version !== watchVersion) return;
      const routeNames = route?.asn && route.organization ? { [route.asn]: route.organization } : {};
      watchReport = {
        ...data,
        route: route || watchReport?.route || null,
        names: { ...watchReport?.names, ...routeNames, ...data.names }
      };
      attemptedNames.clear();
      for (const network of launchTransitions(data.networks)) launchNotice(network);
    } catch {
      if (!active || version !== watchVersion) return;
      watchReport =
        watchReport && !watchReport.error ? { ...watchReport, refreshFailed: true } : { error: true };
    }
    if (sceneId === 'network' && networkPage !== 0) connection();
    if (watchReport.loadingMore) watchMoreTimer = setTimeout(() => void loadMoreWatch(version), 1800);
  }
  function draw() {
    if (!active) return;
    const scene = current();
    ++probeVersion;
    networkPage = 0;
    networkDeadline = Date.now() + 45000;
    reportDeadline = Date.now() + 15000;
    weatherPage = 0;
    weatherDeadline = Date.now() + channelStep('weather');
    newsPage = 0;
    newsDeadline = Date.now() + channelStep('news');
    screen.dataset.scene = scene.id;
    document.querySelectorAll('[data-tv-channel]').forEach(el => {
      el.classList.toggle('selected', el.dataset.tvChannel === scene.id);
      el.hidden = el.dataset.tvChannel === 'power' && !powerTest && !power?.active;
    });
    servicePage = serviceTimelineSlot = cardPage = cardTimelineSlot = 0;
    ribbon();
    deadline = Date.now() + scene.ms;
    buildChannelProgress();
    changePage({ services, weather, power: outage, network: connection, news: newsDesk }[scene.id]);
    if (scene.id === 'network') void connectionCheck();
    deadline = Date.now() + scene.ms;
    clearTimeout(timer);
    timer = setTimeout(next, scene.ms);
    tick();
  }
  function tick() {
    if (!active) return;
    ribbon();
    if (sceneId === 'weather') {
      if (renderedWeatherHour !== Math.floor(Date.now() / 3600000)) weather();
      else updateWeatherTime();
    }
    if (sceneId === 'network' && Date.now() >= networkDeadline) {
      rememberNextReport();
      networkPage = (networkPage + 1) % networkPages.length;
      networkDeadline = Date.now() + 45000;
      reportDeadline = Date.now() + 15000;
      changePage(connection);
    }
    if (sceneId === 'network' && networkPage >= 2 && Date.now() >= reportDeadline) turnReport();
    if (sceneId === 'services') {
      const turns = pageCount(),
        cards = directoryPages().length;
      const slot = airingSlot(turns),
        directorySlot = airingSlot(cards);
      if (cards !== lastCardCount) {
        // Video can open or close without resizing the window.
        cardTimelineSlot = directorySlot;
        services();
      }
      if (slot !== serviceTimelineSlot || directorySlot !== cardTimelineSlot) {
        servicePage = (servicePage + slot - serviceTimelineSlot + turns) % turns;
        cardPage = (cardPage + directorySlot - cardTimelineSlot + cards) % cards;
        serviceTimelineSlot = slot;
        cardTimelineSlot = directorySlot;
        services();
      }
    }
    if (sceneId === 'weather' && Date.now() >= weatherDeadline) weatherTurn();
    if (sceneId === 'news' && Date.now() >= newsDeadline) {
      newsPage = (newsPage + 1) % newsPages.length;
      newsDeadline = Date.now() + channelStep('news');
      changePage(newsDesk);
    }
    updatePageProgress();
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    $('tv-next').textContent = $('tv-countdown').textContent =
      `Next channel in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    $('tv-date').textContent = new Date().toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: WARREN.timezone
    });
    $('tv-clock').textContent = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: WARREN.timezone
    });
  }
  function next() {
    const wasTest = powerTest;
    if (sceneId === 'network') rememberNextReport();
    const scenes = available(),
      at = scenes.findIndex(s => s.id === sceneId);
    sceneId = scenes[(at + 1) % scenes.length].id;
    if (wasTest) powerTest = false;
    draw();
  }
  async function refreshPower() {
    if (!active) return;
    const version = ++powerVersion;
    try {
      const data = await api(`/api/power?lat=${WARREN.latitude}&lon=${WARREN.longitude}&region=RI`);
      if (!active || version !== powerVersion) return;
      power = data;
      if (sceneId === 'power' && !powerTest && !data.active) {
        sceneId = 'network';
        draw();
      } else if (sceneId === 'power') outage();
    } catch {
      if (version === powerVersion) {
        power = null;
        if (active && sceneId === 'power') {
          if (powerTest) outage();
          else {
            sceneId = 'network';
            draw();
          }
        }
      }
    }
  }
  async function refreshWeather() {
    if (!active) return;
    const version = ++weatherVersion;
    try {
      const data = await api(`/api/weather?lat=${WARREN.latitude}&lon=${WARREN.longitude}`);
      if (!active || version !== weatherVersion) return;
      if (!Number.isFinite(localConditions(data.conditions).current.temperature_2m))
        throw Error('Missing weather');
      forecast = data;
      forecast.refreshFailed = false;
    } catch {
      if (!active || version !== weatherVersion) return;
      if (forecast) forecast.refreshFailed = true;
    }
    // Coastal data is optional context for the last weather page.
    const [marineResult, tideResult] = await Promise.allSettled([
      api(`/api/marine?lat=${WARREN.latitude}&lon=${WARREN.longitude}`),
      api('/api/tides')
    ]);
    if (!active || version !== weatherVersion) return;
    coast = {
      marine: marineResult.status === 'fulfilled' ? marineResult.value : coast?.marine || null,
      tides: tideResult.status === 'fulfilled' ? tideResult.value : coast?.tides || null
    };
    ribbon();
    if (sceneId === 'weather') weather();
  }
  // The board is designed at 1920×1080. Larger TVs and projectors scale the whole
  // layout up uniformly instead of showing 1080p-sized text in a narrow column.
  function fitDisplay() {
    const scale = Math.min(innerWidth / 1920, innerHeight / 1080);
    screen.style.zoom = scale > 1.05 ? String(Math.round(scale * 100) / 100) : '';
  }
  addEventListener(
    'resize',
    () => {
      fitDisplay();
      if (active && sceneId === 'services') services();
    },
    { passive: true }
  );
  function start() {
    if (active) return;
    fitDisplay();
    active = true;
    diag.start();
    sound.start();
    sceneId = 'services';
    screen.hidden = false;
    $('tv-radio-dock').append(radio);
    radioState();
    wake();
    draw();
    ticker = setInterval(tick, 1000);
    void refreshPower();
    void refreshWeather();
    void refreshWatch();
    void refreshNews();
    void refreshWeek();
    newsRefresh = setInterval(refreshNews, 2 * 60_000);
    weekRefresh = setInterval(refreshWeek, 30 * 60_000);
    watchRefresh = setInterval(refreshWatch, 5 * 60_000);
    weatherRefresh = setInterval(refreshWeather, 15 * 60_000);
    powerRefresh = setInterval(refreshPower, 5 * 60_000);
  }
  function stop() {
    diag.stop();
    powerTest = false;
    ++newsVersion;
    ++weekVersion;
    clearInterval(newsRefresh);
    clearInterval(weekRefresh);
    sound.stop();
    clearTimeout(nameTimer);
    clearTimeout(watchMoreTimer);
    ++watchVersion;
    clearInterval(watchRefresh);
    ++weatherVersion;
    clearInterval(weatherRefresh);
    clearTimeout(idleTimer);
    clearTimeout(noticeTimer);
    screen.classList.remove('tv-idle');
    $('tv-notifications').replaceChildren();
    clearTransition();
    radioHome.insertBefore(radio, radioAnchor.nextSibling);
    active = false;
    ++probeVersion;
    ++powerVersion;
    screen.hidden = true;
    clearTimeout(timer);
    clearInterval(ticker);
    clearInterval(powerRefresh);
    content.replaceChildren();
  }
  function update(data) {
    if ('snapshot' in data) {
      const previousFocus =
        active && sceneId === 'services' ? summary().issues[servicePage]?.service.id : null;
      snapshot = data.snapshot;
      if (previousFocus)
        servicePage = Math.max(
          0,
          summary().issues.findIndex(item => item.service.id === previousFocus)
        );
      const result = boardChanges(previousStates, snapshot?.services || []);
      previousStates = result.next;
      announce(result.changes);
    }
    if (
      'forecast' in data &&
      place?.latitude === WARREN.latitude &&
      place?.longitude === WARREN.longitude &&
      Number.isFinite(localConditions(data.forecast?.conditions).current.temperature_2m)
    )
      forecast = data.forecast;
    if ('place' in data) {
      place = data.place;
      power = null;
      if (active) {
        if (sceneId === 'power') {
          sceneId = 'network';
          draw();
        }
        void refreshPower();
      }
    }
    if ('network' in data) network = data.network;
    if ('snapshot' in data && active) paintTicker();
    if (active && sceneId !== 'power')
      ({ services, weather, network: connection, news: newsDesk })[sceneId]();
  }
  $('tv-test-power').addEventListener('click', () => {
    powerTest = true;
    sceneId = 'power';
    wake();
    draw();
    void refreshPower();
  });
  $('tv-skip').addEventListener('click', next);
  return { start, stop, update };
}
