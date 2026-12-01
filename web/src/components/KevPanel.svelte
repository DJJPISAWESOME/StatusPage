<!--
  Exploited flaws in software you run: CISA's Known Exploited Vulnerabilities catalog, entries
  for vendors and products Signal watches first, with the federal patch-by date.
-->
<script lang="ts">
  import { kevItems } from '$lib/news';
  import type { Json } from '$lib/api';
  let { kev, limit = 5, heading = 'h3' }: { kev: Json; limit?: number; heading?: 'h2' | 'h3' } = $props();
  const items = $derived(kevItems(kev, limit));
</script>

<section class="kev" aria-label="Exploited flaws in software you run">
  <svelte:element this={heading} class="title">Exploited flaws in software you run</svelte:element>
  {#if !kev}
    <p class="muted">Loading the CISA catalog…</p>
  {:else if !kev.available}
    <p class="muted">The CISA Known Exploited Vulnerabilities catalog is unavailable right now.</p>
  {:else if !items.length}
    <p class="muted">Nothing new in the catalog.</p>
  {:else}
    <ul>
      {#each items as item (item.cveID)}
        <li class:ours={item.ours}>
          <b>{item.vendor} {item.product}</b>
          <span>{item.name}</span>
          <small>
            {item.cveID} · added {item.dateAdded}{item.dueDate
              ? ` · patch by ${item.dueDate}`
              : ''}{item.ransomware === 'Known' ? ' · used in ransomware' : ''}{item.ours
              ? ' · you run this'
              : ''}
          </small>
        </li>
      {/each}
    </ul>
  {/if}
  <small class="source">
    Source: CISA Known Exploited Vulnerabilities{kev?.refreshFailed
      ? ' · refresh failed, showing earlier entries'
      : ''}
  </small>
</section>

<style>
  .kev {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .title {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    color: var(--status-outage);
    margin: 0;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  li {
    display: flex;
    flex-direction: column;
    padding-left: var(--space-3);
    border-left: 3px solid var(--border-strong);
  }
  li.ours {
    border-left-color: var(--status-outage);
  }
  small,
  .source {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
</style>
