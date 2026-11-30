<!--
  Network, four pages:
   1 At a glance: one verdict, then this display, our networks, upstreams and the region, plus the
     version this display runs and how it last updated.
   2 The path: this display → our network → upstreams in BGP → Cloudflare edge → the internet.
   3 Routing timeline: seven days of Radar reports as lanes, with the reports beneath (paged).
   4 Launch control: AS402280's checklist, until every network is announced.
  Missing data is always "unknown", never "ok". Routing detections do not prove customer impact.
-->
<script lang="ts">
  import { WARREN } from '$legacy/board-weather.js';
  import { asnLabel, launchPending, networkReportState, reportPage } from '$legacy/network-report.js';
  import { pathHops, timelineDays, launchSteps, ongoing, type Row } from '$legacy/network-board.js';
  import { feedDiagnostic, timelineSection } from '$legacy/network-channel.js';
  import type { DiagnosticsState } from '$legacy/diagnostics.js';
  import { useSignal } from '$lib/signal.svelte';
  import type { BoardEngine } from '$lib/board/engine.svelte';
  import type { Json } from '$lib/api';
  import PageHeader from '../../components/PageHeader.svelte';
  import ListRow from '../../components/ListRow.svelte';
  import StatusDot from '../../components/StatusDot.svelte';
  import VersionLine from '../../components/VersionLine.svelte';
  import RoutingTimeline from '../../components/RoutingTimeline.svelte';
  import ScrollRegion from '../../components/ScrollRegion.svelte';

  let {
    engine,
    groups,
    verdict,
    diag,
    context,
    reports,
    reportSize
  }: {
    engine: BoardEngine;
    groups: { title: string; rows: Row[] }[];
    verdict: { tone: string; title: string; detail: string };
    diag: DiagnosticsState;
    context: Json;
    reports: Json[];
    reportSize: number;
  } = $props();
  const { watch } = useSignal();
  const report = $derived(watch.report);
  const ok = $derived(report && !report.error ? report : null);
  const page = $derived(engine.networkPage);
  const titles = $derived(engine.pages('network'));
  const SUBTITLES = [
    'NETWORK · This display, our networks and beyond',
    'NETWORK · How this display reaches the internet · BGP from RIPE RIS',
    'RIPE + RADAR · Routing events in the last 7 days',
    'NETWORK LAUNCH · Shown until the new network is announced'
  ];
  const GLYPH: Record<string, string> = { ok: '✓', watch: '!', bad: '✕', wait: '…', unknown: '?' };
  const tz = WARREN.timezone;
  const date = (value: string | number | undefined) =>
    value
      ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : 'Time unavailable';
  const stale = $derived(
    !!report && !report.error && (report.refreshFailed || (report.checkedAt && Date.now() - Date.parse(report.checkedAt) > 600000))
  );
  const hops = $derived(pathHops(report, diag, context));
  const pathNotes = $derived.by(() => {
    const notes: { tone: string; title: string; detail: string }[] = [];
    if (!ok) {
      notes.push({ tone: 'unknown', title: 'Network report unavailable', detail: 'Routing and incident reports will appear here once the report loads.' });
    } else {
      const upstream = ok.upstream?.events?.[0];
      if (upstream)
        notes.push({
          tone: ongoing(upstream) ? 'watch' : 'ok',
          title: `${upstream.type} · ${upstream.asns
            .slice(0, 2)
            .map((asn: number) => asnLabel(ok, asn))
            .join(', ')}`,
          detail: `${upstream.state} · first seen ${date(upstream.start)}. Local impact unconfirmed.`
        });
      else
        notes.push({
          tone: ok.upstream?.available ? 'ok' : 'unknown',
          title: 'No upstream reports',
          detail: ok.upstream?.available ? 'Nothing in the last 7 days names our upstreams.' : 'Upstream report coverage is incomplete right now.'
        });
      const live = (ok.networks || []).filter((n: Json) => !launchPending(n));
      const open = live.filter((n: Json) => (n.events || []).some(ongoing));
      notes.push({
        tone: open.length ? 'watch' : live.every((n: Json) => n.announced) ? 'ok' : 'bad',
        title: open.length ? `Reports name ${open.map((n: Json) => `AS${n.asn}`).join(', ')}` : 'Our networks announce normally',
        detail: live.map((n: Json) => asnLabel(ok, n.asn)).join(' · ') || 'No networks configured'
      });
      for (const n of (ok.networks || []).filter(launchPending))
        notes.push({ tone: 'wait', title: `AS${n.asn} launch pending`, detail: 'Its upstreams will appear in the path once routes are announced.' });
    }
    const log = diag.events?.[0];
    if (log)
      notes.push({
        tone: 'watch',
        title: 'Seen by this display',
        detail: `${new Date(log.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz })} · ${log.text}`
      });
    return notes;
  });
  const section = $derived(timelineSection(report));
  const slice = $derived(reportPage(reports, engine.reportIndex, reportSize));
  const emptyState = $derived(networkReportState(report, ok ? section : null));
  const EMPTY: Record<string, [string, string]> = {
    loading: ['Gathering network reports', 'The Board will update automatically when the sources respond.'],
    error: ['Network reports temporarily unavailable', 'The next refresh will retry automatically. Current network health is unknown.'],
    disconnected: ['Report feeds are not connected', 'Routing observations are separate from outage coverage. No incident assessment is available.'],
    stale: ['Waiting for a fresh report', 'A fresh report is overdue. Previous observations are retained; current coverage is unconfirmed.'],
    incomplete: [
      'Report coverage is incomplete',
      'Coverage is unknown for the sources or networks listed below. Available reports cannot establish current health.'
    ],
    partial: ['More reports are still loading', 'No matches in the reports loaded so far. The remaining seven-day history is still being checked.'],
    empty: ['No relevant recent detections', 'No current reports matched our networks, their upstreams, or regional outage context.']
  };
  const FEEDS: Record<string, string> = { outages: 'Outage reports', leaks: 'Route leaks', hijacks: 'Potential hijacks' };
  const showCoverage = $derived(
    !!ok && (!reports.length || ok.feeds?.some((f: Json) => f.asn === 0 && (!f.available || f.nextPage)))
  );
  function coverageText(kind: string) {
    const feed = ok?.feeds?.find((f: Json) => f.asn === 0 && f.kind === kind);
    return !ok?.radarConfigured
      ? 'Not connected'
      : !feed?.available
        ? feedDiagnostic(feed)
        : feed.loadFailed
          ? 'History failed'
          : feed.nextPage
            ? 'Loading history'
            : 'Available';
  }
  function impact(relevance?: string) {
    return relevance === 'Regional outage context'
      ? 'Regional context · local impact unconfirmed'
      : relevance === 'Direct monitored-ASN report'
        ? 'Our network involved · local impact unconfirmed'
        : relevance === 'Recent direct recovery'
          ? 'Recent reported recovery · circuit health unconfirmed'
          : relevance === 'Planned upstream named as incident actor/victim'
            ? 'Planned upstream context · before or during launch'
            : 'Upstream context · local impact unconfirmed';
  }
  function via(list: Json[] = []) {
    const names = (items: Json[]) => [...new Set(items.map(v => asnLabel(ok, v.parent)))].join(', ');
    const observed = list.filter(v => !v.planned),
      planned = list.filter(v => v.planned);
    return (
      (observed.length ? ` · observer-side neighbour of ${names(observed)}` : '') +
      (planned.length ? ` · planned upstream of ${names(planned)}` : '')
    );
  }
  const launch = $derived((ok?.networks || []).find((n: Json) => n.launch) || null);
  const replaced = $derived(
    launch
      ? launch.launch.replaces?.length
        ? launch.launch.replaces
        : (ok.networks || []).filter((n: Json) => n !== launch).map((n: Json) => n.asn)
      : []
  );
</script>

<PageHeader title={titles[page] || 'At a glance'} subtitle={SUBTITLES[page]} />

{#if stale}<p class="warning">Report is stale · showing previous observations. Retrying automatically.</p>{/if}

{#if page === 0}
  <section class="verdict net-verdict tone-{verdict.tone}" role="status">
    <span class="mark" aria-hidden="true">{GLYPH[verdict.tone]}</span>
    <div><h2>{verdict.title}</h2><p>{verdict.detail}</p></div>
  </section>
  <div class="columns">
    {#each groups as group (group.title)}
      <section class="group net-group">
        <h3>{group.title}</h3>
        {#each group.rows as row (row.label)}<ListRow {...row} />{:else}<p class="muted">Waiting for the network report…</p>{/each}
      </section>
    {/each}
  </div>
  <div class="foot">
    <VersionLine timeZone={tz} />
    <p class="muted">
      Latency is measured from this display every 5 seconds; DNS and reachability every 5 minutes. Routing comes from RIPE RIS and
      incident reports from Cloudflare Radar. Reports do not prove local impact.
    </p>
  </div>
{:else if page === 1}
  <ol class="path" aria-label="Route from this display to the internet">
    {#each hops as hop (hop.kind)}
      <li class="hop net-hop tone-{hop.tone}" data-kind={hop.kind}>
        <span class="hop-title"><StatusDot state={hop.tone} glyph /> {hop.title}</span>
        <b class="hop-value">{hop.value}</b>
        {#if hop.list?.length}
          <ul>
            {#each hop.list as up (up.name)}<li class:flagged={up.flagged}><span>{up.name}</span> <b>{up.share}</b></li>{/each}
          </ul>
        {/if}
        {#if hop.detail}<small>{hop.detail}</small>{/if}
      </li>
    {/each}
  </ol>
  <div class="notes">
    {#each pathNotes as note (note.title)}
      <section class="note tone-{note.tone}"><h3>{note.title}</h3><p>{note.detail}</p></section>
    {/each}
  </div>
  <p class="muted">
    Browsers cannot run traceroute: the network and upstream hops come from BGP paths seen by RIPE RIS, with each upstream’s share of
    collector paths. The other hops are measured by this display.
  </p>
{:else if page === 2}
  {#if !ok}
    {@render empty()}
  {:else}
    {#if !ok.radarConfigured}<p class="warning">Incident feeds are not connected. Routing observations remain available separately.</p>{/if}
    <RoutingTimeline report={ok} now={engine.now} days={timelineDays(engine.now, tz)} />
    {#if slice.pages > 1}
      <div class="paging report-paging">
        <span>PAGE {slice.page + 1} OF {slice.pages} · {reports.length} reports · changes every 15 seconds</span>
        <button type="button" class="button" aria-label="Previous report page" onclick={() => engine.turnReport(-1)}>←</button>
        <button type="button" class="button" aria-label="Next report page" onclick={() => engine.turnReport(1)}>→</button>
      </div>
    {/if}
    <ScrollRegion class="events tv-watch-events" label="Network reports">
      {#each slice.events as event (event.id)}
        <article class="event tv-watch-event">
          {#if event.relevance}<p class="impact">{impact(event.relevance)}</p>{/if}
          <span class="state">{event.state}</span>
          <h2>{event.type}</h2>
          <p>{event.description.replace(/AS(\d+)/g, (_: string, asn: string) => asnLabel(ok, asn))}</p>
          <small class="muted"
            >{date(event.start)} · {event.asns.map((a: number) => asnLabel(ok, a)).join(', ') || event.countries.join(', ')}{via(event.via)}</small
          >
        </article>
      {:else}
        {@render empty()}
      {/each}
    </ScrollRegion>
    {#if showCoverage}
      <div class="coverage tv-watch-coverage">
        {#each Object.entries(FEEDS) as [kind, label] (kind)}<div><span>{label}</span> <strong>{coverageText(kind)}</strong></div>{/each}
      </div>
    {/if}
    {#if ok.retired?.length}
      <p class="muted">{ok.retired.map((a: number) => `AS${a}`).join(' and ')} no longer monitored: the new network has launched.</p>
    {/if}
  {/if}
  {@render sources()}
{:else}
  {#if !launch}
    {@render empty()}
  {:else}
    <div class="launch">
      <ol class="steps">
        {#each launchSteps(ok, launch) as step (step.title)}
          <li class="step net-step" data-state={step.state}>
            <i aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'blocked' ? '!' : '…'}</i>
            <div><strong>{step.title}</strong><span>{step.detail}</span></div>
            <b>{step.value}</b>
          </li>
        {/each}
      </ol>
      <section class="change">
        <h3>What changes at launch</h3>
        <div class="sides">
          <div>
            <span class="kicker">Today</span>
            {#each replaced as asn (asn)}<p>{asnLabel(ok, asn)}</p>{/each}
            <p>{asnLabel(ok, launch.asn)} pending</p>
          </div>
          <span class="arrow" aria-hidden="true">→</span>
          <div>
            <span class="kicker">After launch</span>
            <p>{asnLabel(ok, launch.asn)} with upstreams from BGP</p>
            <p>{replaced.length ? `${replaced.map((a: number) => `AS${a}`).join(' and ')} no longer watched` : 'Nothing retired'}</p>
          </div>
        </div>
        {#if ok.route?.asn}
          <p class="muted">
            This display today: {asnLabel(ok, ok.route.asn)}{ok.route.prefix ? ` · ${ok.route.prefix}` : ''}. After launch it should
            move to the {asnLabel(ok, launch.asn).replace(/^AS\d+ · /, '')} block.
          </p>
        {/if}
      </section>
    </div>
  {/if}
  {@render sources()}
{/if}

{#snippet empty()}
  {@const [heading, detail] = EMPTY[emptyState] || EMPTY.incomplete}
  <article class="empty tv-watch-empty" data-state={emptyState}>
    <span class="kicker">UPSTREAMS AND NORTH AMERICA</span>
    <h2>{heading}</h2>
    <p>{detail}</p>
    <p class="muted">Report coverage is not an uptime test.</p>
  </article>
{/snippet}

{#snippet sources()}
  <div class="sources">
    <a href="https://radar.cloudflare.com/outage-center" target="_blank" rel="noopener noreferrer">Outage Center ↗</a>
    <a href="https://radar.cloudflare.com/routing/anomalies" target="_blank" rel="noopener noreferrer">Routing anomalies ↗</a>
    <span class="muted">{ok ? `Last report ${date(ok.checkedAt)} · refreshes every 5 minutes` : 'Refreshes every 5 minutes'}</span>
  </div>
{/snippet}

<style>
  .warning {
    color: var(--status-degraded);
    font-weight: var(--weight-medium);
  }
  .verdict {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    padding: var(--space-4) var(--space-5);
    border-radius: var(--radius-lg);
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 8px solid var(--status-unknown);
  }
  .verdict h2 {
    font-size: var(--text-xl);
  }
  .verdict p {
    color: var(--text-muted);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 2.4em;
    height: 2.4em;
    border-radius: 50%;
    background: var(--surface-3);
    font-weight: var(--weight-bold);
    font-size: var(--text-lg);
  }
  .tone-ok {
    border-left-color: var(--status-operational);
  }
  .tone-watch {
    border-left-color: var(--status-degraded);
  }
  .tone-bad {
    border-left-color: var(--status-outage);
  }
  .tone-wait {
    border-left-color: var(--status-wait);
  }
  .columns {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-4);
  }
  .group,
  .note,
  .event,
  .empty,
  .change {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    min-width: 0;
  }
  h3,
  .kicker {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--accent);
    text-transform: uppercase;
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .path {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hop {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    background: var(--surface);
    border: 1px solid var(--border);
    border-top: 6px solid var(--status-unknown);
    border-radius: var(--radius-lg);
  }
  .hop.tone-ok {
    border-top-color: var(--status-operational);
  }
  .hop.tone-watch {
    border-top-color: var(--status-degraded);
  }
  .hop.tone-bad {
    border-top-color: var(--status-outage);
  }
  .hop-title {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    color: var(--text-muted);
  }
  .hop-value {
    font-size: var(--text-2xl);
  }
  .hop ul {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-sm);
  }
  .hop li {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .flagged {
    color: var(--status-degraded);
  }
  .hop small {
    color: var(--text-muted);
  }
  .notes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: var(--space-3);
  }
  .note {
    border-left: 6px solid var(--status-unknown);
  }
  .paging {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .events {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 600px), 1fr));
    gap: var(--space-3);
    min-height: 0;
    overflow: hidden;
  }
  .event {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .event h2 {
    font-size: var(--text-lg);
  }
  .impact {
    color: var(--status-degraded);
    font-size: var(--text-sm);
  }
  .state {
    font-size: var(--text-xs);
    color: var(--text-muted);
    letter-spacing: var(--tracking-label);
    text-transform: uppercase;
  }
  .empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .coverage {
    display: flex;
    gap: var(--space-5);
    flex-wrap: wrap;
  }
  .coverage span {
    color: var(--text-muted);
  }
  .sources {
    display: flex;
    gap: var(--space-4);
    flex-wrap: wrap;
    font-size: var(--text-sm);
    margin-top: auto;
  }
  .launch {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
  .steps {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .step {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--space-3);
    align-items: center;
    padding: var(--space-3) var(--space-4);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .step i {
    display: grid;
    place-items: center;
    width: 2em;
    height: 2em;
    border-radius: 50%;
    font-style: normal;
    background: var(--surface-3);
  }
  .step[data-state='done'] i {
    background: var(--status-operational);
    color: var(--bg);
  }
  .step[data-state='blocked'] i {
    background: var(--status-degraded);
    color: var(--bg);
  }
  .step div {
    display: flex;
    flex-direction: column;
  }
  .step span {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .sides {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: var(--space-3);
    align-items: center;
  }
  .arrow {
    font-size: var(--text-2xl);
  }
  @media (max-width: 1100px) {
    .columns,
    .path,
    .launch {
      grid-template-columns: 1fr;
    }
  }
</style>
