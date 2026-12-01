<!--
  Routes from here: the server's traceroutes to our DNS upstreams and to services we rely on. One
  sentence (the route that changed, or that traffic takes its usual routes), then a card per
  target: the cities it passes, the networks, hops and round trip. A changed route shows the usual
  way beside today's, with the new stops marked. Shown only where the server traces routes.
-->
<script lang="ts">
  import { WARREN } from '$shared/board-weather.js';
  import { useSignal } from '$lib/signal.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import {
    routesSentence,
    routeLine,
    usualLine,
    viaLine,
    eventText,
    retiredText
  } from '$lib/sentences/routes';
  import { fit } from '$lib/board/fit';
  import type { Json } from '$lib/api';
  import Sentence from '../../components/Sentence.svelte';
  import StatusDot from '../../components/StatusDot.svelte';

  const signal = useSignal();
  const frame = useFrame();
  const tz = WARREN.timezone;
  const paths = $derived(signal.local.report?.paths);
  const said = $derived(routesSentence(paths, tz));
  $effect(() => frame.set(said.field));
  // Changed routes first; at most four cards.
  const targets = $derived(
    ((paths?.targets || []) as Json[])
      .map((t, i) => [t, i] as const)
      .sort(([a, i], [b, j]) => Number(!!b.active) - Number(!!a.active) || i - j)
      .map(([t]) => t)
      .slice(0, 4)
  );
  const TONE: Record<string, string> = { ok: 'ok', attention: 'watch', learning: 'wait', unknown: 'unknown' };
  const latest = (t: Json) => t.events?.[0];
</script>

<div class="routes">
  <div class="say" use:fit>
    <Sentence size="board-small" kicker={said.kicker} headline={said.headline} detail={said.detail} />
  </div>
  <ul class="targets" aria-label="Routes from here" style:--columns={String(Math.max(1, targets.length))}>
    {#each targets as t (t.name)}
      <li class="target" class:changed={!!t.active} data-state={t.state}>
        <h2 class="name"><StatusDot state={TONE[t.state] || 'unknown'} glyph /><span>{t.subject}</span></h2>
        {#if t.active && t.baseline}
          <p class="way usual"><span class="tag">Usual</span>{t.baseline.cities.join(' → ') || '—'}</p>
          <p class="way now">
            <span class="tag">Now</span>
            {#each t.cities as city, i (i)}{#if i}<span class="arrow"> → </span>{/if}<span
                class:new={!t.baseline.cities.includes(city)}
              >
                {city}
              </span>{/each}
          </p>
          <p class="facts">
            {t.hopCount} hops (usually {t.baseline.hopCount}) · {Math.round(t.rttMs)} ms (usually {Math.round(
              t.baseline.rttMs
            )})
          </p>
        {:else}
          <p class="way">{routeLine(t)}</p>
          <p class="facts">{viaLine(t) || usualLine(t)}</p>
          {#if latest(t)}<p class="history">{eventText(latest(t), tz)}</p>{/if}
        {/if}
      </li>
    {/each}
  </ul>
  {#if paths?.retired?.length}
    <p class="retired">{retiredText(paths.retired[0], tz)}</p>
  {/if}
</div>

<style>
  /* Sizes in the Board's design pixel (--u). */
  .routes {
    height: 100%;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto auto;
    gap: calc(var(--u) * 24);
  }
  .say {
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
  }
  .targets {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: calc(var(--u) * 20);
    margin: 0;
    padding: 0;
    list-style: none;
    align-items: start;
  }
  .target {
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 22) calc(var(--u) * 28);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 8);
    min-width: 0;
  }
  .changed {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) rgb(27 20 7 / 0.18);
  }
  .name {
    margin: 0;
    display: flex;
    gap: calc(var(--u) * 12);
    align-items: center;
    font-size: max(15px, calc(var(--u) * 26));
    font-weight: 700;
    min-width: 0;
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .way {
    margin: 0;
    font-size: max(15px, calc(var(--u) * 26));
    font-weight: 600;
    line-height: 1.3;
  }
  .tag {
    display: inline-block;
    min-width: 3.4em;
    font-size: 0.75em;
    font-weight: 700;
    opacity: 0.7;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .usual {
    opacity: 0.75;
  }
  .tag {
    margin-right: 0.5em;
  }
  .arrow {
    margin: 0 0.25em;
  }
  .new {
    background: #1b1407;
    color: #fff;
    border-radius: var(--radius-sm);
    padding: 0 calc(var(--u) * 8);
  }
  .facts,
  .history,
  .retired {
    margin: 0;
    font-size: max(13px, calc(var(--u) * 20));
    line-height: 1.3;
    opacity: 0.85;
  }
  .history {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  @media (max-width: 1100px) {
    .routes {
      height: auto;
    }
    .targets {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    }
  }
</style>
