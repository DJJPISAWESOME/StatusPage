<!--
  Power: shown only while Rhode Island Energy reports outages in Warren and Bristol (or while
  testing it). The official affected-customer count, per town, and a local map with markers.
  A regional total is not proof that a particular address has lost power.
-->
<script lang="ts">
  import { WARREN } from '$legacy/board-weather.js';
  import { useSignal } from '$lib/signal.svelte';
  import { tiles, markers } from '$lib/power-map';
  import { round } from '$lib/format';
  import PageHeader from '../../components/PageHeader.svelte';

  let { test }: { test: boolean } = $props();
  const { power } = useSignal();
  const report = $derived(power.data || {});
  const pins = $derived(markers(report.locations));
  let tilesFailed = $state(false);
</script>

<PageHeader
  title="Warren & Bristol power"
  subtitle={test ? 'TEST VIEW · live data when available · no simulated outages' : 'Rhode Island Energy · local outage report'}
/>
<div class="layout">
  <aside class="details">
    <span class="kicker">{test ? 'POWER CHANNEL PREVIEW' : 'LOCAL OUTAGE REPORT'}</span>
    <p class="count tv-power-count">{report.available ? `${round(report.count)} customers affected` : 'Status unavailable'}</p>
    <p class="region">Warren & Bristol, RI</p>
    {#each report.towns || [] as town (town.name)}<p class="town">{town.name} · {round(town.count)} affected</p>{/each}
    <p class="muted">
      Last checked {report.checkedAt
        ? new Date(report.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: WARREN.timezone })
        : 'unavailable'}
    </p>
    <p class="muted">
      {report.available && report.count === 0
        ? 'No outages reported in these two towns.'
        : 'Utility reports may be delayed. Markers show approximate outage locations, not individual homes.'}
    </p>
    <a class="button" href="https://outagemap.rienergy.com/OMAP" target="_blank" rel="noopener noreferrer">Open Rhode Island Energy map ↗</a>
  </aside>
  <section class="map-panel" aria-label="Warren and Bristol outage map">
    <div class="toolbar">WARREN / BRISTOL · RHODE ISLAND ENERGY</div>
    <div class="map tv-local-map">
      <div
        class="picture"
        role="img"
        aria-label={report.locationsAvailable
          ? `${report.locations?.length || 0} reported outage locations in Warren and Bristol`
          : 'Outage locations unavailable; map is for geographic reference'}
      >
      {#each tiles() as tile (tile.src)}
        <img
          alt=""
          draggable="false"
          referrerpolicy="strict-origin-when-cross-origin"
          src={tile.src}
          style:left={`${tile.left}%`}
          style:top={`${tile.top}%`}
          style:width={`${tile.width}%`}
          style:height={`${tile.height}%`}
          onerror={() => (tilesFailed = true)}
        />
      {/each}
      {#each pins as pin, i (i)}
        <span class="pin" style:left={`${pin.left}%`} style:top={`${pin.top}%`} title={`${pin.town}: ${pin.count} customers affected`}
          >{pin.count}</span
        >
      {/each}
      </div>
      <p class="status">
        {!report.locationsAvailable
          ? 'Outage locations unavailable'
          : report.count === 0
            ? 'No local outages reported'
            : '● Customers affected at each reported location'}
      </p>
      {#if tilesFailed}<p class="tile-error">Street map unavailable · use the official map link</p>{/if}
      <a class="attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
        >© OpenStreetMap contributors</a
      >
    </div>
  </section>
</div>

<style>
  .layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: var(--space-5);
  }
  .details {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .kicker {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  .count {
    font-size: var(--text-2xl);
    font-weight: var(--weight-bold);
  }
  .region,
  .town {
    font-size: var(--text-lg);
  }
  .map-panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .toolbar {
    padding: var(--space-2) var(--space-4);
    background: var(--surface-2);
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
  }
  .map {
    position: relative;
    flex: 1;
    overflow: hidden;
    background: var(--surface-2);
    aspect-ratio: 3 / 2;
    max-height: 100%;
  }
  .picture {
    position: absolute;
    inset: 0;
  }
  .map img {
    position: absolute;
    filter: grayscale(0.4) brightness(0.85);
  }
  .pin {
    position: absolute;
    transform: translate(-50%, -50%);
    min-width: 2.2em;
    padding: 2px var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--status-outage);
    color: #0b0e14;
    font-weight: var(--weight-bold);
    text-align: center;
    box-shadow: 0 0 0 4px rgb(248 113 113 / 0.35);
  }
  .status,
  .tile-error {
    position: absolute;
    left: var(--space-3);
    top: var(--space-3);
    background: var(--surface);
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-sm);
  }
  .tile-error {
    top: auto;
    bottom: var(--space-6);
  }
  .attribution {
    position: absolute;
    right: var(--space-2);
    bottom: var(--space-2);
    background: var(--surface);
    padding: 0 var(--space-2);
    font-size: var(--text-xs);
  }
  @media (max-width: 1100px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
