<!--
  Today: notices, breaking news, then a grid of cards for the rest of the day (services, schools,
  weather, the network, security and the news) and any NWS alerts. The sentence above it lives
  in the band (Band.svelte).
-->
<script lang="ts">
  import { closingsSummary } from '$legacy/closings.js';
  import { aqiLabel } from '$legacy/dashboard-extras.js';
  import { weatherInfo } from '$legacy/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { age, num } from '$lib/format';
  import { kevItems, vendorGroups } from '$lib/news';
  import type { Card } from '$lib/sentences/types';
  import Cards from '../../components/Cards.svelte';
  import Breaking from '../parts/Breaking.svelte';

  const signal = useSignal();
  const { status, weather } = signal;
  const counts = $derived(status.counts);
  const current = $derived(weather.forecast?.conditions?.current || {});
  const cards = $derived.by((): Card[] => {
    const list: Card[] = [];
    const total = status.services.length;
    const troubled = status.services.filter(s => ['outage', 'degraded'].includes(s.status)).map(s => s.name);
    list.push({
      label: 'Services',
      value: total ? `${counts.healthy} of ${total} working` : '—',
      note: total
        ? `${troubled.length ? `${troubled.slice(0, 3).join(', ')} need attention` : 'Nothing needs attention'}${counts.unknown ? ` · ${counts.unknown} unconfirmed` : ''} · ${status.updatedAt ? `checked ${age(status.updatedAt, status.now).toLowerCase()}` : 'waiting for first check'}`
        : 'Connecting to your shared status feed',
      tone: counts.issues ? 'degraded' : ''
    });
    const shut = closingsSummary(signal.closings.data);
    list.push({
      label: 'Schools today',
      value: shut?.home?.[0]?.status || (shut ? 'Open as usual' : '—'),
      note: shut?.count
        ? `${shut.home[0]?.name ? `${shut.home[0].name} · ` : ''}${shut.count} closings and delays statewide`
        : shut
          ? 'No closings reported'
          : 'Closings unavailable'
    });
    list.push({
      label: weather.place?.label || 'Weather',
      value: Number.isFinite(current.temperature_2m)
        ? `${num(current.temperature_2m)}° ${weatherInfo(current.weather_code).label.toLowerCase()}`
        : weather.phase === 'error'
          ? 'Unavailable'
          : '—',
      note: [
        Number.isFinite(current.apparent_temperature)
          ? `Feels like ${num(current.apparent_temperature)}°`
          : '',
        Number.isFinite(current.wind_speed_10m) ? `wind ${num(current.wind_speed_10m)} mph` : '',
        weather.forecast?.air?.available ? `air ${aqiLabel(weather.forecast.air.aqi).toLowerCase()}` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    });
    const network = signal.connection.network;
    list.push({
      label: 'Network',
      value: network?.colo ? `Edge ${network.colo}` : '—',
      note: network
        ? [network.asOrganization, network.protocol, network.tls].filter(Boolean).join(' · ')
        : 'Loading connection details'
    });
    const patch = kevItems(signal.kev.data, 10).filter(i => i.ours);
    list.push({
      label: 'Security',
      value: patch.length ? `${patch.length} to patch` : signal.kev.data?.available ? 'Nothing urgent' : '—',
      note: patch.length
        ? `CISA lists exploited flaws in ${[...new Set(patch.map(i => i.product || i.vendor))].slice(0, 3).join(', ')}`
        : 'CISA Known Exploited Vulnerabilities, matched to what you run',
      tone: patch.length ? 'degraded' : ''
    });
    const vendor = vendorGroups(signal.news.ok, 1)[0];
    if (vendor) list.push({ label: `${vendor.vendor} announced`, value: '', note: vendor.items[0].title });
    return list;
  });
</script>

<section id="overview" class="today" aria-labelledby="today-title">
  <h2 id="today-title" class="sr-only">Today</h2>
  {#if signal.notice}<div id="notice" class="notice" role="status">{signal.notice}</div>{/if}
  {#if signal.updateNotice}<div id="update-notice" class="notice" role="status">
      {signal.updateNotice}
    </div>{/if}
  <Breaking />
  <div id="health"><Cards {cards} size="dashboard" label="Today at a glance" /></div>
  <div id="weather-alerts" class="alerts">
    {#if weather.phase === 'error'}
      <p class="fine">NWS alerts could not be checked.</p>
    {:else if weather.forecast && !weather.forecast.alerts?.available}
      <p class="fine">
        NWS alerts unavailable. This does not mean there are no alerts. Check weather.gov for official
        guidance.
      </p>
    {/if}
    {#each weather.forecast?.alerts?.items || [] as alert, i (i)}
      <details class="alert">
        <summary>{alert.event} · {alert.severity}</summary>
        <p>{alert.headline}</p>
        <p>{alert.description}</p>
        <p>{alert.instruction}</p>
      </details>
    {/each}
  </div>
</section>

<style>
  .today {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .notice {
    padding: 14px 20px;
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--elevation-1);
    font-weight: 600;
  }
  .alert {
    background: var(--surface);
    border-radius: var(--radius-lg);
    box-shadow: inset 0 0 0 3px var(--band-attention);
    padding: 14px 20px;
  }
  .alert summary {
    cursor: pointer;
    font-weight: 600;
  }
</style>
