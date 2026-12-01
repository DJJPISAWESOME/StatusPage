<!-- A row in a status list: a mark, a name with detail, and an optional value at the end. -->
<script lang="ts">
  import StatusDot from './StatusDot.svelte';
  let {
    label,
    detail = '',
    value = '',
    tone = ''
  }: { label: string; detail?: string; value?: string; tone?: string } = $props();
</script>

<div class="row" data-tone={tone || undefined}>
  {#if tone}<StatusDot state={tone} glyph />{/if}
  <div class="text">
    <strong>{label}</strong>
    {#if detail}<span>{detail}</span>{/if}
  </div>
  {#if value}<b class="value">{value}</b>{/if}
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .row:last-child {
    border-bottom: 0;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .text span {
    color: var(--text-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .value {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  [data-tone='bad'] .value,
  [data-tone='outage'] .value {
    color: var(--status-outage);
  }
  [data-tone='watch'] .value,
  [data-tone='degraded'] .value {
    color: var(--status-degraded);
  }
  [data-tone='ok'] .value,
  [data-tone='operational'] .value {
    color: var(--status-operational);
  }
</style>
