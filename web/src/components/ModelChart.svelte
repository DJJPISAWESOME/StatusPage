<!--
  ECMWF AIFS against NOAA AIGFS for the next 48 hours, as two lines (solid and dashed, so they
  differ without color). Gaps in data stay gaps. On the Board a "now" marker moves along the
  time axis.
-->
<script lang="ts">
  import Chart from './Chart.svelte';
  import type { ModelSeries } from '$lib/weather';
  import type { Tokens } from '$lib/charts';

  let {
    series,
    start,
    timeZone,
    now = null,
    height = '240px',
    big = false,
    label = '48-hour AI temperature comparison. Exact values are in the table.'
  }: {
    series: ModelSeries[];
    start: number;
    timeZone?: string;
    now?: number | null;
    height?: string;
    big?: boolean;
    label?: string;
  } = $props();

  const hourLabel = (ms: number) =>
    new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', ...(timeZone ? { timeZone } : {}) });

  // Lines differ by dash pattern as well as color, so they read without color too.
  const DASHES = ['solid', 'dashed', 'dotted', [10, 4, 2, 4]] as const;
  const EXTRA = ['#f59e0b', '#34d399', '#f472b6', '#94a3b8'];
  const color = (t: Tokens, i: number) => [t.ink, t.b, t.c, t.d][i] || EXTRA[(i - 4) % EXTRA.length];

  function option(t: Tokens) {
    const values = series
      .flatMap(m => m.points.map(p => p[1]))
      .filter((v): v is number => Number.isFinite(v));
    const low = Math.floor((Math.min(...values) - 3) / 5) * 5,
      high = Math.ceil((Math.max(...values) + 3) / 5) * 5;
    const font = big ? 18 : 12;
    // Precipitation, when the models give it: the hourly mean across models as bars on a second axis.
    const rain = new Map<number, number[]>();
    for (const m of series)
      for (const [time, v] of m.precipitation)
        if (Number.isFinite(v)) rain.set(time, [...(rain.get(time) || []), v as number]);
    const bars = [...rain].map(([time, list]) => [
      time * 1000,
      list.reduce((a, b) => a + b, 0) / list.length
    ]);
    const wet = bars.some(([, v]) => v > 0);
    return {
      textStyle: { fontFamily: t.font, color: t.muted, fontSize: font },
      grid: { left: big ? 64 : 44, right: 24, top: 24, bottom: big ? 44 : 32 },
      tooltip: {
        trigger: 'axis',
        valueFormatter: (v: number) => (Number.isFinite(v) ? `${Math.round(v)}°F` : '—')
      },
      xAxis: {
        type: 'time',
        min: start * 1000,
        max: (start + 48 * 3600) * 1000,
        interval: 12 * 3600 * 1000,
        axisLabel: { color: t.muted, fontSize: font, formatter: (v: number) => hourLabel(v) },
        axisLine: { lineStyle: { color: t.grid } },
        splitLine: { show: false }
      },
      yAxis: [
        {
          type: 'value',
          min: low,
          max: high,
          interval: 5,
          axisLabel: { color: t.muted, fontSize: font, formatter: '{value}°' },
          splitLine: { lineStyle: { color: t.grid } }
        },
        {
          type: 'value',
          show: wet,
          min: 0,
          max: (v: { max: number }) => Math.max(0.2, Math.ceil(v.max * 10) / 10),
          axisLabel: { color: t.muted, fontSize: font, formatter: '{value} in' },
          splitLine: { show: false }
        }
      ],
      series: [
        ...(wet
          ? [
              {
                name: 'Precipitation (model mean)',
                type: 'bar',
                yAxisIndex: 1,
                data: bars,
                barMaxWidth: big ? 10 : 6,
                itemStyle: { color: t.maintenance, opacity: 0.45 },
                tooltip: { valueFormatter: (v: number) => `${v.toFixed(2)} in` }
              }
            ]
          : []),
        ...series.map((m, i) => ({
          name: m.name,
          type: 'line',
          showSymbol: false,
          connectNulls: false,
          data: m.points.map(([time, v]) => [time * 1000, Number.isFinite(v) ? v : null]),
          lineStyle: { width: 3, color: color(t, i), type: DASHES[i % DASHES.length] },
          itemStyle: { color: color(t, i) },
          ...(i === 0 && now !== null
            ? {
                markLine: {
                  symbol: 'none',
                  silent: true,
                  animation: false,
                  lineStyle: { color: t.text, type: 'solid', width: 2 },
                  label: {
                    formatter: `NOW · ${new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })}`,
                    color: t.text,
                    fontSize: font,
                    position: 'insideEndTop'
                  },
                  data: [{ xAxis: now }]
                }
              }
            : {})
        }))
      ]
    };
  }
</script>

<Chart {option} {label} {height} class="model-chart" />
