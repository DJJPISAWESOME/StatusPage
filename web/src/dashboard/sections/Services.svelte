<!-- Every followed service: search, filters, favorites and a details dialog per service. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { effective, statusLabel } from '$lib/stores/status.svelte';
  import { RANK } from '$lib/format';
  import { store } from '$lib/storage';
  import StatusDot from '../../components/StatusDot.svelte';

  let { onservice }: { onservice: (id: string) => void } = $props();
  const signal = useSignal();
  const { status } = signal;
  const FILTERS = [
    ['all', 'All services'],
    ['attention', 'Attention'],
    ['applications', 'Applications'],
    ['infrastructure', 'Infrastructure'],
    ['favorites', 'Starred']
  ];
  let filter = $state('all');
  let search = $state('');
  let expanded = $state(false);
  const saved = store.get<string[]>('favorites', []);
  let favorites = $state<string[]>(Array.isArray(saved) ? saved : []);

  const query = $derived(search.trim().toLowerCase());
  const rows = $derived(
    status.services
      .filter(
        s =>
          (filter === 'all' ||
            (filter === 'attention' && effective(s, status.now) !== 'operational') ||
            (filter === 'favorites' && favorites.includes(s.id)) ||
            filter === s.category) &&
          `${s.name} ${statusLabel(s, status.now)}`.toLowerCase().includes(query)
      )
      .sort(
        (a, b) =>
          RANK[effective(a, status.now)] - RANK[effective(b, status.now)] || a.name.localeCompare(b.name)
      )
  );
  const limited = $derived(filter === 'all' && !query && !expanded);
  const shown = $derived(limited ? rows.slice(0, 12) : rows);

  function star(id: string) {
    favorites = favorites.includes(id) ? favorites.filter(x => x !== id) : [...favorites, id];
    store.set('favorites', favorites);
  }
  const mark = (name: string) =>
    name
      .replace(/[^a-z0-9]/gi, '')
      .slice(0, 2)
      .toUpperCase();
</script>

<section id="services" class="section" aria-labelledby="services-title">
  <div class="heading">
    <div>
      <span class="eyebrow">KEEP AN EYE ON WHAT MATTERS</span>
      <h2 id="services-title">
        Your services <span id="service-total" class="count">{status.services.length || '—'}</span>
      </h2>
    </div>
    <label class="search">
      <span aria-hidden="true">⌕</span><input
        id="service-search"
        type="search"
        placeholder="Find a service…"
        aria-label="Find a service"
        bind:value={search}
      />
    </label>
  </div>
  <div class="filters">
    <div class="segmented" role="group" aria-label="Service filter">
      {#each FILTERS as [id, name] (id)}
        <button type="button" aria-pressed={filter === id} onclick={() => (filter = id)}>{name}</button>
      {/each}
    </div>
    <span class="fine">Configure coverage in settings</span>
  </div>
  <div id="service-grid" class="grid" aria-live="polite">
    {#if !status.raw}
      <p class="muted">Loading the service directory…</p>
    {:else}
      {#each shown as s (s.id)}
        {@const state = effective(s, status.now)}
        <article class="service-card">
          <span class="mark" aria-hidden="true">{mark(s.name)}</span>
          <button
            type="button"
            class="service-open"
            aria-label={`${s.name}: ${statusLabel(s, status.now)}. View details`}
            onclick={() => onservice(s.id)}
          >
            <span class="name">{s.name}</span>
            <span class="state s-{state}"><StatusDot {state} /> {statusLabel(s, status.now)}</span>
          </button>
          <button
            type="button"
            class="star"
            aria-label={`Star ${s.name}`}
            aria-pressed={favorites.includes(s.id)}
            onclick={() => star(s.id)}
          >
            {favorites.includes(s.id) ? '★' : '☆'}
          </button>
        </article>
      {:else}
        <p class="muted">No services match this view. Try another filter.</p>
      {/each}
    {/if}
  </div>
  {#if filter === 'all' && !query && rows.length > 12}
    <button id="services-more" class="button more" type="button" onclick={() => (expanded = !expanded)}>
      {expanded ? 'Show fewer services' : `Show all ${rows.length} services ↓`}
    </button>
  {/if}
</section>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: var(--space-4);
    flex-wrap: wrap;
  }
  .eyebrow {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  h2 {
    font-size: var(--text-xl);
  }
  .count {
    color: var(--text-muted);
    font-weight: var(--weight-regular);
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .filters {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .segmented {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    background: var(--surface-2);
    border-radius: var(--radius-md);
    padding: 3px;
  }
  .segmented button {
    border: 0;
    background: none;
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: var(--text-muted);
    min-height: 32px;
  }
  .segmented button[aria-pressed='true'] {
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--elevation-1);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: var(--space-3);
  }
  .service-card {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-3);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    flex: none;
    border-radius: var(--radius-sm);
    background: var(--surface-3);
    font-weight: var(--weight-bold);
    font-size: var(--text-xs);
  }
  .service-open {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    background: none;
    border: 0;
    cursor: pointer;
    text-align: left;
    padding: 0;
  }
  .name {
    font-weight: var(--weight-medium);
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .star {
    background: none;
    border: 0;
    font-size: var(--text-lg);
    color: var(--status-degraded);
    cursor: pointer;
    min-width: 36px;
    min-height: 36px;
  }
  .more {
    align-self: center;
  }
  .service-card {
    transition: border-color var(--duration-fast);
  }
  .service-card:hover,
  .service-card:focus-within {
    border-color: var(--border-strong);
  }
  .segmented button:hover {
    color: var(--text);
  }
  .star:hover {
    color: var(--text);
  }
  /* Touch: every control is at least 44px. */
  @media (max-width: 600px), (pointer: coarse) {
    .segmented button,
    .service-open,
    .more {
      min-height: 44px;
    }
    .star {
      min-width: 44px;
      min-height: 44px;
    }
    .search :global(input) {
      min-height: 44px;
      flex: 1;
    }
    .search {
      flex: 1 1 100%;
    }
  }
</style>
