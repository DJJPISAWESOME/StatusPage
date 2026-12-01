<!--
  The everyday dashboard: navigation, the top bar, the sections in the viewer's chosen order, the
  radio bar and the dialogs. Sections own their layout only; data comes from the shared state.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { launchTransitions } from '$shared/network-report.js';
  import { useSignal } from '$lib/signal.svelte';
  import Band from './Band.svelte';
  import Overview from './sections/Overview.svelte';
  import Services from './sections/Services.svelte';
  import Forecast from './sections/Forecast.svelte';
  import News from './sections/News.svelte';
  import Connection from './sections/Connection.svelte';
  import NetworkWatch from './sections/NetworkWatch.svelte';
  import IntegrationHealth from './sections/IntegrationHealth.svelte';
  import LocalNetwork from './sections/LocalNetwork.svelte';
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
    for (const n of networks
      ? launchTransitions(networks, globalThis.localStorage, 'signal:launch-phase-dashboard')
      : [])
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
  <Band onsettings={() => settings?.open()} onlocation={() => location?.open()} />
  <div class="content">
    <main id="main">
      <!-- On our network (only where the server runs local checks) follows Today, or leads
           when Today is hidden. -->
      {#if !order.includes('overview')}<LocalNetwork />{/if}
      {#each order as id (id)}
        {#if id === 'services'}
          <Services onservice={serviceId => service?.open(serviceId)} />
        {:else}
          {@const Section = SECTIONS[id]}
          <Section />
          {#if id === 'overview'}<LocalNetwork />{/if}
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
    min-height: 100vh;
    display: flex;
    flex-direction: column;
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
    padding: 28px 40px 140px;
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
    main {
      padding: var(--space-4) var(--space-4) 180px;
    }
  }
  /* Phones: the section bar is fixed along the bottom (Band.svelte); keep the end clear of it. */
  @media (max-width: 600px) {
    main {
      padding-bottom: var(--space-6);
      gap: var(--space-6);
    }
    .content {
      padding-bottom: calc(64px + env(safe-area-inset-bottom));
    }
    .page-footer {
      flex-direction: column;
      gap: var(--space-2);
    }
  }
</style>
