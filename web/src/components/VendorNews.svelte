<!--
  What your vendors announced: official release notes, advisories and blogs grouped by vendor,
  each with that vendor's live status beside it (from the services Signal monitors).
-->
<script lang="ts">
  import { relatedServices } from '$shared/news-desk.js';
  import { boardStatus } from '$shared/board-status.js';
  import { vendorGroups } from '$lib/news';
  import { LABELS, safeUrl } from '$lib/format';
  import type { Json } from '$lib/api';
  import StatusDot from './StatusDot.svelte';

  let {
    news,
    services,
    limit = 8,
    perVendor = 2,
    links = true,
    meta
  }: {
    news: Json;
    services: Json[];
    limit?: number;
    perVendor?: number;
    links?: boolean;
    meta: (item: Json) => string;
  } = $props();
  const groups = $derived(
    vendorGroups(news, perVendor)
      .slice(0, limit)
      .map(group => {
        const related = relatedServices({ vendors: [group.vendor] }, services, s => boardStatus(s), LABELS);
        const worst = ['outage', 'degraded', 'maintenance', 'unknown'].find(s =>
          related.some(r => r.state === s)
        );
        return { ...group, related, state: worst || (related.length ? 'operational' : '') };
      })
  );
</script>

<div class="vendors">
  {#each groups as group (group.vendor)}
    <section class="vendor" aria-label={`${group.vendor} news`}>
      <header>
        <h3>{group.vendor}</h3>
        {#if group.state}
          <span class="status s-{group.state}">
            <StatusDot state={group.state} glyph />
            {group.related.length === 1
              ? LABELS[group.related[0].state]
              : group.related
                  .map(r => r.text.split(':')[0] + ' ' + LABELS[r.state].toLowerCase())
                  .join(' · ')}
          </span>
        {/if}
      </header>
      {#each group.items as item, i (i)}
        <div class="story">
          {#if links && safeUrl(item.url)}
            <a href={safeUrl(item.url)} target="_blank" rel="noopener noreferrer">{item.title}</a>
          {:else}<strong>{item.title}</strong>{/if}
          <small>{meta(item)}</small>
        </div>
      {/each}
    </section>
  {:else}
    <p class="muted">No vendor announcements right now.</p>
  {/each}
</div>

<style>
  .vendors {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
    gap: var(--space-3);
    min-width: 0;
  }
  .vendor {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-3) var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-2);
  }
  h3 {
    font-size: var(--text-md);
    margin: 0;
  }
  .status {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    font-size: var(--text-xs);
    color: var(--text-muted);
    text-align: right;
  }
  .story {
    display: flex;
    flex-direction: column;
  }
  .story a,
  .story strong {
    color: var(--text);
    font-weight: var(--weight-medium);
  }
  .story a:hover {
    text-decoration-thickness: 2px;
  }
  small {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  @media (max-width: 600px) {
    .story a {
      display: flex;
      align-items: center;
      min-height: 44px;
    }
  }
</style>
