<!--
  The public status page for families and staff (public.html → /public). One plain sentence on a
  field in the colour of the state, then the services, the schools, planned work and the
  district's updates. Data: /api/public, which the district's own server feeds with a sanitized
  summary; while it is silent the page says "Status updates are delayed" and shows no states.
  Phone first, light and dark with the device, no radio and no Board.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { publicSentence, stateWords, clock, UPDATE_WORDS } from '$shared/public-status.js';

  type Row = { name: string; state: string; since?: string | null; until?: string | null; at?: string[] };
  type Entry = { at: string; state: string; body: string };
  type Update = {
    id: number;
    title: string;
    state: string;
    components: string[];
    createdAt: string;
    updatedAt: string;
    resolvedAt?: string | null;
    entries: Entry[];
  };
  type Planned = { id: string; text: string; start: string; end: string; components: string[] };
  type Data = {
    configured: boolean;
    delayed: boolean;
    updatedAt?: string | null;
    lastUpdatedAt?: string | null;
    timeZone?: string;
    /** `[public] title` on the district's server (default "District status"). */
    title?: string | null;
    components: Row[];
    buildings: Row[];
    planned: Planned[];
    updates: Update[];
  };

  const POLL_MS = 120_000;
  let data = $state<Data | null>(null);
  let failed = $state(false);
  let loaded = $state(false);
  let now = $state(Date.now());
  let fetchedAt = 0;

  const said = $derived(
    loaded && !data
      ? {
          field: 'neutral' as const,
          headline: 'Status information isn’t available right now.',
          detail: 'We couldn’t reach the status service. This page will try again on its own.'
        }
      : publicSentence(data, now)
  );
  const tz = $derived(data?.timeZone || 'America/New_York');
  const title = $derived(data?.title || 'District status');
  $effect(() => {
    document.title = title;
  });
  const open = $derived((data?.updates || []).filter(u => u.state !== 'resolved'));
  const past = $derived((data?.updates || []).filter(u => u.state === 'resolved'));

  async function load(): Promise<void> {
    try {
      const response = await fetch('/api/public', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(String(response.status));
      data = await response.json();
      failed = false;
    } catch {
      failed = true;
    } finally {
      fetchedAt = Date.now();
      now = fetchedAt;
      loaded = true;
    }
  }

  const tone = (state: string) =>
    ({ operational: 'ok', degraded: 'degraded', outage: 'outage', maintenance: 'maintenance' })[state] ||
    'unknown';
  const when = (value?: string | null) => (value ? clock(value, tz, now) : '');
  const span = (p: Planned) => `${clock(p.start, tz, now)} to ${clock(p.end, tz, now)}`;

  onMount(() => {
    void load();
    // Every two minutes while the page is on screen; at once when it comes back after a while.
    const poll = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    const tick = setInterval(() => (now = Date.now()), 30_000);
    const visible = () => {
      if (!document.hidden && Date.now() - fetchedAt > 60_000) void load();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener('visibilitychange', visible);
    };
  });
</script>

<div class="page">
  <header class="band field-{said.field}" data-field={said.field}>
    <div class="inner">
      <p class="brand"><img src="/icon.svg" alt="" width="22" height="22" /> {title}</p>
      <div class="say" aria-live="polite" aria-busy={!loaded}>
        <h1 id="headline">{loaded ? said.headline : 'Checking…'}</h1>
        {#if loaded && said.detail}<p class="detail" id="detail">{said.detail}</p>{/if}
      </div>
      {#if loaded && data?.updatedAt && !data.delayed}
        <p class="stamp">Updated {when(data.updatedAt)}</p>
      {/if}
      {#if failed && data}
        <p class="stamp" role="status">
          Can’t reach the status service right now; showing what we last heard.
        </p>
      {/if}
    </div>
  </header>

  <main class="content">
    {#if open.length}
      <section aria-labelledby="open-title" class="card">
        <h2 id="open-title">What we’re working on</h2>
        {#each open as u (u.id)}
          {@render update(u)}
        {/each}
      </section>
    {/if}

    {#if data?.components?.length}
      <section aria-labelledby="services-title" class="card" id="services">
        <h2 id="services-title">Services</h2>
        <ul class="rows">
          {#each data.components as row (row.name)}
            {@render line(row)}
          {/each}
        </ul>
      </section>
    {/if}

    {#if data?.buildings?.length}
      <section aria-labelledby="schools-title" class="card" id="schools">
        <h2 id="schools-title">Schools and buildings</h2>
        <ul class="rows">
          {#each data.buildings as row (row.name)}
            {@render line(row)}
          {/each}
        </ul>
      </section>
    {/if}

    {#if data?.planned?.length}
      <section aria-labelledby="planned-title" class="card" id="planned">
        <h2 id="planned-title">Planned work</h2>
        <ul class="rows">
          {#each data.planned as p (p.id)}
            <li class="row planned">
              <span class="dot tone-maintenance" aria-hidden="true"></span>
              <div class="what">
                <strong>{p.text}</strong>
                <span class="sub">{span(p)}{p.components.length ? ` · ${p.components.join(', ')}` : ''}</span>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if past.length}
      <section aria-labelledby="history-title" class="card" id="history">
        <h2 id="history-title">Recent updates</h2>
        {#each past as u (u.id)}
          {@render update(u)}
        {/each}
      </section>
    {/if}

    <footer class="foot">
      <p>
        This page shows the district’s shared systems and updates itself every two minutes. For a problem in
        one classroom, please contact your school.
      </p>
    </footer>
  </main>
</div>

{#snippet line(row: Row)}
  <li class="row" data-state={row.state}>
    <span class="dot tone-{tone(row.state)}" aria-hidden="true"></span>
    <div class="what">
      <strong>{row.name}</strong>
      {#if row.at?.length}<span class="sub">At {row.at.join(', ')}</span>{/if}
    </div>
    <div class="state tone-{tone(row.state)}">
      <span class="words">{stateWords(row, tz, now)}</span>
      {#if row.since && row.state !== 'operational' && row.state !== 'unknown'}
        <span class="sub">since {when(row.since)}</span>
      {/if}
    </div>
  </li>
{/snippet}

{#snippet update(u: Update)}
  <article class="update" data-state={u.state}>
    <h3>{u.title}</h3>
    <p class="meta">
      <span class="badge badge-{u.state}">{UPDATE_WORDS[u.state] || u.state}</span>
      {#if u.components.length}<span>{u.components.join(', ')}</span>{/if}
    </p>
    <ol class="entries">
      {#each u.entries as e, i (i)}
        <li>
          <time datetime={e.at}>{when(e.at)}</time>
          <span class="entry-state">{UPDATE_WORDS[e.state] || e.state}.</span>
          {e.body}
        </li>
      {/each}
    </ol>
  </article>
{/snippet}

<style>
  .page {
    min-height: 100vh;
    background: var(--bg);
  }
  .band {
    color: var(--text);
    background: var(--band-neutral);
    padding: var(--space-5) var(--space-4) var(--space-6);
  }
  .band.field-calm {
    background: var(--band-calm);
  }
  .band.field-attention {
    background: var(--band-attention);
  }
  .band.field-problem {
    background: var(--band-problem);
  }
  .inner,
  .content {
    max-width: 760px;
    margin: 0 auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: var(--weight-medium);
    margin-bottom: var(--space-6);
  }
  .say {
    display: grid;
    gap: var(--space-3);
  }
  h1 {
    font-size: clamp(2rem, 8vw, 3.25rem);
    line-height: 1.02;
    letter-spacing: var(--tracking-tight);
    font-weight: var(--weight-bold);
    text-wrap: balance;
  }
  .detail {
    font-size: var(--text-lg);
    max-width: 38em;
  }
  .stamp {
    margin-top: var(--space-4);
    font-size: var(--text-sm);
    /* On every field colour the ink itself reads at 4.5:1; a muted grey would not. */
    color: var(--text);
  }
  .content {
    padding: var(--space-5) var(--space-4) var(--space-7);
    display: grid;
    gap: var(--space-4);
  }
  .card {
    background: var(--surface);
    border-radius: var(--radius-md);
    padding: var(--space-4) var(--space-4) var(--space-2);
    box-shadow: var(--elevation-1);
  }
  h2 {
    font-size: var(--text-lg);
    margin-bottom: var(--space-2);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) 0;
    border-top: 1px solid var(--border);
  }
  .row:first-child {
    border-top: 0;
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .what strong {
    font-size: var(--text-md);
    overflow-wrap: anywhere;
  }
  .sub {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .state {
    display: grid;
    justify-items: end;
    text-align: right;
    font-weight: var(--weight-medium);
  }
  .dot {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--status-unknown);
  }
  .dot.tone-ok {
    background: var(--status-operational);
  }
  .dot.tone-degraded {
    background: var(--status-degraded);
  }
  .dot.tone-outage {
    background: var(--status-outage);
  }
  .dot.tone-maintenance {
    background: var(--status-maintenance);
  }
  .state.tone-ok .words {
    color: var(--status-operational);
  }
  .state.tone-degraded .words {
    color: var(--status-degraded);
  }
  .state.tone-outage .words {
    color: var(--status-outage);
  }
  .state.tone-maintenance .words {
    color: var(--status-maintenance);
  }
  .state.tone-unknown .words {
    color: var(--text-muted);
  }
  .update {
    padding: var(--space-3) 0;
    border-top: 1px solid var(--border);
  }
  .update:first-of-type {
    border-top: 0;
  }
  h3 {
    font-size: var(--text-md);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
    margin: var(--space-1) 0 var(--space-2);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .badge {
    border-radius: var(--radius-pill);
    padding: 2px 10px;
    font-weight: var(--weight-medium);
    background: var(--tint-degraded);
    color: var(--on-tint-degraded);
  }
  .badge-resolved {
    background: var(--tint-operational);
    color: var(--text);
  }
  .badge-monitoring {
    background: var(--tint-maintenance);
    color: var(--text);
  }
  .entries {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--space-2);
  }
  .entries li {
    font-size: var(--text-sm);
  }
  time {
    font-weight: var(--weight-medium);
    margin-right: var(--space-1);
  }
  .entry-state {
    color: var(--text-muted);
    margin-right: var(--space-1);
  }
  .foot {
    font-size: var(--text-xs);
    color: var(--text-muted);
    padding: 0 var(--space-1);
  }
  @media (min-width: 720px) {
    .band {
      padding: var(--space-6) var(--space-5) var(--space-7);
    }
    .content {
      padding-inline: var(--space-5);
    }
    .card {
      padding: var(--space-5) var(--space-5) var(--space-3);
    }
  }
</style>
