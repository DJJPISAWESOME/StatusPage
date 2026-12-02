<!--
  Services. The overview says how everything is in one sentence ("Google Workspace is down.")
  with cards for the rest of the day: schools, weather, the network and security. Then one page
  per issue: what is wrong, since when, what it affects and its possible cause. The queue of
  issues sits under the sentence; the 7-day Uptime page follows.
-->
<script lang="ts">
  import { layerOf, ago, elapsed } from '$shared/board-services.js';
  import { closingsSummary } from '$shared/closings.js';
  import { localConditions } from '$shared/board-weather.js';
  import { weatherInfo } from '$shared/weather-icons.js';
  import type { Row } from '$shared/network-board.js';
  import { useSignal } from '$lib/signal.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import { LABELS, sentence as capital } from '$lib/format';
  import { servicesSentence, issueSentence } from '$lib/sentences/services';
  import { withLocal } from '$lib/sentences/local';
  import { withMonitor } from '$lib/sentences/monitor';
  import { kevItems } from '$lib/news';
  import type { BoardEngine } from '$lib/board/engine.svelte';
  import type { Card } from '$lib/sentences/types';
  import type { Json } from '$lib/api';
  import { fit } from '$lib/board/fit';
  import Sentence from '../../components/Sentence.svelte';
  import Cards from '../../components/Cards.svelte';
  import StatusDot from '../../components/StatusDot.svelte';

  let {
    engine,
    summary,
    groups,
    verdict
  }: {
    engine: BoardEngine;
    summary: Json;
    groups: { title: string; rows: Row[] }[];
    verdict: { tone: string; title: string; detail: string };
  } = $props();
  const signal = useSignal();
  const frame = useFrame();
  const issues: Json[] = $derived(summary.issues);
  const index = $derived(engine.servicePage - engine.issueOffset);
  const focus = $derived(index >= 0 ? issues[index] : null);
  const said = $derived(
    focus
      ? issueSentence(focus, index, issues.length, layerOf(focus.service).name, signal.causeOf)
      : withMonitor(
          withLocal(servicesSentence(summary, signal.causeOf), summary, signal.local.report),
          signal.status.raw?.localMonitor
        )
  );
  $effect(() => frame.set(said.field));

  const overviewCards = $derived.by((): Card[] => {
    const cards: Card[] = [];
    cards.push({
      label: 'Services',
      value: `${summary.counts.operational} of ${summary.total} working`,
      note: summary.counts.unknown ? `${summary.counts.unknown} can’t be confirmed` : 'For US users'
    });
    const shut = closingsSummary(signal.closings.data);
    const home = shut?.home?.[0];
    cards.push({
      label: 'Schools',
      value: home ? home.status : shut ? 'Open as usual' : '—',
      note: shut?.count
        ? `${shut.count} closings and delays statewide`
        : shut
          ? 'No closings reported'
          : 'Closings unavailable'
    });
    const now = localConditions(signal.boardWeather.forecast?.conditions).current;
    cards.push({
      label: 'Warren',
      value: Number.isFinite(now.temperature_2m)
        ? `${Math.round(now.temperature_2m)}° ${weatherInfo(now.weather_code).label.toLowerCase()}`
        : '—',
      note: signal.boardWeather.forecast?.alerts?.items?.[0]?.event || 'No weather alerts'
    });
    const latency = groups[0]?.rows.find(r => r.label === 'Latency to Signal');
    cards.push({
      label: 'Network',
      value: latency && latency.value !== '—' ? latency.value : '—',
      note: verdict.title,
      tone: verdict.tone
    });
    const patch = kevItems(signal.kev.data, 10).filter(i => i.ours);
    cards.push({
      label: 'Security',
      value: patch.length ? `${patch.length} to patch` : signal.kev.data?.available ? 'Nothing urgent' : '—',
      note: patch.length
        ? [...new Set(patch.map(i => i.product || i.vendor))].slice(0, 2).join(', ')
        : 'CISA exploited-flaw catalog'
    });
    return cards;
  });

  const issueCards = $derived.by((): Card[] => {
    if (!focus) return [];
    const { service, state } = focus;
    const incidents: Json[] = service.incidents || [];
    const lead =
      incidents.find(i => i.impact === state) ||
      incidents.find(i => i.impact !== 'operational') ||
      incidents[0];
    const affected: string[] = (service.affected || []).map((c: Json) => c.name);
    const parts: string[] = lead?.components?.length ? lead.components : affected;
    const cards: Card[] = [
      {
        label: lead?.kind === 'maintenance' ? 'Window' : 'Open for',
        value: lead?.startedAt ? elapsed(lead.startedAt) || '—' : '—',
        note: LABELS[state]
      },
      {
        label: 'Stage',
        value: capital(lead?.status) || '—',
        note: lead?.updatedAt ? `Updated ${ago(lead.updatedAt)}` : ''
      },
      {
        label: 'Affects',
        value: parts.length ? parts.slice(0, 2).join(', ') : 'Not stated',
        note: parts.length > 2 ? `+${parts.length - 2} more` : ''
      }
    ];
    const cause = signal.causeOf(service);
    if (cause)
      cards.push({ label: 'Possible cause', value: cause.name, note: cause.title, tone: 'attention' });
    if (service.held)
      cards.push({ label: 'Last check', value: 'Failed', note: `Status from ${ago(service.lastSuccessAt)}` });
    return cards;
  });
</script>

<div class="services">
  <div class="say" use:fit>
    <Sentence kicker={said.kicker} headline={said.headline} detail={said.detail} />
    {#if focus && focus.service.incidents?.[0]?.body}
      <blockquote class="quote">
        {focus.service.incidents.find((i: Json) => i.impact === focus.state)?.body ||
          focus.service.incidents[0].body}
      </blockquote>
    {/if}
  </div>
  {#if issues.length}
    <div class="queue-row">
      <ol class="queue" aria-label={`Issues · ${Math.max(1, index + 1)} of ${issues.length}`}>
        {#each issues as { service, state }, i (service.id)}
          <li class:current={i === index}>
            <button type="button" aria-label={`Show ${service.name}`} onclick={() => engine.showIssue(i)}>
              <StatusDot {state} glyph /><span>{service.name}</span>
            </button>
          </li>
        {/each}
      </ol>
      <div class="paging">
        <button
          type="button"
          class="page-button"
          aria-label="Previous page"
          onclick={() => engine.turnService(-1)}
        >
          ←
        </button>
        <button
          type="button"
          class="page-button"
          aria-label="Next page"
          onclick={() => engine.turnService(1)}
        >
          →
        </button>
      </div>
    </div>
  {/if}
  <Cards
    cards={focus ? issueCards : overviewCards}
    label={focus ? `${focus.service.name} details` : 'Today at a glance'}
  />
</div>

<style>
  .services {
    height: 100%;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto auto;
    gap: calc(var(--u) * 24);
  }
  .say {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(var(--u) * 20);
    min-height: 0;
    overflow: hidden;
  }
  .quote {
    margin: 0;
    max-width: calc(var(--u) * 1400);
    font-size: max(16px, calc(var(--u) * 30));
    line-height: 1.35;
    opacity: 0.85;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  :global([data-tight='1']) .quote {
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }
  :global([data-tight='2']) .quote {
    display: none;
  }
  .queue-row {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 16);
  }
  /* One row of issues; the rest are a page turn away. */
  .queue {
    display: flex;
    gap: calc(var(--u) * 10);
    margin: 0;
    padding: 0;
    list-style: none;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }
  .queue li {
    flex: none;
  }
  .queue button {
    display: inline-flex;
    gap: calc(var(--u) * 10);
    align-items: center;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--on-field-card);
    padding: calc(var(--u) * 10) calc(var(--u) * 18);
    font: 600 max(15px, calc(var(--u) * 24)) var(--font-sans);
    color: inherit;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }
  .queue button:hover {
    background: rgb(255 255 255 / 0.8);
  }
  .queue .current button {
    background: #1b1407;
    color: #fff;
  }
  .paging {
    display: flex;
    gap: calc(var(--u) * 8);
  }
  .page-button {
    width: max(36px, calc(var(--u) * 56));
    height: max(36px, calc(var(--u) * 56));
    border-radius: 50%;
    border: 0;
    background: var(--on-field-card);
    font-size: max(16px, calc(var(--u) * 26));
    color: inherit;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }
  .page-button:hover {
    background: rgb(255 255 255 / 0.8);
  }
  @media (max-width: 1100px) {
    .services {
      height: auto;
    }
    .queue {
      flex-wrap: wrap;
    }
  }
</style>
