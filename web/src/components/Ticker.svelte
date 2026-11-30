<!-- The Board's headline ticker: section labels (some urgent) followed by items. -->
<script lang="ts">
  import type { TickerItem } from '$lib/board/ticker';
  let { items }: { items: TickerItem[] } = $props();
</script>

<div id="tv-ticker" class="ticker" role="marquee" aria-label="News headlines">
  <!-- Two copies scroll as one loop; the second is hidden from assistive technology. -->
  <div class="track">
    {#each [0, 1] as copy (copy)}
      <div class="copy" aria-hidden={copy === 1 ? 'true' : undefined}>
        {#each items as item, i (i)}
          {#if item.label}<b class:urgent={item.urgent}>{item.text}</b>{:else}<span>{item.text}</span>{/if}
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .ticker {
    overflow: hidden;
    min-width: 0;
    flex: 1;
    mask-image: linear-gradient(90deg, transparent, #000 2%, #000 96%, transparent);
  }
  .track,
  .copy {
    display: flex;
    gap: var(--space-5);
    white-space: nowrap;
    width: max-content;
    animation: scroll 120s linear infinite;
    font-size: var(--text-md);
  }
  b {
    font-size: var(--text-sm);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
    align-self: center;
  }
  b.urgent {
    background: var(--status-outage);
    color: var(--bg);
    padding: 2px var(--space-3);
    border-radius: var(--radius-sm);
  }
  span + span::before {
    content: '◆';
    color: var(--text-faint);
    margin-right: var(--space-5);
    font-size: 0.6em;
    vertical-align: middle;
  }
  @keyframes scroll {
    from {
      transform: translateX(0);
    }
    to {
      transform: translateX(-50%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .track {
      animation: none;
    }
  }
</style>
