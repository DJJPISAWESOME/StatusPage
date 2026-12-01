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
  import { fit } from '$lib/board/fit';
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
    <div class="say" use:fit>
      <Sentence size="board-small" kicker={said.kicker} headline={said.headline} detail={said.detail} />
    </div>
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
  /* Sizes in the Board's design pixel (--u). */
  .layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: calc(var(--u) * 40);
  }
  .details {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 28);
    min-height: 0;
  }
  .say {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    overflow: hidden;
  }
  .link {
    font-size: max(15px, calc(var(--u) * 24));
    font-weight: 600;
    color: inherit;
    align-self: flex-start;
  }
  .link:hover {
    text-decoration-thickness: 3px;
  }
  .map-panel {
    align-self: center;
    width: 100%;
    max-height: 100%;
    border-radius: var(--radius-xl);
    overflow: hidden;
    background: var(--on-field-card);
  }
  .map {
    position: relative;
    overflow: hidden;
    aspect-ratio: 3 / 2;
    max-height: 100%;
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
    padding: calc(var(--u) * 4) calc(var(--u) * 12);
    border-radius: var(--radius-pill);
    background: #1b1407;
    color: #fff;
    font-size: max(14px, calc(var(--u) * 22));
    font-weight: 700;
    text-align: center;
    box-shadow: 0 0 0 calc(var(--u) * 4) rgb(255 255 255 / 0.8);
  }
  .status,
  .tile-error {
    position: absolute;
    left: calc(var(--u) * 16);
    bottom: calc(var(--u) * 16);
    margin: 0;
    background: rgb(255 255 255 / 0.9);
    color: #1b1407;
    padding: calc(var(--u) * 6) calc(var(--u) * 14);
    border-radius: var(--radius-pill);
    font-size: max(13px, calc(var(--u) * 18));
  }
  .tile-error {
    bottom: auto;
    top: calc(var(--u) * 16);
  }
  .attribution {
    position: absolute;
    right: 8px;
    top: 8px;
    background: rgb(255 255 255 / 0.9);
    padding: 0 8px;
    border-radius: 4px;
    font-size: max(12px, calc(var(--u) * 14));
    color: #1b1407;
  }
  @media (max-width: 1100px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
