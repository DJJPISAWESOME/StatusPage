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

  function option(t: Tokens) {
    const values = series.flatMap(m => m.points.map(p => p[1])).filter((v): v is number => Number.isFinite(v));
    const low = Math.floor((Math.min(...values) - 3) / 5) * 5,
      high = Math.ceil((Math.max(...values) + 3) / 5) * 5;
    const font = big ? 18 : 12;
    return {
      textStyle: { fontFamily: t.font, color: t.muted, fontSize: font },
      grid: { left: big ? 64 : 44, right: 24, top: 24, bottom: big ? 44 : 32 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => (Number.isFinite(v) ? `${Math.round(v)}°F` : '—') },
      xAxis: {
        type: 'time',
        min: start * 1000,
        max: (start + 48 * 3600) * 1000,
        interval: 12 * 3600 * 1000,
        axisLabel: { color: t.muted, fontSize: font, formatter: (v: number) => hourLabel(v) },
        axisLine: { lineStyle: { color: t.grid } },
        splitLine: { show: false }
      },
      yAxis: {
        type: 'value',
        min: low,
        max: high,
        interval: 5,
        axisLabel: { color: t.muted, fontSize: font, formatter: '{value}°' },
        splitLine: { lineStyle: { color: t.grid } }
      },
      series: series.map((m, i) => ({
        name: m.name,
        type: 'line',
        showSymbol: false,
        connectNulls: false,
        data: m.points.map(([time, v]) => [time * 1000, Number.isFinite(v) ? v : null]),
        lineStyle: { width: big ? 4 : 2.5, color: i ? t.b : t.a, type: i ? 'dashed' : 'solid' },
        itemStyle: { color: i ? t.b : t.a },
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
    };
  }
</script>

<Chart {option} {label} {height} class="model-chart" />
