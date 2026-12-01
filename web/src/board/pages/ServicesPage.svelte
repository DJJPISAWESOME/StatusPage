<!--
  Services: the verdict, the 32 services as a layer stack (where trouble sits, not proven
  cause) with 7-day bars, the spotlight on one issue at a time with the queue of the others, and
  context below: coming maintenance, failed checks, problems resolved this week, notices abroad.
-->
<script lang="ts">
  import { servicesByLayer, layerOf, ago, until, elapsed, issuePages } from '$legacy/board-services.js';
  import { boardStatus } from '$legacy/board-status.js';
  import { WARREN } from '$legacy/board-weather.js';
  import { useSignal } from '$lib/signal.svelte';
  import { LABELS, STATUS_ICON, sentence } from '$lib/format';
  import { weekBar, resolvedThisWeek, roughDuration } from '$lib/uptime';
  import { causesOf, causeText } from '$lib/causes';
  import type { BoardEngine } from '$lib/board/engine.svelte';
  import type { Json } from '$lib/api';
  import PageHeader from '../../components/PageHeader.svelte';
  import StatusDot from '../../components/StatusDot.svelte';

  let { engine, services, summary }: { engine: BoardEngine; services: Json[]; summary: Json } = $props();
  const { week } = useSignal();
  const pages = $derived(issuePages(summary.issues, 1));
  const focus = $derived(pages[engine.servicePage]?.[0] || null);
  const issueOf = $derived(new Map(summary.issues.map((issue: Json) => [issue.service.id, issue])));
  const freshest = $derived.by(() => {
    const checked = services.map(s => Date.parse(s.lastSuccessAt)).filter(Number.isFinite);
    return checked.length ? new Date(Math.max(...checked)).toISOString() : null;
  });
  const layers = $derived(
    servicesByLayer(services).map(({ layer, services: members }) => {
      const affected = members.filter(s => issueOf.has(s.id));
      const unknown = members.filter(s => boardStatus(s) === 'unknown');
      const worst = ['outage', 'degraded', 'maintenance'].find(state =>
        affected.some(s => (issueOf.get(s.id) as Json).state === state)
      );
      const lead = (s: Json) => {
        const issue = issueOf.get(s.id) as Json,
          incident = (s.incidents || []).find((i: Json) => i.impact === issue.state) || s.incidents?.[0];
        return `${s.name}: ${incident?.title || LABELS[issue.state]}`;
      };
      return {
        layer,
        members,
        worst,
        why: affected.length
          ? affected.map(lead).join(' · ')
          : unknown.length
            ? `${unknown.map(s => s.name).join(', ')} unconfirmed · others operational`
            : `All ${members.length} operational`,
        tone: affected.length ? 'hot' : unknown.length ? 'unknown' : 'ok'
      };
    })
  );
  const spot = $derived.by(() => {
    if (!focus) return null;
    const { service, state } = focus,
      incidents: Json[] = service.incidents || [];
    const lead = incidents.find(i => i.impact === state) || incidents.find(i => i.impact !== 'operational') || incidents[0];
    const affected: string[] = (service.affected || []).map((c: Json) => c.name);
    const parts: string[] = lead?.components?.length ? lead.components : affected;
    const total = lead?.componentCount || service.affectedCount || parts.length;
    const facts = [
      [lead?.kind === 'maintenance' ? 'Window' : 'Open for', lead?.startedAt ? elapsed(lead.startedAt) : null],
      ['Stage', sentence(lead?.status)],
      [
        'Affects',
        parts.length
          ? `${parts.slice(0, 3).join(', ')}${total > Math.min(3, parts.length) ? ` +${total - Math.min(3, parts.length)}` : ''}`
          : null
      ],
      ['Updated', lead?.updatedAt ? ago(lead.updatedAt) : service.lastSuccessAt ? `checked ${ago(service.lastSuccessAt)}` : null],
      ['Check', service.held ? `failed · status from ${ago(service.lastSuccessAt)}` : null]
    ].filter(([, v]) => v) as [string, string][];
    return {
      service,
      state,
      layer: layerOf(service).name,
      title:
        lead?.title ||
        (affected.length
          ? `${affected.slice(0, 3).join(', ')} ${state === 'maintenance' ? 'in maintenance' : 'affected'}`
          : `${LABELS[state]} reported by the provider`),
      body:
        lead?.body ||
        (lead
          ? ''
          : affected.length
            ? `The provider marks ${affected.join(', ')} as ${LABELS[state].toLowerCase()} but has not posted an incident.`
            : 'The provider has not posted details yet.'),
      facts,
      causes: causesOf(service)
    };
  });
  const more = (count: number, shown: number) => (count > shown ? `+${count - shown} more` : '');
  const notes = $derived.by(() => {
    const boxes: { title: string; tone: string; rows: [string, string][]; more: string }[] = [];
    if (summary.upcoming.length)
      boxes.push({
        title: 'Coming up',
        tone: 'maintenance',
        rows: summary.upcoming
          .slice(0, 2)
          .map(({ service, item }: Json) => [
            service.name,
            `${item.title} · ${until(item.scheduledFor || item.startedAt, Date.now(), WARREN.timezone) || 'time not given'}`
          ]),
        more: more(summary.upcoming.length, 2)
      });
    if (summary.unconfirmed.length)
      boxes.push({
        title: `Can't confirm · ${summary.unconfirmed.length}`,
        tone: 'unknown',
        rows: summary.unconfirmed
          .slice(0, 2)
          .map(({ service }: Json) => [
            service.name,
            `${service.error || 'Last check is too old to trust.'}${service.lastSuccessAt ? ` Last confirmed ${ago(service.lastSuccessAt)}.` : ''}`
          ]),
        more: more(summary.unconfirmed.length, 2)
      });
    const resolved = resolvedThisWeek(services, week.totals, s => boardStatus(s));
    if (resolved.length)
      boxes.push({
        title: 'Resolved this week',
        tone: 'resolved',
        rows: resolved.slice(0, 2).map(({ service, state, ms }) => [service.name, `${LABELS[state]} ${roughDuration(ms)}`]),
        more: more(resolved.length, 2)
      });
    if (summary.notices.length)
      boxes.push({
        title: 'Outside the US · not counted',
        tone: 'abroad',
        rows: summary.notices.slice(0, 2).map(({ service, item }: Json) => [service.name, item.title]),
        more: more(summary.notices.length, 2)
      });
    if (!boxes.length)
      boxes.push({
        title: 'All quiet',
        tone: 'resolved',
        rows: [['Nothing scheduled', 'No maintenance, notices or failed checks right now.']],
        more: ''
      });
    return boxes;
  });
  const blind = $derived(services.length > 0 && summary.counts.unknown === services.length);
</script>

<div class="services">
  <PageHeader
    title={summary.verdict.title}
    subtitle={[summary.verdict.detail, freshest ? `checked ${ago(freshest)}` : null].filter(Boolean).join(' · ')}
    tone={summary.verdict.tone}
    icon={STATUS_ICON[summary.verdict.tone] || '?'}
  >
    {#if pages.length > 1}
      <div class="paging">
        <button type="button" class="button" aria-label="Previous issue" onclick={() => engine.turnService(-1)}>←</button>
        <button type="button" class="button" aria-label="Next issue" onclick={() => engine.turnService(1)}>→</button>
      </div>
    {/if}
  </PageHeader>

  <section class="stack" aria-label="Services by layer">
    {#each layers as row (row.layer.id)}
      <section class="layer tone-{row.tone} s-{row.worst || 'none'}" data-layer={row.layer.id}>
        <header>
          <h2>{row.layer.name}</h2>
          <small>{row.layer.detail}</small>
        </header>
        <ul class="chips">
          {#each row.members as service (service.id)}
            {@const state = boardStatus(service)}
            {@const history = weekBar(week.totals?.[service.id])}
            <li
              class="chip tv-tile s-{state}"
              class:spot={service.id === focus?.service.id}
              title={`${LABELS[state]} · 7 days ${history.label}${service.incidents?.[0]?.title ? ` · ${service.incidents[0].title}` : ''}`}
            >
              <StatusDot {state} glyph />
              <span class="name tv-tile-name">{service.name}</span>
              <span class="week" aria-hidden="true"
                >{#each history.segments as seg (seg.state)}<i class="w-{seg.state}" style:width={`${seg.share * 100}%`}></i>{/each}</span
              >
            </li>
          {/each}
        </ul>
        <p class="why">{row.why}</p>
      </section>
    {/each}
    <p class="foot">
      Layers show where trouble sits, not proven cause. {week.totals
        ? 'Bars under each name: the last 7 days.'
        : 'Loading 7-day history…'}
    </p>
  </section>

  <section class="spotlight" aria-label="Issue in focus">
    {#if spot}
      <article class="focus tv-issue s-{spot.state}">
        <header>
          <strong class="service tv-issue-service">{spot.service.name}</strong>
          <span class="state">{LABELS[spot.state]}</span>
        </header>
        <p class="layer-name">{spot.layer} layer</p>
        {#each spot.causes as cause, i (i)}<p class="cause">{causeText(cause)}</p>{/each}
        <h3>{spot.title}</h3>
        {#if spot.body}<blockquote>{spot.body}</blockquote>{/if}
        <dl>
          {#each spot.facts as [label, value] (label)}<div><dt>{label}</dt><dd>{value}</dd></div>{/each}
        </dl>
      </article>
    {:else}
      <div class="calm" class:unknown={blind || !services.length}>
        <strong
          >{!services.length
            ? 'Waiting for the first status check'
            : blind
              ? 'No current status to show'
              : summary.counts.unknown
                ? 'No active incidents among confirmed services'
                : 'No active incidents affecting US users'}</strong
        >
        <span
          >{!services.length
            ? 'Status appears here within a minute.'
            : blind
              ? 'Every check is failing or out of date.'
              : `All ${summary.counts.operational} confirmed services are operational.`}</span
        >
      </div>
    {/if}
    {#if summary.issues.length > 1}
      <ol class="queue" aria-label={`Issues · ${Math.min(engine.servicePage, pages.length - 1) + 1} of ${pages.length}`}>
        {#each summary.issues as { service, state }, i (service.id)}
          <li class="s-{state}" class:current={i === engine.servicePage}>
            <button type="button" aria-label={`Show ${service.name}`} onclick={() => engine.showIssue(i)}>
              <StatusDot {state} glyph /><span>{service.name}</span><small>{LABELS[state]}</small>
            </button>
          </li>
        {/each}
      </ol>
    {/if}
  </section>

  <aside class="notes" aria-label="Context">
    {#each notes as box (box.title)}
      <section class="note tone-{box.tone} tv-note">
        <h3>{box.title}</h3>
        <ul>
          {#each box.rows as [name, text], i (i)}<li><strong>{name}</strong> <span>{text}</span></li>{/each}
        </ul>
        {#if box.more}<p class="more">{box.more}</p>{/if}
      </section>
    {/each}
  </aside>
</div>

<style>
  .services {
    height: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--space-4);
  }
  .services > :global(header) {
    grid-column: 1 / -1;
  }
  .paging {
    display: flex;
    gap: var(--space-2);
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
  }
  .layer {
    display: grid;
    grid-template-columns: 15rem minmax(0, 1fr);
    gap: var(--space-1) var(--space-4);
    padding: var(--space-3) var(--space-4);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
  }
  .layer.s-outage {
    border-color: var(--status-outage);
  }
  .layer.s-degraded {
    border-color: var(--status-degraded);
  }
  .layer.s-maintenance {
    border-color: var(--status-maintenance);
  }
  .layer header {
    grid-row: span 2;
  }
  .layer h2 {
    font-size: var(--text-lg);
  }
  .layer small {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chip {
    display: grid;
    grid-template-columns: auto auto;
    align-items: center;
    gap: 2px var(--space-2);
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--surface-2);
    border: 1px solid var(--border);
    font-size: var(--text-sm);
  }
  .chip.spot {
    border-color: var(--accent);
  }
  .week {
    grid-column: 1 / -1;
    display: flex;
    height: 3px;
    border-radius: 2px;
    overflow: hidden;
    background: var(--surface-3);
  }
  .w-operational {
    background: var(--status-operational);
  }
  .w-degraded {
    background: var(--status-degraded);
  }
  .w-outage {
    background: var(--status-outage);
  }
  .w-maintenance {
    background: var(--status-maintenance);
  }
  .w-unknown {
    background: var(--status-unknown);
  }
  .why {
    font-size: var(--text-sm);
    color: var(--status-operational);
  }
  .tone-hot .why {
    color: var(--status-degraded);
  }
  .tone-unknown .why {
    color: var(--text-muted);
  }
  .foot {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .spotlight {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
  }
  .focus,
  .calm {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 6px solid var(--status-unknown);
    border-radius: var(--radius-lg);
    min-height: 0;
    overflow: hidden;
  }
  .focus.s-outage {
    border-left-color: var(--status-outage);
  }
  .focus.s-degraded {
    border-left-color: var(--status-degraded);
  }
  .focus.s-maintenance {
    border-left-color: var(--status-maintenance);
  }
  .calm {
    border-left-color: var(--status-operational);
    justify-content: center;
    font-size: var(--text-lg);
  }
  .calm.unknown {
    border-left-color: var(--status-unknown);
  }
  .focus header {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .service {
    font-size: var(--text-2xl);
  }
  .state {
    padding: 2px var(--space-3);
    border-radius: var(--radius-pill);
    background: var(--surface-3);
    font-size: var(--text-sm);
  }
  /* A possible cause is the most useful line on the card when there is one. */
  .cause {
    font-size: var(--text-lg);
    font-weight: var(--weight-medium);
    color: var(--status-degraded);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--tint-degraded);
  }
  .layer-name {
    color: var(--text-muted);
    letter-spacing: var(--tracking-label);
    font-size: var(--text-xs);
    text-transform: uppercase;
  }
  h3 {
    font-size: var(--text-xl);
  }
  blockquote {
    margin: 0;
    padding-left: var(--space-4);
    border-left: 3px solid var(--border-strong);
    color: var(--text-muted);
    display: -webkit-box;
    -webkit-line-clamp: 5;
    line-clamp: 5;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  dl {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
    margin: 0;
  }
  dt {
    color: var(--text-muted);
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
  }
  dd {
    margin: 0;
    font-family: var(--font-mono);
  }
  .queue {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .queue button {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    padding: var(--space-1) var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--surface-2);
    cursor: pointer;
  }
  .queue .current button {
    border-color: var(--accent);
  }
  .queue small {
    color: var(--text-muted);
  }
  .notes {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .note {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-3) var(--space-4);
    min-width: 0;
  }
  .note h3 {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
    color: var(--accent);
  }
  .note ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .note li {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
    font-size: var(--text-sm);
  }
  .note li span {
    color: var(--text-muted);
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  @media (max-width: 1100px) {
    .services {
      grid-template-columns: 1fr;
      height: auto;
    }
    .layer {
      grid-template-columns: 1fr;
    }
    .layer header {
      grid-row: auto;
    }
  }
</style>
