<!--
  A page's one sentence: a kicker (or a pill), a headline of at most two lines, and detail. On the
  Board the headline is the page's h1; the dashboard band uses the same component smaller.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    kicker = '',
    pill = '',
    headline,
    detail = '',
    size = 'board',
    level = 1,
    children
  }: {
    kicker?: string;
    pill?: string;
    headline: string;
    detail?: string;
    /** board: 150px; board-small: 120px (long headlines); band: the dashboard's top band. */
    size?: 'board' | 'board-small' | 'board-large' | 'board-compact' | 'band' | 'phone';
    level?: 1 | 2;
    children?: Snippet;
  } = $props();
</script>

<div class="sentence size-{size}">
  {#if pill}<span class="pill">{pill}</span>{/if}
  {#if kicker}<p class="kicker">{kicker}</p>{/if}
  <svelte:element this={`h${level}`} class="headline">{headline}</svelte:element>
  {#if detail}<p class="detail">{detail}</p>{/if}
  {@render children?.()}
</div>

<style>
  .sentence {
    display: flex;
    flex-direction: column;
    gap: 24px;
    min-width: 0;
  }
  .kicker {
    margin: 0;
    font-size: 34px;
    font-weight: 600;
    opacity: 0.75;
  }
  .pill {
    align-self: flex-start;
    background: var(--field-problem);
    color: #1b1407;
    border-radius: var(--radius-pill);
    padding: 10px 22px;
    font-size: 28px;
    font-weight: 700;
  }
  .headline {
    margin: 0;
    font-size: 150px;
    line-height: 0.97;
    letter-spacing: -0.035em;
    font-weight: 700;
    max-width: 1560px;
    /* Two lines at most: longer text is a sign the sentence rules need a shorter phrase. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    padding-bottom: 0.04em;
  }
  .detail {
    margin: 0;
    font-size: 40px;
    line-height: 1.3;
    max-width: 1400px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .size-board-small .headline {
    font-size: 120px;
  }
  /* For pages whose content (a chart) needs the room: one line, still readable across a room. */
  .size-board-compact {
    gap: 12px;
  }
  .size-board-compact .headline {
    font-size: 88px;
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .size-board-compact .kicker {
    font-size: 30px;
  }
  .size-board-compact .detail {
    font-size: 32px;
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .size-board-large .headline {
    font-size: 170px;
    line-height: 0.95;
    letter-spacing: -0.04em;
  }
  @media (max-width: 1100px) {
    .sentence {
      gap: 10px;
    }
    .kicker {
      font-size: 18px;
    }
    .headline,
    .size-board-small .headline,
    .size-board-compact .headline,
    .size-board-large .headline {
      font-size: 48px;
    }
    .detail {
      font-size: 20px;
    }
    .pill {
      font-size: 16px;
      padding: 6px 14px;
    }
  }
  .size-band {
    gap: 6px;
  }
  .size-band .kicker {
    font-size: 20px;
  }
  .size-band .headline {
    font-size: clamp(40px, 5vw, 64px);
    line-height: 1;
    letter-spacing: -0.03em;
    margin: 0 0 4px;
  }
  .size-band .detail {
    font-size: 20px;
    line-height: 1.45;
    max-width: 720px;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }
  .size-band .pill,
  .size-phone .pill {
    font-size: 15px;
    padding: 6px 14px;
  }
  .size-phone {
    gap: 8px;
  }
  .size-phone .kicker {
    font-size: 15px;
  }
  .size-phone .headline {
    font-size: 38px;
    line-height: 1.02;
    letter-spacing: -0.03em;
  }
  .size-phone .detail {
    font-size: 16px;
    line-height: 1.45;
    -webkit-line-clamp: 5;
    line-clamp: 5;
  }
</style>
