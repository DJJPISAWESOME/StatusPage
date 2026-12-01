<!--
  The AI models' days ahead (up to 15, from shared/ai-outlook.js): each model's daily high as a
  line (ink, then muted colours, with different dashes), and rain and snow as soft bars (the
  models' mean). Days where the models split are marked under the axis.
-->
<script lang="ts">
  import type { OutlookRow } from '$shared/ai-outlook.js';
  import Chart from './Chart.svelte';
  import type { Tokens } from '$lib/charts';

  let {
    rows,
    names,
    height = '280px',
    big = false,
    label = 'Daily highs from each AI model, with rain and snow. The numbers are listed beside the chart.'
  }: { rows: OutlookRow[]; names: string[]; height?: string; big?: boolean; label?: string } = $props();

  const DASHES = ['solid', 'dashed', 'dotted', [10, 4, 2, 4]] as const;
  const mean = (values: (number | null | undefined)[]) => {
    const known = values.filter((v): v is number => Number.isFinite(v));
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0;
  };

  function option(t: Tokens) {
    const font = big ? t.px(18, 12) : 12;
    const colours = [t.ink, t.b, t.c, t.d];
    const days = rows.map(r => r.weekday);
    // Fewer gridlines when the chart is short, so the axis labels never crowd.
    const ticks = big && t.height && t.height < t.px(260) ? 3 : 5;
    const rain = rows.map(r => mean(r.models.map(m => m?.precipitation)));
    const snow = rows.map(r => mean(r.models.map(m => m?.snowfall)));
    return {
      textStyle: { fontFamily: t.font, color: t.muted, fontSize: font },
      grid: big
        ? { left: t.px(64), right: t.px(76), top: t.px(16), bottom: t.px(60) }
        : { left: 40, right: 46, top: 16, bottom: 44 },
      tooltip: { trigger: 'axis' },
      xAxis: {
        type: 'category',
        data: days,
        axisLine: { lineStyle: { color: t.grid } },
        axisTick: { show: false },
        axisLabel: {
          color: t.muted,
          fontSize: font,
          // A dot under days the models disagree about.
          formatter: (value: string, i: number) =>
            rows[i]?.agreement === 'Models split' ? `${value}\n•` : value
        }
      },
      yAxis: [
        {
          type: 'value',
          splitNumber: ticks,
          scale: true,
          axisLabel: { color: t.muted, fontSize: font, formatter: '{value}°' },
          splitLine: { lineStyle: { color: t.grid } }
        },
        {
          type: 'value',
          splitNumber: ticks,
          min: 0,
          max: (v: { max: number }) => Math.max(0.5, Math.ceil(v.max * 4) / 4),
          axisLabel: { color: t.muted, fontSize: font, formatter: '{value} in' },
          splitLine: { show: false }
        }
      ],
      series: [
        {
          name: 'Rain (model mean)',
          type: 'bar',
          yAxisIndex: 1,
          stack: 'wet',
          data: rain,
          barMaxWidth: big ? t.px(26) : 14,
          itemStyle: { color: t.maintenance, opacity: 0.45, borderRadius: 4 },
          tooltip: { valueFormatter: (v: number) => `${v.toFixed(2)} in` }
        },
        {
          name: 'Snow (model mean)',
          type: 'bar',
          yAxisIndex: 1,
          stack: 'wet',
          data: snow,
          barMaxWidth: big ? t.px(26) : 14,
          itemStyle: { color: t.unknown, opacity: 0.6, borderRadius: 4 },
          tooltip: { valueFormatter: (v: number) => `${v.toFixed(1)} in` }
        },
        ...names.map((name, m) => ({
          name,
          type: 'line',
          showSymbol: false,
          connectNulls: false,
          data: rows.map(r => (r.models[m] ? Math.round(r.models[m]!.high) : null)),
          lineStyle: {
            width: big ? t.px(3, 2) : 3,
            color: colours[m % colours.length],
            type: DASHES[m % DASHES.length]
          },
          itemStyle: { color: colours[m % colours.length] },
          tooltip: { valueFormatter: (v: number) => (Number.isFinite(v) ? `${v}°` : '—') }
        }))
      ]
    };
  }
</script>

<Chart {option} {label} {height} class="outlook-chart" />
