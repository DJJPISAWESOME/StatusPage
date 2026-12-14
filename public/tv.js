import { lifetime } from './lifetime.js';
import { closingsSummary, newHomeClosings, spokenClosing, closingText, kindLabel } from './closings.js';
import {
  servicePageDuration,
  SERVICE_ROUNDS,
  serviceSlot,
  boardSummary,
  issuePages,
  ago,
  until,
  servicesByLayer,
  layerOf,
  elapsed
} from './board-services.js';
import { renderPowerMap } from './power-map.js';
import {
  appendNetworkFeed,
  visibleNetworkASNs,
  asnLabel,
  launchTransitions,
  launchPending
} from './network-report.js';
import {
  WARREN,
  currentHour,
  localDayIndex,
  localConditions,
  weatherEffect,
  restOfDay,
  weekWatch
} from './board-weather.js';
import {
  renderVerdict,
  renderPath,
  renderTimeline,
  renderLaunch,
  timelineSection
} from './network-channel.js';
import { createDiagnostics } from './diagnostics.js';
import { breakingMode, createBreakingGate } from './board-sound.js';
import { createBoardAlerts } from './board-alerts.js';
import { boardStatus, boardChanges } from './board-status.js';
import { weatherInfo, weatherIcon } from './weather-icons.js';
import { DESK, relatedServices as storyServices, ourKev, kevLine } from './news-desk.js';
import { possibleCause, causeText } from './dependencies.js';
import { modelDays, outlookSummary } from './ai-outlook.js';
import { incidentState, snoozeFor, incidentBanner } from './board-incident.js';
import { dataFreshness, ageText, watchdogAction, pixelShift, afterHours } from './board-health.js';
import { DISPLAY_OPTIONS, readDisplay, toggleDisplay, displayClasses } from './board-display.js';
import { reliabilityRows, reliabilitySummary, uptimeText, agenda } from './board-outlook.js';
import { BOARD_EVENTS } from './board-events.js';
const $ = id => document.getElementById(id);
const SCENES = [
  { id: 'services', ms: 3 * 60_000 },
  { id: 'outlook', ms: 3 * 60_000 },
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
  let active = false,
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
    document.addEventListener(event, wake, { passive: true, signal: lifetime });
  const audio = $('audio');
  const sound = createBoardAlerts({
    setDuckGain: setAudioDuck,
    button: $('tv-audio')
  });
  function radioState() {
    radio.dataset.playing = String(!audio.paused && !audio.ended && audio.readyState >= 3);
  }
  for (const event of ['playing', 'pause', 'waiting', 'ended', 'emptied', 'error'])
    audio.addEventListener(event, radioState, { signal: lifetime });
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
    serviceTimelineSlot = 0;
  // Each issue card needs room for its title, latest update and facts.
  // The spotlight shows one issue per page.
  const pageSize = () => 1;
  const summary = () => boardSummary(snapshot?.services || []);
  const pagedServices = () => issuePages(summary().issues, pageSize());
  const pageCount = () => pagedServices().length;
  function turnPage(direction = 1) {
    servicePage = (servicePage + direction + pageCount()) % pageCount();
    changePage(services);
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
    daily = null,
    weekVersion = 0,
    weekRefresh;
  async function refreshWeek() {
    if (!active) return;
    const version = ++weekVersion;
    try {
      const data = await api('/api/history?days=7&daily=1');
      if (!active || version !== weekVersion) return;
      const totals = {};
      for (const row of data.totals || []) (totals[row.service_id] ||= {})[row.status] = row.duration_ms;
      week = totals;
      daily = data.daily || null;
      if (sceneId === 'services') services();
      else if (sceneId === 'outlook') outlook();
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
  function services() {
    delete screen.dataset.conditions;
    const view = summary(),
      list = snapshot?.services || [];
    servicePage %= pageCount();
    if (
      active &&
      sceneId === 'services' &&
      document.querySelector('[data-tv-channel=services] .tv-channel-progress')?.childElementCount !==
        pageCount() * SERVICE_ROUNDS
    ) {
      serviceTimelineSlot = serviceSlot(current().ms - (deadline - Date.now()), current().ms, pageCount());
      servicePage = serviceTimelineSlot % pageCount();
      buildChannelProgress();
    }
    const wall = node('div', 'mc-services mc-stack-view');

    // Top: the verdict, with paging between spotlighted issues.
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
    if (pageCount() > 1) {
      const paging = node('div', 'tv-paging');
      const previous = node('button', '', '←');
      previous.type = 'button';
      previous.setAttribute('aria-label', 'Previous issue');
      previous.onclick = () => turnPage(-1);
      const nextPage = node('button', '', '→');
      nextPage.type = 'button';
      nextPage.setAttribute('aria-label', 'Next issue');
      nextPage.onclick = () => turnPage();
      paging.append(previous, nextPage);
      verdict.append(paging);
    }

    // Left: the layer stack. A layer lights up when anything in it is affected.
    const issueOf = new Map(view.issues.map(issue => [issue.service.id, issue]));
    const stack = node('section', 'mc-stack');
    stack.setAttribute('aria-label', 'Services by layer');
    const spotId = pagedServices()[servicePage]?.[0]?.service.id;
    for (const { layer, services: members } of servicesByLayer(list)) {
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
          incident = (service.incidents || []).find(i => i.impact === issue.state) || service.incidents?.[0];
        return `${service.name}: ${incident?.title || names[issue.state]}`;
      };
      const summaryText = affected.length
        ? affected.map(lead).join(' · ')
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

    // Right: the spotlight on one issue at a time, with the queue of the others.
    const spot = node('section', 'mc-spotlight tv-issues');
    spot.setAttribute('aria-label', 'Issue in focus');
    const focus = pagedServices()[servicePage]?.[0];
    if (focus) {
      const { service, state } = focus,
        incidents = service.incidents || [];
      const lead =
        incidents.find(i => i.impact === state) ||
        incidents.find(i => i.impact !== 'operational') ||
        incidents[0];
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
      if (body) card.append(node('blockquote', 'tv-issue-body mc-quote', body));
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
      card.append(facts);
      const cause = possibleCause(service, snapshot?.services || [], { stateOf: status, cloud });
      if (cause) card.append(node('p', 'mc-cause', causeText(cause)));
      spot.append(card);
    } else {
      const calm = node('div', 'tv-calm');
      const blind = list.length && view.counts.unknown === list.length;
      calm.classList.toggle('tv-calm-unknown', !!blind || !list.length);
      calm.append(
        node(
          'strong',
          '',
          !list.length
            ? 'Waiting for the first status check'
            : blind
              ? 'No current status to show'
              : view.counts.unknown
                ? 'No active incidents among confirmed services'
                : 'No active incidents affecting US users'
        ),
        node(
          'span',
          '',
          !list.length
            ? 'Status appears here within a minute.'
            : blind
              ? 'Every check is failing or out of date.'
              : `All ${view.counts.operational} confirmed services are operational.`
        )
      );
      spot.append(calm);
    }
    if (view.issues.length > 1) {
      const queue = node('ol', 'mc-queue');
      queue.setAttribute('aria-label', `Issues · ${servicePage + 1} of ${pageCount()}`);
      view.issues.forEach(({ service, state }, i) => {
        const item = node('li', `tv-${state}${i === servicePage ? ' mc-queue-current' : ''}`);
        const button = node('button', '');
        button.type = 'button';
        button.setAttribute('aria-label', `Show ${service.name}`);
        button.append(
          node('i', 'mc-dot', STATUS_ICON[state]),
          node('span', '', service.name),
          node('small', '', names[state])
        );
        button.onclick = () => {
          servicePage = i;
          changePage(services);
        };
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
    if (!notes.childElementCount)
      notes.append(
        noteBox('All quiet', 'resolved', [
          ['Nothing scheduled', 'No maintenance, notices or failed checks right now.']
        ])
      );

    wall.append(verdict, stack, spot, notes);
    content.replaceChildren(wall);
    // Displays differ in size and scaling: shorten the quoted update until the spotlight fits.
    for (const step of ['tv-tight', 'tv-tighter']) {
      if (!active || spot.scrollHeight <= spot.clientHeight + 1) break;
      spot.classList.add(step);
    }
  }

  // Outlook: how reliable each service has been this week, and what is coming up.
  let outlookPage = 0,
    outlookDeadline = 0;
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
      outlookPages[outlookPage],
      outlookPage === 0
        ? 'Last 7 days, oldest day first · least reliable at the top'
        : 'Maintenance, Patch Tuesday and your own dates'
    );
    (outlookPage === 0 ? reliabilityPage : aheadPage)();
  }
  function reliabilityPage() {
    const list = snapshot?.services || [];
    if (!daily) {
      content.append(
        node(
          'p',
          'tv-muted',
          week === null ? 'Loading the 7-day history…' : 'Daily history is not available right now.'
        )
      );
      return;
    }
    const rows = reliabilityRows(list, daily),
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
    const items = agenda({ upcoming: view.upcoming, patchTuesday: news?.patchTuesday, events: BOARD_EVENTS });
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

  // The Signal Desk: vendor and security news from /api/news. Breaking stories come only from official and
  // news sources; service outages are shown on the Services channel and in alerts instead.
  let closings = null,
    closingsRefresh;
  // School closings and delays: the ticker shows them, and new East Bay ones are announced.
  async function refreshClosings() {
    if (!active) return;
    try {
      const data = await api('/api/closings');
      if (!active) return;
      closings = data;
      const fresh = newHomeClosings(data);
      if (fresh.length) closingsNotice(fresh);
    } catch {}
    paintTicker();
  }
  function closingsNotice(entries) {
    sound.announce(
      entries.slice(0, 3).map(entry => ({
        name: entry.name,
        from: 'operational',
        to: 'maintenance',
        spoken: spokenClosing(entry)
      }))
    );
    const panel = node('article', 'tv-notice tv-notice-maintenance tv-notice-closings');
    panel.dataset.status = 'maintenance';
    const heading = node('div', 'tv-notice-heading'),
      icon = node('span', 'tv-notice-icon', '!');
    icon.setAttribute('aria-hidden', 'true');
    const text = node('div', '');
    text.append(
      node('span', 'tv-notice-kicker', 'CLOSINGS & DELAYS'),
      node(
        'strong',
        'tv-notice-title',
        entries.length === 1 ? entries[0].name : `${entries.length} East Bay closings`
      )
    );
    heading.append(icon, text);
    panel.append(heading);
    for (const entry of entries.slice(0, 4)) {
      const row = node('div', 'tv-notice-row tv-maintenance');
      row.append(
        node('strong', '', `${kindLabel(entry.kind)} · ${entry.name}`),
        node('span', '', entry.status)
      );
      panel.append(row);
    }
    const close = node('button', 'tv-notice-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss closings');
    close.onclick = () => dismissNotice(panel);
    panel.append(close);
    $('tv-notifications').replaceChildren(panel);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => dismissNotice(panel), 30000);
  }
  let news = null,
    newsVersion = 0,
    newsRefresh;
  const breakingGate = createBreakingGate();
  // CISA's exploited flaws in the district's software, refreshed with the news (cached an hour).
  let kev = null,
    kevAt = 0;
  async function refreshKev() {
    if (Date.now() - kevAt < 30 * 60_000) return;
    try {
      kev = await api('/api/kev');
      kevAt = Date.now();
    } catch {
      /* The Security column works without it. */
    }
  }
  // Cloud network health from Cloudflare Radar, for possible causes.
  let cloud = null,
    cloudRefresh;
  async function refreshCloud() {
    if (!active) return;
    try {
      cloud = await api('/api/cloud-health');
      if (active) paintTicker();
    } catch {
      /* Status pages alone still give possible causes. */
    }
  }
  async function refreshNews() {
    if (!active) return;
    const version = ++newsVersion;
    try {
      const [data] = await Promise.all([api('/api/news'), refreshKev()]);
      if (!active || version !== newsVersion) return;
      news = data;
      // Only major breaking stories get the sounder, within sound hours and limits.
      const story = breakingGate.pick((news.breaking || []).filter(item => item.major)),
        mode = breakingMode();
      if (story && mode !== 'silent') sound.breaking(story, mode);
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
    // Apps in trouble whose cloud is in trouble too.
    for (const service of snapshot?.services || []) {
      const cause = possibleCause(service, snapshot.services, { stateOf: status, cloud });
      if (cause) ticker.append(node('span', '', `${service.name} · ${causeText(cause)}`));
    }
    const shut = closingsSummary(closings);
    if (shut?.count) {
      ticker.append(node('b', shut.home.length ? 'mc-breaking-label' : '', 'CLOSINGS'));
      for (const entry of shut.home.slice(0, 4)) ticker.append(node('span', '', closingText(entry)));
      const rest = shut.count - shut.home.length;
      if (rest)
        ticker.append(
          node(
            'span',
            '',
            `${rest} ${shut.home.length ? 'more ' : ''}${rest === 1 ? 'closing or delay' : 'closings and delays'} statewide`
          )
        );
    }
    const flaws = ourKev(kev);
    if (flaws.length) {
      ticker.append(node('b', 'mc-breaking-label', 'EXPLOITED FLAWS IN SOFTWARE YOU RUN'));
      for (const item of flaws.slice(0, 4)) ticker.append(node('span', '', kevLine(item)));
    }
    const items = deskItems().filter(item => item.url !== urgent?.url);
    ticker.append(node('b', '', 'VENDOR & SECURITY'));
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
        `Vendor & security briefing for IT · ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: WARREN.timezone })}`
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
      node('p', 'tv-subtitle', 'ABC News · CBS News · NBC News · WPRI 12')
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
        story.append(node('strong', '', item.title));
        // A line or two of the feed's own summary makes the story readable from across the room.
        if (item.summary) story.append(node('p', 'mc-story-summary', item.summary));
        story.append(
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
      // CISA KEV entries in the district's software lead the Security column.
      const flaws = key === 'security' ? ourKev(kev) : [];
      if (flaws.length) {
        const box = node('div', 'mc-kev');
        box.append(node('b', '', 'Exploited flaws in software you run'));
        for (const item of flaws.slice(0, 3)) box.append(node('span', '', kevLine(item)));
        column.append(box);
      }
      if (!items.length && !flaws.length) column.append(node('p', 'mc-none', 'No new stories.'));
      for (const item of items.slice(0, flaws.length ? 2 : 4)) {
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
    'AI model outlook',
    'The week ahead',
    'Alerts & sky'
  ];
  const newsPages = ['Vendor & security news', 'National & Rhode Island'];
  let newsPage = 0,
    newsDeadline = 0;
  let weatherPage = 0,
    weatherDeadline = 0,
    networkPage = 0,
    networkDeadline = 0,
    reportDeadline = 0;
  const reportPages = { 2: 0 };
  const reportSize = () => (window.innerWidth < 700 || window.innerHeight < 850 ? 1 : 2);
  // Launch control is shown until every configured network is announced.
  const networkPages = () => [
    'At a glance',
    'The path',
    'Routing timeline',
    ...(!watchReport || watchReport.error || watchReport.networks?.some(launchPending)
      ? ['Launch control']
      : [])
  ];
  const outlookPages = ['Reliability this week', 'Coming up'];
  const channelStep = id =>
    ({
      outlook: SCENES.find(scene => scene.id === 'outlook').ms / outlookPages.length,
      services: servicePageDuration(SCENES.find(scene => scene.id === 'services').ms, pageCount()),
      weather: SCENES.find(scene => scene.id === 'weather').ms / weatherPages.length,
      network: 45000,
      power: SCENES.find(scene => scene.id === 'power').ms,
      news: SCENES.find(scene => scene.id === 'news').ms / newsPages.length
    })[id];
  function channelPages(id) {
    return id === 'outlook'
      ? outlookPages
      : id === 'weather'
        ? weatherPages
        : id === 'network'
          ? networkPages()
          : id === 'services'
            ? Array.from({ length: pageCount() }, (_, i) => `Issues page ${i + 1}`)
            : id === 'news'
              ? newsPages
              : ['Local outages'];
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
            changePage(services);
          }
          if (id === 'outlook') {
            outlookPage = i % pages.length;
            outlookDeadline = now + step;
            changePage(outlook);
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
        elapsed = id === sceneId ? Math.max(0, scene.ms - (deadline - now)) : 0,
        step = channelStep(id);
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
    [weatherCurrent, weatherHourly, weatherModels, weatherDays, weatherAlertsSky][weatherPage]();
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
  // The AI model outlook: what the models say (plain-language lines), each model's daily high
  // and low as lines, its rain and snow as bars, and whether the models agree, for up to 15 days.
  function weatherModels() {
    const models = forecast?.models || [];
    const rows = modelDays(models, WARREN.timezone);
    const legend = node('div', 'tv-model-legend');
    models.forEach((m, i) => {
      const days = rows.filter(r => r.models[i]).length;
      legend.append(node('span', `tv-model-${i}`, `${m.name} · ${days ? `${days} days` : 'unavailable'}`));
    });
    content.append(legend);
    if (!rows.length) {
      content.append(node('p', 'tv-empty', 'AI forecasts are unavailable. No substitute model is shown.'));
      return;
    }
    const lines = node('ul', 'mc-outlook');
    lines.setAttribute('aria-label', 'What the AI models say');
    for (const line of outlookSummary(rows))
      lines.append(node('li', `mc-outlook-${line.tone} mc-outlook-${line.kind}`, line.text));
    content.append(lines);
    const svg = (tag, attrs = {}, text) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const names = models.map(m => m.name).join(' and ');
    const chart = svg('svg', {
      viewBox: '0 0 1100 455',
      role: 'img',
      'aria-label': `Daily highs, lows, rain and snow for the next ${rows.length} days from ${names}`,
      class: 'tv-model-chart tv-outlook-chart'
    });
    const temps = rows.flatMap(r => r.models.flatMap(d => (d ? [d.high, d.low] : [])));
    const low = Math.floor((Math.min(...temps) - 3) / 5) * 5,
      high = Math.ceil((Math.max(...temps) + 3) / 5) * 5;
    const wet = rows.flatMap(r => r.models.flatMap(d => (d ? [d.precipitation ?? 0, d.snowfall ?? 0] : [])));
    const wetTop = Math.max(0.5, ...wet);
    const step = 980 / rows.length,
      x = i => 85 + step * (i + 0.5),
      y = v => 40 + ((high - v) / (high - low)) * 210,
      bar = v => (Math.min(v, wetTop) / wetTop) * 90;
    for (let i = 0; i <= 3; i++) {
      const v = low + ((high - low) * i) / 3;
      chart.append(
        svg('line', { x1: 85, x2: 1065, y1: y(v), y2: y(v), class: 'tv-chart-grid' }),
        svg('text', { x: 72, y: y(v) + 7, 'text-anchor': 'end' }, `${Math.round(v)}°`)
      );
    }
    chart.append(
      svg('line', { x1: 85, x2: 1065, y1: 370, y2: 370, class: 'tv-chart-grid' }),
      svg('text', { x: 72, y: 372, 'text-anchor': 'end', class: 'tv-outlook-axis' }, '0 in'),
      svg(
        'text',
        { x: 72, y: 290, 'text-anchor': 'end', class: 'tv-outlook-axis' },
        `${wetTop.toFixed(1)} in`
      )
    );
    rows.forEach((row, i) => {
      chart.append(svg('text', { x: x(i), y: 405, 'text-anchor': 'middle' }, row.weekday));
      // Rain bars, with snow (as its own depth) beside them; one pair per model.
      row.models.forEach((d, m) => {
        if (!d) return;
        const width = Math.max(4, step / (models.length * 2 + 1)),
          left = x(i) - (models.length * width * 2) / 2 + m * width * 2;
        const rain = bar(d.precipitation ?? 0),
          snow = bar(d.snowfall ?? 0);
        if (rain > 0.5)
          chart.append(
            svg('rect', {
              x: left,
              y: 370 - rain,
              width,
              height: rain,
              class: `tv-outlook-rain tv-model-${m}`
            })
          );
        if (snow > 0.5)
          chart.append(
            svg('rect', {
              x: left + width,
              y: 370 - snow,
              width,
              height: snow,
              class: `tv-outlook-snow tv-model-${m}`
            })
          );
      });
    });
    models.forEach((m, mi) => {
      for (const [key, cls] of [
        ['high', 'tv-model-line'],
        ['low', 'tv-model-line tv-model-low']
      ]) {
        let path = '',
          pen = false;
        rows.forEach((row, i) => {
          const v = row.models[mi]?.[key];
          if (!Number.isFinite(v)) {
            pen = false;
            return;
          }
          path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
          pen = true;
        });
        if (path) chart.append(svg('path', { d: path, class: `${cls} tv-model-${mi}`, pathLength: 1 }));
      }
    });
    // One dot a day under its name: do the models agree on temperature, rain and snow?
    rows.forEach((row, i) => {
      const dot = svg('circle', {
        cx: x(i) - 16,
        cy: 437,
        r: 7,
        class: `tv-agree tv-agree-${row.agreement.toLowerCase().replace(/\s+/g, '-')}`
      });
      dot.append(
        svg(
          'title',
          {},
          `${row.weekday}: ${row.agreement}${row.rain === 'split' ? ' · rain split' : ''}${row.snow === 'split' ? ' · snow split' : ''}`
        )
      );
      chart.append(
        dot,
        svg(
          'text',
          { x: x(i) - 4, y: 444, class: 'tv-outlook-axis' },
          row.gap === null ? '—' : `${Math.round(row.gap)}°`
        )
      );
    });
    content.append(chart);
    content.append(
      node(
        'p',
        'tv-muted',
        'Lines: daily high (solid) and low (dashed). Bars: rain (left) and snowfall (right) per model. Dots: models agree (green), some spread (yellow) or split (red), with the gap between their highs.'
      )
    );
    updateWeatherTime();
  }
  function weatherAlertsSky() {
    const layout = node('div', 'mc-alerts-sky');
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
    const daily = forecast?.conditions?.daily,
      day = localDayIndex(daily?.time, WARREN.timezone);
    const skyBox = node('section', 'mc-weather-box');
    skyBox.append(node('h3', '', 'Sky & air'));
    const sky = node('div', 'mc-tides');
    const daylight = daily?.daylight_duration?.[day];
    for (const [label, value] of [
      ['Air quality', forecast?.air?.available ? `${Math.round(forecast.air.aqi)} AQI` : '—'],
      [
        'Fine particles',
        forecast?.air?.available && Number.isFinite(forecast.air.pm2_5)
          ? `${Math.round(forecast.air.pm2_5)} µg/m³`
          : '—'
      ],
      ['UV max today', number(daily?.uv_index_max?.[day])],
      ['Gusts up to', number(daily?.wind_gusts_10m_max?.[day], ' mph')],
      ['Sunrise', detailedTime(daily?.sunrise?.[day])],
      ['Sunset', detailedTime(daily?.sunset?.[day])],
      [
        'Daylight',
        Number.isFinite(daylight)
          ? `${Math.floor(daylight / 3600)}h ${Math.round((daylight % 3600) / 60)}m`
          : '—'
      ],
      [
        'Rain today',
        Number.isFinite(daily?.precipitation_sum?.[day])
          ? `${daily.precipitation_sum[day].toFixed(2)} in`
          : '—'
      ]
    ]) {
      const cell = node('div', 'mc-tide');
      cell.append(node('small', '', label), node('b', '', value));
      sky.append(cell);
    }
    skyBox.append(sky);
    // With no alerts the sky readings take two thirds of the page.
    layout.classList.toggle('mc-alerts-quiet', !alerts.length);
    layout.append(alertsBox, skyBox);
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
  // Continuous diagnostics from this display feed the first two Network pages.
  const diag = createDiagnostics({
    onChange: () => {
      if (active && sceneId === 'network' && networkPage < 2 && !outgoing) connection();
    }
  });
  function connection() {
    const pages = networkPages();
    if (networkPage >= pages.length) networkPage = 0;
    screen.dataset.networkPage = String(networkPage);
    const context = { online: navigator.onLine, network, timeZone: WARREN.timezone };
    const subtitles = [
      'NETWORK · This display, our networks and beyond',
      'NETWORK · How this display reaches the internet · BGP from RIPE RIS',
      'RIPE + RADAR · Routing events in the last 7 days',
      'NETWORK LAUNCH · Shown until the new network is announced'
    ];
    title(pages[networkPage], subtitles[networkPage]);
    if (networkPage === 0) renderVerdict(content, watchReport, diag.state, context);
    else if (networkPage === 1) renderPath(content, watchReport, diag.state, context);
    else if (networkPage === 2)
      renderTimeline(content, watchReport, {
        index: reportPages[2] || 0,
        size: reportSize(),
        onTurn: turnReport,
        timeZone: WARREN.timezone
      });
    else renderLaunch(content, watchReport);
    void loadVisibleNames();
  }
  async function loadVisibleNames() {
    if (namesBusy || !active || sceneId !== 'network' || !watchReport || watchReport.error) return;
    const events = timelineSection(watchReport).events,
      start = (reportPages[2] || 0) * reportSize();
    const ids = [
      ...visibleNetworkASNs(watchReport, 1),
      ...(watchReport.networks || []).flatMap(n => (n.upstream || []).slice(0, 8)),
      ...(watchReport.route
        ? [watchReport.route.asn, ...(watchReport.route.upstreams || []).map(u => u.asn)]
        : []),
      ...(networkPage === 2
        ? events.slice(start, start + reportSize()).flatMap(e => e.asns)
        : events.slice(0, 1).flatMap(e => e.asns))
    ]
      .filter(Boolean)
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
        if (sceneId === 'network') connection();
      }
    } catch {
    } finally {
      namesBusy = false;
    }
    clearTimeout(nameTimer);
    if (active) nameTimer = setTimeout(() => void loadVisibleNames(), 1800);
  }
  function turnReport(direction = 1) {
    const count = Math.max(1, Math.ceil(timelineSection(watchReport).events.length / reportSize()));
    reportDeadline = Date.now() + 15000;
    if (count === 1) return;
    reportPages[networkPage] = ((reportPages[networkPage] || 0) + direction + count) % count;
    changePage(connection);
  }
  function rememberNextReport() {
    if (networkPage === 2) reportPages[2] = (reportPages[2] || 0) + 1;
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
    if (sceneId === 'network') connection();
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
      // Routing security (RPKI, IRR) for networks being launched; the server caches it for an hour.
      const security = Object.fromEntries(
        await Promise.all(
          (data.networks || [])
            .filter(n => n.launch)
            .map(async n => [n.asn, await api(`/api/routing-security?asn=${n.asn}`).catch(() => null)])
        )
      );
      if (!active || version !== watchVersion) return;
      const routeNames = route?.asn && route.organization ? { [route.asn]: route.organization } : {};
      watchReport = {
        ...data,
        route: route || watchReport?.route || null,
        security,
        names: { ...watchReport?.names, ...routeNames, ...data.names }
      };
      attemptedNames.clear();
      for (const network of launchTransitions(data.networks)) launchNotice(network);
    } catch {
      if (!active || version !== watchVersion) return;
      watchReport =
        watchReport && !watchReport.error ? { ...watchReport, refreshFailed: true } : { error: true };
    }
    if (sceneId === 'network') {
      // The launch page leaves the rotation once the new network is announced.
      if (networkPage >= networkPages().length) networkPage = 0;
      buildChannelProgress();
      updatePageProgress();
      connection();
    }
    if (watchReport.loadingMore) watchMoreTimer = setTimeout(() => void loadMoreWatch(version), 1800);
  }
  function draw() {
    if (!active) return;
    const scene = current();
    networkPage = 0;
    networkDeadline = Date.now() + 45000;
    reportDeadline = Date.now() + 15000;
    weatherPage = 0;
    weatherDeadline = Date.now() + channelStep('weather');
    newsPage = 0;
    newsDeadline = Date.now() + channelStep('news');
    outlookPage = 0;
    outlookDeadline = Date.now() + channelStep('outlook');
    screen.dataset.scene = scene.id;
    document.querySelectorAll('[data-tv-channel]').forEach(el => {
      el.classList.toggle('selected', el.dataset.tvChannel === scene.id);
      el.hidden = el.dataset.tvChannel === 'power' && !powerTest && !power?.active;
    });
    servicePage = 0;
    serviceTimelineSlot = 0;
    ribbon();
    deadline = Date.now() + scene.ms;
    buildChannelProgress();
    changePage({ services, outlook, weather, power: outage, network: connection, news: newsDesk }[scene.id]);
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
      networkPage = (networkPage + 1) % networkPages().length;
      networkDeadline = Date.now() + 45000;
      reportDeadline = Date.now() + 15000;
      changePage(connection);
    }
    if (sceneId === 'network' && networkPage === 2 && Date.now() >= reportDeadline) turnReport();
    if (sceneId === 'services') {
      const duration = current().ms,
        slot = serviceSlot(duration - (deadline - Date.now()), duration, pageCount());
      if (slot !== serviceTimelineSlot) {
        servicePage = (servicePage + slot - serviceTimelineSlot + pageCount() * SERVICE_ROUNDS) % pageCount();
        serviceTimelineSlot = slot;
        changePage(services);
      }
    }
    if (sceneId === 'outlook' && Date.now() >= outlookDeadline) {
      outlookPage = (outlookPage + 1) % outlookPages.length;
      outlookDeadline = Date.now() + channelStep('outlook');
      changePage(outlook);
    }
    if (sceneId === 'weather' && Date.now() >= weatherDeadline) weatherTurn();
    if (sceneId === 'news' && Date.now() >= newsDeadline) {
      newsPage = (newsPage + 1) % newsPages.length;
      newsDeadline = Date.now() + channelStep('news');
      changePage(newsDesk);
    }
    updatePageProgress();
    watchdog();
    paintIncident(); // keeps the banner's age current and brings it back when a snooze runs out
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
  // Incident-first mode: while a service is down the board stays on the Services channel instead of rotating.
  let snooze = null,
    pinnedBefore = false;
  const incident = () => incidentState(summary(), snooze, Date.now());
  function paintIncident(fresh = false) {
    const state = incident(),
      banner = $('tv-incident');
    screen.dataset.incident = state.pinned ? (state.outages ? 'outage' : 'degraded') : '';
    banner.hidden = !state.pinned;
    if (state.pinned) {
      const text = incidentBanner(summary());
      banner.querySelector('.tv-incident-title').textContent = `Incident mode · ${text.headline}`;
      banner.querySelector('.tv-incident-where').textContent = [text.where, text.open]
        .filter(Boolean)
        .join(' · ');
    }
    // A new incident takes over the screen at once; after that, people can still look around.
    if (fresh && state.pinned && !pinnedBefore && active && sceneId !== 'services') {
      sceneId = 'services';
      draw();
    }
    pinnedBefore = state.pinned;
  }
  $('tv-incident-resume').addEventListener('click', () => {
    snooze = snoozeFor(summary());
    paintIncident();
    wake();
  });
  // Stale data, a stuck page and burn-in: nobody is watching this screen, so it watches itself.
  let lastTickAt = 0,
    lastShiftAt = 0;
  const reloadKey = 'signal:board-watchdog-reload';
  function watchdog() {
    const now = Date.now(),
      freshness = dataFreshness(snapshot?.updatedAt, now),
      bar = $('tv-stale');
    bar.hidden = !(freshness.level === 'stale' || freshness.level === 'dead');
    bar.dataset.level = freshness.level;
    if (!bar.hidden)
      bar.textContent =
        freshness.level === 'dead'
          ? `Status data is ${ageText(freshness.ageMs)} old · the connection may be down · reloading soon`
          : `Status data is ${ageText(freshness.ageMs)} old · showing the last known state`;
    let lastReloadAt = 0;
    try {
      lastReloadAt = Number(sessionStorage.getItem(reloadKey)) || 0;
    } catch {}
    const action = watchdogAction({ now, lastTickAt, freshness, lastReloadAt });
    lastTickAt = now;
    if (action === 'reload') {
      try {
        sessionStorage.setItem(reloadKey, String(now));
      } catch {}
      location.reload();
    } else if (action === 'resync') {
      void refreshPower();
      void refreshWeather();
      void refreshWatch();
      void refreshNews();
      void refreshClosings();
      void refreshWeek();
    }
    // Burn-in protection: a few pixels of drift every five minutes, and a dim screen overnight.
    if (now - lastShiftAt >= 60_000) {
      lastShiftAt = now;
      const { x, y } = pixelShift(now);
      screen.style.setProperty('--tv-shift-x', `${x}px`);
      screen.style.setProperty('--tv-shift-y', `${y}px`);
      screen.classList.toggle(
        'tv-afterhours',
        afterHours(now, { timeZone: WARREN.timezone }) && !incident().pinned
      );
    }
  }
  // Readability options, saved in this browser or forced with ?display=large,contrast.
  const displayKey = 'signal:board-display';
  let display = [];
  function paintDisplay() {
    for (const id of DISPLAY_OPTIONS.map(o => o.id)) screen.classList.remove(...displayClasses([id]));
    screen.classList.add(...displayClasses(display));
    for (const button of document.querySelectorAll('#tv-display button'))
      button.setAttribute('aria-pressed', String(display.includes(button.dataset.option)));
    fitDisplay();
  }
  function loadDisplay() {
    let stored = [];
    try {
      stored = JSON.parse(localStorage.getItem(displayKey) || '[]');
    } catch {}
    display = readDisplay(location.search, stored);
    paintDisplay();
  }
  for (const option of DISPLAY_OPTIONS) {
    const button = node('button', 'outline-button', option.label);
    button.type = 'button';
    button.dataset.option = option.id;
    button.title = option.hint;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      display = toggleDisplay(display, option.id);
      try {
        localStorage.setItem(displayKey, JSON.stringify(display));
      } catch {}
      paintDisplay();
      wake();
    });
    $('tv-display').append(button);
  }
  function next() {
    const wasTest = powerTest;
    if (sceneId === 'network') rememberNextReport();
    if (incident().pinned && !wasTest) {
      sceneId = 'services';
      draw();
      return;
    }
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
    ribbon();
    if (sceneId === 'weather') weather();
  }
  // The board is designed at 1920×1080. Larger TVs and projectors scale the whole
  // layout up uniformly instead of showing 1080p-sized text in a narrow column.
  function fitDisplay() {
    // Large text scales the whole layout up another 20%.
    const scale = Math.min(innerWidth / 1920, innerHeight / 1080) * (display.includes('large') ? 1.2 : 1);
    screen.style.zoom = scale > 1.05 ? String(Math.round(scale * 100) / 100) : '';
  }
  addEventListener(
    'resize',
    () => {
      fitDisplay();
      if (active && sceneId === 'services') services();
    },
    { passive: true, signal: lifetime }
  );
  function start() {
    if (active) return;
    fitDisplay();
    active = true;
    lastTickAt = 0;
    lastShiftAt = 0;
    loadDisplay();
    diag.start();
    sound.start();
    sceneId = 'services';
    screen.hidden = false;
    $('tv-radio-dock').append(radio);
    radioState();
    wake();
    draw();
    paintIncident();
    ticker = setInterval(tick, 1000);
    void refreshPower();
    void refreshWeather();
    void refreshWatch();
    void refreshNews();
    void refreshClosings();
    void refreshCloud();
    void refreshWeek();
    newsRefresh = setInterval(refreshNews, 2 * 60_000);
    weekRefresh = setInterval(refreshWeek, 30 * 60_000);
    watchRefresh = setInterval(refreshWatch, 5 * 60_000);
    weatherRefresh = setInterval(refreshWeather, 15 * 60_000);
    powerRefresh = setInterval(refreshPower, 5 * 60_000);
    closingsRefresh = setInterval(refreshClosings, 5 * 60_000);
    cloudRefresh = setInterval(refreshCloud, 10 * 60_000);
  }
  function stop() {
    diag.stop();
    powerTest = false;
    ++newsVersion;
    ++weekVersion;
    clearInterval(newsRefresh);
    clearInterval(closingsRefresh);
    clearInterval(cloudRefresh);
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
    screen.classList.remove('tv-idle', 'tv-afterhours');
    screen.dataset.incident = '';
    $('tv-incident').hidden = true;
    $('tv-stale').hidden = true;
    pinnedBefore = false;
    $('tv-notifications').replaceChildren();
    clearTransition();
    radioHome.insertBefore(radio, radioAnchor.nextSibling);
    active = false;
    ++powerVersion;
    screen.hidden = true;
    clearTimeout(timer);
    clearInterval(ticker);
    clearInterval(powerRefresh);
    content.replaceChildren();
  }
  function update(data) {
    if ('snapshot' in data) {
      snapshot = data.snapshot;
      const result = boardChanges(previousStates, snapshot?.services || []);
      previousStates = result.next;
      announce(result.changes);
      if (active) paintIncident(true);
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
      ({ services, outlook, weather, network: connection, news: newsDesk })[sceneId]();
  }
  $('tv-test-power').addEventListener('click', () => {
    powerTest = true;
    sceneId = 'power';
    wake();
    draw();
    void refreshPower();
  });
  $('tv-skip').addEventListener('click', next);
  // Busy while sound is playing, so an update can wait for the sounder to finish.
  return { start, stop, update, busy: () => active && sound.busy };
}
