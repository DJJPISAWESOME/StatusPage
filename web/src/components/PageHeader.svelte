<!-- A Board page's title line. Each page is one h1: the Board shows one page at a time. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    title,
    subtitle = '',
    tone = '',
    icon = '',
    children
  }: { title: string; subtitle?: string; tone?: string; icon?: string; children?: Snippet } = $props();
</script>

<header class="page-header tone-{tone || 'none'}">
  {#if icon}<span class="icon" aria-hidden="true">{icon}</span>{/if}
  <div class="words">
    <h1 class="title">{title}</h1>
    {#if subtitle}<p class="subtitle">{subtitle}</p>{/if}
  </div>
  {@render children?.()}
</header>

<style>
  .page-header {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    min-width: 0;
  }
  .words {
    flex: 1;
    min-width: 0;
  }
  .title {
    font-size: var(--text-2xl);
    font-weight: var(--weight-bold);
    line-height: 1.15;
  }
  .subtitle {
    color: var(--text-muted);
    font-size: var(--text-md);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 2.6em;
    height: 2.6em;
    border-radius: 50%;
    font-weight: var(--weight-bold);
    font-size: var(--text-lg);
    background: var(--surface-3);
    color: var(--text);
  }
  .tone-outage .icon {
    background: var(--status-outage);
    color: var(--bg);
  }
  .tone-degraded .icon {
    background: var(--status-degraded);
    color: var(--bg);
  }
  .tone-maintenance .icon {
    background: var(--status-maintenance);
    color: var(--bg);
  }
  .tone-operational .icon {
    background: var(--status-operational);
    color: var(--bg);
  }
</style>
