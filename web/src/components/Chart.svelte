<!--
  An ECharts chart that follows the design tokens, resizes with its box and respects reduced
  motion. `option` is a function of the current tokens so colors track the theme. The chart is a
  picture for sighted viewers (role="img" with a label); every chart in Signal has its numbers in
  text or a table nearby.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { echarts, tokens, type ChartOption, type Tokens } from '$lib/charts';
  import { reducedMotion } from '$lib/format';

  let {
    option,
    label,
    height = '240px',
    class: className = '',
    onready
  }: {
    option: (t: Tokens) => ChartOption;
    label: string;
    height?: string;
    class?: string;
    onready?: (chart: echarts.EChartsType) => void;
  } = $props();

  let box: HTMLDivElement;
  let chart: echarts.EChartsType | null = null;

  function paint() {
    if (!chart) return;
    const animate = !reducedMotion();
    chart.setOption(
      { animation: animate, animationDuration: animate ? 600 : 0, ...option(tokens(box)) },
      true
    );
  }

  onMount(() => {
    chart = echarts.init(box, null, { renderer: 'svg' });
    paint();
    onready?.(chart);
    // A new size can mean a new design pixel (the Board) or a box too short for every label, so
    // the option is rebuilt when either changes.
    const sizing = () => {
      const t = tokens(box);
      return `${t.u}:${t.height}`;
    };
    let last = sizing();
    const resize = new ResizeObserver(() => {
      chart?.resize();
      if (sizing() !== last) {
        last = sizing();
        paint();
      }
    });
    resize.observe(box);
    // Repaint when the theme changes (data-theme on <html>).
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
      chart?.dispose();
      chart = null;
    };
  });

  $effect(() => {
    // Re-run when the option function's inputs change.
    void option;
    paint();
  });
</script>

<div class="chart {className}" role="img" aria-label={label} bind:this={box} style:height></div>

<style>
  .chart {
    width: 100%;
    min-width: 0;
  }
</style>
