<!--
  News, two pages. The Signal Desk: breaking strip with the vendor's own status page, what your
  vendors announced (grouped by vendor, status beside each), exploited flaws in software you run
  (CISA KEV), security news and the next Patch Tuesday. Then National & Rhode Island, East Bay
  first. Breaking news never comes from service status.
-->
<script lang="ts">
  import { relatedServices } from '$legacy/news-desk.js';
  import { WARREN } from '$legacy/board-weather.js';
  import { boardStatus } from '$legacy/board-status.js';
  import { useSignal } from '$lib/signal.svelte';
  import { LABELS } from '$lib/format';
  import { storyMeta, worldMeta, sourcesLine } from '$lib/news';
  import type { Json } from '$lib/api';
  import PageHeader from '../../components/PageHeader.svelte';
  import VendorNews from '../../components/VendorNews.svelte';
  import KevPanel from '../../components/KevPanel.svelte';

  let { page }: { page: number } = $props();
  const signal = useSignal();
  const data = $derived(signal.news.data);
  const news = $derived(data && !data.error ? data : null);
  const tz = WARREN.timezone;
  const breaking = $derived(page === 0 ? news?.breaking?.[0] : (news?.breaking || []).find((i: Json) => i.desk !== 'tech'));
  const related = $derived(
    page === 0 && breaking ? relatedServices(breaking, signal.status.boardServices, s => boardStatus(s), LABELS) : []
  );
  const patch = $derived.by(() => {
    if (!news?.patchTuesday) return null;
    const day = Date.parse(`${news.patchTuesday}T12:00:00`),
      days = Math.round((day - Date.now()) / 86400000);
    return `${new Date(day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz })} · ${days <= 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`;
  });
  const sources = $derived(sourcesLine(news));
</script>

<div class="paper" class:world={page === 1}>
  {#if page === 0}
    <PageHeader
      title="The Signal Desk"
      subtitle={`What your vendors announced · ${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz })}`}
    />
  {:else}
    <PageHeader title="National & Rhode Island" subtitle="National outlets · WPRI 12 and Rhode Island stations" />
  {/if}

  {#if breaking}
    <div class="breaking mc-breaking">
      <b>{page === 1 && breaking.desk === 'local' ? 'BREAKING · RHODE ISLAND' : 'BREAKING'}</b>
      <span>{breaking.title}</span>
      <small>{storyMeta(breaking, true)}</small>
    </div>
    {#if related.length}
      <div class="related mc-related">
        <b>Status pages</b>
        {#each related as item (item.service.id)}<span class="s-{item.state}">{item.text}</span>{/each}
      </div>
    {/if}
  {/if}

  {#if !news}
    <p class="empty">{!data ? 'Loading the news…' : 'News is unavailable right now. Feeds are retried every few minutes.'}</p>
  {:else if page === 0}
    <div class="front">
      <section class="vendors" aria-label="What your vendors announced">
        <VendorNews {news} services={signal.status.boardServices} limit={6} links={false} meta={item => storyMeta(item, true)} />
      </section>
      <aside class="side">
        <div class="box"><KevPanel kev={signal.kev.data} limit={3} /></div>
        <section class="box mc-section">
          <h3>Security</h3>
          {#each (news.sections?.security || []).slice(0, 3) as item, i (i)}
            <div class="story"><strong>{item.title}</strong><small>{storyMeta(item, true)}</small></div>
          {:else}<p class="muted">No new stories.</p>{/each}
        </section>
        {#if patch}<p class="patch"><b>Patch Tuesday</b> · {patch}</p>{/if}
      </aside>
    </div>
    <p class="foot">
      {news.refreshFailed ? 'Refresh failed · showing earlier headlines · ' : ''}{sources.ok} of {sources.total} sources{sources.failed.length
        ? ` (unavailable: ${sources.failed.join(', ')})`
        : ''} · updated {news.fetchedAt
        ? new Date(news.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })
        : 'recently'} · refreshes every 2 minutes
    </p>
  {:else}
    <div class="columns mc-world-columns">
      {#each [['national', 'National', news.national || []], ['local', 'Rhode Island', news.local || []]] as [key, label, list] (key)}
        <section class="section">
          <h3>{label}</h3>
          {#each (list as Json[]).slice(0, 5) as item, i (i)}
            <div class="story" class:home={item.home}>
              <strong>{item.title}</strong>
              {#if item.summary}<p>{item.summary}</p>{/if}
              <small>{worldMeta(item, true)}</small>
            </div>
          {:else}<p class="muted">No stories right now.</p>{/each}
        </section>
      {/each}
    </div>
  {/if}
</div>

<style>
  .paper {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-height: 0;
  }
  .breaking {
    display: flex;
    gap: var(--space-4);
    align-items: baseline;
    padding: var(--space-3) var(--space-4);
    background: var(--tint-outage);
    border: 1px solid var(--status-outage);
    border-radius: var(--radius-md);
  }
  .breaking b {
    background: var(--status-outage);
    color: var(--bg);
    padding: 2px var(--space-2);
    border-radius: var(--radius-sm);
    letter-spacing: var(--tracking-label);
    font-size: var(--text-sm);
  }
  .breaking span {
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
    flex: 1;
  }
  .breaking small,
  small {
    color: var(--text-muted);
  }
  .related {
    display: flex;
    gap: var(--space-4);
    font-size: var(--text-sm);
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
  .empty {
    font-size: var(--text-lg);
    color: var(--text-muted);
  }
  .front {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    gap: var(--space-4);
    overflow: hidden;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
  }
  .box {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .patch {
    font-size: var(--text-md);
  }
  .lead,
  .watch,
  .section {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .kicker,
  h3 {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
    text-transform: uppercase;
  }
  .watch-item {
    display: flex;
    flex-direction: column;
    padding: var(--space-1) 0;
    border-bottom: 1px solid var(--border);
  }
  .sections {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-4);
  }
  .story {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
  }
  .story strong {
    font-family: Georgia, 'Times New Roman', serif;
    font-size: var(--text-md);
    line-height: 1.25;
  }
  .story p {
    color: var(--text-muted);
    font-size: var(--text-sm);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .columns {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-4);
  }
  .foot {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  @media (max-width: 1100px) {
    .front,
    .sections,
    .columns {
      grid-template-columns: 1fr;
    }
  }
</style>
