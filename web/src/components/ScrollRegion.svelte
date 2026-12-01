<!--
  A labelled region that may scroll (wide tables, long lists). It is focusable so keyboard users
  can scroll it too (WCAG 2.1.1; axe's scrollable-region-focusable).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    label,
    id,
    class: className = '',
    children
  }: { label: string; id?: string; class?: string; children: Snippet } = $props();
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div {id} class="scroll {className}" tabindex="0" role="region" aria-label={label}>
  {@render children()}
</div>
