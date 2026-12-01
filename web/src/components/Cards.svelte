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
      <span class="value">{card.value}</span>
      {#if card.note}<span class="note">{card.note}</span>{/if}
    </li>
  {/each}
</ul>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: 20px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card {
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: 26px 30px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .solid .card {
    background: #ffffff;
  }
  .label {
    font-size: 22px;
    font-weight: 600;
    opacity: 0.7;
  }
  .value {
    font-size: 46px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .note {
    font-size: 22px;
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
    box-shadow: inset 0 0 0 4px var(--field-problem);
  }
  .tone-degraded,
  .tone-watch,
  .tone-attention {
    box-shadow: inset 0 0 0 4px var(--field-attention);
  }
  .size-compact {
    gap: 12px;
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
  /* Narrow screens (the Board on a phone or laptop): cards wrap instead of shrinking type. */
  @media (max-width: 1100px) {
    .cards {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr));
    }
    .card {
      padding: 16px 18px;
    }
    .value {
      font-size: 28px;
    }
    .label,
    .note {
      font-size: 16px;
    }
  }
  .size-compact .card {
    padding: 18px 22px;
    border-radius: var(--radius-lg);
  }
  .size-compact .value {
    font-size: 32px;
  }
  .size-compact .label,
  .size-compact .note {
    font-size: 20px;
  }
</style>
