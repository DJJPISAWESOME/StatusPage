<!--
  On our network: what the server checks from inside the district (its [[checks]]), in one
  sentence ("The Bristol building is on battery power.") with a card per group (Core, Building,
  Apps…). Each row is a check: its state, its name and one short value; a check that needs
  attention says why underneath. Checks that depend on something that is down say so instead of
  raising problems of their own. Shown only where the server reports local checks.
-->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import { localSentence, ordered, shortValue, TONE } from '$lib/sentences/local';
  import { fit } from '$lib/board/fit';
  import type { Json } from '$lib/api';
  import Sentence from '../../components/Sentence.svelte';
  import StatusDot from '../../components/StatusDot.svelte';

  /** Rows a group shows before "+N more, all fine". */
  const ROWS = 5;

  const signal = useSignal();
  const frame = useFrame();
  const report = $derived(signal.local.report);
  const said = $derived(localSentence(report));
  $effect(() => frame.set(said.field));
  const groups = $derived(
    ((report?.groups || []) as Json[]).map(g => {
      const checks = ordered(g.checks);
      const shown = checks.length > ROWS ? checks.slice(0, ROWS - 1) : checks;
      const more = checks.slice(shown.length);
      return {
        name: g.name as string,
        checks: shown,
        more: more.length,
        moreFine: more.every((c: Json) => c.state === 'ok'),
        bad: checks.filter((c: Json) => c.state === 'problem' || c.state === 'attention').length
      };
    })
  );
</script>

<div class="local">
  <div class="say" use:fit>
    <Sentence size="board-small" kicker={said.kicker} headline={said.headline} detail={said.detail} />
  </div>
  {#if report?.refreshFailed}
    <p class="stale">These results are from the last successful check.</p>
  {/if}
  <ul class="groups" aria-label="Checks on our network" style:--columns={String(Math.max(1, groups.length))}>
    {#each groups as group (group.name)}
      <li class="group" class:troubled={group.bad > 0}>
        <h2 class="group-name">
          {group.name}{#if group.bad}<span class="count">{group.bad} to look at</span>{/if}
        </h2>
        <ul class="checks">
          {#each group.checks as check (check.name)}
            <li class="check" data-state={check.state}>
              <StatusDot state={TONE[check.state] || 'unknown'} glyph />
              <span class="name">{check.name}</span>
              <span class="value">{shortValue(check)}</span>
              {#if check.state !== 'ok'}<span class="why">{check.reason}</span>{/if}
            </li>
          {/each}
          {#if group.more}
            <li class="more">+{group.more} more{group.moreFine ? ', all fine' : ''}</li>
          {/if}
        </ul>
      </li>
    {/each}
  </ul>
</div>

<style>
  /* Sizes in the Board's design pixel (--u). */
  .local {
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
  .stale {
    margin: 0;
    font-size: max(14px, calc(var(--u) * 22));
    font-weight: 600;
    opacity: 0.8;
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    gap: calc(var(--u) * 20);
    margin: 0;
    padding: 0;
    list-style: none;
    align-items: start;
  }
  .group {
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 22) calc(var(--u) * 28);
    min-width: 0;
  }
  .troubled {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) rgb(27 20 7 / 0.18);
  }
  .group-name {
    margin: 0 0 calc(var(--u) * 10);
    display: flex;
    justify-content: space-between;
    gap: calc(var(--u) * 12);
    font-size: max(14px, calc(var(--u) * 22));
    font-weight: 600;
    opacity: 0.8;
  }
  .count {
    font-weight: 700;
  }
  .checks {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 10);
  }
  .check {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: calc(var(--u) * 12);
    font-size: max(15px, calc(var(--u) * 26));
    line-height: 1.25;
  }
  .name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .value {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .why {
    grid-column: 2 / -1;
    font-size: max(13px, calc(var(--u) * 20));
    opacity: 0.85;
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .more {
    font-size: max(13px, calc(var(--u) * 20));
    opacity: 0.75;
  }
  @media (max-width: 1100px) {
    .local {
      height: auto;
    }
    .groups {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    }
    .why {
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
  }
</style>
