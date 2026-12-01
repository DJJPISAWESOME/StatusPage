<!--
  Latency samples as bars, newest on the right. Lost replies are full-height bars in the outage
  color, so a loss reads as a gap in service, not as a fast reply.
-->
<script lang="ts">
  import Chart from './Chart.svelte';
  import type { Tokens } from '$lib/charts';

  let {
    samples,
    height = '90px',
    big = false
  }: { samples: { at: number; ms: number | null }[]; height?: string; big?: boolean } = $props();

  function option(t: Tokens) {
    const recent = samples.slice(-40);
    const top = Math.max(50, ...recent.map(s => s.ms ?? 0));
    return {
      grid: { left: big ? 56 : 36, right: 8, top: 8, bottom: 4 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${Math.round(v)} ms` },
      xAxis: { type: 'category', show: false, data: recent.map(s => s.at) },
      yAxis: {
        type: 'value',
        max: Math.ceil(top / 50) * 50,
        splitNumber: 2,
        axisLabel: { color: t.muted, fontSize: big ? 16 : 10, formatter: '{value}' },
        splitLine: { lineStyle: { color: t.grid } }
      },
      series: [
        {
          type: 'bar',
          barCategoryGap: '25%',
          data: recent.map(s =>
            Number.isFinite(s.ms)
              ? { value: s.ms, itemStyle: { color: t.a } }
              : { value: Math.ceil(top / 50) * 50, itemStyle: { color: t.outage, opacity: 0.5 } }
          )
        }
      ]
    };
  }
</script>

<Chart
  {option}
  {height}
  label="Latency to Signal, newest on the right. Exact numbers are listed beside it."
/>
