import { lifetime } from './lifetime.js';
import { spokenClosing, kindLabel } from './closings.js';
import { boardSummary } from './board-services.js';
import { asnLabel } from './network-report.js';
import { WARREN, localConditions } from './board-weather.js';
import { createBoardAlerts } from './board-alerts.js';
import { boardStatus, boardChanges } from './board-status.js';
import { incidentState, snoozeFor, incidentBanner } from './board-incident.js';
import { dataFreshness, ageText, watchdogAction, pixelShift, afterHours } from './board-health.js';
import { DISPLAY_OPTIONS, readDisplay, toggleDisplay, displayClasses } from './board-display.js';
import { createRotation, pageMsFor } from './board-rotation.js';
import { $, names, node, number, condition } from './board-dom.js';
import { createFeeds } from './board-feeds.js';
import { createServicesChannel } from './board-ch-services.js';
import { createOutlookChannel } from './board-ch-outlook.js';
import { createWeatherChannel } from './board-ch-weather.js';
import { createPowerChannel } from './board-ch-power.js';
import { createNetworkChannel } from './board-ch-network.js';
import { createNewsChannel } from './board-ch-news.js';

// The board shell: owns the screen, the shared data, notices, the incident/watchdog/display extras and the
// rotation. Each channel lives in its own module and only describes itself to the rotation engine.
export function initTV({ api, setAudioDuck }) {
  let active = false,
    ticker,
    previousStates;
  const store = {
    snapshot: undefined,
    forecast: undefined,
    place: undefined,
    network: undefined,
    power: null,
    news: null,
    kev: null,
    cloud: null,
    closings: null,
    week: null,
    daily: null,
    watchReport: undefined
  };
  const screen = $('tv-board'),
    content = $('tv-content');
  const radio = document.querySelector('.radio-bar'),
    radioHome = radio.parentNode;
  const radioAnchor = document.createComment('radio home');
  radio.before(radioAnchor);
  let idleTimer, noticeTimer;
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
    const label = asnLabel(store.watchReport, network.asn);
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
  const summary = () => boardSummary(store.snapshot?.services || []);
  const status = boardStatus;
  function title(text, subtext) {
    delete screen.dataset.conditions;
    const heading = node('div', 'tv-heading');
    heading.append(node('h1', 'tv-title', text), node('p', 'tv-subtitle', subtext));
    content.replaceChildren(heading);
  }
  function ribbon() {
    const list = store.snapshot?.services || [],
      view = summary(),
      pill = $('tv-overview');
    const issueNames = view.issues.map(x => x.service.name);
    pill.dataset.tone = !list.length ? 'unknown' : view.verdict.tone;
    screen.dataset.tone = pill.dataset.tone;
    pill.textContent = !list.length
      ? 'Services · connecting'
      : issueNames.length
        ? `${issueNames.length} need${issueNames.length === 1 ? 's' : ''} attention · ${issueNames.slice(0, 3).join(', ')}${issueNames.length > 3 ? ` +${issueNames.length - 3}` : ''}`
        : view.counts.unknown
          ? `No known issues · ${view.counts.unknown} unconfirmed`
          : `All ${list.length} services operational`;
    $('tv-local-weather').textContent = store.forecast?.conditions?.current
      ? `${number(store.forecast.conditions.current.temperature_2m)}°F · ${condition(store.forecast.conditions.current.weather_code)}`
      : 'Weather · unavailable';
  }
  // Page transitions: the outgoing page slides away while the new one's cards fly in.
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

  // Rotation: channels describe themselves; the engine decides what is on screen.
  const core = {
    api,
    store,
    screen,
    content,
    summary,
    status,
    title,
    sound,
    active: () => active,
    isCurrent: id => active && rotation.id === id,
    page: () => rotation.page,
    pageMs: id => pageMsOf(byId(id)),
    go: (id, page = 0) => {
      rotation.go(id, page);
      show();
    },
    turn: (direction = 1, opts) => {
      if (rotation.turn(direction, opts)) show();
    },
    next: () => {
      rotation.next();
      show();
    },
    repaint: id => {
      if (active && rotation.id === id) byId(id).render();
    },
    ribbon,
    changePage,
    pagesChanged: () => buildProgress(),
    busy: () => !!outgoing,
    launchNotice: network => launchNotice(network),
    closingsNotice: entries => closingsNotice(entries),
    get feeds() {
      return feeds;
    }
  };
  const feeds = createFeeds(core);
  const powerChannel = createPowerChannel(core);
  const channels = [
    createServicesChannel(core),
    createOutlookChannel(core),
    createWeatherChannel(core),
    powerChannel,
    createNetworkChannel(core),
    createNewsChannel(core)
  ];
  const byId = id => channels.find(c => c.id === id);
  // Dwell per page: the dense network pages keep 45 s; everything else aims at about 3 minutes a channel.
  const pageMsOf = channel => (channel.id === 'network' ? 45_000 : pageMsFor(channel.pages().length));
  const rotation = createRotation({
    channels: () =>
      channels.map(c => ({
        id: c.id,
        pages: Math.max(1, c.pages().length),
        pageMs: pageMsOf(c),
        visible: c.visible()
      }))
  });
  let shown = { id: null, page: -1 };
  function show() {
    if (!active) return;
    const view = rotation.view(),
      channel = byId(view.id);
    if (!channel) return;
    if (shown.id) byId(shown.id)?.leave?.(shown.page);
    const changed = view.id !== shown.id;
    shown = { id: view.id, page: view.page };
    if (changed) {
      screen.dataset.scene = view.id;
      buildProgress();
    }
    ribbon();
    changePage(channel.render);
    channel.enter?.(view.page);
    updateProgress();
  }
  // Keeps the screen in step with the engine, which can move on its own (a page's time ran out, power ended).
  function reconcile() {
    const view = rotation.view();
    if (view.id !== shown.id || view.page !== shown.page) show();
  }
  function buildProgress() {
    const view = rotation.view();
    document.querySelectorAll('[data-tv-channel]').forEach(holder => {
      const id = holder.dataset.tvChannel,
        channel = byId(id);
      const select = node('button', 'tv-channel-name', channel.label);
      select.type = 'button';
      select.setAttribute('aria-label', `Show ${id} channel`);
      select.setAttribute('aria-pressed', String(id === view.id));
      select.onclick = () => {
        if (!active || id === rotation.id) return;
        if (powerChannel.test && id !== 'power') powerChannel.test = false;
        rotation.go(id);
        show();
        holder.querySelector('.tv-channel-name').focus();
        wake();
      };
      holder.replaceChildren(select);
      const track = node('div', 'tv-channel-progress');
      track.setAttribute('aria-label', `${id} channel timeline`);
      track.dataset.duration = String(Math.max(1, channel.pages().length) * pageMsOf(channel));
      channel.pages().forEach((name, i) => {
        const segment = node('button', 'tv-channel-segment');
        segment.type = 'button';
        segment.disabled = id !== view.id;
        segment.setAttribute('aria-label', `${String(i + 1).padStart(2, '0')} ${name}`);
        segment.title = name;
        segment.append(node('span', ''));
        segment.onclick = () => {
          rotation.go(id, i);
          show();
          wake();
        };
        track.append(segment);
      });
      holder.append(track);
    });
  }
  function updateProgress() {
    const view = rotation.view();
    $('tv-rail').style.transform =
      `scaleX(${Math.min(1, view.elapsedMs / Math.max(1, view.pages * view.pageMs))})`;
    document.querySelectorAll('[data-tv-channel]').forEach(holder => {
      const id = holder.dataset.tvChannel,
        channel = byId(id),
        fills = rotation.progress(id),
        segments = holder.querySelectorAll('.tv-channel-segment');
      if (segments.length !== Math.max(1, channel.pages().length)) return void buildProgress();
      holder.classList.toggle('selected', id === view.id);
      holder.hidden = !channel.visible();
      segments.forEach((segment, i) => {
        segment.disabled = id !== view.id;
        segment.firstChild.style.transform = `scaleX(${fills[i] ?? 0})`;
        if (id === view.id && i === view.page) segment.setAttribute('aria-current', 'step');
        else segment.removeAttribute('aria-current');
      });
      holder.querySelector('.tv-channel-name')?.setAttribute('aria-pressed', String(id === view.id));
      holder.title = id === view.id ? `${Math.ceil(view.remainingMs / 1000)} seconds remaining` : id;
    });
  }
  function tick() {
    if (!active) return;
    const now = Date.now();
    const moved = rotation.tick(now);
    if (moved === 'channel' && incident().pinned && !powerChannel.test && rotation.id !== 'services')
      rotation.go('services');
    ribbon();
    reconcile();
    for (const channel of channels) channel.tick?.(now);
    updateProgress();
    watchdog();
    paintIncident(); // keeps the banner's age current and brings it back when a snooze runs out
    const seconds = Math.ceil(rotation.view().remainingMs / 1000);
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
    const wasTest = powerChannel.test;
    if (incident().pinned && !wasTest) rotation.go('services');
    else rotation.next();
    powerChannel.test = false;
    show();
  }
  const refreshers = () => [
    ...channels.filter(c => c.refresh).map(c => ({ run: c.refresh, everyMs: c.refreshEveryMs })),
    ...feeds.refreshers
  ];
  const refreshAll = () => refreshers().forEach(r => void r.run());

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
    if (state.pinned) rotation.lock('services');
    else rotation.unlock();
    if (fresh && state.pinned && !pinnedBefore && active && rotation.id !== 'services') {
      rotation.go('services');
      show();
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
      freshness = dataFreshness(store.snapshot?.updatedAt, now),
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
      refreshAll();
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
      if (active && rotation.id === 'services') byId('services').render();
    },
    { passive: true, signal: lifetime }
  );
  let timers = [];
  function start() {
    if (active) return;
    fitDisplay();
    active = true;
    lastTickAt = 0;
    lastShiftAt = 0;
    loadDisplay();
    for (const channel of channels) channel.start?.();
    sound.start();
    screen.hidden = false;
    $('tv-radio-dock').append(radio);
    radioState();
    wake();
    rotation.start('services');
    shown = { id: null, page: -1 };
    show();
    paintIncident();
    tick();
    ticker = setInterval(tick, 1000);
    refreshAll();
    timers = refreshers().map(r => setInterval(r.run, r.everyMs));
  }
  function stop() {
    for (const channel of channels) channel.stop?.();
    feeds.stop();
    sound.stop();
    timers.forEach(clearInterval);
    timers = [];
    clearInterval(ticker);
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
    shown = { id: null, page: -1 };
    screen.hidden = true;
    content.replaceChildren();
  }
  function update(data) {
    if ('snapshot' in data) {
      store.snapshot = data.snapshot;
      const result = boardChanges(previousStates, store.snapshot?.services || []);
      previousStates = result.next;
      announce(result.changes);
      if (active) paintIncident(true);
    }
    if (
      'forecast' in data &&
      store.place?.latitude === WARREN.latitude &&
      store.place?.longitude === WARREN.longitude &&
      Number.isFinite(localConditions(data.forecast?.conditions).current.temperature_2m)
    )
      store.forecast = data.forecast;
    if ('place' in data) {
      if (active && rotation.id === 'power') rotation.go('network');
      store.place = data.place;
      store.power = null;
      if (active) {
        show();
        void powerChannel.refresh();
      }
    }
    if ('network' in data) store.network = data.network;
    if ('snapshot' in data && active) feeds.paintTicker();
    if (active && rotation.id !== 'power') byId(rotation.id).render();
  }
  $('tv-test-power').addEventListener('click', () => {
    powerChannel.test = true;
    rotation.go('power');
    wake();
    show();
    void powerChannel.refresh();
  });
  $('tv-skip').addEventListener('click', next);
  // Busy while sound is playing, so an update can wait for the sounder to finish.
  return { start, stop, update, busy: () => active && sound.busy };
}
