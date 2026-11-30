<!-- A headline linked to its source; only https links are followed. -->
<script lang="ts">
  import { safeUrl } from '$lib/format';
  let { item, big = false }: { item: { title: string; url?: string }; big?: boolean } = $props();
  const href = $derived(safeUrl(item.url));
</script>

{#if href}
  <a class="story" class:big {href} target="_blank" rel="noopener noreferrer">{item.title}</a>
{:else}
  <strong class="story" class:big>{item.title}</strong>
{/if}

<style>
  .story {
    color: var(--text);
    font-weight: var(--weight-medium);
    text-decoration-color: var(--border-strong);
  }
  a.story:hover {
    color: var(--accent);
  }
  .big {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
    line-height: 1.3;
  }
</style>
