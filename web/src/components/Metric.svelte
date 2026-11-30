<!-- One labelled reading: "Wind · 12 mph". -->
<script lang="ts">
  let { label, value, tone = '' }: { label: string; value: string | number; tone?: string } = $props();
</script>

<div class="metric tone-{tone}">
  <span class="label">{label}</span>
  <strong class="value">{value}</strong>
</div>

<style>
  .metric {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-3);
    background: var(--surface-2);
    border-radius: var(--radius-md);
    min-width: 0;
  }
  .label {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .value {
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    overflow-wrap: anywhere;
  }
  .tone-ok .value {
    color: var(--status-operational);
  }
  .tone-bad .value {
    color: var(--status-outage);
  }
</style>
