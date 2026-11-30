<!-- A titled surface. Heading level is a prop so panels nest correctly in any page outline. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    title = '',
    eyebrow = '',
    level = 2,
    id,
    class: className = '',
    badge,
    footer,
    children,
    ...rest
  }: {
    title?: string;
    eyebrow?: string;
    level?: 2 | 3;
    id?: string;
    class?: string;
    badge?: Snippet;
    footer?: Snippet;
    children?: Snippet;
    [key: string]: unknown;
  } = $props();
  const headingId = $derived(id ? `${id}-title` : undefined);
</script>

<section class="panel {className}" {id} aria-labelledby={title ? headingId : undefined} {...rest}>
  {#if title || eyebrow || badge}
    <header class="panel-head">
      <div>
        {#if eyebrow}<span class="eyebrow">{eyebrow}</span>{/if}
        {#if title}<svelte:element this={`h${level}`} id={headingId} class="panel-title">{title}</svelte:element>{/if}
      </div>
      {@render badge?.()}
    </header>
  {/if}
  {@render children?.()}
  {#if footer}<footer class="panel-foot">{@render footer()}</footer>{/if}
</section>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }
  .panel-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--space-3);
  }
  .eyebrow {
    display: block;
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
    font-weight: var(--weight-medium);
  }
  .panel-title {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
  }
  .panel-foot {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
    flex-wrap: wrap;
    color: var(--text-muted);
    font-size: var(--text-xs);
    margin-top: auto;
  }
</style>
