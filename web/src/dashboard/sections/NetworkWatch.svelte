<!--
  Live diagnostics (only while the panel is on screen, to stay inside the per-IP rate limit) and
  the network watch: this browser's route in BGP and each monitored network's launch state and
  upstreams. The Board has the full reports.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    asnLabel,
    launchPending,
    missingPlanned,
    routeSummary,
    visibleNetworkASNs
  } from '$shared/network-report.js';
  import { useSignal } from '$lib/signal.svelte';
  import { DiagnosticsStore } from '$lib/stores/diagnostics.svelte';
  import { storyAge } from '$lib/format';
  import Panel from '../../components/Panel.svelte';
  import Badge from '../../components/Badge.svelte';
  import Metric from '../../components/Metric.svelte';
  import ListRow from '../../components/ListRow.svelte';
  import LatencyChart from '../../components/LatencyChart.svelte';
  import VersionLine from '../../components/VersionLine.svelte';
  import type { Json } from '$lib/api';

  const signal = useSignal();
  const diagnostics = new DiagnosticsStore(10000);
  let panel = $state<HTMLElement>();
  let onScreen = $state(false);
  let visible = $state(!document.hidden);
  $effect(() => {
    if (onScreen && visible) diagnostics.start();
    else diagnostics.stop();
  });
  onMount(() => {
    const observer = new IntersectionObserver(entries => (onScreen = entries.some(e => e.isIntersecting)));
    if (panel) observer.observe(panel);
    const onVisibility = () => (visible = !document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      diagnostics.stop();
    };
  });
  const d = $derived(diagnostics.state);
  const checkGroups = $derived([
    ['DNS over HTTPS', d.resolvers],
    ['Reachability', d.endpoints]
  ] as const);
  const ms = (v: number | null) => (Number.isFinite(v) ? `${Math.round(v as number)} ms` : '—');

  const report = $derived(signal.watch.report && !signal.watch.report.error ? signal.watch.report : null);
  const summary = $derived(report ? routeSummary(report) : null);
  $effect(() => {
    if (!report) return;
    void signal.watch.loadNames([
      ...visibleNetworkASNs(report, 2),
      ...(report.networks || []).flatMap((n: Json) => n.bgp?.upstreams?.map((u: Json) => u.asn) || [])
    ]);
  });
  function badgeFor(n: Json) {
    return launchPending(n)
      ? 'Launch pending'
      : n.launch?.phase === 'live'
        ? 'Launched'
        : n.routingAvailable
          ? n.announced
            ? 'Routes visible'
            : 'No routes visible'
          : 'Routing unknown';
  }
  function upstreamText(n: Json) {
    const ids: number[] = n.upstream || [];
    if (launchPending(n))
      return n.launch?.planned?.length
        ? `Planned upstreams: ${n.launch.planned.map((a: number) => asnLabel(report, a)).join(' · ')}`
        : 'Not announced yet. Upstreams will be read from BGP once its routes appear.';
    if (n.upstreamSource === 'bgp')
      return `Upstreams in BGP: ${n.bgp.upstreams
        .slice(0, 3)
        .map(
          (u: Json) =>
            `${asnLabel(report, u.asn)}${n.bgp.peers ? ` (${u.peers} of ${n.bgp.peers} paths)` : ''}`
        )
        .join(' · ')}`;
    return n.neighboursStale
      ? 'Routing observations are stale; current upstreams are unknown.'
      : !n.neighboursAvailable
        ? 'Adjacent network observations unavailable.'
        : ids.length
          ? `Observer-side neighbours: ${ids
              .slice(0, 3)
              .map(a => asnLabel(report, a))
              .join(' · ')}${ids.length > 3 ? ` +${ids.length - 3}` : ''}`
          : 'No observer-side neighbours seen.';
  }
  const nearby = $derived((report?.upstream?.events || []).filter((e: Json) => e.state === 'Ongoing').length);
  const regional = $derived((report?.northAmerica?.events || []).length);
</script>

<section id="network-watch" class="grid" aria-label="Diagnostics and network watch">
  <div bind:this={panel} class="cell">
    <Panel id="diagnostics" eyebrow="LIVE DIAGNOSTICS" title="How this browser is doing.">
      {#snippet badge()}<Badge tone={diagnostics.running ? 'operational' : 'neutral'} id="diagnostics-state">
          {diagnostics.running ? 'Live' : 'Paused'}
        </Badge>{/snippet}
      <VersionLine />
      {#if !d.stats.count && !diagnostics.running}
        <p class="muted">Diagnostics run while this panel is on screen.</p>
      {:else}
        <div class="facts diag-facts">
          <Metric label="Median" value={ms(d.stats.median)} />
          <Metric label="95th percentile" value={ms(d.stats.p95)} />
          <Metric label="Jitter" value={ms(d.stats.jitter)} />
          <Metric
            label="Loss"
            value={Number.isFinite(d.stats.loss)
              ? `${(d.stats.loss as number).toFixed(d.stats.loss && (d.stats.loss as number) < 10 ? 1 : 0)}%`
              : '—'}
          />
          <Metric
            label="Clock drift"
            value={Number.isFinite(d.drift)
              ? `${(d.drift as number) > 0 ? '+' : ''}${((d.drift as number) / 1000).toFixed(1)} s`
              : '—'}
          />
          <Metric label="Samples" value={`${d.stats.replies}/${d.stats.count}`} />
        </div>
        <LatencyChart samples={d.samples} />
        <div class="checks">
          {#each checkGroups as [title, list] (title)}
            <div>
              <h3>{title}</h3>
              {#each list as item (item.name)}
                <ListRow
                  label={item.name}
                  value={item.ok ? ms(item.ms) : 'no answer'}
                  tone={item.ok ? 'ok' : 'bad'}
                />
              {:else}<p class="muted">Checking…</p>{/each}
            </div>
          {/each}
        </div>
        <div>
          <h3>Seen since this panel opened</h3>
          {#each d.events as e, i (i)}
            <p class="fine">
              {new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {e.text}
            </p>
          {:else}<p class="muted">Nothing unusual.</p>{/each}
        </div>
      {/if}
      {#snippet footer()}
        <span>
          Latency to this dashboard every 10 seconds; DNS-over-HTTPS and reachability every 5 minutes.
          Browsers expose only total time for other sites. No speed test is run.
        </span>
      {/snippet}
    </Panel>
  </div>
  <Panel id="watch" eyebrow="ROUTING · RIPE RIS + CLOUDFLARE RADAR" title="Network watch.">
    {#snippet badge()}<Badge id="watch-state">
        {report
          ? report.checkedAt
            ? `Checked ${storyAge(report.checkedAt)}`
            : 'Checked'
          : signal.watch.report?.error
            ? 'Unavailable'
            : 'Loading'}
      </Badge>{/snippet}
    {#if !report}
      <p class="muted">
        {signal.watch.report?.error
          ? 'Network reports are temporarily unavailable. The next refresh retries automatically.'
          : 'Loading routing observations…'}
      </p>
    {:else}
      {#if summary}
        <div class="route watch-route">
          <strong>{summary.title}</strong><span class="muted">{summary.detail}</span>
        </div>
      {/if}
      {#each report.networks || [] as n (n.asn)}
        <article class="network" class:pending={launchPending(n)}>
          <div class="network-head">
            <strong>{asnLabel(report, n.asn)}</strong><Badge
              tone={launchPending(n) ? 'neutral' : 'operational'}
            >
              {badgeFor(n)}
            </Badge>
          </div>
          <p class="muted">{upstreamText(n)}</p>
          {#if missingPlanned(n).length}
            <p class="warn">
              Planned upstream not in BGP: {missingPlanned(n)
                .map(a => asnLabel(report, a))
                .join(', ')}
            </p>
          {/if}
          <small class="fine">
            {!report.radarConfigured
              ? 'Incident feeds not connected'
              : `${n.events?.length || 0} incident report${n.events?.length === 1 ? '' : 's'} in 7 days`}
          </small>
        </article>
      {/each}
      {#if report.retired?.length}
        <p class="fine">
          {report.retired.map((a: number) => `AS${a}`).join(' and ')}
          {report.retired.length === 1 ? 'is' : 'are'} no longer monitored now that {(report.networks || [])
            .filter((n: Json) => n.launch?.phase === 'live')
            .map((n: Json) => `AS${n.asn}`)
            .join(', ') || 'the new network'} has launched.
        </p>
      {/if}
      <p class="fine">
        {nearby} ongoing upstream report{nearby === 1 ? '' : 's'} · {regional} North American context report{regional ===
        1
          ? ''
          : 's'}
        · Board view has the full report.
      </p>
    {/if}
    {#snippet footer()}
      <span>
        Upstreams are read from BGP paths seen by RIPE RIS route collectors. Routing data shows reachability
        and paths, not contracts or local impact.
      </span>
    {/snippet}
  </Panel>
</section>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
    gap: var(--space-5);
    align-items: start;
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-2);
  }
  .checks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-4);
  }
  h3 {
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .route {
    display: flex;
    flex-direction: column;
    padding: var(--space-3);
    background: var(--surface-2);
    border-radius: var(--radius-md);
  }
  .network {
    border-top: 1px solid var(--border);
    padding-top: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .network-head {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .warn {
    color: var(--status-degraded);
  }
</style>
