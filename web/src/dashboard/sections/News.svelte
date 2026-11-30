<!--
  The Signal Desk: closings and delays first, then the lead story, the watch list (vendors you
  depend on and the next Patch Tuesday), four tech sections, and national and Rhode Island news.
-->
<script lang="ts">
  import { DESK, daysUntil } from '$legacy/news-desk.js';
  import { closingsSummary, kindLabel, updatedLabel } from '$legacy/closings.js';
  import { useSignal } from '$lib/signal.svelte';
  import { storyMeta, worldMeta, deskItems, sourcesLine } from '$lib/news';
  import { safeUrl, storyAge } from '$lib/format';
  import Badge from '../../components/Badge.svelte';
  import Story from '../parts/Story.svelte';

  const signal = useSignal();
  const news = $derived(signal.news.ok);
  const shut = $derived(closingsSummary(signal.closings.data));
  const watched = $derived(news ? deskItems(news).filter(i => i !== news.lead && i.vendors?.length).slice(0, 3) : []);
  const patch = $derived(news ? daysUntil(news.patchTuesday) : null);
  const sources = $derived(sourcesLine(news));
</script>

<section id="news" class="section" aria-labelledby="news-title">
  <div class="heading">
    <div>
      <span class="eyebrow">THE SIGNAL DESK</span>
      <h2 id="news-title">News</h2>
    </div>
    <Badge id="news-updated"
      >{news ? (news.fetchedAt ? `Updated ${storyAge(news.fetchedAt)}` : 'Updated') : signal.news.data ? 'Unavailable' : 'Loading'}</Badge
    >
  </div>
  {#if shut?.count}
    <div id="closings" class="closings" role="status">
      <div class="closings-head">
        <strong>Closings & delays</strong>
        <span class="muted">{shut.count} statewide · updated {shut.updated ? updatedLabel(shut.updated) : 'recently'}</span>
      </div>
      <ul>
        {#each [...shut.home, ...shut.others].slice(0, 6) as entry, i (i)}
          <li class:home={entry.home}>
            <b class="kind k-{entry.kind}">{kindLabel(entry.kind)}</b>
            <span>{entry.name}{entry.town ? ` (${entry.town})` : ''}: {entry.status}</span>
          </li>
        {/each}
      </ul>
      {#if safeUrl(signal.closings.data?.url)}
        <a href={safeUrl(signal.closings.data.url)} target="_blank" rel="noopener noreferrer">Full list ↗</a>
      {/if}
    </div>
  {/if}
  <div id="news-desk" class="desk">
    {#if !news || !news.lead}
      <p class="muted">{signal.news.data ? 'News is unavailable right now. Feeds are retried every few minutes.' : 'Loading headlines…'}</p>
    {:else}
      <div class="top">
        <article class="card lead news-lead">
          <span class="kicker">{DESK[news.lead.category] || 'News'} · Lead story</span>
          <Story item={news.lead} big />
          {#if news.lead.summary}<p class="muted">{news.lead.summary}</p>{/if}
          <small class="meta">{storyMeta(news.lead)}</small>
        </article>
        <aside class="card news-watch" aria-label="Watch list">
          <span class="kicker">WATCH LIST</span>
          {#each watched as item, i (i)}
            <div class="watch-item"><b>{item.vendors.join(', ')}</b> <Story {item} /></div>
          {/each}
          {#if patch !== null}
            <div class="watch-item">
              <b>Patch Tuesday</b>
              <span
                >{new Date(`${news.patchTuesday}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                · {patch === 0 ? 'today' : `in ${patch} day${patch === 1 ? '' : 's'}`}</span
              >
            </div>
          {/if}
        </aside>
      </div>
      <div class="columns news-sections">
        {#each Object.entries(DESK) as [key, label] (key)}
          <section class="card news-column" aria-label={label}>
            <h3>{label}</h3>
            {#each (news.sections?.[key] || []).slice(0, 4) as item, i (i)}
              <div class="story"><Story {item} /><small class="meta">{storyMeta(item)}</small></div>
            {:else}<p class="muted">No new stories.</p>{/each}
          </section>
        {/each}
      </div>
      <div class="columns two news-world">
        {#each [['national', 'National', news.national || []], ['local', 'Rhode Island', news.local || []]] as [key, label, list] (key)}
          <section class="card news-column" aria-label={label as string}>
            <h3>{label}</h3>
            {#each (list as never[]).slice(0, 5) as item, i (i)}
              <div class="story"><Story {item} /><small class="meta">{worldMeta(item)}</small></div>
            {:else}<p class="muted">No stories right now.</p>{/each}
          </section>
        {/each}
      </div>
      <p class="fine">
        {sources.ok} of {sources.total} sources{sources.failed.length ? ` · unavailable: ${sources.failed.join(', ')}` : ''}.
        Breaking stories come only from these official and news sources, never from service status.
      </p>
    {/if}
  </div>
</section>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
  }
  .eyebrow,
  .kicker {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
  }
  h2 {
    font-size: var(--text-xl);
  }
  h3 {
    font-size: var(--text-md);
    margin-bottom: var(--space-2);
  }
  .closings {
    background: var(--tint-maintenance);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .closings-head {
    display: flex;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .kind {
    font-size: var(--text-xs);
    margin-right: var(--space-2);
  }
  .home {
    font-weight: var(--weight-medium);
  }
  .desk {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .top {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
  .columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: var(--space-4);
  }
  .columns.two {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  }
  .story {
    display: flex;
    flex-direction: column;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
  }
  .meta {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .watch-item {
    display: flex;
    flex-direction: column;
  }
  @media (max-width: 800px) {
    .top {
      grid-template-columns: 1fr;
    }
  }
</style>
