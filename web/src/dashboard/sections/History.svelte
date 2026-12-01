<!--
  Observation history for 24 hours, 7 or 30 days, filtered by provider or state, paged and
  exportable. Coverage is reported separately: unknown periods are never counted as uptime.
-->
<script lang="ts">
  import { historySummary } from '$legacy/policy.js';
  import { useSignal } from '$lib/signal.svelte';
  import { api, type Json } from '$lib/api';
  import { num, stamp } from '$lib/format';
  import Panel from '../../components/Panel.svelte';
  import ScrollRegion from '../../components/ScrollRegion.svelte';

  const { status } = useSignal();
  let service = $state('');
  let days = $state('7');
  let stateFilter = $state('');
  let providers = $state<[string, string][]>([]);
  let data = $state.raw<Json | null>(null);
  let rows = $state.raw<Json[]>([]);
  let message = $state('Load history to inspect recorded durations and coverage.');
  let version = 0;

  async function load(more = false) {
    const mine = ++version;
    const params = new URLSearchParams({ service, days, status: stateFilter });
    if (more && data?.nextCursor) params.set('before', data.nextCursor);
    message = 'Loading observations…';
    try {
      const next = await api('/api/history?' + params);
      if (mine !== version) return;
      data = next;
      rows = more ? [...rows, ...next.rows] : next.rows;
      const summary = historySummary(next, service ? 1 : status.raw?.services.length || 32);
      message = `Confirmed coverage: ${num(summary.coverage === null ? null : summary.coverage * 100, '% ', 1)} · Operational share of confirmed time: ${num(summary.operationalShare === null ? null : summary.operationalShare * 100, '%', 1)}. Missing, stale and unknown time is not counted as operational. History starts at deployment and retains 30 days.`;
    } catch (error) {
      if (mine !== version) return;
      data = null;
      rows = [];
      message = (error as Error).message;
    }
  }
  function refresh() {
    providers = ((status.raw?.services || []) as Json[]).map(s => [s.id, s.name]);
    void load();
  }
  function exportCsv() {
    if (!rows.length || !data) return;
    const escape = (v: unknown) => '"' + String(v).replaceAll('"', '""') + '"';
    const csv = [
      ['provider', 'status', 'start_utc', 'end_utc', 'reason'],
      ...rows.map((r: Json) => [
        r.service_id,
        r.status,
        new Date(Math.max(r.start_ms, data.since)).toISOString(),
        new Date(r.effectiveEndMs).toISOString(),
        r.reason
      ])
    ]
      .map(row => row.map(escape).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'signal-observations.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const name = (id: string) => status.raw?.services.find((s: Json) => s.id === id)?.name || id;
</script>

<Panel id="incident-history" title="Observation history">
  <p class="fine">
    Provider-wide observations, independent of component preferences. Unknown periods are not uptime. Export
    includes the loaded rows.
  </p>
  <div class="controls">
    <label>
      Provider
      <select id="history-service" bind:value={service} onchange={() => load()}>
        <option value="">All providers</option>
        {#each providers as [id, label] (id)}<option value={id}>{label}</option>{/each}
      </select>
    </label>
    <label>
      Period
      <select bind:value={days} onchange={() => load()}>
        <option value="1">24 hours</option><option value="7">7 days</option><option value="30">
          30 days
        </option>
      </select>
    </label>
    <label>
      State
      <select id="history-state" bind:value={stateFilter} onchange={() => load()}>
        <option value="">All states</option><option value="operational">Operational</option><option
          value="degraded"
        >
          Degraded
        </option><option value="outage">Outage</option><option value="maintenance">Maintenance</option><option
          value="unknown"
        >
          Unknown
        </option>
      </select>
    </label>
  </div>
  <div class="actions">
    <button id="history-refresh" class="button" type="button" onclick={refresh}>
      Load / refresh history
    </button>
    <button id="history-export" class="button" type="button" onclick={exportCsv}>Export loaded CSV</button>
  </div>
  <p id="history-message" class="fine" role="status">{message}</p>
  {#if rows.length}
    <ScrollRegion id="history-results" label="Observation history table">
      <table>
        <thead><tr><th>Provider</th><th>State</th><th>From</th><th>Duration</th><th>Evidence</th></tr></thead>
        <tbody>
          {#each rows as r (r.id)}
            <tr>
              <td>{name(r.service_id)}</td>
              <td>{r.status}</td>
              <td>{stamp(r.start_ms)}</td>
              <td>
                {num(
                  Math.max(0, r.effectiveEndMs - Math.max(r.start_ms, data?.since ?? 0)) / 60000,
                  ' min',
                  1
                )}{r.ongoing ? ' · ongoing' : ''}
              </td>
              <td>{String(r.reason).replaceAll('_', ' ')}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </ScrollRegion>
  {/if}
  {#if data?.nextCursor}<button id="history-more" class="button" type="button" onclick={() => load(true)}>
      Load more
    </button>{/if}
</Panel>

<style>
  .controls,
  .actions {
    display: flex;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
</style>
