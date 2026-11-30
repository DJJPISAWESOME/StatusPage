<!-- A short label with a tone: a status (operational, outage…) or neutral. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    tone = 'neutral',
    id,
    children
  }: { tone?: string; id?: string; children: Snippet } = $props();
</script>

<span class="badge tone-{tone}" {id}>{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: 2px var(--space-3);
    border-radius: var(--radius-pill);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    background: var(--surface-3);
    color: var(--text-muted);
  }
  .tone-operational,
  .tone-ok {
    background: var(--tint-operational);
    color: var(--status-operational);
  }
  .tone-degraded,
  .tone-watch {
    background: var(--tint-degraded);
    color: var(--status-degraded);
  }
  .tone-outage,
  .tone-bad {
    background: var(--tint-outage);
    color: var(--status-outage);
  }
  .tone-maintenance {
    background: var(--tint-maintenance);
    color: var(--status-maintenance);
  }
  .tone-unknown {
    background: var(--tint-unknown);
    color: var(--status-unknown);
  }
  .tone-accent {
    background: var(--accent);
    color: var(--on-accent);
  }
</style>
