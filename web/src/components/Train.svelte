<!--
  The train Easter egg: a small steam train crosses the bottom of the screen carrying the services
  that need attention. With reduced motion it pulls in and parks briefly instead of crossing.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { trainCars } from '$legacy/easter-train.js';
  import { useSignal } from '$lib/signal.svelte';
  import { trainKeys, whistle } from '$lib/train';
  import { reducedMotion } from '$lib/format';

  const signal = useSignal();
  let cars = $state<string[] | null>(null);
  let still = $state(false);
  let train = $state<HTMLDivElement>();

  function run() {
    if (cars) return;
    still = reducedMotion();
    cars = trainCars(signal.troubled());
    signal.announcement = 'All aboard! A train is passing by.';
    if (!signal.board || signal.alerts.soundOn) whistle();
  }

  $effect(() => {
    if (signal.trainRuns) untrack(run);
  });

  $effect(() => {
    if (!cars || !train) return;
    const finish = () => (cars = null);
    if (still) {
      const timer = setTimeout(finish, 4000);
      return () => clearTimeout(timer);
    }
    const width = train.getBoundingClientRect().width;
    const ride = train.animate(
      [{ transform: `translateX(${innerWidth}px)` }, { transform: `translateX(${-width - 40}px)` }],
      { duration: Math.max(7000, (innerWidth + width) * 6), easing: 'linear' }
    );
    ride.finished.then(finish, finish);
    return () => ride.cancel();
  });

  onMount(() => {
    const onKey = trainKeys(run);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
</script>

{#if cars}
  <div class="train-egg" class:still aria-hidden="true">
    <div class="train" bind:this={train}>
      <div class="loco">
        <div class="steam">
          {#each [0, 1, 2, 3] as i (i)}<i style:--i={i}></i>{/each}
        </div>
        <svg viewBox="0 0 150 76" class="engine">
          <rect x="10" y="40" width="122" height="16" rx="3" class="frame" />
          <rect x="34" y="22" width="76" height="22" rx="11" class="boiler" />
          <rect x="96" y="8" width="34" height="36" rx="3" class="cab" />
          <rect x="102" y="14" width="12" height="11" rx="2" class="window" />
          <rect x="92" y="4" width="42" height="6" rx="2" class="roof" />
          <path d="M44 22 l-3 -14 h14 l-3 14 z" class="stack" />
          <circle cx="36" cy="33" r="5" class="lamp" />
          <path d="M10 56 l-9 10 h18 z" class="frame" />
          {#each [[30, 9], [56, 11], [84, 11], [118, 9]] as [cx, r] (cx)}
            <g class="wheel"><circle {cx} cy="64" {r} /><circle {cx} cy="64" r="2.5" class="hub" /></g>
          {/each}
          <line x1="62" y1="64" x2="90" y2="64" class="rod" />
        </svg>
      </div>
      {#each cars as name, i (i)}
        <div class="train-car">
          <span>{name}</span>
          <svg viewBox="0 0 100 22" class="car-wheels" preserveAspectRatio="none">
            <circle cx="22" cy="11" r="9" /><circle cx="78" cy="11" r="9" />
          </svg>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .train-egg {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 96px;
    height: 110px;
    pointer-events: none;
    z-index: 50;
    overflow: hidden;
  }
  .train {
    position: absolute;
    bottom: 0;
    display: flex;
    align-items: flex-end;
    gap: 6px;
    width: max-content;
  }
  .still .train {
    right: var(--space-5);
  }
  .loco {
    position: relative;
  }
  .engine {
    width: 150px;
    height: 76px;
  }
  .frame,
  .roof {
    fill: var(--text-muted);
  }
  .boiler,
  .cab {
    fill: var(--accent);
  }
  .window {
    fill: var(--bg);
  }
  .stack {
    fill: var(--text-faint);
  }
  .lamp {
    fill: var(--status-degraded);
  }
  .wheel circle,
  .car-wheels circle {
    fill: var(--surface-3);
    stroke: var(--text-muted);
    stroke-width: 2;
  }
  .wheel .hub {
    fill: var(--text-muted);
  }
  .rod {
    stroke: var(--text-muted);
    stroke-width: 3;
  }
  .steam {
    position: absolute;
    left: 38px;
    top: -30px;
  }
  .steam i {
    position: absolute;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--text-faint);
    opacity: 0;
    animation: puff 1.6s ease-out infinite;
    animation-delay: calc(var(--i) * 0.4s);
  }
  @keyframes puff {
    from {
      opacity: 0.6;
      transform: translate(0, 0) scale(0.6);
    }
    to {
      opacity: 0;
      transform: translate(30px, -30px) scale(1.6);
    }
  }
  .train-car {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 120px;
  }
  .train-car span {
    background: var(--surface-3);
    border: 2px solid var(--accent);
    border-radius: var(--radius-sm);
    padding: var(--space-2);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .car-wheels {
    height: 22px;
    width: 100%;
  }
  @media (prefers-reduced-motion: reduce) {
    .steam i {
      animation: none;
    }
  }
</style>
