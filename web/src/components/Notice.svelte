<!-- A Board pop-up (service change, network alert, launch, closings) with a dismiss button. -->
<script lang="ts">
  import { fly } from 'svelte/transition';
  import { reducedMotion } from '$lib/format';
  import type { Notice } from '$lib/board/alerts.svelte';

  let { notice, ondismiss }: { notice: Notice; ondismiss: () => void } = $props();
  const motion = (node: Element, options: { y: number; duration: number }) =>
    fly(node, { ...options, duration: reducedMotion() ? 0 : options.duration });
</script>

<article
  class="notice tv-notice tone-{notice.tone}"
  data-status={notice.tone}
  in:motion={{ y: -24, duration: 320 }}
  out:motion={{ y: -24, duration: 240 }}
>
  <div class="head">
    <span class="icon" aria-hidden="true">{notice.icon}</span>
    <div>
      <span class="kicker">{notice.kicker}</span>
      <strong class="title">{notice.title}</strong>
    </div>
  </div>
  {#each notice.rows as row, i (i)}
    <div class="row tv-notice-row" data-tone={row.tone}>
      <strong>{row.name}</strong>
      <span>{row.text}</span>
    </div>
  {/each}
  {#if notice.more}<p class="more">{notice.more}</p>{/if}
  <button type="button" class="close" aria-label={notice.dismissLabel} onclick={ondismiss}>×</button>
  <div class="lifetime" aria-hidden="true" style:animation-duration={`${notice.ms}ms`}></div>
</article>

<style>
  /* A white card over the field, in the state's colour along its top edge. Sizes are in the
     Board's design pixel (--u); the Board gives it a fixed slot at the top right. */
  .notice {
    position: relative;
    width: 100%;
    background: #fff;
    color: #1b1407;
    border-radius: var(--radius-xl);
    box-shadow: var(--elevation-2);
    padding: calc(var(--u) * 26) calc(var(--u) * 30);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 12);
    overflow: hidden;
    border-top: calc(var(--u) * 12) solid var(--field-neutral);
  }
  .tone-outage,
  .tone-unknown {
    border-top-color: var(--field-problem);
  }
  .tone-degraded,
  .tone-maintenance {
    border-top-color: var(--field-attention);
  }
  .tone-operational {
    border-top-color: var(--field-calm);
  }
  .head {
    display: flex;
    gap: calc(var(--u) * 18);
    align-items: center;
    /* Clear of the close button. */
    padding-right: calc(var(--u) * 52);
  }
  .icon {
    display: grid;
    place-items: center;
    width: calc(var(--u) * 52);
    height: calc(var(--u) * 52);
    border-radius: 50%;
    background: #1b1407;
    color: #fff;
    font-weight: 700;
    font-size: max(15px, calc(var(--u) * 26));
    flex: none;
  }
  .kicker {
    display: block;
    font-size: max(13px, calc(var(--u) * 18));
    font-weight: 600;
    color: #5a4f3e;
  }
  .title {
    display: block;
    font-size: max(20px, calc(var(--u) * 36));
    line-height: 1.08;
    letter-spacing: -0.02em;
    text-wrap: balance;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: max(14px, calc(var(--u) * 21));
  }
  .row strong {
    font-size: max(15px, calc(var(--u) * 23));
  }
  .more {
    margin: 0;
    font-size: max(14px, calc(var(--u) * 19));
    color: #5a4f3e;
  }
  .close {
    position: absolute;
    top: calc(var(--u) * 16);
    right: calc(var(--u) * 16);
    width: max(36px, calc(var(--u) * 48));
    height: max(36px, calc(var(--u) * 48));
    border-radius: 50%;
    border: 0;
    background: var(--field-neutral);
    color: #1b1407;
    font-size: max(18px, calc(var(--u) * 26));
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }
  .close:hover {
    background: #efe7d6;
  }
  .lifetime {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 4px;
    width: 100%;
    background: #1b1407;
    opacity: 0.4;
    transform-origin: left;
    animation: drain linear forwards;
  }
  @keyframes drain {
    to {
      transform: scaleX(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .lifetime {
      animation: none;
    }
  }
</style>
