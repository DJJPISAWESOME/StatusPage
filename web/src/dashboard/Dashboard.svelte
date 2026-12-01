<!--
  The everyday dashboard: navigation, the top bar, the sections in the viewer's chosen order, the
  radio bar and the dialogs. Sections own their layout only; data comes from the shared state.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { launchTransitions } from '$legacy/network-report.js';
  import { useSignal } from '$lib/signal.svelte';
  import Sidebar from './Sidebar.svelte';
  import Topbar from './Topbar.svelte';
  import Overview from './sections/Overview.svelte';
  import Services from './sections/Services.svelte';
  import Forecast from './sections/Forecast.svelte';
  import News from './sections/News.svelte';
  import Connection from './sections/Connection.svelte';
  import NetworkWatch from './sections/NetworkWatch.svelte';
  import IntegrationHealth from './sections/IntegrationHealth.svelte';
  import History from './sections/History.svelte';
  import RadioBar from '../components/RadioBar.svelte';
  import SettingsDialog from './dialogs/SettingsDialog.svelte';
  import LocationDialog from './dialogs/LocationDialog.svelte';
  import ServiceDialog from './dialogs/ServiceDialog.svelte';

  const signal = useSignal();
  const SECTIONS = {
    overview: Overview,
    forecast: Forecast,
    news: News,
    'connection-panels': Connection,
    'network-watch': NetworkWatch,
    'integration-health': IntegrationHealth,
    'incident-history': History
  } as const;
  type SectionId = keyof typeof SECTIONS;
  // Services is placed separately because it opens the service dialog.
  const order = $derived(
    signal.status.preferences.panelOrder.filter(
      id => (id === 'services' || id in SECTIONS) && !signal.status.preferences.hiddenPanels.includes(id)
    ) as (SectionId | 'services')[]
  );

  // News refreshes every 2 minutes, network watch and closings every 5, only while the dashboard
  // is on screen (the Board runs its own schedule).
  async function refreshWatch() {
    const networks = await signal.watch.refresh();
    // The dashboard remembers launches separately from the Board, so each announces once.
    for (const n of networks ? launchTransitions(networks, globalThis.localStorage, 'signal:launch-phase-dashboard') : [])
      signal.notice = `Network launch · AS${n.asn} is now announced in BGP. Its upstreams are read from live routing data${
        n.launch?.replaces?.length
          ? `; ${n.launch.replaces.map((a: number) => `AS${a}`).join(' and ')} are no longer monitored`
          : ''
      }.`;
  }
  onMount(() => {
    let timers: ReturnType<typeof setInterval>[] = [];
    const schedule = () => {
      timers.forEach(clearInterval);
      timers = [];
      if (document.hidden) return;
      void signal.news.refresh();
      void signal.kev.refresh();
      void refreshWatch();
      void signal.closings.refresh();
      timers = [
        setInterval(() => void signal.news.refresh(), 2 * 60000),
        setInterval(() => void signal.kev.refresh(), 30 * 60000),
        setInterval(() => {
          void refreshWatch();
          void signal.closings.refresh();
        }, 5 * 60000)
      ];
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      timers.forEach(clearInterval);
      document.removeEventListener('visibilitychange', schedule);
    };
  });

  let settings = $state<SettingsDialog>();
  let location = $state<LocationDialog>();
  let service = $state<ServiceDialog>();
</script>

<a class="skip" href="#main">Skip to dashboard</a>
<div class="shell">
  <Sidebar />
  <div class="content">
    <Topbar onsettings={() => settings?.open()} onlocation={() => location?.open()} />
    <main id="main">
      {#each order as id (id)}
        {#if id === 'services'}
          <Services onservice={serviceId => service?.open(serviceId)} />
        {:else}
          {@const Section = SECTIONS[id]}
          <Section />
        {/if}
      {/each}
      <footer class="page-footer">
        <span>Stay informed. Stay in your flow.</span>
        <span>Signal <span aria-hidden="true">✳</span> <a href="/help.html">About & privacy</a></span>
      </footer>
    </main>
    <RadioBar />
  </div>
</div>
<SettingsDialog bind:this={settings} />
<LocationDialog bind:this={location} />
<ServiceDialog bind:this={service} />

<style>
  .skip {
    position: absolute;
    left: -999px;
    top: var(--space-2);
    z-index: 100;
    background: var(--accent);
    color: var(--on-accent);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
  }
  .skip:focus {
    left: var(--space-2);
  }
  .shell {
    display: grid;
    grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
    min-height: 100vh;
  }
  .content {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  main {
    flex: 1;
    width: 100%;
    max-width: var(--content-max);
    margin: 0 auto;
    padding: var(--space-5) var(--space-6) 140px;
    display: flex;
    flex-direction: column;
    gap: var(--space-7);
  }
  :global(body[data-density='compact']) main {
    gap: var(--space-5);
  }
  .page-footer {
    display: flex;
    justify-content: space-between;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  @media (max-width: 900px) {
    .shell {
      grid-template-columns: 1fr;
    }
    main {
      padding: var(--space-4) var(--space-4) 180px;
    }
  }
</style>
