<!-- One service in detail: state, checks, coverage, incidents, maintenance and US-only notices. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { effective, statusLabel } from '$lib/stores/status.svelte';
  import { LABELS, age, sentence, safeUrl } from '$lib/format';
  import Dialog from '../../components/Dialog.svelte';
  import { causesOf, causeText } from '$lib/causes';

  const signal = useSignal();
  let id = $state<string | null>(null);
  let dialog = $state<Dialog>();
  const s = $derived(signal.status.services.find(x => x.id === id) || null);
  export function open(serviceId: string) {
    id = serviceId;
    dialog?.show();
  }
  const when = (value: string) => new Date(value).toLocaleString();
</script>

<Dialog
  bind:this={dialog}
  id="service-dialog"
  title={s?.name || 'Service details'}
  closeLabel="Close service details"
>
  {#if s}
    <p class="state s-{effective(s)}">{statusLabel(s)}</p>
    <p class="fine">
      Last check: {s.checkedAt ? when(s.checkedAt) : 'Awaiting first check'}. {s.mode === 'webhook'
        ? 'Webhook notifications with hourly reconciliation.'
        : 'Shared scheduled collection every five minutes.'}
    </p>
    {#if s.lastSuccessAt}<p class="fine">Last successful fetch: {when(s.lastSuccessAt)}</p>{/if}
    {#if s.scope}<p class="fine">Coverage: {s.scope}</p>{/if}
    {#if s.held}
      <p class="fine">
        The latest check failed, so this is the last confirmed status ({age(s.lastSuccessAt)}). It becomes
        Unconfirmed if checks keep failing.
      </p>
    {/if}
    {#each causesOf(s) as cause, i (i)}<p class="cause">{causeText(cause)}</p>{/each}
    {#if s.error || s.note}<p class="fine">{s.error || s.note}</p>{/if}
    {#if s.affected?.length}
      <p class="fine">
        Affected components: {s.affected
          .map((c: { name: string; status: string }) => `${c.name} (${LABELS[c.status] || c.status})`)
          .join(', ')}{s.affectedCount > s.affected.length
          ? `, +${s.affectedCount - s.affected.length} more`
          : ''}
      </p>
    {/if}
    {#each s.incidents || [] as item, i (i)}
      <section class="incident">
        <h3>{item.title}</h3>
        <p class="fine">
          {[
            item.kind === 'maintenance' ? 'Maintenance' : null,
            item.status ? sentence(item.status) : null,
            item.startedAt ? `started ${when(item.startedAt)}` : null,
            item.updatedAt ? `updated ${age(item.updatedAt)}` : null
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {#if item.body}<p>{item.body}</p>{/if}
        {#if item.components?.length}
          <p class="fine">
            Affects: {item.components.join(', ')}{item.componentCount > item.components.length
              ? ` +${item.componentCount - item.components.length} more`
              : ''}
          </p>
        {/if}
        {#if safeUrl(item.url)}<a href={safeUrl(item.url)} target="_blank" rel="noopener noreferrer">
            Incident page ↗
          </a>{/if}
      </section>
    {:else}
      <p class="fine">
        {s.status === 'operational'
          ? 'The provider reports no active incidents affecting the US.'
          : 'No incident details are currently available.'}
      </p>
    {/each}
    {#each s.upcoming || [] as item, i (i)}
      <p class="fine">
        Scheduled: {item.title}{item.scheduledFor || item.startedAt
          ? ` · ${when(item.scheduledFor || item.startedAt)}`
          : ''}
      </p>
    {/each}
    {#each s.notices || [] as item, i (i)}
      <p class="fine">Not affecting the US — {item.title}{item.body ? `: ${item.body}` : ''}</p>
    {/each}
    {#if safeUrl(s.homepage)}<a href={safeUrl(s.homepage)} target="_blank" rel="noopener noreferrer">
        Open provider status page ↗
      </a>{/if}
  {/if}
</Dialog>

<style>
  .cause {
    font-weight: var(--weight-bold);
    color: var(--status-degraded);
  }
  .state {
    font-weight: var(--weight-bold);
  }
  .s-operational {
    color: var(--status-operational);
  }
  .s-degraded {
    color: var(--status-degraded);
  }
  .s-outage {
    color: var(--status-outage);
  }
  .s-maintenance {
    color: var(--status-maintenance);
  }
  .incident {
    border-top: 1px solid var(--border);
    padding-top: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  h3 {
    font-size: var(--text-md);
  }
</style>
