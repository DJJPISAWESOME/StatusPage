<!--
  Services · Uptime: the last seven days for every service, from /api/history?days=7. Shown in
  two columns (services in layer order) so every row stays readable from across the room. The
  sentence gives the week in one line. A table with the same numbers is there for screen readers.
-->
<script lang="ts">
  import { servicesByLayer } from '$shared/board-services.js';
  import { WARREN } from '$shared/board-weather.js';
  import { useSignal } from '$lib/signal.svelte';
  import { dailyUptime, weekBar } from '$lib/uptime';
  import type { Json } from '$lib/api';
  import Sentence from '../../components/Sentence.svelte';
  import { useFrame } from '$lib/board/frame.svelte';
  import UptimeChart from '../../components/UptimeChart.svelte';

  let { services, summary }: { services: Json[]; summary: Json } = $props();
  const { week } = useSignal();
  const byService = $derived(
    week.loaded
      ? dailyUptime(week.rows, { until: week.until, timeZone: WARREN.timezone, ids: services.map(s => s.id) })
      : null
  );
  const columns = $derived.by(() => {
    if (!byService) return [];
    // Layer order, split into two halves: works for any number of services and layers.
    const ordered = servicesByLayer(services).flatMap(group => group.services);
    const row = (s: Json) => ({
      name: s.name,
      week: weekBar(week.totals?.[s.id]).label,
      days: byService.get(s.id) || []
    });
    const half = Math.ceil(ordered.length / 2);
    return [ordered.slice(0, half), ordered.slice(half)].map((list, i) => ({
      label: `Services ${i ? half + 1 : 1}–${i ? ordered.length : half}`,
      rows: list.map(row)
    }));
  });
  // The week in one number: the operational share of all confirmed time, across services.
  const overall = $derived.by(() => {
    if (!week.totals) return null;
    let up = 0,
      confirmed = 0;
    for (const totals of Object.values(week.totals)) {
      const all = Object.values(totals).reduce((a, b) => a + (b || 0), 0);
      confirmed += all - (totals.unknown || 0);
      up += totals.operational || 0;
    }
    return confirmed ? up / confirmed : null;
  });
  const frame = useFrame();
  $effect(() => frame.set(overall === null ? 'neutral' : overall >= 0.995 ? 'calm' : 'attention'));
  const worst = $derived.by(() => {
    if (!week.totals) return null;
    const list = services
      .map(s => ({ s, label: weekBar(week.totals?.[s.id]).label }))
      .filter(x => x.label !== '—' && x.label !== '100%')
      .sort((a, b) => parseFloat(a.label) - parseFloat(b.label));
    return list.length
      ? `Lowest: ${list
          .slice(0, 3)
          .map(x => `${x.s.name} ${x.label}`)
          .join(', ')}`
      : 'Every confirmed hour was operational';
  });
</script>

<Sentence
  size="board-compact"
  kicker={`The last 7 days · ${summary.total} services`}
  headline={overall === null
    ? 'Loading this week’s history…'
    : `${(Math.floor(overall * 1000) / 10).toFixed(1)}% uptime this week.`}
  detail={worst ? `${worst}.` : ''}
/>
{#if !byService}
  <p class="empty">
    {week.failed
      ? 'History is unavailable right now. It is retried every 30 minutes.'
      : 'Loading 7-day history…'}
  </p>
{:else}
  <div class="columns">
    {#each columns as column (column.label)}
      <section class="column" aria-label={column.label}>
        <UptimeChart
          rows={column.rows}
          label={`7-day uptime by day: ${column.label}. Numbers are in the table that follows.`}
        />
        <table class="sr-only">
          <caption>{column.label}: uptime per day</caption>
          <thead>
            <tr>
              <th>Service</th>{#each column.rows[0]?.days || [] as d (d.start)}<th>{d.weekday}</th>{/each}<th>
                7 days
              </th>
            </tr>
          </thead>
          <tbody>
            {#each column.rows as r (r.name)}
              <tr>
                <th>{r.name}</th>
                {#each r.days as d (d.start)}<td>
                    {d.uptime === null ? 'no data' : `${Math.round(d.uptime * 1000) / 10}%`}
                  </td>{/each}
                <td>{r.week}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/each}
  </div>
  <p class="legend">
    <span><i class="s-operational"></i>Operational all day</span>
    <span><i class="s-maintenance"></i>Maintenance</span>
    <span><i class="s-degraded"></i>Degraded</span>
    <span><i class="s-outage"></i>Outage</span>
    <span><i class="s-unknown"></i>Unconfirmed only</span>
    <span><i class="s-none"></i>No observations</span>
    <span class="muted">
      Right: 7-day operational share{week.complete ? '' : ' · daily detail is partial (very busy week)'}
    </span>
  </p>
{/if}

<style>
  .columns {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-5);
  }
  .column {
    min-height: 0;
    background: var(--on-field-card);
    border-radius: var(--radius-xl);
    padding: var(--space-3);
    display: flex;
  }
  .empty {
    color: var(--text-muted);
    font-size: var(--text-lg);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
    font-size: var(--text-sm);
  }
  .legend span {
    display: inline-flex;
    gap: var(--space-2);
    align-items: center;
  }
  .legend i {
    width: 1em;
    height: 1em;
    border-radius: 3px;
    background: var(--surface-2);
    border: 1px solid var(--border);
  }
  .legend .s-operational {
    background: var(--status-operational);
    opacity: 0.6;
  }
  .legend .s-maintenance {
    background: var(--status-maintenance);
  }
  .legend .s-degraded {
    background: var(--status-degraded);
  }
  .legend .s-outage {
    background: var(--status-outage);
  }
  .legend .s-unknown {
    background: var(--status-unknown);
  }
  @media (max-width: 1100px) {
    .columns {
      grid-template-columns: 1fr;
    }
    .column {
      min-height: 640px;
    }
  }
</style>
