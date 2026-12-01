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
  // A range like "2–3 in." stays on one line (a word joiner after the dash), and a number keeps
  // its unit ("2 in.", "40 mph").
  const keep = (text: string) =>
    text
      .replace(/(\d)–(?=\d)/g, '$1–\u2060')
      .replace(/(\d) (?=(?:in|ft|mph|cm|mm|ms|Mbps|Gbps|%|°)(?![A-Za-z]))/g, '$1\u00a0');
</script>

<div class="sentence size-{size}">
  {#if pill}<span class="pill">{pill}</span>{/if}
  {#if kicker}<p class="kicker">{kicker}</p>{/if}
  <svelte:element this={`h${level}`} class="headline">{keep(headline)}</svelte:element>
  {#if detail}<p class="detail">{keep(detail)}</p>{/if}
  {@render children?.()}
</div>

<style>
  /* Board sizes are in --u, the Board's design pixel (1px at 1920×1080; see Board.svelte). The
     headline also follows --fit, which lib/board/fit.ts lowers when a page is short of room. */
  .sentence {
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 24);
    min-width: 0;
  }
  .kicker {
    margin: 0;
    font-size: max(16px, calc(var(--u) * 34));
    font-weight: 600;
    opacity: 0.75;
  }
  .pill {
    align-self: flex-start;
    background: var(--field-problem);
    color: #1b1407;
    border-radius: var(--radius-pill);
    padding: calc(var(--u) * 10) calc(var(--u) * 22);
    font-size: max(15px, calc(var(--u) * 28));
    font-weight: 700;
  }
  .headline {
    --size: 150;
    margin: 0;
    font-size: calc(var(--u) * var(--size) * var(--fit, 1));
    line-height: 0.97;
    letter-spacing: -0.035em;
    font-weight: 700;
    max-width: calc(var(--u) * 1560);
    /* Even lines, never one word alone on the last. */
    text-wrap: balance;
    /* Two lines at most: longer text is a sign the sentence rules need a shorter phrase. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    padding-bottom: 0.08em;
  }
  .detail {
    margin: 0;
    font-size: max(17px, calc(var(--u) * 40));
    line-height: 1.3;
    max-width: calc(var(--u) * 1400);
    text-wrap: pretty;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  /* Short of room (fit.ts): the detail drops to one line, then out. */
  :global([data-tight='1']) .detail {
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  :global([data-tight='2']) .detail {
    display: none;
  }
  .size-board-small .headline {
    --size: 120;
  }
  /* For pages whose content (a chart) needs the room: one line, still readable across a room. */
  .size-board-compact {
    gap: calc(var(--u) * 12);
  }
  /* One line where it fits; never smaller than the Board's smallest headline. */
  .size-board-compact .headline {
    --size: 88;
    max-width: none;
    font-size: max(72px, calc(var(--u) * var(--size) * var(--fit, 1)));
  }
  .size-board-compact .kicker {
    font-size: max(15px, calc(var(--u) * 30));
  }
  .size-board-compact .detail {
    font-size: max(16px, calc(var(--u) * 32));
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  .size-board-large .headline {
    --size: 170;
    line-height: 0.95;
    letter-spacing: -0.04em;
  }
  @media (max-width: 1100px) {
    .sentence {
      gap: 10px;
    }
    .kicker,
    .size-board-compact .kicker {
      font-size: 18px;
    }
    .headline,
    .size-board-small .headline,
    .size-board-compact .headline,
    .size-board-large .headline {
      font-size: 48px;
      -webkit-line-clamp: 3;
      line-clamp: 3;
    }
    .detail,
    .size-board-compact .detail {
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
