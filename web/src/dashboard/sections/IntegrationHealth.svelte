<!-- Collection health per source, separate from provider status. Hidden services stay listed. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { stamp } from '$lib/format';
  import Panel from '../../components/Panel.svelte';
  import ScrollRegion from '../../components/ScrollRegion.svelte';
  import type { Json } from '$lib/api';

  const { status } = useSignal();
  let query = $state('');
  const rows = $derived(
    ((status.raw?.services || []) as Json[])
      .filter(s => s.name.toLowerCase().includes(query.toLowerCase()))
      .map(s => [
        s.name,
        s.error
          ? `${s.detail || 'upstream'}${s.httpStatus ? ' · HTTP ' + s.httpStatus : ''}`
          : s.note
            ? 'Feed only'
            : 'Connected',
        stamp(s.lastSuccessAt),
        stamp(s.nextCheckAt),
        s.consecutiveFailures || 0,
        s.mode === 'webhook'
          ? `${stamp(status.raw.webhookActivity?.[s.id]?.lastAcceptedAt)} · ${status.raw.webhookActivity?.[s.id]?.count || 0} accepted`
          : 'Scheduled'
      ])
  );
</script>

<Panel id="integration-health" title="Integration health">
  <p class="fine">Collection health is separate from provider status. Hidden services remain visible here.</p>
  <input
    type="search"
    placeholder="Find an integration"
    aria-label="Find an integration"
    bind:value={query}
  />
  <ScrollRegion id="health-results" label="Integration health table">
    <table>
      <thead>
        <tr>
          <th>Integration</th><th>Source health</th><th>Last success</th><th>Next check</th><th>
            Failures
          </th><th>Webhook</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row, i (i)}<tr>
            {#each row as cell, j (j)}<td>{cell}</td>{/each}
          </tr>{/each}
      </tbody>
    </table>
  </ScrollRegion>
</Panel>
