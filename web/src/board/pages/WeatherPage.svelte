<!--
  Weather for Warren, RI in five pages: local conditions, hour by hour, the AI temperature
  outlook, the week ahead, and alerts, coast & sky. Each page notes when the forecast was updated.
-->
<script lang="ts">
  import {
    WARREN,
    currentHour,
    localDayIndex,
    localConditions,
    weatherEffect,
    restOfDay,
    modelDailyHighs,
    weekWatch
  } from '$legacy/board-weather.js';
  import { weatherInfo } from '$legacy/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { WEATHER_PAGES, CHANNEL_MS } from '$lib/board/engine.svelte';
  import { round } from '$lib/format';
  import { modelSeries, hasValues, compass, uvLabel, boardAqi, daylight } from '$lib/weather';
  import type { Json } from '$lib/api';
  import PageHeader from '../../components/PageHeader.svelte';
  import Metric from '../../components/Metric.svelte';
  import WeatherIcon from '../../components/WeatherIcon.svelte';
  import ModelChart from '../../components/ModelChart.svelte';

  let { page, now }: { page: number; now: number } = $props();
  const { boardWeather } = useSignal();
  const forecast = $derived(boardWeather.forecast);
  const tz = WARREN.timezone;
  const label = (code: unknown) => weatherInfo(code).label;
  const at = (stamp: unknown, options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }) =>
    Number.isFinite(stamp) ? new Date((stamp as number) * 1000).toLocaleTimeString([], { ...options, timeZone: tz }) : '—';
  const daily = $derived(forecast?.conditions?.daily);
  const day = $derived(localDayIndex(daily?.time, tz, now));
  // Re-read the containing hour as the clock moves (the "now" card and readings follow it).
  const hour = $derived(Math.floor(now / 3600000));
  const resolved = $derived((void hour, localConditions(forecast?.conditions, now)));
  const current = $derived(resolved.current);
  const parts = $derived(forecast ? restOfDay(forecast.conditions.hourly, now) : []);
  const hours = $derived.by(() => {
    const hourly = forecast?.conditions?.hourly;
    return ((hourly?.time || []) as number[])
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t >= hour * 3600)
      .slice(0, 6)
      .map(({ t, i }) => ({
        t,
        now: currentHour(t, now),
        code: hourly.weather_code?.[i] ?? hourly.weathercode?.[i],
        temp: hourly.temperature_2m?.[i],
        rain: hourly.precipitation_probability?.[i],
        wind: hourly.wind_speed_10m?.[i]
      }));
  });
  const start = $derived(hour * 3600);
  const series = $derived(modelSeries(forecast?.models || [], start));
  const highs = $derived(modelDailyHighs(forecast?.models || [], tz, now));
  const week = $derived.by(() => {
    if (!daily?.time?.length) return null;
    const first = Math.max(0, day);
    const days = (daily.time as number[]).slice(first, first + 7).map((stamp, offset) => ({ stamp, i: first + offset, offset }));
    const lows = days.map(d => daily.temperature_2m_min?.[d.i]).filter(Number.isFinite),
      tops = days.map(d => daily.temperature_2m_max?.[d.i]).filter(Number.isFinite);
    const floor = Math.floor((Math.min(...lows, 50) - 3) / 5) * 5,
      ceiling = Math.ceil((Math.max(...tops, 50) + 3) / 5) * 5;
    const scale = (v: number) => ((v - floor) / (ceiling - floor)) * 100;
    const pick = (key: string) => days.map(d => daily[key]?.[d.i]);
    return {
      days: days.map(d => {
        const lo = daily.temperature_2m_min?.[d.i],
          hi = daily.temperature_2m_max?.[d.i];
        return {
          ...d,
          lo,
          hi,
          left: Number.isFinite(lo) && Number.isFinite(hi) ? scale(lo) : 0,
          width: Number.isFinite(lo) && Number.isFinite(hi) ? Math.max(2, scale(hi) - scale(lo)) : 0
        };
      }),
      notes: weekWatch({
        ...daily,
        time: days.map(d => d.stamp),
        wind_gusts_10m_max: pick('wind_gusts_10m_max'),
        temperature_2m_min: pick('temperature_2m_min'),
        precipitation_probability_max: pick('precipitation_probability_max'),
        precipitation_sum: pick('precipitation_sum'),
        uv_index_max: pick('uv_index_max')
      })
    };
  });
  const coast = $derived(boardWeather.coast);
  const tides = $derived(
    ((coast?.tides?.predictions || []) as Json[]).filter(p => Date.parse(p.at) > now).slice(0, 4)
  );
  const waves = $derived.by(() => {
    const marine = coast?.marine?.hourly,
      s = Math.floor(now / 1000);
    const index = ((marine?.time || []) as number[]).findIndex(t => t + 3600 > s);
    if (index < 0) return null;
    const next = ((marine.time || []) as number[])
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t >= s && t < s + 86400)
      .map(({ i }) => marine.wave_height?.[i])
      .filter(Number.isFinite);
    const max = Math.max(...next);
    return [
      ['Now', round(marine.wave_height?.[index], ' ft')],
      ['Period', round(marine.wave_period?.[index], ' s')],
      ['Next 24 h max', Number.isFinite(max) ? `${max.toFixed(1)} ft` : '—']
    ];
  });
  const alerts = $derived((forecast?.alerts?.items || []) as Json[]);
  const effect = $derived(Number.isFinite(current.temperature_2m) ? weatherEffect(current.weather_code, current.is_day) : null);
</script>

<PageHeader title={WEATHER_PAGES[page]} subtitle={WARREN.label} />

{#if page === 0}
  {#if !Number.isFinite(current.temperature_2m)}
    <p class="empty">Local conditions are unavailable.</p>
  {:else}
    {#if effect}<div class="effects fx-{effect}" aria-hidden="true">{#each Array.from({ length: 16 }, (_, i) => i) as i (i)}<i style:--i={i}></i>{/each}</div>{/if}
    {#if resolved.fallbackFields.length}<p class="muted">Some details use this hour’s forecast where current readings are unavailable.</p>{/if}
    <div class="current">
      <div class="hero">
        <span class="kicker">RIGHT NOW · WARREN, RI</span>
        <div class="temp">{round(current.temperature_2m, '°')}</div>
        <WeatherIcon code={current.weather_code} size={128} />
        <h2>{label(current.weather_code)}</h2>
        <p class="muted">Feels like {round(current.apparent_temperature, '°F')}</p>
        <div class="range">
          <Metric label="Today’s high" value={round(daily?.temperature_2m_max?.[day], '°')} />
          <Metric label="Today’s low" value={round(daily?.temperature_2m_min?.[day], '°')} />
        </div>
      </div>
      <div class="metrics current-metrics">
        <Metric label="Wind" value={`${compass(current.wind_direction_10m)} ${round(current.wind_speed_10m, ' mph')}`.trim()} />
        <Metric label="Wind gusts" value={round(current.wind_gusts_10m, ' mph')} />
        <Metric label="Humidity" value={round(current.relative_humidity_2m, '%')} />
        <Metric label="Dew point" value={round(current.dew_point_2m, '°F')} />
        <Metric label="Pressure" value={Number.isFinite(current.pressure_msl) ? `${(current.pressure_msl * 0.02953).toFixed(2)} in` : '—'} />
        <Metric label="Visibility" value={Number.isFinite(current.visibility) ? `${Math.min(10, Math.round(current.visibility / 1609.34))} mi` : '—'} />
        <Metric label="UV index" value={uvLabel(current.uv_index)} />
        <Metric label="Cloud cover" value={round(current.cloud_cover, '%')} />
        <Metric label="Today’s rain chance" value={round(daily?.precipitation_probability_max?.[day], '%')} />
      </div>
      {#if parts.length}
        <aside class="box">
          <h3>Rest of today & tomorrow</h3>
          {#each parts as part, i (i)}
            <div class="part">
              <span>{part.tomorrow ? `Tomorrow ${part.name.toLowerCase()}` : part.name}</span>
              <b>{label(part.code)}</b>
              <strong>{round(part.temperature, '°')}</strong>
              <small>{round(part.rain, '%')} rain</small>
            </div>
          {/each}
        </aside>
      {/if}
    </div>
    <div class="metrics four">
      <Metric label="Sunrise" value={at(daily?.sunrise?.[day])} />
      <Metric label="Sunset" value={at(daily?.sunset?.[day])} />
      <Metric label="Daylight" value={daylight(daily?.daylight_duration?.[day])} />
      <Metric label="Air quality (US AQI)" value={boardAqi(forecast?.air)} />
    </div>
  {/if}
{:else if page === 1}
  {#if !hours.length}
    <p class="empty">Hourly forecast is unavailable.</p>
  {:else}
    <div class="hours">
      {#each hours as h (h.t)}
        <article class="hour tv-hour" class:now={h.now} data-hour={h.t} aria-current={h.now ? 'time' : undefined}>
          <span class="kicker">{h.now ? 'NOW' : 'FORECAST'}</span>
          <h2>{at(h.t, { hour: 'numeric' })}</h2>
          <WeatherIcon code={h.code} size={112} />
          <strong class="big">{round(h.temp, '°')}</strong>
          <p>{label(h.code)}</p>
          <span>{round(h.rain, '%')} precip.</span>
          <small>Wind {round(h.wind, ' mph')}</small>
        </article>
      {/each}
    </div>
  {/if}
{:else if page === 2}
  <div class="legend" aria-hidden="true">
    {#each series as m, i (m.name)}
      <span class="m{i}">{m.name} · {m.available && m.points.some(p => Number.isFinite(p[1])) ? '48-hour forecast' : 'unavailable'}</span>
    {/each}
  </div>
  {#if !hasValues(series)}
    <p class="empty">AI forecasts are unavailable. No substitute model is shown.</p>
  {:else}
    <div class="chart">
      <ModelChart
        {series}
        {start}
        timeZone={tz}
        {now}
        big
        height="100%"
        label="Temperature forecast over the next 48 hours from ECMWF AIFS and NOAA AIGFS. Daily highs are in the table below."
      />
    </div>
    {#if highs.length}
      <table class="highs">
        <thead><tr><th>Daily high</th>{#each series as m, i (m.name)}<th class="m{i}">{m.name}</th>{/each}<th>Agreement</th></tr></thead>
        <tbody>
          {#each highs as row (row.date)}
            <tr>
              <th>{row.weekday}</th>
              {#each row.highs as v, i (i)}<td>{round(v, '°')}</td>{/each}
              <td class="agree-{row.agreement.toLowerCase().replace(/\s+/g, '-')}"
                >{row.gap === null ? row.agreement : `${row.agreement} · ${Math.round(row.gap)}°`}</td
              >
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    <p class="muted">
      Independent AI models · lines show predicted temperatures, not a confidence range. Gaps mean missing data. Hourly values may be
      interpolated.
    </p>
  {/if}
{:else if page === 3}
  {#if !week}
    <p class="empty">Daily forecast is unavailable.</p>
  {:else}
    <div class="week">
      <div class="days">
        {#each week.days as d (d.stamp)}
          <article class="day tv-extended-day" class:today={!d.offset}>
            <h2>{d.offset ? new Date(d.stamp * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz }) : 'Today'}</h2>
            <WeatherIcon code={daily.weather_code?.[d.i]} size={56} />
            <p>{label(daily.weather_code?.[d.i])}</p>
            <span class="lo">{round(d.lo, '°')}</span>
            <span class="bar"><i style:left={`${d.left}%`} style:width={`${d.width}%`}></i></span>
            <strong>{round(d.hi, '°')}</strong>
            <small
              >{round(daily.precipitation_probability_max?.[d.i], '%')} rain{daily.precipitation_sum?.[d.i] >= 0.05
                ? ` · ${daily.precipitation_sum[d.i].toFixed(2)} in`
                : ''}</small
            >
            <small>gusts {round(daily.wind_gusts_10m_max?.[d.i], ' mph')}</small>
          </article>
        {/each}
      </div>
      <aside class="box">
        <h3>Watch for</h3>
        {#each week.notes as note (note.title)}
          <div class="note"><b>{note.title}</b><span>{note.detail}</span></div>
        {:else}<p class="muted">Nothing unusual in the week ahead.</p>{/each}
      </aside>
    </div>
  {/if}
{:else}
  <div class="coast">
    <section class="box">
      <h3>National Weather Service</h3>
      {#each alerts.slice(0, 3) as alert, i (i)}
        <article class="alert">
          <b>{alert.event}</b>
          <span>{alert.headline || ''}</span>
          <small
            >{[
              alert.severity,
              alert.expires
                ? `until ${new Date(alert.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz })}`
                : null
            ]
              .filter(Boolean)
              .join(' · ')}</small
          >
        </article>
      {:else}
        <p class="muted">{forecast?.alerts?.available === false ? 'Weather alerts could not be checked.' : 'No active alerts for Warren, RI.'}</p>
      {/each}
    </section>
    <section class="box">
      <h3>Tides · {coast?.tides?.station?.name || 'Providence'} station</h3>
      {#if tides.length}
        <div class="cells">
          {#each tides as p (p.at)}
            <div class="cell tide-{p.type}">
              <small>{p.type === 'high' ? 'High tide' : 'Low tide'}</small>
              <b>{new Date(p.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })}</b>
              <span>{p.height.toFixed(1)} ft · {new Date(p.at).toLocaleDateString([], { weekday: 'short', timeZone: tz })}</span>
            </div>
          {/each}
        </div>
      {:else}<p class="muted">Tide predictions are unavailable right now.</p>{/if}
    </section>
    <section class="box">
      <h3>Narragansett Bay · waves</h3>
      {#if waves}
        <div class="cells">{#each waves as [name, value] (name)}<div class="cell"><small>{name}</small><b>{value}</b></div>{/each}</div>
      {:else}<p class="muted">Coastal forecast is unavailable right now.</p>{/if}
    </section>
    <section class="box">
      <h3>Sky & air</h3>
      <div class="cells">
        {#each [['Air quality', forecast?.air?.available ? `${Math.round(forecast.air.aqi)} AQI` : '—'], ['UV max today', round(daily?.uv_index_max?.[day])], ['Sunrise', at(daily?.sunrise?.[day])], ['Sunset', at(daily?.sunset?.[day])]] as [name, value] (name)}
          <div class="cell"><small>{name}</small><b>{value}</b></div>
        {/each}
      </div>
    </section>
  </div>
{/if}

{#if alerts.length && page !== 4}
  <p class="alert-line">WEATHER ALERT · {alerts.slice(0, 2).map(a => a.event).join(' · ')}</p>
{:else if forecast?.alerts?.available === false}
  <p class="muted">Weather alerts could not be checked.</p>
{/if}
<p class="muted foot">
  {forecast?.refreshFailed ? 'Refresh unavailable · showing last received report · ' : ''}Forecast estimates · °F / mph · {forecast?.conditions?.fetchedAt
    ? 'updated ' + new Date(forecast.conditions.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })
    : 'update time unavailable'} · pages change every {CHANNEL_MS / WEATHER_PAGES.length / 1000} seconds
</p>

<style>
  .empty {
    font-size: var(--text-lg);
    color: var(--text-muted);
  }
  .kicker {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  .current {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
  .hero,
  .box {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .temp {
    font-size: 6rem;
    font-weight: var(--weight-bold);
    line-height: 1;
  }
  .range,
  .metrics {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }
  .current-metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-content: start;
  }
  .metrics.four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  h3 {
    font-size: var(--text-sm);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
    text-transform: uppercase;
  }
  .part {
    display: grid;
    grid-template-columns: 1.4fr 1.2fr auto auto;
    gap: var(--space-2);
    align-items: baseline;
    padding: var(--space-1) 0;
    border-bottom: 1px solid var(--border);
  }
  .part b {
    font-weight: var(--weight-regular);
    color: var(--text-muted);
  }
  .part small {
    color: var(--text-muted);
  }
  .hours {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .hour {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    text-align: center;
  }
  .hour.now {
    border-color: var(--accent);
  }
  .big {
    font-size: var(--text-3xl);
  }
  .legend {
    display: flex;
    gap: var(--space-5);
  }
  .legend span::before,
  .highs th.m0::before,
  .highs th.m1::before {
    content: '';
    display: inline-block;
    width: 28px;
    margin-right: var(--space-2);
    vertical-align: middle;
    border-top: 4px solid var(--chart-a);
  }
  .legend .m1::before,
  .highs th.m1::before {
    border-top: 4px dashed var(--chart-b);
  }
  .chart {
    flex: 1;
    min-height: 260px;
    display: flex;
  }
  .highs th,
  .highs td {
    font-size: var(--text-md);
  }
  .agree-close {
    color: var(--status-operational);
  }
  .agree-uncertain {
    color: var(--status-degraded);
  }
  .week {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 2.4fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
  .days {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .day {
    display: grid;
    grid-template-columns: 9rem 56px minmax(0, 1fr) 3rem minmax(0, 1.4fr) 3rem 9rem 7rem;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-4);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .day.today {
    border-color: var(--accent);
  }
  .day h2 {
    font-size: var(--text-md);
  }
  .day small,
  .lo {
    color: var(--text-muted);
  }
  .bar {
    position: relative;
    height: 8px;
    background: var(--surface-3);
    border-radius: 4px;
  }
  .bar i {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--chart-a), var(--status-degraded));
  }
  .note {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
  }
  .coast {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-4);
  }
  .cells {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: var(--space-2);
  }
  .cell {
    display: flex;
    flex-direction: column;
    background: var(--surface-2);
    border-radius: var(--radius-md);
    padding: var(--space-3);
  }
  .cell small,
  .cell span {
    color: var(--text-muted);
  }
  .cell b {
    font-size: var(--text-lg);
  }
  .alert {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) 0;
  }
  .alert-line {
    color: var(--status-degraded);
    font-weight: var(--weight-bold);
  }
  .foot {
    font-size: var(--text-sm);
  }
  /* Decorative conditions behind the current page. */
  .effects {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    z-index: 0;
  }
  .effects i {
    position: absolute;
    top: -10%;
    left: calc(var(--i) * 6.3%);
    width: 2px;
    height: 40px;
    opacity: 0;
  }
  .fx-rain i,
  .fx-storm i {
    background: linear-gradient(transparent, #79cfff);
    opacity: 0.35;
    animation: fall 1.1s linear infinite;
    animation-delay: calc(var(--i) * -0.13s);
  }
  .fx-snow i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #e4f4ff;
    opacity: 0.5;
    animation: fall 7s linear infinite;
    animation-delay: calc(var(--i) * -0.45s);
  }
  @keyframes fall {
    to {
      transform: translateY(110vh);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .effects i {
      animation: none;
    }
  }
  @media (max-width: 1100px) {
    .current,
    .week,
    .coast {
      grid-template-columns: 1fr;
    }
    .hours {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .day {
      grid-template-columns: 1fr auto;
    }
  }
</style>
