<!--
  The current breaking story (Rhode Island, national or tech), linked to its source. For tech
  stories, the status-page state of each vendor it names. The dashboard never plays sound.
-->
<script lang="ts">
  import { relatedServices } from '$legacy/news-desk.js';
  import { useSignal } from '$lib/signal.svelte';
  import { effective } from '$lib/stores/status.svelte';
  import { LABELS, safeUrl } from '$lib/format';
  import { storyMeta } from '$lib/news';

  const signal = useSignal();
  const story = $derived(signal.news.ok?.breaking?.[0] || null);
  const related = $derived(story ? relatedServices(story, signal.status.services, s => effective(s), LABELS) : []);
</script>

{#if story}
  <section id="breaking" class="breaking" aria-label="Breaking news">
    <div class="head">
      <b class="label">{story.desk === 'local' ? 'BREAKING · RHODE ISLAND' : 'BREAKING'}</b>
      {#if safeUrl(story.url)}
        <a class="title" href={safeUrl(story.url)} target="_blank" rel="noopener noreferrer">{story.title}</a>
      {:else}<strong class="title">{story.title}</strong>{/if}
    </div>
    <small class="meta">{storyMeta(story)}</small>
    {#if related.length}
      <div class="related">
        <span class="fine">YOUR STATUS PAGES</span>
        {#each related as item (item.service.id)}<span class="service s-{item.state}">{item.text}</span>{/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  .breaking {
    border: 1px solid var(--status-outage);
    background: var(--tint-outage);
    border-radius: var(--radius-lg);
    padding: var(--space-4) var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .head {
    display: flex;
    gap: var(--space-3);
    align-items: baseline;
    flex-wrap: wrap;
  }
  .label {
    background: var(--status-outage);
    color: var(--bg);
    padding: 2px var(--space-2);
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
  }
  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
    color: var(--text);
  }
  .meta {
    color: var(--text-muted);
  }
  .related {
    display: flex;
    gap: var(--space-3);
    flex-wrap: wrap;
    align-items: center;
  }
  .service {
    font-size: var(--text-xs);
  }
  .s-operational {
    color: var(--status-operational);
  }
  .s-degraded {
    color: var(--status-degraded);
  }
  .s-outage {
    color: var(--status-outage);
  }
</style>
