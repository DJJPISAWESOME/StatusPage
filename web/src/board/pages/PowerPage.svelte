<!--
  Power: shown only while Rhode Island Energy reports outages in Warren and Bristol (or while
  testing it). The official affected-customer count, per town, and a local map with markers.
  A regional total is not proof that a particular address has lost power.
-->
<script lang="ts">
  import { WARREN } from '$shared/board-weather.js';
  import { useSignal } from '$lib/signal.svelte';
  import { tiles, markers } from '$lib/power-map';
  import { round } from '$lib/format';
  import { useFrame } from '$lib/board/frame.svelte';
  import { powerSentence } from '$lib/sentences/power';
  import Sentence from '../../components/Sentence.svelte';
  import Cards from '../../components/Cards.svelte';

  let { test }: { test: boolean } = $props();
  const { power } = useSignal();
  const report = $derived(power.data || {});
  const pins = $derived(markers(report.locations));
  let tilesFailed = $state(false);
  const said = $derived(powerSentence(power.data, test));
  const frame = useFrame();
  $effect(() => frame.set(said.field));
  const checked = $derived(
    report.checkedAt
      ? new Date(report.checkedAt).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: WARREN.timezone
        })
      : 'unavailable'
  );
</script>

<div class="layout">
  <div class="details">
    <Sentence size="board-small" kicker={said.kicker} headline={said.headline} detail={said.detail} />
    <p class="tv-power-count sr-only">
      {report.available ? `${round(report.count)} customers affected` : 'Status unavailable'}
    </p>
    <Cards
      label="Outages by town"
      size="compact"
      columns={Math.max(2, (report.towns?.length || 0) + 1)}
      cards={[
        ...(report.towns || []).map((town: { name: string; count: number }) => ({
          label: town.name,
          value: round(town.count),
          note: 'customers affected'
        })),
        { label: 'Last checked', value: checked, note: 'Rhode Island Energy' }
      ]}
    />
    <a class="link" href="https://outagemap.rienergy.com/OMAP" target="_blank" rel="noopener noreferrer">
      Open Rhode Island Energy map ↗
    </a>
  </div>
  <section class="map-panel" aria-label="Warren and Bristol outage map">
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
          <span
            class="pin"
            style:left={`${pin.left}%`}
            style:top={`${pin.top}%`}
            title={`${pin.town}: ${pin.count} customers affected`}
          >
            {pin.count}
          </span>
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
      <a
        class="attribution"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
      >
        © OpenStreetMap contributors
      </a>
    </div>
  </section>
</div>

<style>
  .layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: 40px;
    align-items: center;
  }
  .details {
    display: flex;
    flex-direction: column;
    gap: 32px;
  }
  .link {
    font-size: 24px;
    font-weight: 600;
    color: inherit;
  }
  .map-panel {
    border-radius: var(--radius-xl);
    overflow: hidden;
    background: var(--on-field-card);
  }
  .map {
    position: relative;
    overflow: hidden;
    aspect-ratio: 3 / 2;
  }
  .picture {
    position: absolute;
    inset: 0;
  }
  .map img {
    position: absolute;
    filter: grayscale(0.6) sepia(0.15);
  }
  .pin {
    position: absolute;
    transform: translate(-50%, -50%);
    min-width: 2.2em;
    padding: 4px 12px;
    border-radius: var(--radius-pill);
    background: #1b1407;
    color: #fff;
    font-size: 22px;
    font-weight: 700;
    text-align: center;
  }
  .status,
  .tile-error {
    position: absolute;
    left: 16px;
    top: 16px;
    margin: 0;
    background: rgb(255 255 255 / 0.85);
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    font-size: 18px;
  }
  .tile-error {
    top: auto;
    bottom: 48px;
  }
  .attribution {
    position: absolute;
    right: 8px;
    bottom: 8px;
    background: rgb(255 255 255 / 0.85);
    padding: 0 8px;
    font-size: 14px;
    color: #1b1407;
  }
  @media (max-width: 1100px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
