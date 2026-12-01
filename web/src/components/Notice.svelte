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
  /* A white card over the field, in the state's colour along its top edge. */
  .notice {
    position: relative;
    width: min(720px, 100%);
    background: #fff;
    color: #1b1407;
    border-radius: var(--radius-xl);
    box-shadow: var(--elevation-2);
    padding: 28px 32px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow: hidden;
    border-top: 14px solid var(--field-neutral);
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
    gap: 18px;
    align-items: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: #1b1407;
    color: #fff;
    font-weight: 700;
    font-size: 28px;
    flex: none;
  }
  .kicker {
    display: block;
    font-size: 20px;
    font-weight: 600;
    opacity: 0.7;
  }
  .title {
    display: block;
    font-size: 40px;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 22px;
  }
  .row strong {
    font-size: 24px;
  }
  .more {
    margin: 0;
    font-size: 20px;
  }
  .close {
    position: absolute;
    top: 18px;
    right: 18px;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 0;
    background: var(--field-neutral);
    color: #1b1407;
    font-size: 26px;
    cursor: pointer;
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
