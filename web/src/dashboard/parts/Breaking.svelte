<!--
  The current breaking story (Rhode Island, national or tech), linked to its source. For tech
  stories, the status-page state of each vendor it names. The dashboard never plays sound.
-->
<script lang="ts">
  import { relatedServices } from '$shared/news-desk.js';
  import { useSignal } from '$lib/signal.svelte';
  import { effective } from '$lib/stores/status.svelte';
  import { LABELS, safeUrl } from '$lib/format';
  import { storyMeta } from '$lib/news';

  const signal = useSignal();
  const story = $derived(signal.news.ok?.breaking?.[0] || null);
  const related = $derived(
    story ? relatedServices(story, signal.status.services, s => effective(s), LABELS) : []
  );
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
        {#each related as item (item.service.id)}<span class="service s-{item.state}">
            {item.text}
          </span>{/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  .breaking {
    background: var(--surface);
    box-shadow:
      inset 0 0 0 3px var(--band-problem),
      var(--elevation-1);
    border-radius: var(--radius-lg);
    padding: 18px 24px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .head {
    display: flex;
    gap: 12px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .label {
    background: var(--field-problem);
    color: #1b1407;
    padding: 2px 12px;
    border-radius: var(--radius-pill);
    font-size: var(--text-xs);
    font-weight: 700;
  }
  .title {
    font-size: var(--text-lg);
    font-weight: 700;
    color: var(--text);
  }
  .meta {
    color: var(--text-muted);
  }
  .related {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    align-items: center;
  }
  .service {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text);
  }
  .s-degraded,
  .s-outage {
    text-decoration: underline wavy var(--band-attention);
  }
</style>
