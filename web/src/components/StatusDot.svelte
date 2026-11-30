<!-- A status mark. Color is never the only signal: an optional glyph (✓ ! ? ↻) sits inside. -->
<script lang="ts">
  import { STATUS_ICON } from '$lib/format';
  let { state = 'unknown', glyph = false }: { state?: string; glyph?: boolean } = $props();
</script>

<i class="dot s-{state}" class:glyph aria-hidden="true">{glyph ? STATUS_ICON[state] || '?' : ''}</i>

<style>
  .dot {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 0.6em;
    height: 0.6em;
    border-radius: 50%;
    background: var(--status-unknown);
    font-style: normal;
    font-weight: var(--weight-bold);
    color: var(--bg);
    line-height: 1;
  }
  .glyph {
    width: 1.35em;
    height: 1.35em;
    font-size: 0.8em;
  }
  .s-operational,
  .s-ok {
    background: var(--status-operational);
  }
  .s-degraded,
  .s-watch {
    background: var(--status-degraded);
  }
  .s-outage,
  .s-bad {
    background: var(--status-outage);
  }
  .s-maintenance {
    background: var(--status-maintenance);
  }
  .s-wait {
    background: var(--status-wait);
  }
</style>
