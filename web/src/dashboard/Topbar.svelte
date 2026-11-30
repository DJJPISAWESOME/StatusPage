<!-- Today's date, the location, settings, the Board switch and (on small screens) the theme. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { useSignal } from '$lib/signal.svelte';
  let { onsettings, onlocation }: { onsettings: () => void; onlocation: () => void } = $props();
  const signal = useSignal();
  let today = $state('');
  onMount(() => {
    const tick = () =>
      (today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }));
    tick();
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  });
</script>

<header class="topbar">
  <div>
    <span class="label">YOUR DAY, IN VIEW</span>
    <span id="date" class="date">{today}</span>
  </div>
  <div class="actions">
    <button id="mobile-theme" class="button" type="button" aria-label="Switch theme" onclick={() => signal.toggleTheme()}
      >◐</button
    >
    <button id="location-button" class="button" type="button" onclick={onlocation}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6">
        <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
      <span id="location-name">{signal.weather.place?.label || 'Locating…'}</span>
    </button>
    <button id="settings-button" class="button" type="button" aria-label="Dashboard settings" onclick={onsettings}>⚙</button>
    <button
      id="board"
      class="button primary"
      type="button"
      aria-pressed={signal.board}
      onclick={() => signal.setBoard(!signal.board, true)}>↗ Board view</button
    >
  </div>
</header>

<style>
  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-4) var(--space-6);
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .label {
    display: block;
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--text-faint);
  }
  .date {
    font-weight: var(--weight-medium);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  #mobile-theme {
    display: none;
  }
  @media (max-width: 900px) {
    .topbar {
      padding: var(--space-3) var(--space-4);
    }
    #mobile-theme {
      display: inline-flex;
    }
  }
</style>
