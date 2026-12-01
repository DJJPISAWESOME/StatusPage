<!--
  The app shell: creates the shared state, keeps live status flowing, and shows either the
  dashboard or the full-screen Board. The radio's <audio> element lives outside this component
  (index.html), so mounting and unmounting never interrupts the stream.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Signal, provideSignal } from '$lib/signal.svelte';
  import type { Handoff } from '$lib/hot-swap';
  import Dashboard from './dashboard/Dashboard.svelte';
  import Board from './board/Board.svelte';
  import Train from './components/Train.svelte';

  let { handoff }: { handoff?: Handoff } = $props();
  // The handoff is read once: it describes how this copy started.
  // svelte-ignore state_referenced_locally
  const signal = provideSignal(new Signal(document.getElementById('audio') as HTMLAudioElement, handoff));
  const { status, weather } = signal;

  $effect(() => {
    document.documentElement.dataset.theme = signal.theme;
  });
  $effect(() => {
    document.body.classList.toggle('board-mode', signal.board);
    document.body.dataset.density = status.preferences.density;
  });
  $effect(() => {
    if (status.demo)
      signal.notice =
        'DESIGN PREVIEW · Synthetic service and weather data. Run with Cloudflare for live data.';
  });
  // Service changes are announced on the Board; the first snapshot after opening is silent.
  $effect(() => {
    const services = status.boardServices;
    if (status.raw) signal.alerts.snapshot(services);
  });

  onMount(() => {
    void status.load();
    status.connect();
    void signal.connection.load();
    void signal.cloud.refresh();
    // Local checks: every minute while shown, only where the server has them. The Worker
    // answers 404, and then this never asks again (each request counts on the free plan).
    let localTimer: ReturnType<typeof setInterval> | undefined;
    void signal.local.refresh().then(() => {
      if (signal.local.report)
        localTimer = setInterval(() => {
          if (!document.hidden || signal.board) void signal.local.refresh();
        }, 60000);
    });
    void weather.start();
    signal.startUpdates();
    signal.resume(handoff);

    const minute = setInterval(() => {
      if (document.hidden && !status.backgroundAlerts()) return;
      status.heartbeat();
    }, 60000);
    const cloudTimer = setInterval(() => void signal.cloud.refresh(), 5 * 60000);
    const weatherTimer = setInterval(() => {
      if (!document.hidden) void weather.load();
    }, 15 * 60000);
    const onVisibility = () => {
      if (document.hidden && !status.backgroundAlerts()) status.pause();
      else {
        void status.load();
        status.connect();
        void weather.load();
      }
    };
    const onOffline = () => (signal.notice = 'You are offline. Displayed data may be out of date.');
    const onOnline = () => {
      signal.notice = '';
      void status.load();
      status.connect();
      void weather.load();
    };
    // Leaving fullscreen (Esc) leaves the Board too.
    const onFullscreen = () => {
      if (!document.fullscreenElement && signal.board) signal.board = false;
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    addEventListener('offline', onOffline);
    addEventListener('online', onOnline);
    return () => {
      clearInterval(minute);
      clearInterval(weatherTimer);
      clearInterval(cloudTimer);
      clearInterval(localTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      removeEventListener('offline', onOffline);
      removeEventListener('online', onOnline);
      signal.dispose();
    };
  });
</script>

{#if signal.board}
  <Board />
{:else}
  <Dashboard />
{/if}
<Train />
<div class="sr-only" aria-live="polite">{signal.announcement}</div>
