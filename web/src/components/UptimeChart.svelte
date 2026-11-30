<!--
  Seven days of uptime per service as a grid: one row per service, one column per day. A cell's
  color is the worst state seen that day; its label is the operational share of confirmed time
  when that was below 100%. Days with no observations stay empty, never green.
-->
<script lang="ts">
  import Chart from './Chart.svelte';
  import type { Tokens } from '$lib/charts';
  import type { DayCell } from '$lib/uptime';

  let {
    rows,
    label,
    big = true
  }: { rows: { name: string; week: string; days: DayCell[] }[]; label: string; big?: boolean } = $props();

  const pct = (v: number) => (v >= 0.9995 ? '100%' : v >= 0.995 ? `${(v * 100).toFixed(1)}%` : `${Math.floor(v * 100)}%`);

  function option(t: Tokens) {
    const color: Record<string, string> = {
      operational: t.operational,
      degraded: t.degraded,
      outage: t.outage,
      maintenance: t.maintenance,
      unknown: t.unknown,
      none: t.surface
    };
    const days = rows[0]?.days.map(d => d.weekday) || [];
    const font = big ? 17 : 12;
    // Rows read top to bottom, so the category axis is reversed.
    const names = rows.map(r => r.name);
    return {
      textStyle: { fontFamily: t.font, fontSize: font },
      grid: { left: big ? 210 : 120, right: big ? 90 : 56, top: big ? 34 : 24, bottom: 4 },
      tooltip: {
        formatter: (p: { data: { cell: DayCell; name: string } }) => {
          const c = p.data.cell;
          return `${p.data.name} · ${c.weekday}<br>${c.uptime === null ? 'No confirmed observations' : `${pct(c.uptime)} operational`} · ${Math.round(c.coverage * 100)}% observed`;
        }
      },
      xAxis: {
        type: 'category',
        position: 'top',
        data: days,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: t.muted, fontSize: font }
      },
      yAxis: [
        {
          type: 'category',
          inverse: true,
          data: names,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: t.text, fontSize: font, width: big ? 190 : 110, overflow: 'truncate' }
        },
        {
          type: 'category',
          inverse: true,
          position: 'right',
          data: rows.map(r => r.week),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: t.muted, fontSize: font, fontFamily: t.font }
        }
      ],
      series: [
        {
          type: 'heatmap',
          data: rows.flatMap((row, y) =>
            row.days.map((cell, x) => ({
              value: [x, y, cell.uptime ?? -1],
              name: row.name,
              cell,
              itemStyle: {
                color: color[cell.worst],
                opacity: cell.worst === 'operational' ? 0.45 : cell.worst === 'none' ? 1 : 0.9,
                borderColor: t.border,
                borderWidth: 2,
                borderRadius: 4
              },
              label: {
                show: cell.uptime !== null && cell.uptime < 0.9995,
                formatter: () => pct(cell.uptime ?? 0),
                color: cell.worst === 'operational' ? t.text : '#0b0e14',
                fontSize: font - 2,
                fontWeight: 600
              }
            }))
          )
        }
      ]
    };
  }
</script>

<Chart {option} {label} height="100%" class="uptime-chart" />
