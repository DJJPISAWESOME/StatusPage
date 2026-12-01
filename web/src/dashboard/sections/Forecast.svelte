<!--
  A look ahead: the two AI models side by side (chart plus exact values), the 7-day outlook, the
  next 12 hours, model run details, and sky and air.
-->
<script lang="ts">
  import { disagreement } from '$shared/policy.js';
  import { weatherInfo } from '$shared/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { modelSeries, hasValues, daylight } from '$lib/weather';
  import { age, num, stamp } from '$lib/format';
  import Panel from '../../components/Panel.svelte';
  import Badge from '../../components/Badge.svelte';
  import Metric from '../../components/Metric.svelte';
  import ModelChart from '../../components/ModelChart.svelte';
  import OutlookChart from '../../components/OutlookChart.svelte';
  import { modelDays, outlookSummary, dayName } from '$shared/ai-outlook.js';
  import WeatherIcon from '../../components/WeatherIcon.svelte';
  import ScrollRegion from '../../components/ScrollRegion.svelte';

  const { weather } = useSignal();
  const forecast = $derived(weather.forecast);
  const tz = $derived(weather.timezone);
  const start = $derived(forecast ? Math.floor(Date.now() / 3600000) * 3600 : 0);
  const series = $derived(modelSeries(forecast?.models || [], start));
  const rows = $derived(
    Array.from({ length: 17 }, (_, i) => start + i * 3 * 3600).map(t => ({
      t,
      values: series.map(m => m.points.find(p => p[0] === t)?.[1])
    }))
  );
  const daily = $derived(forecast?.conditions?.daily);
  const hourly = $derived(forecast?.conditions?.hourly);
  const next12 = $derived(
    ((hourly?.time || []) as number[])
      .map((t, i) => [t, i])
      .filter(([t]) => t >= Date.now() / 1000)
      .slice(0, 12)
  );
  const delta = $derived(forecast ? disagreement(forecast.models) : null);
  // The AI outlook for the days ahead, with plain-language lines (shared/ai-outlook.js).
  const outlook = $derived(modelDays(forecast?.models || [], tz));
  const lines = $derived(outlookSummary(outlook, Date.now(), 5));
  const time = (s: unknown) =>
    Number.isFinite(s)
      ? new Date((s as number) * 1000).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: tz
        })
      : '—';

  function runInfo(model: {
    name: string;
    available: boolean;
    fetchedAt?: string;
    metadata?: Record<string, unknown>;
  }) {
    const m = model.metadata;
    const initialized = Number(m?.last_run_initialisation_time),
      available = Number(m?.last_run_availability_time),
      interval = Number(m?.update_interval_seconds);
    const overdue =
      Number.isFinite(available) && interval > 0 && Date.now() / 1000 - available > interval * 2 + 1200;
    return `${model.name}: ${model.available ? 'available' : 'unavailable'} · fetched ${stamp(model.fetchedAt)} · latest provider run ${Number.isFinite(initialized) && initialized > 0 ? stamp(initialized * 1000) : 'unavailable'}${overdue ? ' · provider update overdue' : ''}`;
  }
</script>

<section id="forecast" class="section" aria-labelledby="forecast-title">
  <div class="heading">
    <div>
      <span class="eyebrow">A LOOK AHEAD</span>
      <h2 id="forecast-title">Two models. More perspective.</h2>
    </div>
    <Badge>AI WEATHER MODELS</Badge>
  </div>
  <div class="grid">
    <Panel title="Temperature outlook" level={3}>
      {#snippet badge()}
        <div class="legend" aria-hidden="true"><span class="a">AIFS</span><span class="b">AIGFS</span></div>
      {/snippet}
      <p class="fine">Next 48 hours · °F · local forecast time</p>
      <div id="forecast-chart">
        {#if !forecast}
          <p class="muted">
            {weather.phase === 'error'
              ? 'Forecast unavailable. Retry by selecting your location.'
              : 'Waiting for model forecasts…'}
          </p>
        {:else if !hasValues(series)}
          <p class="muted">AI model forecasts are unavailable. No synthetic forecast is displayed.</p>
        {:else}
          <ModelChart {series} {start} timeZone={tz} />
        {/if}
      </div>
      {#if forecast}
        <div class="notes">
          {#each series as m (m.name)}
            <p>
              <strong>{m.name}</strong>
              {m.available ? `· ${m.kind} · fetched ${age(m.fetchedAt)}` : '· unavailable'}
            </p>
          {/each}
        </div>
        <details>
          <summary>View forecast values</summary>
          <ScrollRegion id="forecast-table" label="Forecast values table">
            <table>
              <thead>
                <tr>
                  <th>Local time</th>{#each series as m (m.name)}<th>{m.name}</th>{/each}
                </tr>
              </thead>
              <tbody>
                {#each rows as row (row.t)}
                  <tr>
                    <th>
                      {new Date(row.t * 1000).toLocaleString([], {
                        weekday: 'short',
                        hour: 'numeric',
                        timeZone: tz
                      })}
                    </th>
                    {#each row.values as v, i (i)}<td>{num(v, '°F')}</td>{/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </ScrollRegion>
        </details>
      {/if}
      <p class="fine">
        Independent model predictions, not a confidence interval. Hourly values may be interpolated.
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> ·
        <a
          href="https://www.ecmwf.int/en/forecasts/dataset/aifs-machine-learning-data"
          target="_blank"
          rel="noopener noreferrer"
        >
          ECMWF
        </a>
        ·
        <a
          href="https://www.emc.ncep.noaa.gov/emc/pages/numerical_forecast_systems/gfs.php"
          target="_blank"
          rel="noopener noreferrer"
        >
          NOAA
        </a>
        ·
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
          CC BY 4.0
        </a>
      </p>
    </Panel>
    <Panel title="The next few days" level={3}>
      <div id="daily-forecast" class="days">
        {#each ((daily?.time || []) as number[]).slice(0, 7) as day, i (day)}
          <div class="daily-row">
            <span>
              {i === 0
                ? 'Today'
                : new Date(day * 1000).toLocaleDateString([], { weekday: 'short', timeZone: tz })}
            </span>
            <WeatherIcon code={daily.weather_code?.[i]} size={32} />
            <span class="fine">{weatherInfo(daily.weather_code?.[i]).label}</span>
            <span>{num(daily.precipitation_probability_max?.[i], '% rain')}</span>
            <span>
              <strong>{num(daily.temperature_2m_max?.[i], '°')}</strong>
              <small>{num(daily.temperature_2m_min?.[i], '°')}</small>
            </span>
          </div>
        {:else}
          <p class="muted">
            {forecast || weather.phase === 'error' ? 'Daily forecast unavailable.' : 'Loading outlook…'}
          </p>
        {/each}
      </div>
      <p class="fine">Local best-match forecast. Separate from the AI comparison.</p>
    </Panel>
  </div>
  {#if outlook.length}
    <Panel id="ai-outlook" eyebrow="AI WEATHER OUTLOOK" title={`The next ${outlook.length} days`} level={3}>
      <ul class="lines">
        {#each lines as line, i (i)}<li class="tone-{line.tone}">{line.text}.</li>{/each}
      </ul>
      <OutlookChart rows={outlook} names={series.map(m => m.name)} />
      <details>
        <summary>View daily values</summary>
        <ScrollRegion label="AI outlook by day">
          <table>
            <thead>
              <tr>
                <th>Day</th>
                {#each series as m (m.name)}<th>{m.name} high</th>{/each}
                <th>Rain</th>
                <th>Snow</th>
                <th>Agreement</th>
              </tr>
            </thead>
            <tbody>
              {#each outlook as row (row.date)}
                <tr>
                  <th>{dayName(row)}</th>
                  {#each row.models as d, i (i)}<td>{d ? num(d.high, '°') : '—'}</td>{/each}
                  <td>{row.models.map(d => (d ? num(d.precipitation, '', 2) : '—')).join(' / ')} in</td>
                  <td>{row.models.map(d => (d ? num(d.snowfall, '', 1) : '—')).join(' / ')} in</td>
                  <td>{row.agreement}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </ScrollRegion>
      </details>
    </Panel>
  {/if}
  {#if forecast}
    <div class="grid">
      <Panel id="local-outlook" title="The next 12 hours" level={3}>
        {#if next12.length}
          <ScrollRegion label="Hourly weather table">
            <table>
              <thead>
                <tr><th>Local time</th><th>Rain chance</th><th>Precipitation</th><th>Gusts</th></tr>
              </thead>
              <tbody>
                {#each next12 as [t, i] (t)}
                  <tr>
                    <td>{time(t)}</td>
                    <td>{num(hourly.precipitation_probability?.[i], '%')}</td>
                    <td>{num(hourly.precipitation?.[i], ' in', 2)}</td>
                    <td>{num(hourly.wind_gusts_10m?.[i], ' mph')}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </ScrollRegion>
        {:else}<p class="fine">Hourly precipitation and gust forecasts are unavailable.</p>{/if}
        <p class="fine">
          {delta === null
            ? 'Model disagreement unavailable.'
            : `Largest aligned model temperature difference in 48 hours: ${delta.toFixed(1)}°F${delta >= 5 ? ' · substantial disagreement' : ''}. This is not a probability or confidence interval.`}
        </p>
        {#each forecast.models || [] as model (model.name)}<p class="fine">{runInfo(model)}</p>{/each}
        <p class="fine">
          Run metadata is eventually consistent and does not identify every point in a seamless forecast.
          Hourly values may be interpolated.
        </p>
      </Panel>
      <Panel id="sky-panel" eyebrow="SKY & AIR" title="Sun, UV and rain" level={3}>
        <div class="metrics">
          <Metric label="Sunrise" value={time(daily?.sunrise?.[0])} />
          <Metric label="Sunset" value={time(daily?.sunset?.[0])} />
          <Metric label="Daylight" value={daylight(daily?.daylight_duration?.[0])} />
          <Metric label="UV max today" value={num(daily?.uv_index_max?.[0], '', 1)} />
          <Metric label="Rain today" value={num(daily?.precipitation_sum?.[0], ' in', 2)} />
          <Metric label="Gusts up to" value={num(daily?.wind_gusts_10m_max?.[0], ' mph')} />
        </div>
      </Panel>
    </div>
  {/if}
</section>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .eyebrow {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  h2 {
    font-size: var(--text-xl);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
    gap: var(--space-5);
  }
  .lines {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--text-md);
    font-weight: 600;
  }
  .lines .tone-split::before {
    content: '≠ ';
  }
  .legend {
    display: flex;
    gap: var(--space-3);
    font-size: var(--text-xs);
  }
  .legend span::before {
    content: '';
    display: inline-block;
    width: 18px;
    margin-right: var(--space-1);
    vertical-align: middle;
    border-top: 3px solid var(--chart-a);
  }
  .legend .b::before {
    border-top: 3px dashed var(--chart-b);
  }
  .notes {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  summary {
    cursor: pointer;
  }
  .days {
    display: flex;
    flex-direction: column;
  }
  .daily-row {
    display: grid;
    grid-template-columns: 4em 36px minmax(0, 1fr) 5.5em 5em;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
    border-bottom: 1px solid var(--border);
  }
  .daily-row small {
    color: var(--text-muted);
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: var(--space-2);
  }
  @media (max-width: 1000px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
