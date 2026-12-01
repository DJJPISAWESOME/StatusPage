<!-- The big picture: clock, notices, breaking news, service pulse and local weather. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { useSignal } from '$lib/signal.svelte';
  import { age, num } from '$lib/format';
  import { aqiLabel } from '$legacy/dashboard-extras.js';
  import { weatherInfo } from '$legacy/weather-icons.js';
  import Panel from '../../components/Panel.svelte';
  import Badge from '../../components/Badge.svelte';
  import Metric from '../../components/Metric.svelte';
  import WeatherIcon from '../../components/WeatherIcon.svelte';
  import Breaking from '../parts/Breaking.svelte';

  const signal = useSignal();
  const { status, weather } = signal;
  let clock = $state('—');
  onMount(() => {
    const tick = () => (clock = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    tick();
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  });

  const counts = $derived(status.counts);
  const loaded = $derived(status.services.length > 0);
  const title = $derived(
    !loaded
      ? 'Getting the picture.'
      : counts.issues
        ? `${counts.issues} signal${counts.issues === 1 ? '' : 's'} to watch.`
        : counts.unknown
          ? 'Quiet, with a few unknowns.'
          : 'Everything is looking good.'
  );
  const badgeText = $derived(
    !loaded ? 'Awaiting data' : counts.issues ? 'Attention needed' : counts.unknown ? 'Partial visibility' : 'All operational'
  );
  const tone = $derived(!loaded ? 'neutral' : counts.issues ? 'degraded' : counts.unknown ? 'unknown' : 'operational');
  const current = $derived(weather.forecast?.conditions?.current || {});
  const conditions = $derived(weather.forecast?.conditions);
</script>

<section id="overview" class="overview" aria-labelledby="overview-title">
  <div class="heading">
    <div>
      <span class="eyebrow">THE BIG PICTURE</span>
      <h1 id="overview-title">A little clarity.<br /><span>For everything running.</span></h1>
    </div>
    <div class="clock"><span id="clock">{clock}</span><span class="fine">LOCAL TIME</span></div>
  </div>
  {#if signal.notice}<div id="notice" class="notice" role="status">{signal.notice}</div>{/if}
  {#if signal.updateNotice}<div id="update-notice" class="notice" role="status">{signal.updateNotice}</div>{/if}
  <Breaking />
  <div class="grid">
    <Panel id="health" eyebrow="SERVICE PULSE" title={title}>
      {#snippet badge()}<Badge {tone} id="health-badge">{badgeText}</Badge>{/snippet}
      <p class="muted">
        {counts.healthy} operational · {counts.issues} reporting issues or maintenance · {counts.unknown} unconfirmed. Open
        a service for context.
      </p>
      <div class="stats">
        <Metric label="Operational" value={loaded ? counts.healthy : '—'} tone="ok" />
        <Metric label="Need attention" value={loaded ? counts.issues : '—'} tone={counts.issues ? 'bad' : ''} />
        <Metric label="Unconfirmed" value={loaded ? counts.unknown : '—'} />
      </div>
      {#snippet footer()}
        <span id="last-updated">{status.updatedAt ? `Checked ${age(status.updatedAt, status.now)}` : 'Waiting for first check'}</span>
        <a href="#services">View services ↗</a>
      {/snippet}
    </Panel>
    <Panel id="weather" eyebrow="OUTSIDE YOUR WINDOW" title={weather.place?.label || 'Local weather'}>
      <p class="muted" id="location-source">{weather.sourceLabel}</p>
      <div class="now">
        <WeatherIcon code={current.weather_code} size={72} />
        <span id="temperature" class="temperature">{num(current.temperature_2m)}<small>°F</small></span>
        <span id="weather-condition"
          >{weather.phase === 'loading'
            ? 'Updating forecast…'
            : weather.phase === 'error'
              ? 'Weather unavailable'
              : weatherInfo(current.weather_code).label}</span
        >
      </div>
      <div class="metrics">
        <Metric label="Feels like" value={num(current.apparent_temperature, '°')} />
        <Metric label="Wind" value={num(current.wind_speed_10m, ' mph')} />
        <Metric label="Humidity" value={num(current.relative_humidity_2m, '%')} />
      </div>
      <div id="weather-more" class="metrics">
        <Metric label="Gusts" value={num(current.wind_gusts_10m, ' mph')} />
        <Metric label="Dew point" value={num(current.dew_point_2m, '°')} />
        <Metric label="Pressure" value={num(current.pressure_msl, ' hPa')} />
        <Metric label="Visibility" value={Number.isFinite(current.visibility) ? `${num(current.visibility / 1609.34, '', 1)} mi` : '—'} />
        <Metric label="UV index" value={num(current.uv_index, '', 1)} />
        <Metric label="Air quality" value={weather.forecast?.air?.available ? aqiLabel(weather.forecast.air.aqi) : 'Unavailable'} />
      </div>
      {#snippet footer()}
        <span
          >{weather.phase === 'error'
            ? 'Could not retrieve forecast'
            : conditions?.error || (conditions ? `Model estimate · fetched ${age(conditions.fetchedAt)}` : 'Model estimate, not observation')}</span
        >
        <a href="#forecast">Explore forecast ↗</a>
      {/snippet}
    </Panel>
  </div>
  <div id="weather-alerts" class="alerts">
    {#if weather.phase === 'error'}
      <p class="fine">NWS alerts could not be checked.</p>
    {:else if weather.forecast && !weather.forecast.alerts?.available}
      <p class="fine">NWS alerts unavailable. This does not mean there are no alerts. Check weather.gov for official guidance.</p>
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
  .overview {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: var(--space-4);
  }
  .eyebrow {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  h1 {
    font-size: var(--text-3xl);
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  h1 span {
    color: var(--text-muted);
  }
  .clock {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  #clock {
    font-size: var(--text-2xl);
    font-variant-numeric: tabular-nums;
  }
  .notice {
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    background: var(--tint-maintenance);
    border: 1px solid var(--border);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
    gap: var(--space-5);
  }
  .stats,
  .metrics {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-2);
  }
  .now {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    flex-wrap: wrap;
  }
  .temperature {
    font-size: var(--text-3xl);
    font-weight: var(--weight-bold);
  }
  .temperature small {
    font-size: var(--text-md);
    color: var(--text-muted);
  }
  .alert {
    background: var(--tint-degraded);
    border-radius: var(--radius-md);
    padding: var(--space-3) var(--space-4);
  }
  .alert summary {
    cursor: pointer;
    font-weight: var(--weight-medium);
  }
  @media (max-width: 600px) {
    h1 {
      font-size: var(--text-2xl);
    }
    .heading {
      flex-direction: column;
      align-items: flex-start;
    }
    .clock {
      align-items: flex-start;
    }
  }
</style>
