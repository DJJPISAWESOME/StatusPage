<!-- Which version this display runs, when it last updated and whether by page load or hot swap. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  let { timeZone, compact = false }: { timeZone?: string; compact?: boolean } = $props();
  const { version } = useSignal();
</script>

<p class="version" class:compact data-how={version.how}>
  <span>Signal {version.label}</span>
  <span>{version.describe(timeZone)}</span>
</p>

<style>
  .version {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-3);
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .version span:first-child {
    font-family: var(--font-mono);
    color: var(--text);
  }
</style>
