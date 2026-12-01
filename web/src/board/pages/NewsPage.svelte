<!--
  News, two pages on the neutral ground. The Signal Desk: one headline (an exploited flaw in
  software you run, else a breaking story, else the newest vendor announcement), then cards for
  what your vendors announced (status beside each), security news and the next Patch Tuesday.
  Then National & Rhode Island, East Bay first. Breaking news never comes from service status.
-->
<script lang="ts">
  import { relatedServices } from '$shared/news-desk.js';
  import { WARREN } from '$shared/board-weather.js';
  import { boardStatus } from '$shared/board-status.js';
  import { useSignal } from '$lib/signal.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import { LABELS } from '$lib/format';
  import { storyMeta, worldMeta, sourcesLine, vendorGroups, kevItems } from '$lib/news';
  import { newsSentence } from '$lib/sentences/news';
  import type { Json } from '$lib/api';
  import { fit } from '$lib/board/fit';
  import Sentence from '../../components/Sentence.svelte';

  let { page }: { page: number } = $props();
  const signal = useSignal();
  const frame = useFrame();
  $effect(() => frame.set('neutral'));
  const data = $derived(signal.news.data);
  const news = $derived(data && !data.error ? data : null);
  const tz = WARREN.timezone;
  const lead = $derived(newsSentence(news, signal.kev.data));
  const breaking = $derived(news?.breaking?.[0]);
  const related = $derived(
    breaking ? relatedServices(breaking, signal.status.boardServices, s => boardStatus(s), LABELS) : []
  );
  const patch = $derived.by(() => {
    if (!news?.patchTuesday) return null;
    const day = Date.parse(`${news.patchTuesday}T12:00:00`),
      days = Math.round((day - Date.now()) / 86400000);
    return `${new Date(day).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz })} · ${days <= 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`;
  });
  interface StoryCard {
    desk: string;
    title: string;
    meta: string;
    tone?: string;
  }
  const deskCards = $derived.by((): StoryCard[] => {
    if (!news) return [];
    const cards: StoryCard[] = vendorGroups(news, 1)
      .filter(g => g.items[0].title !== lead.headline)
      .slice(0, 2)
      .map(g => {
        const status = relatedServices(
          { vendors: [g.vendor] },
          signal.status.boardServices,
          s => boardStatus(s),
          LABELS
        );
        const worst = status.find(r => r.state !== 'operational');
        return {
          desk: `${g.vendor}${status.length ? ` · ${worst ? LABELS[worst.state] : 'Operational'}` : ''}`,
          title: g.items[0].title,
          meta: storyMeta(g.items[0], true),
          tone: worst?.state
        };
      });
    const security = (news.sections?.security || []).find((s: Json) => s.title !== lead.headline);
    const kev = kevItems(signal.kev.data, 3).filter(k => !lead.headline.startsWith(k.product || k.vendor));
    if (kev[0])
      cards.push({
        desk: 'Exploited flaws · CISA',
        title: `${kev[0].vendor} ${kev[0].product}: ${kev[0].name}`,
        meta: `${kev[0].cveID}${kev[0].dueDate ? ` · patch by ${kev[0].dueDate}` : ''}`
      });
    else if (security)
      cards.push({ desk: 'Security', title: security.title, meta: storyMeta(security, true) });
    if (patch) cards.push({ desk: 'Next Patch Tuesday', title: patch, meta: 'Microsoft, Adobe and others' });
    return cards.slice(0, 3);
  });
  const world = $derived.by((): StoryCard[] => {
    const local: Json[] = news?.local || [],
      national: Json[] = news?.national || [];
    // The story in the headline is not repeated in a card.
    const fresh = (item: Json) => item.title !== worldLead?.title;
    return [
      ...local
        .filter(fresh)
        .slice(0, 2)
        .map(item => ({
          desk: item.home ? 'Rhode Island · East Bay' : 'Rhode Island',
          title: item.title,
          meta: worldMeta(item, true)
        })),
      ...national
        .filter(fresh)
        .slice(0, 2)
        .map(item => ({ desk: 'National', title: item.title, meta: worldMeta(item, true) }))
    ];
  });
  const worldLead = $derived(
    (news?.breaking || []).find((item: Json) => item.desk !== 'tech') ||
      news?.local?.find((i: Json) => i.home) ||
      news?.national?.[0] ||
      null
  );
  const sources = $derived(sourcesLine(news));
</script>

{#if !news}
  <Sentence
    kicker="The Signal Desk"
    headline={!data ? 'Loading the news…' : 'News is unavailable right now.'}
    detail="Feeds are retried every few minutes."
  />
{:else if page === 0}
  <div class="say" use:fit>
    <Sentence
      size="board-small"
      pill={lead.pill}
      kicker={lead.kicker}
      headline={lead.headline}
      detail={lead.detail}
    />
    {#if breaking && lead.headline !== breaking.title}
      <p class="breaking mc-breaking"><b>BREAKING</b> {breaking.title} · {storyMeta(breaking, true)}</p>
    {/if}
    {#if breaking && related.length}
      <p class="related mc-related"><b>Status pages</b> {related.map(r => r.text).join(' · ')}</p>
    {/if}
  </div>
  <ul class="stories" aria-label="More from the desk">
    {#each deskCards as card, i (i)}
      <li class="story mc-section" data-tone={card.tone}>
        <span class="desk">{card.desk}</span><strong>{card.title}</strong><small>{card.meta}</small>
      </li>
    {/each}
  </ul>
  <p class="foot">
    {news.refreshFailed ? 'Refresh failed · showing earlier headlines · ' : ''}{sources.ok} of {sources.total} sources
    · updated {news.fetchedAt
      ? new Date(news.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })
      : 'recently'}
  </p>
{:else}
  <div class="say" use:fit>
    <Sentence
      size="board-small"
      pill={worldLead?.breaking ? (worldLead.desk === 'local' ? 'Breaking · Rhode Island' : 'Breaking') : ''}
      kicker="National & Rhode Island"
      headline={worldLead?.title || 'A quiet news day.'}
      detail={worldLead?.summary || ''}
    />
  </div>
  <ul
    class="stories mc-world-columns"
    class:four={world.length >= 4}
    aria-label="National and Rhode Island stories"
  >
    {#each world as card, i (i)}
      <li class="story">
        <span class="desk">{card.desk}</span><strong>{card.title}</strong><small>{card.meta}</small>
      </li>
    {:else}<li class="story"><strong>No stories right now.</strong></li>{/each}
  </ul>
{/if}

<style>
  /* Sizes in the Board's design pixel (--u). */
  .say {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(var(--u) * 18);
    min-height: 0;
    overflow: hidden;
  }
  .breaking,
  .related {
    margin: 0;
    font-size: max(15px, calc(var(--u) * 24));
    max-width: calc(var(--u) * 1600);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .breaking b {
    background: var(--field-problem);
    color: #1b1407;
    border-radius: var(--radius-pill);
    padding: calc(var(--u) * 4) calc(var(--u) * 12);
    margin-right: calc(var(--u) * 8);
    font-size: max(13px, calc(var(--u) * 20));
  }
  :global([data-tight='2']) .related {
    display: none;
  }
  .stories {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: calc(var(--u) * 20);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .stories.four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .story {
    background: #fff;
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 24) calc(var(--u) * 28);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
    min-width: 0;
  }
  .story[data-tone='outage'],
  .story[data-tone='degraded'] {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) var(--field-attention);
  }
  .desk {
    font-size: max(14px, calc(var(--u) * 21));
    font-weight: 600;
    color: #5a4f3e;
  }
  .story strong {
    font-size: max(17px, calc(var(--u) * 30));
    line-height: 1.2;
    text-wrap: pretty;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .story small {
    margin-top: auto;
    font-size: max(14px, calc(var(--u) * 19));
    color: #5a4f3e;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .foot {
    margin: 0;
    font-size: max(14px, calc(var(--u) * 18));
    color: #5a4f3e;
  }
  @media (max-width: 1100px) {
    .stories,
    .stories.four {
      grid-template-columns: 1fr;
    }
    .story strong {
      font-size: 22px;
    }
    .breaking,
    .related {
      white-space: normal;
    }
  }
</style>
