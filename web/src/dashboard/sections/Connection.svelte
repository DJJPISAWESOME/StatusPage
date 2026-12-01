<!-- This connection's edge details with an on-demand latency check, and recent status changes. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { api } from '$lib/api';
  import { LABELS, age } from '$lib/format';
  import Panel from '../../components/Panel.svelte';
  import ListRow from '../../components/ListRow.svelte';

  const signal = useSignal();
  const network = $derived(signal.connection.network);
  let result = $state('A small, on-demand latency check.');
  let busy = $state(false);
  async function check() {
    busy = true;
    result = 'Checking connection…';
    try {
      const samples: number[] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        await api(`/api/ping?sample=${Date.now()}`);
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      result = `${Math.round(samples[2])} ms median · 5 requests · includes server time`;
    } catch {
      result = 'Connection check failed. Try again.';
    } finally {
      busy = false;
    }
  }
  const name = (id: string) => signal.status.services.find(s => s.id === id)?.name || id;
</script>

<section id="connection-panels" class="grid" aria-label="Connection and activity">
  <Panel id="network" eyebrow="YOUR CONNECTION" title="From here to the edge.">
    <div id="network-details">
      {#if network}
        {#each [['Cloudflare edge', network.colo], ['Network', network.asOrganization], ['Protocol', network.protocol], ['Encryption', network.tls]] as [label, value] (label)}
          <ListRow {label} value={value || 'Not available locally'} />
        {/each}
      {:else}
        <p class="muted">
          {signal.connection.failed ? 'Connection information unavailable.' : 'Loading edge information…'}
        </p>
      {/if}
    </div>
    {#snippet footer()}
      <span id="latency-result" role="status">{result}</span>
      <button id="test-connection" class="button" type="button" disabled={busy} onclick={check}>
        Run check ↗
      </button>
    {/snippet}
  </Panel>
  <Panel id="activity" eyebrow="RECENT CHANGES" title="The latest signals.">
    {#each signal.status.history.slice(0, 6) as change, i (i)}
      <ListRow
        label={name(change.serviceId)}
        detail={age(change.at, signal.status.now)}
        value={`${LABELS[change.from]} → ${LABELS[change.to]}`}
        tone={change.to}
      />
    {:else}
      <p class="muted">
        {signal.status.raw
          ? 'No changes recorded yet. New status changes will appear here.'
          : 'Changes appear after the first status check.'}
      </p>
    {/each}
  </Panel>
</section>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
    gap: var(--space-5);
  }
</style>
