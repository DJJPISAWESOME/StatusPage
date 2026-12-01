<!--
  Weather for Warren, RI in five pages, each one sentence on the colour of the sky ("41° and
  snowing.") with cards for the facts: right now, hour by hour, the AI weather outlook, the
  week ahead, and alerts & sky (NWS alerts, air quality, UV and sun times).
-->
<script lang="ts">
  import {
    WARREN,
    currentHour,
    localDayIndex,
    localConditions,
    weatherEffect,
    restOfDay,
    weekWatch
  } from '$shared/board-weather.js';
  import { weatherInfo } from '$shared/weather-icons.js';
  import { useSignal } from '$lib/signal.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import {
    skyOf,
    nowHeadline,
    weatherKicker,
    todayDetail,
    hoursHeadline,
    outlookHeadline,
    weekHeadline
  } from '$lib/sentences/weather';
  import { round } from '$lib/format';
  import { modelSeries, compass, uvLabel, boardAqi, daylight } from '$lib/weather';
  import type { Json } from '$lib/api';
  import { fit } from '$lib/board/fit';
  import Sentence from '../../components/Sentence.svelte';
  import Cards from '../../components/Cards.svelte';
  import WeatherIcon from '../../components/WeatherIcon.svelte';
  import OutlookChart from '../../components/OutlookChart.svelte';
  import { modelDays, outlookSummary, dayName as outlookDay } from '$shared/ai-outlook.js';

  let { page, now }: { page: number; now: number } = $props();
  const { boardWeather } = useSignal();
  const forecast = $derived(boardWeather.forecast);
  const tz = WARREN.timezone;
  const label = (code: unknown) => weatherInfo(code).label;
  const at = (
    stamp: unknown,
    options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
  ) =>
    Number.isFinite(stamp)
      ? new Date((stamp as number) * 1000).toLocaleTimeString([], { ...options, timeZone: tz })
      : '—';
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
  // The AI outlook: each model's days ahead and plain-language lines (shared/ai-outlook.js).
  const outlook = $derived(modelDays(forecast?.models || [], tz, now));
  const summaryLines = $derived(outlookSummary(outlook, now));
  const week = $derived.by(() => {
    if (!daily?.time?.length) return null;
    const first = Math.max(0, day);
    const days = (daily.time as number[])
      .slice(first, first + 7)
      .map((stamp, offset) => ({ stamp, i: first + offset, offset }));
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
  const alerts = $derived((forecast?.alerts?.items || []) as Json[]);
  const fx = $derived(
    Number.isFinite(current.temperature_2m) ? weatherEffect(current.weather_code, current.is_day) : null
  );
  const frame = useFrame();
  $effect(() => frame.set('neutral', skyOf(current.weather_code, current.is_day)));
  // Fixed, seeded positions for the decorative snow or rain.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const FLAKES = Array.from({ length: 60 }, () => ({
    x: Math.round(rnd() * 1920),
    y: Math.round(rnd() * 1080),
    r: 2 + rnd() * 6,
    d: 6 + rnd() * 8
  }));
</script>

{#if fx === 'snow' || fx === 'rain' || fx === 'storm'}
  <svg class="sky fx-{fx}" viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true">
    {#each FLAKES as f, i (i)}
      <circle cx={f.x} cy={f.y} r={fx === 'snow' ? f.r : 1.6} style:--d={`${f.d}s`} />
    {/each}
  </svg>
{/if}

{#if page === 0}
  {#if !Number.isFinite(current.temperature_2m)}
    <Sentence
      kicker={`Weather · ${WARREN.label}`}
      headline="Weather is unavailable."
      detail="The forecast is retried every 15 minutes."
    />
  {:else}
    <div class="say" use:fit>
      <Sentence
        size="board-large"
        kicker={weatherKicker(alerts, 'Warren')}
        headline={nowHeadline(current)}
        detail={todayDetail(daily, day)}
      />
    </div>
    <Cards
      label="Right now"
      columns={6}
      cards={[
        {
          label: 'Feels like',
          value: round(current.apparent_temperature, '°'),
          note: resolved.fallbackFields.length ? 'From this hour’s forecast' : 'Right now'
        },
        {
          label: 'Wind',
          value: `${compass(current.wind_direction_10m)} ${round(current.wind_speed_10m)}`.trim(),
          note: `mph · gusts ${round(current.wind_gusts_10m)}`
        },
        {
          label: 'Humidity',
          value: round(current.relative_humidity_2m, '%'),
          note: `Dew point ${round(current.dew_point_2m, '°')}`
        },
        {
          label: 'Rain chance',
          value: round(daily?.precipitation_probability_max?.[day], '%'),
          note: 'Today'
        },
        {
          label: 'Air quality',
          value: forecast?.air?.available ? String(Math.round(forecast.air.aqi)) : '—',
          note: boardAqi(forecast?.air).replace(/^\d+ · /, '')
        },
        {
          label: 'Sunset',
          value: at(daily?.sunset?.[day]),
          note: `Daylight ${daylight(daily?.daylight_duration?.[day])}`
        }
      ]}
    />
  {/if}
{:else if page === 1}
  <div class="say" use:fit>
    <Sentence
      kicker={`Hour by hour · ${WARREN.label}`}
      headline={hoursHeadline(hours, tz)}
      detail={parts[0]
        ? `${parts[0].name}: ${round(parts[0].temperature, '°')}, ${label(parts[0].code).toLowerCase()}.`
        : ''}
    />
  </div>
  {#if hours.length}
    <ol class="hours" aria-label="The next six hours">
      {#each hours as h (h.t)}
        <li class="hour tv-hour" class:now={h.now} data-hour={h.t} aria-current={h.now ? 'time' : undefined}>
          <span class="label">{h.now ? 'Now' : at(h.t, { hour: 'numeric' })}</span>
          <WeatherIcon code={h.code} size={72} />
          <span class="value">{round(h.temp, '°')}</span>
          <span class="note">{label(h.code)} · {round(h.rain, '%')}</span>
        </li>
      {/each}
    </ol>
  {/if}
{:else if page === 2}
  <div use:fit={'page'}>
    <Sentence
      size="board-compact"
      kicker={`AI weather outlook · ${series.map(m => m.name).join(' and ')}`}
      headline={outlookHeadline(summaryLines)}
      detail={summaryLines
        .slice(1, 3)
        .map(l => `${l.text}.`)
        .join(' ')}
    />
  </div>
  {#if !outlook.length}
    <p class="empty">AI forecasts are unavailable. No substitute model is shown.</p>
  {:else}
    <div class="chart">
      <OutlookChart
        rows={outlook}
        names={series.map(m => m.name)}
        big
        height="100%"
        label="Daily highs from each AI model for the days ahead, with rain and snow. The next days are in the cards below."
      />
    </div>
    <!-- Which line is which: the cards give each day's highs in this order. -->
    <p class="key" aria-hidden="true">
      {#each series as model, i (model.name)}
        <span><i class="line m{i}"></i>{model.name} high</span>
      {/each}
      <span><i class="bar rain"></i>Rain (model mean)</span>
      <span><i class="bar snow"></i>Snow (model mean)</span>
      <span>• Models split</span>
    </p>
    <div class="outlook-cards">
      <Cards
        label="The next days by model"
        size="compact"
        columns={Math.min(6, outlook.length)}
        cards={outlook.slice(0, 6).map(row => ({
          label: outlookDay(row, now),
          value: row.models.map(m => (m ? round(m.high, '°') : '—')).join(' / '),
          note: [
            row.agreement,
            row.snow !== 'no' ? `snow ${row.snow === 'split' ? 'split' : 'likely'}` : '',
            row.rain !== 'no' ? `rain ${row.rain === 'split' ? 'split' : 'likely'}` : ''
          ]
            .filter(Boolean)
            .join(' · '),
          tone: row.agreement === 'Models split' ? 'attention' : ''
        }))}
      />
    </div>
  {/if}
{:else if page === 3}
  {#if !week}
    <Sentence kicker={`The week ahead · ${WARREN.label}`} headline="The daily forecast is unavailable." />
  {:else}
    <div class="say" use:fit>
      <Sentence
        kicker={`The week ahead · ${WARREN.label}`}
        headline={weekHeadline(week.notes)}
        detail={week.notes
          .slice(1, 3)
          .map(n => `${n.title}: ${n.detail}.`)
          .join(' ') ||
          week.notes[0]?.detail ||
          ''}
      />
    </div>
    <ol class="days" aria-label="Seven days">
      {#each week.days as d (d.stamp)}
        <li class="day tv-extended-day" class:today={!d.offset}>
          <span class="label">
            {d.offset
              ? new Date(d.stamp * 1000).toLocaleDateString([], { weekday: 'short', timeZone: tz })
              : 'Today'}
          </span>
          <WeatherIcon code={daily.weather_code?.[d.i]} size={56} />
          <span class="value">{round(d.hi, '°')}<small>{round(d.lo, '°')}</small></span>
          <span class="note">
            {label(daily.weather_code?.[d.i])} · {round(daily.precipitation_probability_max?.[d.i], '%')}
          </span>
        </li>
      {/each}
    </ol>
  {/if}
{:else}
  <div class="say" use:fit>
    <Sentence
      kicker={`Alerts & sky · ${WARREN.label}`}
      headline={alerts.length
        ? `${alerts[0].event}.`
        : forecast?.alerts?.available === false
          ? 'Weather alerts can’t be checked.'
          : 'No weather alerts.'}
      detail={alerts[0]?.headline || 'The National Weather Service has nothing active for Warren.'}
    />
  </div>
  <Cards
    label="Sky and air"
    columns={6}
    cards={[
      {
        label: 'Air quality',
        value: forecast?.air?.available ? `${Math.round(forecast.air.aqi)} AQI` : '—',
        note: boardAqi(forecast?.air).replace(/^\d+ · /, '')
      },
      {
        label: 'UV max today',
        value: uvLabel(daily?.uv_index_max?.[day]).split(' · ')[0],
        note: uvLabel(daily?.uv_index_max?.[day]).split(' · ')[1] || ''
      },
      { label: 'Sunrise', value: at(daily?.sunrise?.[day]), note: '' },
      { label: 'Sunset', value: at(daily?.sunset?.[day]), note: '' },
      { label: 'Daylight', value: daylight(daily?.daylight_duration?.[day]), note: '' },
      { label: 'Rain chance', value: round(daily?.precipitation_probability_max?.[day], '%'), note: 'Today' }
    ]}
  />
{/if}

<p class="foot">
  {forecast?.refreshFailed ? 'Refresh unavailable · showing last received report · ' : ''}Forecast estimates ·
  °F / mph · {forecast?.conditions?.fetchedAt
    ? 'updated ' +
      new Date(forecast.conditions.fetchedAt).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: tz
      })
    : 'update time unavailable'}{alerts.length && page !== 4
    ? ` · ${alerts.map(a => a.event).join(' · ')}`
    : ''}
</p>

<style>
  /* Sizes in the Board's design pixel (--u). */
  .say {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 0;
    position: relative;
    overflow: hidden;
  }
  .empty {
    margin: auto 0;
    font-size: max(18px, calc(var(--u) * 40));
    font-weight: 600;
  }
  .foot {
    margin: 0;
    font-size: max(14px, calc(var(--u) * 19));
    opacity: 0.8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* On a short screen the chart keeps its room; the cards repeat what the chart shows. */
  @container board (max-height: 800px) {
    .outlook-cards {
      display: none;
    }
  }
  .chart {
    flex: 1;
    min-height: calc(var(--u) * 190);
    display: flex;
    background: rgb(255 255 255 / 0.45);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 8) calc(var(--u) * 8) 0;
  }
  .key {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--u) * 6) calc(var(--u) * 28);
    margin: calc(var(--u) * -12) 0 0;
    font-size: max(14px, calc(var(--u) * 18));
  }
  .key span {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--u) * 8);
  }
  .key i {
    display: inline-block;
    width: 1.6em;
  }
  .key .line {
    border-top: 3px solid var(--chart-ink);
  }
  .key .m1 {
    border-top: 3px dashed var(--chart-b);
  }
  .key .m2 {
    border-top: 3px dotted var(--chart-c);
  }
  .key .bar {
    width: 0.7em;
    height: 1em;
    border-radius: 3px;
  }
  .key .rain {
    background: rgb(52 95 156 / 0.45);
  }
  .key .snow {
    background: rgb(107 96 78 / 0.6);
  }
  /* Hours and days are cards too, with a drawn icon. */
  .hours,
  .days {
    display: grid;
    gap: calc(var(--u) * 16);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hours {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .days {
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
  .hour,
  .day {
    background: rgb(255 255 255 / 0.6);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 22) calc(var(--u) * 24);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 6);
    min-width: 0;
  }
  .hour :global(svg),
  .day :global(svg) {
    width: calc(var(--u) * var(--icon, 64));
    height: calc(var(--u) * var(--icon, 64) * 0.875);
  }
  .day {
    --icon: 52;
  }
  .hour.now,
  .day.today {
    background: rgb(255 255 255 / 0.88);
  }
  .label {
    font-size: max(14px, calc(var(--u) * 22));
    font-weight: 600;
    opacity: 0.75;
  }
  .value {
    font-size: max(24px, calc(var(--u) * 52));
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .value small {
    font-size: 0.58em;
    font-weight: 600;
    opacity: 0.75;
    margin-left: 0.2em;
  }
  .note {
    font-size: max(14px, calc(var(--u) * 21));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Decorative snow or rain behind the page. It stops under reduced motion. */
  .sky {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 0;
  }
  .sky circle {
    fill: #fff;
    opacity: 0.7;
    animation: fall var(--d) linear infinite;
  }
  .fx-rain circle,
  .fx-storm circle {
    fill: #45617f;
    opacity: 0.35;
  }
  @keyframes fall {
    from {
      transform: translateY(-1100px);
    }
    to {
      transform: translateY(1100px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sky circle {
      animation: none;
    }
  }
  @media (max-width: 1100px) {
    .hours,
    .days {
      grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    }
    .value {
      font-size: 30px;
    }
    .foot {
      white-space: normal;
    }
  }
</style>
