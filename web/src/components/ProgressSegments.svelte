<!--
  A channel's timeline in the Board header: one button per page. Selecting one jumps there;
  segments of channels not on air are disabled. Fill is a CSS transform set through CSSOM.
-->
<script lang="ts">
  let {
    label,
    duration,
    segments,
    enabled,
    onselect
  }: {
    label: string;
    duration: number;
    segments: { label: string; title: string; fill: number; current: boolean }[];
    enabled: boolean;
    onselect: (i: number) => void;
  } = $props();
</script>

<div class="progress tv-channel-progress" role="group" aria-label={label} data-duration={String(duration)}>
  {#each segments as segment, i (i)}
    <button
      type="button"
      class="segment tv-channel-segment"
      aria-label={segment.label}
      title={segment.title}
      aria-current={segment.current ? 'step' : undefined}
      disabled={!enabled}
      onclick={() => onselect(i)}
    >
      <span style:transform={`scaleX(${segment.fill})`}></span>
    </button>
  {/each}
</div>

<style>
  .progress {
    display: flex;
    gap: 4px;
    min-width: 0;
  }
  /* A tall hit area around a thin track; the fill scales from the left. */
  .segment {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 14px;
    padding: 5px 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .segment:disabled {
    cursor: default;
  }
  .segment::before {
    content: '';
    position: absolute;
    inset: 5px 0;
    border-radius: 2px;
    background: var(--surface-3);
  }
  .segment span {
    position: relative;
    display: block;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
    transform-origin: left;
  }
</style>
