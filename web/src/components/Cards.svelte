<!--
  A row of soft cards with the facts behind a sentence: a label, a big value and a short note.
  On a coloured field the cards are translucent white; on the neutral ground, solid white.
-->
<script lang="ts">
  import type { Card } from '$lib/sentences/types';
  let {
    cards,
    columns = cards.length,
    solid = false,
    label = 'Details',
    size = 'board'
  }: {
    cards: Card[];
    columns?: number;
    solid?: boolean;
    label?: string;
    size?: 'board' | 'compact' | 'dashboard';
  } = $props();
</script>

<ul class="cards size-{size}" class:solid aria-label={label} style:--columns={String(Math.max(1, columns))}>
  {#each cards as card, i (i)}
    <li class="card tone-{card.tone || 'none'}">
      <span class="label">{card.label}</span>
      {#if card.value}<span class="value">{card.value}</span>{/if}
      {#if card.note}<span class="note">{card.note}</span>{/if}
    </li>
  {/each}
</ul>

<style>
  /* Board sizes are in the Board's design pixel (--u, 1px outside the Board). */
  .cards {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: calc(var(--u) * 20);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card {
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 26) calc(var(--u) * 30);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 8);
    min-width: 0;
  }
  .solid .card {
    background: #ffffff;
  }
  .label {
    font-size: max(14px, calc(var(--u) * 22));
    font-weight: 600;
    opacity: 0.75;
  }
  .value {
    font-size: max(22px, calc(var(--u) * 46));
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.1;
    overflow-wrap: anywhere;
    text-wrap: balance;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .note {
    font-size: max(14px, calc(var(--u) * 22));
    line-height: 1.3;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  /* A card can carry its own state: a problem card among calm ones. */
  .tone-outage,
  .tone-bad,
  .tone-problem {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) var(--field-problem);
  }
  .tone-degraded,
  .tone-watch,
  .tone-attention {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) var(--field-attention);
  }
  .size-compact {
    gap: calc(var(--u) * 14);
  }
  .size-compact .card {
    padding: calc(var(--u) * 18) calc(var(--u) * 22);
    border-radius: var(--radius-lg);
    gap: calc(var(--u) * 6);
  }
  .size-compact .value {
    font-size: max(18px, calc(var(--u) * 34));
  }
  .size-compact .label,
  .size-compact .note {
    font-size: max(14px, calc(var(--u) * 20));
  }
  /* The dashboard: solid cards with a hairline, as many columns as fit. */
  .size-dashboard {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: 18px;
  }
  .size-dashboard .card {
    background: var(--surface);
    border-radius: var(--radius-lg);
    padding: 22px 24px;
    box-shadow: var(--elevation-1);
  }
  .size-dashboard .label {
    font-size: 16px;
    opacity: 1;
    color: var(--text-muted);
  }
  .size-dashboard .value {
    font-size: 32px;
  }
  .size-dashboard .note {
    font-size: 16px;
    line-height: 1.45;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .size-dashboard .tone-outage,
  .size-dashboard .tone-bad,
  .size-dashboard .tone-degraded,
  .size-dashboard .tone-watch {
    box-shadow:
      inset 0 0 0 3px var(--band-attention),
      var(--elevation-1);
  }
  /* Phones: one compact row per card, label left and value right (concept C-Phone). */
  @media (max-width: 600px) {
    .size-dashboard {
      gap: 10px;
    }
    .size-dashboard .card {
      display: grid;
      grid-template-columns: minmax(0, auto) minmax(0, 1fr);
      align-items: baseline;
      gap: 2px 12px;
      border-radius: 20px;
      padding: 14px 16px;
    }
    .size-dashboard .label {
      font-size: 15px;
      font-weight: 600;
    }
    .size-dashboard .value {
      font-size: 18px;
      text-align: right;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
    .size-dashboard .note {
      grid-column: 1 / -1;
      font-size: 14px;
      color: var(--text-muted);
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
  }
  /* Narrow screens (the Board on a phone or laptop): cards wrap instead of shrinking type. */
  @media (max-width: 1100px) {
    .cards:not(.size-dashboard) {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr));
    }
    .cards:not(.size-dashboard) .card {
      padding: 16px 18px;
    }
    .cards:not(.size-dashboard) .value {
      font-size: 28px;
    }
    .cards:not(.size-dashboard) .label,
    .cards:not(.size-dashboard) .note {
      font-size: 16px;
    }
  }
</style>
