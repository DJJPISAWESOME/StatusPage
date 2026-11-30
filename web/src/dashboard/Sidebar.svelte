<!-- Navigation, the live-connection state and the theme switch. Hidden on narrow screens. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { logoClick } from '$lib/train';
  import StatusDot from '../components/StatusDot.svelte';

  const signal = useSignal();
  const { status } = signal;
  const breaking = $derived(!!signal.news.ok?.breaking?.length);
  let selected = $state('#overview');
  const links = [
    ['#overview', '◫', 'Overview'],
    ['#services', '▦', 'Services'],
    ['#forecast', '◒', 'AI forecasts'],
    ['#news', '▤', 'News'],
    ['#network', '⌁', 'Connection'],
    ['#network-watch', '⇄', 'Network watch']
  ];
</script>

<aside class="sidebar" aria-label="Main navigation">
  <a
    class="brand"
    href="#overview"
    aria-label="Signal home"
    onclick={event => {
      if (logoClick(event)) signal.trainRuns++;
    }}><img src="/icon.svg" alt="" width="36" height="36" /><span>Signal</span></a
  >
  <div class="label">PERSONAL COMMAND CENTER</div>
  <nav>
    {#each links as [href, glyph, name] (href)}
      <a class="nav-link" class:selected={selected === href} {href} onclick={() => (selected = href)}
        ><span aria-hidden="true">{glyph}</span>
        {name}
        {#if href === '#services'}<span id="nav-count" class="count">{status.services.length || '—'}</span>{/if}
        {#if href === '#news' && breaking}<span id="nav-breaking" class="count breaking">!</span>{/if}
      </a>
    {/each}
  </nav>
  <div class="bottom">
    <div class="system">
      <StatusDot state={status.connection.live ? 'operational' : 'unknown'} />
      <div>
        <strong id="connection-label">{status.connection.label}</strong>
        <small>{status.connection.detail}</small>
      </div>
    </div>
    <button id="theme" class="button" type="button" onclick={() => signal.toggleTheme()}>◐ Switch theme</button>
    <span class="edition">SIGNAL / V3.0</span>
  </div>
</aside>

<style>
  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-4);
    border-right: 1px solid var(--border);
    background: var(--surface);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    color: var(--text);
    text-decoration: none;
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
  }
  .label,
  .edition {
    font-size: var(--text-xs);
    letter-spacing: var(--tracking-label);
    color: var(--text-faint);
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .nav-link {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    text-decoration: none;
  }
  .nav-link:hover,
  .nav-link.selected {
    background: var(--surface-2);
    color: var(--text);
  }
  .count {
    margin-left: auto;
    font-size: var(--text-xs);
    background: var(--surface-3);
    border-radius: var(--radius-pill);
    padding: 0 var(--space-2);
  }
  .breaking {
    background: var(--status-outage);
    color: var(--bg);
    margin-left: var(--space-1);
  }
  .bottom {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .system {
    display: flex;
    gap: var(--space-3);
    align-items: center;
  }
  .system div {
    display: flex;
    flex-direction: column;
  }
  .system small {
    color: var(--text-muted);
  }
  @media (max-width: 900px) {
    .sidebar {
      display: none;
    }
  }
</style>
