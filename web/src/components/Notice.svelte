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
  .notice {
    position: relative;
    width: min(620px, 100%);
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-left: 6px solid var(--status-unknown);
    border-radius: var(--radius-lg);
    box-shadow: var(--elevation-2);
    padding: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    overflow: hidden;
  }
  .tone-outage {
    border-left-color: var(--status-outage);
  }
  .tone-degraded {
    border-left-color: var(--status-degraded);
  }
  .tone-maintenance {
    border-left-color: var(--status-maintenance);
  }
  .tone-operational {
    border-left-color: var(--status-operational);
  }
  .head {
    display: flex;
    gap: var(--space-4);
    align-items: center;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 2.4em;
    height: 2.4em;
    border-radius: 50%;
    background: var(--surface-3);
    font-weight: var(--weight-bold);
    font-size: var(--text-lg);
  }
  .kicker {
    display: block;
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--text-muted);
  }
  .title {
    font-size: var(--text-xl);
  }
  .row {
    display: flex;
    flex-direction: column;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--surface-3);
  }
  .row span {
    color: var(--text-muted);
  }
  .close {
    position: absolute;
    top: var(--space-3);
    right: var(--space-3);
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    font-size: var(--text-lg);
    cursor: pointer;
  }
  .lifetime {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    width: 100%;
    background: var(--accent);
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
