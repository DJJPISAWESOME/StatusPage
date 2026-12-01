<!--
  On our network: what the server checks from inside the district (web apps, ports, DNS, UPSes
  and dnsdist), grouped as the config groups them. One sentence first, then each group's checks
  with their state, reason and a short value; a check whose parent is down names it as the
  cause. "From here" times the services we follow beside their status pages, and "Routes from
  here" shows the server's traceroutes with any route change and its history. Shown only where
  the server reports local checks (never on the Cloudflare Worker).
-->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { localSentence, ordered, shortValue, TONE } from '$lib/sentences/local';
  import { age } from '$lib/format';
  import { WARREN } from '$shared/board-weather.js';
  import {
    activeText,
    eventText,
    retiredText,
    routeLine,
    routesSentence,
    usualLine,
    viaLine
  } from '$lib/sentences/routes';
  import type { Json } from '$lib/api';
  import Panel from '../../components/Panel.svelte';
  import ListRow from '../../components/ListRow.svelte';
  import Badge from '../../components/Badge.svelte';

  const signal = useSignal();
  const report = $derived(signal.local.report);
  const said = $derived(localSentence(report));
  const summary = $derived(report?.summary || {});
  const paths = $derived(report?.paths);
  const routes = $derived(routesSentence(paths, WARREN.timezone));
  const slug = (name: string) => `local-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const ROUTE_TONE: Record<string, string> = {
    ok: 'ok',
    attention: 'watch',
    learning: 'wait',
    unknown: 'unknown'
  };
  const routeDetail = (t: Json): string =>
    [
      t.active ? activeText(t, WARREN.timezone) : '',
      routeLine(t),
      t.active ? usualLine(t) : viaLine(t) || usualLine(t),
      !t.active && t.events?.[0] ? eventText(t.events[0], WARREN.timezone) : ''
    ]
      .filter(Boolean)
      .join(' · ');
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
        <section class="group" aria-labelledby={slug(group.name)}>
          <h3 id={slug(group.name)} class="group-name">{group.name}</h3>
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
    {#if paths}
      <section id="local-routes" class="routes" aria-labelledby="local-routes-title">
        <h3 id="local-routes-title" class="group-name">Routes from here</h3>
        <p class="routes-say" data-field={routes.field}><strong>{routes.headline}</strong> {routes.detail}</p>
        {#each paths.targets as t (t.name)}
          <ListRow
            label={t.subject}
            detail={routeDetail(t)}
            value={t.active
              ? 'Changed'
              : t.state === 'learning'
                ? 'Learning'
                : t.hopCount
                  ? `${t.hopCount} hops`
                  : '—'}
            tone={ROUTE_TONE[t.state] || 'unknown'}
          />
        {/each}
        {#each paths.retired || [] as r (r.name + r.at)}
          <p class="retired">{retiredText(r, WARREN.timezone)}</p>
        {/each}
      </section>
    {/if}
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
  .routes-say,
  .retired {
    margin: 0 0 var(--space-2);
    color: var(--text-muted);
  }
  .routes-say strong {
    color: var(--text);
  }
  .group-name {
    margin: 0 0 var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--text-muted);
  }
</style>
