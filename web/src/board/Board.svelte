<!--
  The Board: a full-screen rotating display for TVs, designed at 1920×1080 and scaled up
  uniformly for larger screens. Each page is one plain sentence on a field whose colour is the
  state, with soft cards for the facts. This component wires the rotation engine, the Board's
  data schedule and its alerts to the frame (header, page, notices, rail). Pages only draw.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import { boardSummary } from '$shared/board-services.js';
  import { WARREN, localConditions, weatherEffect } from '$shared/board-weather.js';
  import { launchPending, launchTransitions, visibleNetworkASNs } from '$shared/network-report.js';
  import {
    displayRows,
    networkRows,
    beyondRows,
    networkVerdict,
    timelineSection
  } from '$shared/network-board.js';
  import { newHomeClosings } from '$shared/closings.js';
  import { weatherInfo } from '$shared/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { BoardEngine, CHANNELS, CHANNEL_MS, CHANNEL_NAMES, type Channel } from '$lib/board/engine.svelte';
  import { DiagnosticsStore } from '$lib/stores/diagnostics.svelte';
  import { tickerItems } from '$lib/board/ticker';
  import { Frame, provideFrame } from '$lib/board/frame.svelte';
  import { SITE } from '$lib/site';
  import { logoClick } from '$lib/train';
  import { reducedMotion, round } from '$lib/format';
  import type { Json } from '$lib/api';
  import ProgressSegments from '../components/ProgressSegments.svelte';
  import RadioBar from '../components/RadioBar.svelte';
  import Ticker from '../components/Ticker.svelte';
  import Notice from '../components/Notice.svelte';
  import ServicesPage from './pages/ServicesPage.svelte';
  import UptimePage from './pages/UptimePage.svelte';
  import LocalPage from './pages/LocalPage.svelte';
  import RoutesPage from './pages/RoutesPage.svelte';
  import { timelineReports, freshChanges } from '$lib/sentences/routes';
  import WeatherPage from './pages/WeatherPage.svelte';
  import PowerPage from './pages/PowerPage.svelte';
  import NetworkPage from './pages/NetworkPage.svelte';
  import NewsPage from './pages/NewsPage.svelte';

  const ROUTES_PAGE = 'Routes from here';
  const signal = useSignal();
  const { status, alerts, watch, boardWeather, power, news, closings, week } = signal;
  const diag = new DiagnosticsStore(5000);
  const frame = provideFrame(new Frame());

  // Shared derivations that the engine, the alarm and the pages all need.
  const services = $derived(status.boardServices);
  const summary = $derived(boardSummary(services, status.now));
  let reportSize = $state(innerWidth < 700 || innerHeight < 850 ? 1 : 2);
  const networkPages = $derived([
    'At a glance',
    'The path',
    'Routing timeline',
    ...(!watch.report || watch.report.error || watch.report.networks?.some(launchPending)
      ? ['Launch control']
      : []),
    // The server's traceroutes, where it runs them.
    ...(signal.local.report?.paths?.targets?.length ? [ROUTES_PAGE] : [])
  ]);
  // Ongoing route changes seen from here list first, beside Radar's reports.
  const reports = $derived([
    ...timelineReports(signal.local.report?.paths),
    ...timelineSection(watch.report).events
  ]);
  const engine = new BoardEngine({
    issueCount: () => summary.issues.length,
    networkPages: () => networkPages,
    powerActive: () => !!(power.data?.available && power.data.active),
    reportPages: () => Math.max(1, Math.ceil(reports.length / reportSize)),
    localPage: () => !!signal.local.report
  });
  const context = $derived({
    online: diag.online,
    network: signal.connection.network,
    timeZone: WARREN.timezone
  });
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
  // A route change the server has confirmed pops up once (the first answer after opening is
  // silent); a resolver removed from dnsdist is never announced.
  let seenRoutes: Set<string> | null = null;
  $effect(() => {
    const paths = signal.local.report?.paths;
    if (!paths) return;
    const { keys, fresh } = freshChanges(paths, seenRoutes);
    seenRoutes = keys;
    if (fresh.length) alerts.route(fresh, WARREN.timezone);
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
  const validWeather = (data: Json) =>
    Number.isFinite(localConditions(data?.conditions).current.temperature_2m);

  // Idle: after 4 seconds without input the controls fade away.
  let idle = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function wake() {
    idle = false;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => (idle = true), 4000);
  }
  // The Board is designed at 1920×1080. Its sizes are in --u, a design pixel set in CSS from
  // container units, so the page is laid out afresh at every screen size (no transform). `scale`
  // only reports that ratio (data-scale), and short screens show one report at a time.
  let scale = $state(1);
  function fit() {
    scale = Math.round(Math.min(innerWidth / 1920, innerHeight / 1080) * 100) / 100;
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
    // Local root causes ride along: "· 2 on our network".
    const local = signal.local.report?.rootCauses?.length || 0;
    return {
      tone: !services.length ? 'unknown' : summary.verdict.tone,
      text: `${
        !services.length
          ? 'Services · connecting'
          : names.length
            ? `${names.length} need${names.length === 1 ? 's' : ''} attention · ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`
            : summary.counts.unknown
              ? `No known issues · ${summary.counts.unknown} unconfirmed`
              : `All ${services.length} services operational`
      }${local ? ` · ${local} on our network` : ''}`
    };
  });
  const localWeather = $derived(
    forecast?.conditions?.current
      ? `${round(forecast.conditions.current.temperature_2m)}°F · ${weatherInfo(forecast.conditions.current.weather_code).label}`
      : 'Weather · unavailable'
  );
  const clock = $derived(
    new Date(engine.now).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: WARREN.timezone
    })
  );
  const date = $derived(
    new Date(engine.now).toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: WARREN.timezone
    })
  );
  const conditions = $derived.by(() => {
    if (engine.scene !== 'weather' || engine.weatherPage !== 0) return undefined;
    const now = localConditions(forecast?.conditions).current;
    return Number.isFinite(now.temperature_2m) ? weatherEffect(now.weather_code, now.is_day) : undefined;
  });
  const visibleChannels = $derived(
    CHANNELS.filter(id => id !== 'power' || engine.channels.includes('power'))
  );
  const enter = (node: Element) =>
    fly(node, { x: 120, opacity: 0, duration: reducedMotion() ? 0 : 650, easing: t => 1 - (1 - t) ** 3 });
</script>

<section
  id="tv-board"
  class="board theme-board field-{frame.field}"
  class:idle
  aria-label="Board view TV channels"
  data-scene={engine.scene}
  data-weather-page={engine.weatherPage}
  data-network-page={engine.networkPage}
  data-news-page={engine.newsPage}
  data-service-page={engine.servicePage}
  data-conditions={conditions}
  data-field={frame.field}
  data-scale={scale}
  style:--sky={frame.sky}
>
  <div class="frame" class:has-notice={!!(alerts.notice || signal.updateNotice)}>
    <header class="top">
      <a
        class="brand"
        href="#tv-content"
        aria-label={`Signal · ${SITE}`}
        onclick={event => {
          event.preventDefault();
          if (logoClick(event)) signal.trainRuns++;
        }}
      >
        Signal · {SITE}
      </a>
      <span id="tv-overview" class="glance" data-tone={pill.tone}>{pill.text}</span>
      <span id="tv-local-weather" class="sr-only">{localWeather}</span>
      <time id="tv-clock" class="clock"><span id="tv-date">{date}</span> · {clock}</time>
    </header>

    <div id="tv-content" class="content">
      {#key engine.turn}
        <div class="page" in:enter>
          {#if engine.scene === 'services'}
            {#if engine.onUptime}
              <UptimePage {services} {summary} />
            {:else if engine.onLocal}
              <LocalPage />
            {:else}
              <ServicesPage {engine} {summary} {groups} {verdict} />
            {/if}
          {:else if engine.scene === 'weather'}
            <WeatherPage page={engine.weatherPage} now={engine.now} />
          {:else if engine.scene === 'power'}
            <PowerPage test={engine.powerTest} />
          {:else if engine.scene === 'network'}
            {#if networkPages[engine.networkPage] === ROUTES_PAGE}
              <RoutesPage />
            {:else}
              <NetworkPage {engine} {groups} {verdict} diag={diag.state} {context} {reports} {reportSize} />
            {/if}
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

    <footer class="rail">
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
              }}
            >
              {CHANNEL_NAMES[id as Channel]}
            </button>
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
      <div id="tv-radio-dock" class="dock">
        <RadioBar board />
        <Ticker items={tickerItems(news.data, closings.data, services, signal.kev.data)} />
        <span id="tv-countdown" class="countdown">{engine.countdown}</span>
      </div>
      <div class="actions">
        <span id="tv-next">{engine.countdown}</span>
        <button
          id="tv-audio"
          class="action"
          type="button"
          aria-pressed={alerts.soundOn}
          onclick={() => alerts.toggleSound()}
        >
          {alerts.soundOn ? 'Sound alerts on' : 'Sound alerts off'}
        </button>
        <button id="tv-test-power" class="action" type="button" onclick={testPower}>Test power</button>
        <button
          id="tv-test-alert"
          class="action"
          type="button"
          title="Click again to test outage, degradation, maintenance, recovery, and unconfirmed alerts"
          onclick={() => alerts.test()}
        >
          Test alert
        </button>
        <button id="tv-test-breaking" class="action" type="button" onclick={() => alerts.testBreaking()}>
          Test breaking
        </button>
        <button id="tv-skip" class="action" type="button" onclick={() => engine.next()}>
          Next channel ↗
        </button>
        <button id="tv-exit" class="action" type="button" onclick={exit}>Exit board ×</button>
      </div>
    </footer>
  </div>
</section>

<style>
  /*
    The Board is drawn at 1920×1080 in design pixels (--u). The section is a size container and
    the frame inside it sets --u from container units, so every size follows the screen: 1px at
    1080p, about 0.71px at 1366×768 and 2px at 4K. Small text keeps a floor in real pixels.
  */
  .board {
    position: fixed;
    top: 0;
    left: 0;
    /* Percentages of the viewport (not vw/vh, which some engines resolve against the screen). */
    width: 100%;
    height: 100%;
    container: board / size;
    z-index: 20;
    background: var(--field-neutral);
    color: var(--text);
    font-family: var(--font-sans);
    overflow: hidden;
    transition: background-color 900ms var(--ease-out);
  }
  .frame {
    --u: min(calc(100cqw / 1920), calc(100cqh / 1080));
    /* Room a notice takes at the top right; the sentence wraps shorter beside it. */
    --notice-w: calc(var(--u) * 600);
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: calc(var(--u) * 24);
    padding: calc(var(--u) * 56) calc(var(--u) * 72) calc(var(--u) * 28);
    font-size: max(15px, calc(var(--u) * 22));
  }
  .field-calm {
    background: var(--field-calm);
  }
  .field-attention {
    background: var(--field-attention);
  }
  .field-problem {
    background: var(--field-problem);
  }
  /* Weather pages paint the sky. */
  .board[style*='--sky'] {
    background: var(--sky, var(--field-neutral));
  }
  .top {
    display: flex;
    align-items: baseline;
    gap: calc(var(--u) * 32);
    min-width: 0;
  }
  .brand {
    font-size: max(17px, calc(var(--u) * 30));
    font-weight: 600;
    color: inherit;
    text-decoration: none;
    white-space: nowrap;
  }
  .glance {
    font-size: max(15px, calc(var(--u) * 24));
    font-weight: 600;
    opacity: 0.75;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .clock {
    margin-left: auto;
    font-size: max(17px, calc(var(--u) * 30));
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .content {
    position: relative;
    min-height: 0;
    overflow: hidden;
  }
  .page {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 28);
    min-height: 0;
  }
  /* Parts of a page keep their height; only the parts a page marks flexible (the sentence's
     box, a chart) give way. Zero specificity, so any page rule wins. */
  :global(:where(.board .page) > *) {
    flex-shrink: 0;
  }
  /* While a notice shows, sentences stop short of it (it sits top right, over the page). */
  .has-notice :global(.page .sentence) {
    max-width: calc(100cqw - var(--u) * 184 - var(--notice-w));
  }
  .rail {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: calc(var(--u) * 12) calc(var(--u) * 32);
    align-items: center;
    position: relative;
  }
  .channels {
    display: flex;
    gap: calc(var(--u) * 8);
  }
  .channel {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: max(96px, calc(var(--u) * 124));
    padding: calc(var(--u) * 6) calc(var(--u) * 12);
    border-radius: var(--radius-md);
    transition: background-color var(--duration-fast);
  }
  .channel.selected,
  .channel:hover {
    background: var(--on-field-card);
  }
  .channel-name {
    background: none;
    border: 0;
    padding: 0;
    text-align: left;
    font: 600 max(14px, calc(var(--u) * 20)) var(--font-sans);
    color: inherit;
    opacity: 0.75;
    cursor: pointer;
  }
  .selected .channel-name,
  .channel-name:hover {
    opacity: 1;
  }
  .dock {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 24);
    min-width: 0;
    font-size: max(14px, calc(var(--u) * 18));
  }
  /* A ticker too narrow to read a headline in is left out. */
  @container board (max-width: 1500px) {
    .dock :global(.ticker) {
      display: none;
    }
  }
  .countdown {
    font-size: max(14px, calc(var(--u) * 20));
    opacity: 0.8;
    white-space: nowrap;
  }
  /* Controls float over the header's clock, clear of the page and the notice slot, and fade
     when nobody is using them. */
  .actions {
    position: fixed;
    z-index: 45;
    top: calc(var(--u) * 36);
    right: calc(var(--u) * 60);
    display: flex;
    gap: calc(var(--u) * 8);
    align-items: center;
    padding: calc(var(--u) * 8);
    border-radius: var(--radius-pill);
    background: rgb(255 255 255 / 0.9);
    box-shadow: var(--elevation-2);
    transition: opacity var(--duration-fast);
  }
  #tv-next {
    font-size: max(14px, calc(var(--u) * 18));
    padding: 0 calc(var(--u) * 8);
    white-space: nowrap;
  }
  .action {
    border: 0;
    border-radius: var(--radius-pill);
    background: #1b1407;
    color: #fff;
    padding: calc(var(--u) * 10) calc(var(--u) * 16);
    font: 600 max(13px, calc(var(--u) * 17)) var(--font-sans);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }
  .action:hover {
    background: #000;
  }
  .action[aria-pressed='false'] {
    background: #fff;
    color: #1b1407;
    box-shadow: inset 0 0 0 2px #1b1407;
  }
  .action[aria-pressed='false']:hover {
    background: var(--field-neutral);
  }
  .idle .actions,
  .idle :global(.paging) {
    opacity: 0;
  }
  :global(.paging) {
    transition: opacity var(--duration-fast);
  }
  .notices {
    position: fixed;
    top: calc(var(--u) * 136);
    right: calc(var(--u) * 72);
    width: var(--notice-w);
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 12);
    align-items: stretch;
    pointer-events: none;
  }
  .notices > :global(*) {
    pointer-events: auto;
  }
  .update {
    margin: 0;
    background: #fff;
    color: #1b1407;
    border-radius: var(--radius-lg);
    padding: calc(var(--u) * 14) calc(var(--u) * 22);
    font-size: max(15px, calc(var(--u) * 22));
    font-weight: 600;
    box-shadow: var(--elevation-2);
  }
  /* Phones and narrow windows: the Board stacks and scrolls; sizes are plain pixels. */
  @media (max-width: 1100px) {
    .frame {
      --u: 0.6px;
      padding: 20px 16px 12px;
      gap: 12px;
      font-size: 16px;
    }
    .top {
      flex-wrap: wrap;
      gap: 4px 16px;
    }
    .brand,
    .clock {
      font-size: 20px;
    }
    .glance {
      display: none;
    }
    .content {
      overflow-y: auto;
    }
    .rail {
      grid-template-columns: 1fr;
    }
    .channels {
      overflow-x: auto;
    }
    .channel {
      width: 100px;
      flex: none;
    }
    .channel-name {
      min-height: 32px;
      font-size: 16px;
    }
    .dock {
      flex-wrap: wrap;
    }
    .actions {
      position: static;
      flex-wrap: wrap;
      border-radius: var(--radius-lg);
      box-shadow: none;
    }
    .action {
      min-height: 44px;
      font-size: 15px;
    }
    /* In the flow here, so hidden controls give their room back; a tap brings them back. */
    .idle .actions {
      display: none;
    }
    /* The page scrolls instead of fitting: sentences keep their natural height. */
    .page :global(.say) {
      flex: none;
      overflow: visible;
    }
    .notices {
      top: auto;
      bottom: 16px;
      left: 16px;
      right: 16px;
      width: auto;
    }
  }
</style>
