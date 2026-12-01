<!--
  On our network: what the server checks from inside the district (web apps, ports, DNS, UPSes
  and dnsdist), grouped as the config groups them. One sentence first, then each group's checks
  with their state, reason and a short value; a check whose parent is down names it as the
  cause. Shown only where the server reports local checks (never on the Cloudflare Worker).
-->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { localSentence, ordered, shortValue, TONE } from '$lib/sentences/local';
  import { age } from '$lib/format';
  import type { Json } from '$lib/api';
  import Panel from '../../components/Panel.svelte';
  import ListRow from '../../components/ListRow.svelte';
  import Badge from '../../components/Badge.svelte';

  const signal = useSignal();
  const report = $derived(signal.local.report);
  const said = $derived(localSentence(report));
  const summary = $derived(report?.summary || {});
  const detail = (check: Json): string => {
    if (check.state === 'ok') return check.reason;
    const since = check.since ? ` Since ${age(check.since).toLowerCase()}.` : '';
    return `${check.reason}${check.cause ? '' : since}`;
  };
</script>

{#if report}
  <Panel id="local-network" title="On our network" eyebrow="Checked by Signal’s server, inside the district">
    {#snippet badge()}
      <Badge
        id="local-badge"
        tone={summary.problem
          ? 'outage'
          : summary.attention
            ? 'neutral'
            : summary.ok
              ? 'operational'
              : 'unknown'}
      >
        {summary.problem || summary.attention
          ? `${(summary.problem || 0) + (summary.attention || 0)} to look at`
          : `${summary.ok || 0} fine`}
      </Badge>
    {/snippet}
    <div class="say field-{said.field}" data-field={said.field}>
      <p class="headline">{said.headline}</p>
      <p class="detail">{said.detail}</p>
      {#if report.refreshFailed}<p class="detail">These results are from the last successful check.</p>{/if}
    </div>
    <div class="groups">
      {#each report.groups as group (group.name)}
        <section class="group" aria-labelledby={`local-${group.name}`}>
          <h3 id={`local-${group.name}`} class="group-name">{group.name}</h3>
          {#each ordered(group.checks) as check (check.name)}
            <ListRow
              label={check.name}
              detail={detail(check)}
              value={shortValue(check)}
              tone={TONE[check.state] || 'unknown'}
            />
          {/each}
        </section>
      {/each}
    </div>
    {#snippet footer()}
      <span>Each check reports after two polls in a row agree.</span>
      <span>{report.checkedAt ? `Checked ${age(report.checkedAt).toLowerCase()}` : 'Not checked yet'}</span>
    {/snippet}
  </Panel>
{/if}

<style>
  .say {
    border-radius: var(--radius-lg);
    padding: var(--space-4) var(--space-5);
    background: var(--surface-2, var(--surface));
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .field-problem {
    box-shadow: inset 0 0 0 3px var(--band-problem);
  }
  .field-attention {
    box-shadow: inset 0 0 0 3px var(--band-attention);
  }
  .field-calm {
    box-shadow: inset 0 0 0 3px var(--band-calm);
  }
  .headline {
    margin: 0 0 var(--space-1);
    font-size: var(--text-lg);
    font-weight: var(--weight-bold);
  }
  .detail {
    margin: 0;
    color: var(--text-muted);
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: var(--space-5);
  }
  .group {
    min-width: 0;
  }
  .group-name {
    margin: 0 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--text-muted);
  }
</style>
