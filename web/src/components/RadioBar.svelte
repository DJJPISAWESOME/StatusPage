<!--
  The radio controls: station, play/stop, volume, now playing and a link to the station.
  The same component sits at the bottom of the dashboard and in the Board's dock.
-->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  let { board = false }: { board?: boolean } = $props();
  const { radio } = useSignal();
</script>

<div class="radio-bar" class:board aria-label="Radio player" role="group" data-playing={String(radio.active)}>
  <div class="art" aria-hidden="true">
    {radio.stationId === 'river' ? 'r' : '♫'}<span>{radio.station.frequency}</span>
  </div>
  <div class="info">
    <label for="station" class="label">SOUNDTRACK YOUR DAY</label>
    <select
      id="station"
      aria-label="Radio station"
      value={radio.stationId}
      onchange={e => radio.selectStation(e.currentTarget.value)}
    >
      {#each radio.stations as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
    </select>
    <span id="radio-state" class="state" role="status">{radio.message}</span>
  </div>
  <div class="controls">
    <button
      id="radio-play"
      class="play"
      type="button"
      aria-label={radio.active ? 'Stop radio' : 'Play radio'}
      onclick={() => radio.toggle()}
    >
      {radio.active ? 'Ⅱ' : '▶'}
    </button>
    <label class="volume">
      <span aria-hidden="true">◖</span><input
        id="volume"
        aria-label="Radio volume"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={radio.volume}
        oninput={e => radio.setVolume(Number(e.currentTarget.value))}
      />
    </label>
    <a id="station-site" href={radio.station.site} target="_blank" rel="noopener noreferrer" class="link">
      Station ↗
    </a>
    {#if board}
      <div class="equalizer" class:on={radio.playing} aria-hidden="true">
        {#each [0, 1, 2, 3, 4] as i (i)}<i></i>{/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .radio-bar {
    position: sticky;
    bottom: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-5);
    background: var(--surface);
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }
  /* On the Board the radio is a soft pill on the field. */
  .radio-bar.board {
    position: static;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--on-field-card);
    flex-wrap: nowrap;
    padding: 6px 18px 6px 8px;
    font-size: 18px;
  }
  .board .label {
    display: none;
  }
  .board .art {
    width: 44px;
    height: 44px;
    border-radius: 50%;
  }
  .art {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: var(--radius-md);
    background: var(--accent);
    color: var(--on-accent);
    font-weight: var(--weight-bold);
    line-height: 1;
  }
  .art span {
    font-size: 0.65rem;
  }
  .info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .label {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--text-faint);
  }
  select {
    max-width: 220px;
  }
  .state {
    color: var(--text-muted);
    font-size: var(--text-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .play {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 0;
    background: var(--accent);
    color: var(--on-accent);
    font-size: var(--text-md);
    cursor: pointer;
  }
  .volume {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .volume input {
    accent-color: var(--accent);
    width: 96px;
  }
  .link {
    font-size: var(--text-xs);
  }
  .equalizer {
    display: flex;
    gap: 3px;
    align-items: flex-end;
    height: 22px;
  }
  .equalizer i {
    width: 4px;
    height: 4px;
    background: var(--accent);
    border-radius: 1px;
  }
  .equalizer.on i {
    animation: eq 0.9s ease-in-out infinite alternate;
  }
  .equalizer.on i:nth-child(2n) {
    animation-delay: 0.3s;
  }
  .equalizer.on i:nth-child(3n) {
    animation-delay: 0.6s;
  }
  @keyframes eq {
    to {
      height: 22px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .equalizer.on i {
      animation: none;
      height: 12px;
    }
  }
  @media (max-width: 600px) {
    .radio-bar {
      padding: var(--space-2) var(--space-3);
      gap: var(--space-2);
    }
    /* Phones: station, state and play; the volume is the phone's own. */
    .volume,
    .label,
    .link {
      display: none;
    }
  }
</style>
