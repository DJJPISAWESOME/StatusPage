<!--
  The Board: a full-screen rotating display for TVs, designed at 1920×1080 and scaled up
  uniformly for larger screens. This component wires the rotation engine, the Board's data
  schedule and its alerts to the frame (header, page, notices, dock). Pages only draw.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { boardSummary, issuePages } from '$legacy/board-services.js';
  import { WARREN, localConditions, weatherEffect } from '$legacy/board-weather.js';
  import { launchPending, launchTransitions, visibleNetworkASNs } from '$legacy/network-report.js';
  import { displayRows, networkRows, beyondRows, networkVerdict } from '$legacy/network-board.js';
  import { timelineSection } from '$legacy/network-channel.js';
  import { newHomeClosings } from '$legacy/closings.js';
  import { weatherInfo } from '$legacy/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { BoardEngine, CHANNELS, CHANNEL_MS, CHANNEL_NAMES, type Channel } from '$lib/board/engine.svelte';
  import { DiagnosticsStore } from '$lib/stores/diagnostics.svelte';
  import { tickerItems } from '$lib/board/ticker';
  import { logoClick } from '$lib/train';
  import { reducedMotion, round } from '$lib/format';
  import type { Json } from '$lib/api';
  import ProgressSegments from '../components/ProgressSegments.svelte';
  import RadioBar from '../components/RadioBar.svelte';
  import Ticker from '../components/Ticker.svelte';
  import Notice from '../components/Notice.svelte';
  import ServicesPage from './pages/ServicesPage.svelte';
  import UptimePage from './pages/UptimePage.svelte';
  import WeatherPage from './pages/WeatherPage.svelte';
  import PowerPage from './pages/PowerPage.svelte';
  import NetworkPage from './pages/NetworkPage.svelte';
  import NewsPage from './pages/NewsPage.svelte';

  const signal = useSignal();
  const { status, alerts, watch, boardWeather, power, news, closings, week } = signal;
  const diag = new DiagnosticsStore(5000);

  // Shared derivations that the engine, the alarm and the pages all need.
  const services = $derived(status.boardServices);
  const summary = $derived(boardSummary(services, status.now));
  const issues = $derived(issuePages(summary.issues, 1));
  let reportSize = $state(innerWidth < 700 || innerHeight < 850 ? 1 : 2);
  const networkPages = $derived([
    'At a glance',
    'The path',
    'Routing timeline',
    ...(!watch.report || watch.report.error || watch.report.networks?.some(launchPending) ? ['Launch control'] : [])
  ]);
  const reports = $derived(timelineSection(watch.report).events);
  const engine = new BoardEngine({
    issuePages: () => issues.length,
    networkPages: () => networkPages,
    powerActive: () => !!(power.data?.available && power.data.active),
    reportPages: () => Math.max(1, Math.ceil(reports.length / reportSize))
  });
  const context = $derived({ online: diag.online, network: signal.connection.network, timeZone: WARREN.timezone });
  const groups = $derived([
    { title: 'This display', rows: displayRows(diag.state, context) },
    { title: 'Our networks', rows: networkRows(watch.report) },
    { title: 'Upstreams & region', rows: beyondRows(watch.report, engine.now) }
  ]);
  const verdict = $derived(networkVerdict(groups));

  // The network alarm checks the verdict every second.
  $effect(() => {
    const now = engine.now;
    alerts.network(verdict, now);
  });
  // A new news report can sound the breaking sounder and speak the headline.
  let seenNews: Json = null;
  $effect(() => {
    const data = news.data;
    if (data && data !== seenNews && !data.error) {
      seenNews = data;
      alerts.news(data);
    }
  });
  // AS names for what is on screen, a batch at a time.
  $effect(() => {
    const report = watch.report;
    if (engine.scene !== 'network' || !report || report.error) return;
    const start = engine.reportIndex * reportSize;
    void watch.loadNames([
      ...visibleNetworkASNs(report, 1),
      ...(report.networks || []).flatMap((n: Json) => (n.upstream || []).slice(0, 8)),
      ...(report.route ? [report.route.asn, ...(report.route.upstreams || []).map((u: Json) => u.asn)] : []),
      ...(engine.networkPage === 2
        ? reports.slice(start, start + reportSize).flatMap((e: Json) => e.asns)
        : reports.slice(0, 1).flatMap((e: Json) => e.asns))
    ]);
  });
  // Power leaves the rotation when the utility stops reporting outages.
  $effect(() => {
    if (!power.data?.active) engine.powerEnded();
  });

  async function refreshWatch() {
    const networks = await watch.refresh();
    for (const network of networks ? launchTransitions(networks) : []) alerts.launch(network, watch.report);
  }
  async function refreshClosings() {
    const data = await closings.refresh();
    if (data) {
      const fresh = newHomeClosings(data);
      if (fresh.length) alerts.closings(fresh);
    }
  }
  const validWeather = (data: Json) => Number.isFinite(localConditions(data?.conditions).current.temperature_2m);

  // Idle: after 4 seconds without input the controls fade away.
  let idle = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function wake() {
    idle = false;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => (idle = true), 4000);
  }
  // The Board is designed at 1920×1080; larger screens scale it up uniformly. A transform (not
  // CSS zoom) works the same in every engine: the frame is laid out at 1/scale of the screen and
  // scaled up from the top-left corner.
  let scale = $state(1);
  function fit() {
    const ratio = Math.min(innerWidth / 1920, innerHeight / 1080);
    scale = ratio > 1.05 ? Math.round(ratio * 100) / 100 : 1;
    reportSize = innerWidth < 700 || innerHeight < 850 ? 1 : 2;
  }

  onMount(() => {
    fit();
    alerts.start();
    diag.start();
    engine.start();
    wake();
    void power.refresh();
    void boardWeather.refresh(validWeather);
    void refreshWatch();
    void news.refresh();
    void signal.kev.refresh();
    void refreshClosings();
    void week.refresh();
    const timers = [
      setInterval(() => void news.refresh(), 2 * 60_000),
      setInterval(() => void signal.kev.refresh(), 30 * 60_000),
      setInterval(() => void week.refresh(), 30 * 60_000),
      setInterval(() => void refreshWatch(), 5 * 60_000),
      setInterval(() => void boardWeather.refresh(validWeather), 15 * 60_000),
      setInterval(() => void power.refresh(), 5 * 60_000),
      setInterval(() => void refreshClosings(), 5 * 60_000)
    ];
    const events = ['pointermove', 'pointerdown', 'keydown', 'focusin'];
    events.forEach(type => document.addEventListener(type, wake, { passive: true }));
    addEventListener('resize', fit, { passive: true });
    return () => {
      timers.forEach(clearInterval);
      events.forEach(type => document.removeEventListener(type, wake));
      removeEventListener('resize', fit);
      clearTimeout(idleTimer);
      engine.stop();
      diag.stop();
      alerts.stop();
      watch.stop();
      power.cancel();
      boardWeather.cancel();
      week.cancel();
    };
  });

  function testPower() {
    engine.testPower();
    wake();
    void power.refresh();
  }
  async function exit() {
    await signal.setBoard(false, true);
  }

  const forecast = $derived(boardWeather.forecast);
  const pill = $derived.by(() => {
    const names = summary.issues.map((x: Json) => x.service.name);
    return {
      tone: !services.length ? 'unknown' : summary.verdict.tone,
      text: !services.length
        ? 'Services · connecting'
        : names.length
          ? `${names.length} need${names.length === 1 ? 's' : ''} attention · ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
          : summary.counts.unknown
            ? `No known issues · ${summary.counts.unknown} unconfirmed`
            : `All ${services.length} services operational`
    };
  });
  const localWeather = $derived(
    forecast?.conditions?.current
      ? `${round(forecast.conditions.current.temperature_2m)}°F · ${weatherInfo(forecast.conditions.current.weather_code).label}`
      : 'Weather · unavailable'
  );
  const clock = $derived(
    new Date(engine.now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone })
  );
  const date = $derived(
    new Date(engine.now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: WARREN.timezone })
  );
  const conditions = $derived.by(() => {
    if (engine.scene !== 'weather' || engine.weatherPage !== 0) return undefined;
    const now = localConditions(forecast?.conditions).current;
    return Number.isFinite(now.temperature_2m) ? weatherEffect(now.weather_code, now.is_day) : undefined;
  });
  const visibleChannels = $derived(CHANNELS.filter(id => id !== 'power' || engine.channels.includes('power')));
  const enter = (node: Element) => fly(node, { x: 120, opacity: 0, duration: reducedMotion() ? 0 : 650, easing: t => 1 - (1 - t) ** 3 });
</script>

<section
  id="tv-board"
  class="board theme-dark board-scale"
  class:idle
  aria-label="Board view TV channels"
  data-scene={engine.scene}
  data-weather-page={engine.weatherPage}
  data-network-page={engine.networkPage}
  data-news-page={engine.newsPage}
  data-conditions={conditions}
  data-scale={scale}
  style:transform={scale === 1 ? undefined : `scale(${scale})`}
  style:width={scale === 1 ? undefined : `${100 / scale}%`}
  style:height={scale === 1 ? undefined : `${100 / scale}%`}
>
  <header class="header">
    <a
      class="brand"
      href="#tv-content"
      aria-label="Signal"
      onclick={event => {
        event.preventDefault();
        if (logoClick(event)) signal.trainRuns++;
      }}><img src="/icon.svg" alt="" width="46" height="46" /><strong>Signal</strong></a
    >
    <nav class="channels" aria-label="Channel lineup">
      {#each visibleChannels as id (id)}
        <div class="channel" class:selected={engine.scene === id} data-tv-channel={id}>
          <button
            type="button"
            class="channel-name"
            aria-label={`Show ${id} channel`}
            aria-pressed={engine.scene === id}
            onclick={() => {
              engine.select(id as Channel);
              wake();
            }}>{CHANNEL_NAMES[id as Channel]}</button
          >
          <ProgressSegments
            label={`${id} channel timeline`}
            duration={CHANNEL_MS}
            segments={engine.segments(id as Channel)}
            enabled={engine.scene === id}
            onselect={i => engine.seek(id as Channel, i)}
          />
        </div>
      {/each}
    </nav>
    <div class="glance" role="group" aria-label="At a glance">
      <span id="tv-overview" class="pill tone-{pill.tone}">{pill.text}</span>
      <span id="tv-local-weather">{localWeather}</span>
    </div>
    <div class="time">
      <time id="tv-clock" aria-label="Local time">{clock}</time>
      <span id="tv-date">{date}</span>
    </div>
    <div class="actions">
      <span id="tv-next">{engine.countdown}</span>
      <button id="tv-audio" class="button" type="button" aria-pressed={alerts.soundOn} onclick={() => alerts.toggleSound()}
        >{alerts.soundOn ? 'Sound alerts on' : 'Sound alerts off'}</button
      >
      <button id="tv-test-power" class="button" type="button" onclick={testPower}>Test power</button>
      <button
        id="tv-test-alert"
        class="button"
        type="button"
        title="Click again to test outage, degradation, maintenance, recovery, and unconfirmed alerts"
        onclick={() => alerts.test()}>Test alert</button
      >
      <button id="tv-test-breaking" class="button" type="button" onclick={() => alerts.testBreaking()}>Test breaking</button>
      <button id="tv-skip" class="button" type="button" onclick={() => engine.next()}>Next channel ↗</button>
      <button id="tv-exit" class="button" type="button" onclick={exit}>Exit board ×</button>
    </div>
  </header>

  <div id="tv-content" class="content">
    {#key engine.turn}
      <div class="page" in:enter>
        {#if engine.scene === 'services'}
          {#if engine.onUptime}
            <UptimePage {services} {summary} />
          {:else}
            <ServicesPage {engine} {services} {summary} />
          {/if}
        {:else if engine.scene === 'weather'}
          <WeatherPage page={engine.weatherPage} now={engine.now} />
        {:else if engine.scene === 'power'}
          <PowerPage test={engine.powerTest} />
        {:else if engine.scene === 'network'}
          <NetworkPage {engine} {groups} {verdict} diag={diag.state} {context} {reports} {reportSize} />
        {:else}
          <NewsPage page={engine.newsPage} />
        {/if}
      </div>
    {/key}
  </div>

  <div id="tv-notifications" class="notices" role="status" aria-live="polite" aria-atomic="true">
    {#if signal.updateNotice}<p class="update">{signal.updateNotice}</p>{/if}
    {#if alerts.notice}
      {#key alerts.notice.id}<Notice notice={alerts.notice} ondismiss={() => alerts.dismiss()} />{/key}
    {/if}
  </div>

  <footer id="tv-radio-dock" class="dock">
    <RadioBar board />
    <Ticker items={tickerItems(news.data, closings.data, services, signal.kev.data)} />
    <span id="tv-countdown" class="countdown">{engine.countdown}</span>
  </footer>
</section>

<style>
  .board {
    position: fixed;
    top: 0;
    left: 0;
    /* Percentages of the viewport (not vw/vh, which some engines resolve against the screen). */
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
    z-index: 20;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    background: var(--bg);
    color: var(--text);
    font-size: var(--text-md);
    overflow: hidden;
  }
  .header {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--space-5);
    padding: var(--space-4) var(--space-6);
    border-bottom: 1px solid var(--border);
    position: relative;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    color: var(--accent);
    text-decoration: none;
    font-size: var(--text-xl);
  }
  .channels {
    display: flex;
    gap: var(--space-3);
    min-width: 0;
  }
  .channel {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
  }
  .channel.selected {
    background: var(--surface-2);
  }
  .channel-name {
    background: none;
    border: 0;
    text-align: left;
    font-size: var(--text-lg);
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
  }
  .selected .channel-name {
    color: var(--text);
    font-weight: var(--weight-medium);
  }
  .glance {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    align-items: flex-start;
    min-width: 0;
  }
  .pill {
    padding: var(--space-1) var(--space-4);
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-strong);
    font-weight: var(--weight-medium);
    max-width: 34rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pill.tone-outage {
    border-color: var(--status-outage);
    background: var(--tint-outage);
  }
  .pill.tone-degraded {
    border-color: var(--status-degraded);
    background: var(--tint-degraded);
  }
  .pill.tone-operational {
    border-color: var(--status-operational);
  }
  .time {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  #tv-clock {
    font-size: var(--text-2xl);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  #tv-date {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .actions {
    position: absolute;
    right: var(--space-6);
    top: 100%;
    z-index: 30;
    display: flex;
    gap: var(--space-2);
    align-items: center;
    padding: var(--space-2);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    transition: opacity var(--duration-fast);
  }
  #tv-next {
    color: var(--text-muted);
    font-size: var(--text-sm);
    margin-right: var(--space-2);
  }
  /* Idle: controls fade out but stay where they are, so a click or key brings them back. */
  .idle .actions,
  .idle :global(.paging) {
    opacity: 0;
  }
  :global(.paging) {
    transition: opacity var(--duration-fast);
  }
  .content {
    position: relative;
    min-height: 0;
    overflow: hidden;
    padding: var(--space-5) var(--space-6);
  }
  /* Shorter screens than the 1080p design scroll the page rather than clip it. */
  @media (max-height: 900px) {
    .content {
      overflow-y: auto;
    }
  }
  .page {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-height: 0;
  }
  .notices {
    position: fixed;
    top: 196px;
    right: var(--space-6);
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    align-items: flex-end;
    pointer-events: none;
  }
  .notices > :global(*) {
    pointer-events: auto;
  }
  .update {
    background: var(--surface-2);
    border: 1px solid var(--accent);
    border-radius: var(--radius-md);
    padding: var(--space-2) var(--space-4);
    font-size: var(--text-sm);
  }
  .dock {
    display: flex;
    align-items: center;
    gap: var(--space-5);
    padding: var(--space-3) var(--space-6);
    border-top: 1px solid var(--border);
    min-width: 0;
  }
  .countdown {
    color: var(--text-muted);
    white-space: nowrap;
    font-size: var(--text-sm);
  }
  @media (max-width: 1100px) {
    .header {
      grid-template-columns: 1fr;
      gap: var(--space-2);
      padding: var(--space-3);
    }
    .channels {
      overflow-x: auto;
    }
    .channel {
      min-width: 110px;
    }
    .time {
      align-items: flex-start;
    }
    .actions {
      position: static;
      flex-wrap: wrap;
    }
    .content {
      overflow-y: auto;
      padding: var(--space-3);
    }
    .dock {
      flex-wrap: wrap;
      padding: var(--space-2) var(--space-3);
    }
  }
</style>
