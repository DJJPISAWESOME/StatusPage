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
  import { WARREN } from '$shared/board-weather.js';
  import { asnLabel, launchPending, networkReportState, reportPage } from '$shared/network-report.js';
  import {
    pathHops,
    timelineDays,
    launchSteps,
    ongoing,
    feedDiagnostic,
    timelineSection,
    type Row
  } from '$shared/network-board.js';
  import type { DiagnosticsState } from '$shared/diagnostics.js';
  import { useSignal } from '$lib/signal.svelte';
  import type { BoardEngine } from '$lib/board/engine.svelte';
  import type { Json } from '$lib/api';
  import { fit } from '$lib/board/fit';
  import Sentence from '../../components/Sentence.svelte';
  import Cards from '../../components/Cards.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import { networkSentence } from '$lib/sentences/network';
  import { activeText } from '$lib/sentences/routes';
  import type { Card } from '$lib/sentences/types';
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
  const signal = useSignal();
  const { watch } = signal;
  const report = $derived(watch.report);
  const ok = $derived(report && !report.error ? report : null);
  const page = $derived(engine.networkPage);
  const tz = WARREN.timezone;
  const date = (value: string | number | undefined) =>
    value
      ? new Date(value).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        })
      : 'Time unavailable';
  const stale = $derived(
    !!report &&
      !report.error &&
      (report.refreshFailed || (report.checkedAt && Date.now() - Date.parse(report.checkedAt) > 600000))
  );
  const hops = $derived(pathHops(report, diag, context));
  const pathNotes = $derived.by(() => {
    const notes: { tone: string; title: string; detail: string }[] = [];
    if (!ok) {
      notes.push({
        tone: 'unknown',
        title: 'Network report unavailable',
        detail: 'Routing and incident reports will appear here once the report loads.'
      });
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
          detail: ok.upstream?.available
            ? 'Nothing in the last 7 days names our upstreams.'
            : 'Upstream report coverage is incomplete right now.'
        });
      const live = (ok.networks || []).filter((n: Json) => !launchPending(n));
      const open = live.filter((n: Json) => (n.events || []).some(ongoing));
      notes.push({
        tone: open.length ? 'watch' : live.every((n: Json) => n.announced) ? 'ok' : 'bad',
        title: open.length
          ? `Reports name ${open.map((n: Json) => `AS${n.asn}`).join(', ')}`
          : 'Our networks announce normally',
        detail: live.map((n: Json) => asnLabel(ok, n.asn)).join(' · ') || 'No networks configured'
      });
      for (const n of (ok.networks || []).filter(launchPending))
        notes.push({
          tone: 'wait',
          title: `AS${n.asn} launch pending`,
          detail: 'Its upstreams will appear in the path once routes are announced.'
        });
    }
    // Traceroutes from the server: an ongoing route change belongs on the path.
    for (const t of (signal.local.report?.paths?.targets || []).filter((t: Json) => t.active))
      notes.push({ tone: 'watch', title: `Route change · ${t.name}`, detail: activeText(t, tz) });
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
    error: [
      'Network reports temporarily unavailable',
      'The next refresh will retry automatically. Current network health is unknown.'
    ],
    disconnected: [
      'Report feeds are not connected',
      'Routing observations are separate from outage coverage. No incident assessment is available.'
    ],
    stale: [
      'Waiting for a fresh report',
      'A fresh report is overdue. Previous observations are retained; current coverage is unconfirmed.'
    ],
    incomplete: [
      'Report coverage is incomplete',
      'Coverage is unknown for the sources or networks listed below. Available reports cannot establish current health.'
    ],
    partial: [
      'More reports are still loading',
      'No matches in the reports loaded so far. The remaining seven-day history is still being checked.'
    ],
    empty: [
      'No relevant recent detections',
      'No current reports matched our networks, their upstreams, or regional outage context.'
    ]
  };
  const FEEDS: Record<string, string> = {
    outages: 'Outage reports',
    leaks: 'Route leaks',
    hijacks: 'Potential hijacks'
  };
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

  // One sentence for the page on screen; the field follows the network verdict.
  const said = $derived(networkSentence(verdict, groups[0]?.rows || [], context.online !== false));
  const frame = useFrame();
  $effect(() => frame.set(said.field));
  const glanceCards = $derived(
    groups
      .flatMap(group => group.rows)
      .map((row): Card => ({
        label: row.label.replace(/ · .*$/, ''),
        value: row.value,
        note: row.detail,
        tone: row.tone
      }))
      .slice(0, 6)
  );
  // A hop as words in a sentence ("Watch our upstreams."), keeping names like BGP and Cloudflare.
  const HOP_WORDS: Record<string, string> = {
    'This display': 'this display',
    'Our network': 'our network',
    'Upstreams in BGP': 'our upstreams',
    'Cloudflare edge': 'the Cloudflare edge',
    'The internet': 'the internet'
  };
  const words = (title: string) => HOP_WORDS[title] || title;
  const pathHeadline = $derived(
    hops.every(h => h.tone === 'ok')
      ? 'The way out is clear.'
      : hops.some(h => h.tone === 'bad')
        ? `Trouble at ${words(hops.find(h => h.tone === 'bad')!.title)}.`
        : hops.some(h => h.tone === 'watch')
          ? `Watch ${words(hops.find(h => h.tone === 'watch')!.title)}.`
          : 'Still tracing the path…'
  );
  const timelineHeadline = $derived(
    !ok
      ? 'Routing reports are loading.'
      : reports.length
        ? `${reports.length} routing ${reports.length === 1 ? 'report' : 'reports'} this week.`
        : 'No routing trouble this week.'
  );
</script>

{#if stale}<p class="warning">
    Report is stale · showing previous observations. Retrying automatically.
  </p>{/if}

{#if page === 0}
  <div class="say net-verdict" data-tone={verdict.tone}>
    <Sentence kicker={said.kicker} headline={said.headline} detail={said.detail} />
  </div>
  <Cards
    label="This display, our networks and beyond"
    size="compact"
    columns={Math.min(6, glanceCards.length)}
    cards={glanceCards}
  />
  <ul class="sr-only">
    {#each groups as group (group.title)}
      <li class="net-group">
        {group.title}: {group.rows.map(r => `${r.label} ${r.detail} ${r.value}`).join('; ')}
      </li>
    {/each}
  </ul>
  <div class="foot">
    <VersionLine timeZone={tz} />
    <span>
      Latency every 5 seconds; DNS and reachability every 5 minutes. Routing from RIPE RIS, reports from
      Cloudflare Radar.
    </span>
  </div>
{:else if page === 1}
  <div class="say" use:fit>
    <Sentence
      kicker="The path · this building to the internet"
      headline={pathHeadline}
      detail={pathNotes
        .map(n => n.title)
        .slice(0, 2)
        .join('. ') + '.'}
    />
  </div>
  <ol class="path" aria-label="Route from this display to the internet">
    {#each hops as hop, i (hop.kind)}
      <li class="hop net-hop" data-tone={hop.tone} data-kind={hop.kind}>
        <span class="stop" aria-hidden="true"></span>
        {#if i < hops.length - 1}<span class="line" aria-hidden="true"></span>{/if}
        <span class="hop-title">{hop.title}</span>
        <b class="hop-value">{hop.value}</b>
        {#if hop.list?.length}
          <ul>
            {#each hop.list as up (up.name)}<li class:flagged={up.flagged}>
                <span>{up.name}</span> <b>{up.share}</b>
              </li>{/each}
          </ul>
        {/if}
        {#if hop.detail}<small>{hop.detail}</small>{/if}
      </li>
    {/each}
  </ol>
  <Cards
    label="Notes"
    size="compact"
    columns={Math.min(4, pathNotes.length)}
    cards={pathNotes.map(n => ({ label: n.title, value: '', note: n.detail, tone: n.tone }))}
  />
{:else if page === 2}
  <div use:fit={'page'}>
    <Sentence
      size="board-compact"
      kicker="Routing · the last 7 days"
      headline={timelineHeadline}
      detail={ok && !ok.radarConfigured
        ? 'Incident feeds are not connected. Routing observations remain available separately.'
        : 'Cloudflare Radar outages, route leaks and possible hijacks. Reports do not prove local impact.'}
    />
  </div>
  {#if !ok}
    {@render empty()}
  {:else}
    <RoutingTimeline report={ok} now={engine.now} days={timelineDays(engine.now, tz)} />
    <ScrollRegion class="events tv-watch-events" label="Network reports">
      {#each slice.events as event (event.id)}
        <article class="event tv-watch-event">
          <span class="state">{event.state}{event.relevance ? ` · ${impact(event.relevance)}` : ''}</span>
          <h2>{event.type}</h2>
          <p>{event.description.replace(/AS(\d+)/g, (_: string, asn: string) => asnLabel(ok, asn))}</p>
          <small>
            {[
              date(event.start),
              event.asns.map((a: number) => asnLabel(ok, a)).join(', ') || event.countries.join(', ')
            ]
              .filter(Boolean)
              .join(' · ')}{via(event.via)}
          </small>
        </article>
      {:else}
        {@render empty()}
      {/each}
    </ScrollRegion>
    {#if showCoverage}
      <div class="coverage tv-watch-coverage">
        {#each Object.entries(FEEDS) as [kind, label] (kind)}<div>
            <span>{label}</span> <strong>{coverageText(kind)}</strong>
          </div>{/each}
      </div>
    {/if}
    {#if ok.retired?.length}
      <p class="note">
        {ok.retired.map((a: number) => `AS${a}`).join(' and ')} no longer monitored: the new network has launched.
      </p>
    {/if}
  {/if}
  {@render sources(true)}
{:else}
  {#if !launch}
    {@render empty()}
  {:else}
    <div class="say" use:fit>
      <Sentence
        kicker={`Launch control · AS${launch.asn}`}
        headline={launch.launch?.phase === 'live'
          ? `AS${launch.asn} is live.`
          : `AS${launch.asn} is not announced yet.`}
        detail={`${replaced.length ? `Today: ${replaced.map((a: number) => `AS${a}`).join(' and ')}. ` : ''}After launch its upstreams are read from BGP${replaced.length ? ` and ${replaced.map((a: number) => `AS${a}`).join(' and ')} leave the watch` : ''}.`}
      />
    </div>
    <ol class="steps net-steps">
      {#each launchSteps(ok, launch) as step (step.title)}
        <li class="step net-step" data-state={step.state}>
          <span class="label">
            {step.state === 'done' ? '✓' : step.state === 'blocked' ? '!' : '…'}
            {step.title}
          </span>
          <span class="value">{step.value}</span>
          <span class="note">{step.detail}</span>
        </li>
      {/each}
    </ol>
  {/if}
  {@render sources()}
{/if}

{#snippet empty()}
  {@const [heading, detail] = EMPTY[emptyState] || EMPTY.incomplete}
  <article class="empty tv-watch-empty" data-state={emptyState}>
    <h2>{heading}</h2>
    <p>{detail}</p>
    <p class="note">Report coverage is not an uptime test.</p>
  </article>
{/snippet}

{#snippet sources(paged = false)}
  <div class="sources">
    <a href="https://radar.cloudflare.com/outage-center" target="_blank" rel="noopener noreferrer">
      Outage Center ↗
    </a>
    <a href="https://radar.cloudflare.com/routing/anomalies" target="_blank" rel="noopener noreferrer">
      Routing anomalies ↗
    </a>
    <span>
      {ok ? `Last report ${date(ok.checkedAt)} · refreshes every 5 minutes` : 'Refreshes every 5 minutes'}
    </span>
    <!-- Report pages share the source line, so the timeline keeps the room. -->
    {#if paged && slice.pages > 1}
      <div class="paging report-paging">
        <span>
          PAGE {slice.page + 1} OF {slice.pages} · {reports.length} reports · changes every 15 seconds
        </span>
        <button
          type="button"
          class="page-button"
          aria-label="Previous report page"
          onclick={() => engine.turnReport(-1)}
        >
          ←
        </button>
        <button
          type="button"
          class="page-button"
          aria-label="Next report page"
          onclick={() => engine.turnReport(1)}
        >
          →
        </button>
      </div>
    {/if}
  </div>
{/snippet}

<style>
  /* Sizes in the Board's design pixel (--u). */
  .say {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
  }
  .warning {
    margin: 0;
    font-size: max(15px, calc(var(--u) * 24));
    font-weight: 600;
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: max(14px, calc(var(--u) * 18));
    opacity: 0.85;
  }
  .foot :global(.version) {
    font-size: max(14px, calc(var(--u) * 20));
    color: inherit;
  }
  /* The route as stops on a line, like the concept: dots joined left to right. */
  .path {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    align-items: start;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hop {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 6);
    padding-right: calc(var(--u) * 24);
    min-width: 0;
  }
  .stop {
    width: calc(var(--u) * 40);
    height: calc(var(--u) * 40);
    border-radius: 50%;
    background: #1b1407;
  }
  .hop[data-tone='watch'] .stop {
    background: #8a5d00;
    box-shadow: 0 0 0 calc(var(--u) * 6) rgb(255 255 255 / 0.6);
  }
  .hop[data-tone='bad'] .stop {
    background: #a63322;
    box-shadow: 0 0 0 calc(var(--u) * 6) rgb(255 255 255 / 0.6);
  }
  .hop[data-tone='unknown'] .stop {
    background: transparent;
    box-shadow: inset 0 0 0 calc(var(--u) * 5) #1b1407;
  }
  .line {
    position: absolute;
    left: calc(var(--u) * 52);
    right: calc(var(--u) * 12);
    top: calc(var(--u) * 17);
    height: calc(var(--u) * 6);
    border-radius: 3px;
    background: #1b1407;
    opacity: 0.6;
  }
  .hop-title {
    font-size: max(15px, calc(var(--u) * 24));
    font-weight: 700;
  }
  .hop-value {
    font-size: max(20px, calc(var(--u) * 38));
    letter-spacing: -0.02em;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .hop small,
  .hop ul {
    font-size: max(14px, calc(var(--u) * 19));
    line-height: 1.35;
  }
  .hop small {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .hop ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hop li {
    display: flex;
    justify-content: space-between;
    gap: calc(var(--u) * 8);
  }
  .hop li span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .flagged {
    font-weight: 700;
  }
  .paging {
    display: flex;
    gap: calc(var(--u) * 10);
    align-items: center;
    font-size: max(14px, calc(var(--u) * 18));
  }
  .page-button {
    width: max(36px, calc(var(--u) * 48));
    height: max(36px, calc(var(--u) * 48));
    border-radius: 50%;
    border: 0;
    background: var(--on-field-card);
    font-size: max(16px, calc(var(--u) * 22));
    color: inherit;
    cursor: pointer;
    transition: background-color var(--duration-fast);
  }
  .page-button:hover {
    background: rgb(255 255 255 / 0.8);
  }
  /* The timeline takes the room the page has; the reports below it keep their own height. */
  :global(.net-timeline) {
    flex: 1 1 0;
  }
  :global(.events) {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(var(--u) * 600)), 1fr));
    gap: calc(var(--u) * 16);
    flex: none;
    overflow: hidden;
  }
  .event,
  .empty {
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: calc(var(--u) * 20) calc(var(--u) * 26);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 6);
    min-width: 0;
  }
  .empty {
    flex: 1;
    justify-content: center;
  }
  .event h2,
  .empty h2 {
    margin: 0;
    font-size: max(18px, calc(var(--u) * 30));
    line-height: 1.15;
  }
  .event p,
  .empty p {
    margin: 0;
    font-size: max(15px, calc(var(--u) * 21));
  }
  .event p,
  .event small {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .state,
  .event small,
  .note {
    font-size: max(14px, calc(var(--u) * 18));
    opacity: 0.85;
  }
  .coverage {
    display: flex;
    gap: calc(var(--u) * 32);
    flex-wrap: wrap;
    font-size: max(14px, calc(var(--u) * 20));
  }
  .coverage span {
    opacity: 0.8;
  }
  .sources {
    display: flex;
    gap: calc(var(--u) * 24);
    flex-wrap: wrap;
    font-size: max(14px, calc(var(--u) * 18));
    align-items: center;
    margin-top: auto;
  }
  .sources .paging {
    margin-left: auto;
  }
  .sources a {
    color: inherit;
  }
  .sources a:hover {
    text-decoration-thickness: 2px;
  }
  .steps {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: calc(var(--u) * 14);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .step {
    background: var(--on-field-card);
    border-radius: var(--radius-lg);
    padding: calc(var(--u) * 16) calc(var(--u) * 22);
    display: flex;
    flex-direction: column;
    gap: calc(var(--u) * 4);
    min-width: 0;
  }
  .step[data-state='done'] {
    background: rgb(255 255 255 / 0.85);
  }
  .step[data-state='blocked'] {
    box-shadow: inset 0 0 0 calc(var(--u) * 4) var(--field-problem);
  }
  .step .label {
    font-size: max(14px, calc(var(--u) * 20));
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .step .value {
    font-size: max(18px, calc(var(--u) * 34));
    font-weight: 700;
    letter-spacing: -0.02em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .step .note {
    font-size: max(13px, calc(var(--u) * 17));
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  @media (max-width: 1100px) {
    .path,
    .steps {
      grid-template-columns: 1fr;
    }
    .hop {
      padding-bottom: 12px;
    }
    .line {
      display: none;
    }
  }
</style>
