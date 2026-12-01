<!--
  Seven days of Cloudflare Radar reports as lanes: each of our networks, our upstreams, and North
  America. Outages are bars from start to end (or now, while open); route leaks and possible
  hijacks are diamonds at first detection. Lane geometry comes from timelineLanes() in
  shared/network-board.js; the reports themselves are listed as text below the chart.
-->
<script lang="ts">
  import { timelineLanes, WINDOW } from '$shared/network-board.js';
  import Chart from './Chart.svelte';
  import type { Tokens } from '$lib/charts';
  import type { Json } from '$lib/api';

  let { report, now, days }: { report: Json; now: number; days: string[] } = $props();
  const lanes = $derived(timelineLanes(report, now));

  function option(t: Tokens) {
    const from = now - WINDOW;
    const items = lanes.flatMap((lane: Json, y: number) =>
      lane.items.map((item: Json) => ({
        value: [y, from + item.left * WINDOW, from + (item.left + item.width) * WINDOW],
        kind: item.kind,
        open: item.open,
        label: item.label
      }))
    );
    const notes = lanes.flatMap((lane: Json, y: number) =>
      lane.pending ? [{ y, text: 'Not yet announced' }] : lane.items.length ? [] : [{ y, text: 'No reports' }]
    );
    return {
      textStyle: { fontFamily: t.font, fontSize: t.px(20, 13) },
      grid: { left: t.px(380), right: t.px(28), top: t.px(8), bottom: t.px(40) },
      tooltip: { formatter: (p: { data: { label?: string } }) => p.data.label || '' },
      xAxis: {
        type: 'time',
        min: from,
        max: now,
        splitNumber: 7,
        axisLabel: {
          color: t.muted,
          fontSize: t.px(18, 12),
          formatter: (v: number) =>
            Math.abs(v - now) < 3600000
              ? 'Now'
              : days[Math.max(0, Math.min(6, Math.floor((v - from) / 86400000)))]
        },
        splitLine: { show: true, lineStyle: { color: t.grid } }
      },
      yAxis: {
        type: 'category',
        inverse: true,
        // Two-line labels need about 56 design pixels a lane; a shorter chart shows names only.
        data: lanes.map((lane: Json) =>
          (t.height - t.px(48)) / Math.max(1, lanes.length) >= t.px(56)
            ? `{title|${lane.title}}\n{detail|${lane.detail}}`
            : `{title|${lane.title}}`
        ),
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: {
          width: t.px(360),
          overflow: 'truncate',
          rich: {
            title: {
              color: t.text,
              fontSize: t.px(20, 13),
              fontWeight: 600,
              width: t.px(360),
              overflow: 'truncate'
            },
            detail: { color: t.muted, fontSize: t.px(16, 12), width: t.px(360), overflow: 'truncate' }
          }
        }
      },
      series: [
        {
          type: 'custom',
          encode: { x: [1, 2], y: 0 },
          data: items,
          renderItem: (
            params: Json,
            api: {
              value: (i: number) => number;
              coord: (v: number[]) => number[];
              size: (v: number[]) => number[];
            }
          ) => {
            const item = items[params.dataIndex];
            const start = api.coord([api.value(1), api.value(0)]);
            const end = api.coord([api.value(2), api.value(0)]);
            const height = api.size([0, 1])[1] * 0.42;
            const color = item.kind === 'bar' ? (item.open ? t.outage : t.degraded) : t.b;
            if (item.kind === 'bar')
              return {
                type: 'rect',
                shape: {
                  x: start[0],
                  y: start[1] - height / 2,
                  width: Math.max(4, end[0] - start[0]),
                  height,
                  r: 4
                },
                style: { fill: color }
              };
            const r = height / 2;
            return {
              type: 'polygon',
              shape: {
                points: [
                  [start[0], start[1] - r],
                  [start[0] + r, start[1]],
                  [start[0], start[1] + r],
                  [start[0] - r, start[1]]
                ]
              },
              style: { fill: color, stroke: t.text, lineWidth: 1 }
            };
          }
        },
        {
          type: 'custom',
          silent: true,
          data: notes.map((n: Json) => [n.y]),
          renderItem: (params: Json, api: { coord: (v: number[]) => number[] }) => {
            const note = notes[params.dataIndex];
            const [x, y] = api.coord([from + WINDOW / 2, note.y]);
            return {
              type: 'text',
              style: {
                text: note.text,
                x,
                y,
                fill: t.faint,
                fontSize: t.px(18, 12),
                align: 'center',
                verticalAlign: 'middle'
              }
            };
          }
        }
      ]
    };
  }
</script>

<section class="timeline net-timeline" aria-label="Routing events in the last 7 days">
  <ul class="sr-only">
    {#each lanes as lane (lane.title)}
      <li class="net-lane" class:net-lane-pending={lane.pending}>
        {lane.title} · {lane.detail}: {lane.pending
          ? 'Not yet announced'
          : lane.items.length
            ? lane.items.map((i: Json) => i.label).join('; ')
            : 'No reports'}
      </li>
    {/each}
  </ul>
  <!-- The chart fills whatever height the page gives the timeline. -->
  <div class="plot">
    <Chart
      {option}
      height="100%"
      label="Routing events in the last 7 days by network. Each lane is listed in text."
    />
  </div>
  <p class="legend">
    <span><i class="bar"></i>Outage</span>
    <span><i class="mark"></i>Route leak or possible hijack</span>
    <span><i class="bar open"></i>Still open</span>
  </p>
</section>

<style>
  /* Board sizes in its design pixel (--u). */
  .timeline {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 8);
    min-height: 0;
    background: rgb(255 255 255 / 0.7);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 16) calc(var(--u) * 24);
  }
  .plot {
    flex: 1;
    min-height: calc(var(--u) * 160);
    display: flex;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--u) * 24);
    margin: 0;
    font-size: max(14px, calc(var(--u) * 18));
    color: var(--text-muted);
  }
  .legend span {
    display: inline-flex;
    gap: calc(var(--u) * 8);
    align-items: center;
  }
  .legend i {
    display: inline-block;
    width: 1.2em;
    height: 0.55em;
    border-radius: 3px;
    background: var(--status-degraded);
  }
  .legend .open {
    background: var(--status-outage);
  }
  .legend .mark {
    width: 0.65em;
    height: 0.65em;
    transform: rotate(45deg);
    background: var(--chart-b);
  }
</style>
