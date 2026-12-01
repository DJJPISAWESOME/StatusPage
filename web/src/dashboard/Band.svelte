<!--
  The dashboard's top band, in the colour of the current state: navigation, the radio and the
  controls, then one plain sentence ("Google Workspace is down.") with the next useful actions.
-->
<script lang="ts">
  import { boardSummary } from '$shared/board-services.js';
  import { useSignal } from '$lib/signal.svelte';
  import { servicesSentence } from '$lib/sentences/services';
  import { safeUrl } from '$lib/format';
  import { logoClick } from '$lib/train';
  import { SITE } from '$lib/site';
  import Sentence from '../components/Sentence.svelte';

  let { onsettings, onlocation }: { onsettings: () => void; onlocation: () => void } = $props();
  const signal = useSignal();
  const { status, radio, weather } = signal;
  const summary = $derived(boardSummary(status.services, status.now));
  const said = $derived(servicesSentence(summary, signal.causeOf));
  const first = $derived(summary.issues[0]?.service);
  const NAV = [
    ['#overview', 'Today'],
    ['#services', 'Services'],
    ['#forecast', 'Weather'],
    ['#news', 'News'],
    ['#network-watch', 'Network']
  ];
  let selected = $state('#overview');
  const breaking = $derived(!!signal.news.ok?.breaking?.length);
</script>

<header class="band field-{said.field}" data-field={said.field}>
  <div class="inner">
    <div class="bar">
      <a
        class="brand"
        href="#overview"
        aria-label="Signal home"
        onclick={event => {
          if (logoClick(event)) signal.trainRuns++;
        }}
      >
        <img src="/icon.svg" alt="" width="28" height="28" /> Signal
      </a>
      <nav class="nav" aria-label="Sections">
        {#each NAV as [href, name] (href)}
          <a
            {href}
            class:current={selected === href}
            aria-current={selected === href ? 'true' : undefined}
            onclick={() => (selected = href)}
          >
            {name}{#if href === '#services'}<span id="nav-count" class="count">
                {status.services.length || '—'}
              </span>{/if}{#if href === '#news' && breaking}<span id="nav-breaking" class="count hot">
                !
              </span>{/if}
          </a>
        {/each}
      </nav>
      <div class="tools">
        <button
          id="radio-quick"
          class="soft"
          type="button"
          aria-label={radio.active ? 'Stop radio' : `Play ${radio.station.name}`}
          onclick={() => radio.toggle()}
        >
          {radio.active ? 'Ⅱ' : '▶'}
          {radio.station.name}
        </button>
        <button id="location-button" class="soft" type="button" onclick={onlocation}>
          <span id="location-name">{weather.place?.label || 'Locating…'}</span>
        </button>
        <button
          id="theme"
          class="soft"
          type="button"
          aria-label="Switch theme"
          onclick={() => signal.toggleTheme()}
        >
          ◐
        </button>
        <button
          id="settings-button"
          class="soft"
          type="button"
          aria-label="Dashboard settings"
          onclick={onsettings}
        >
          ⚙
        </button>
        <button
          id="board"
          class="ink"
          type="button"
          aria-pressed={signal.board}
          onclick={() => signal.setBoard(!signal.board, true)}
        >
          Board view
        </button>
      </div>
    </div>
    <div class="say">
      <div class="words">
        <Sentence
          size="band"
          kicker={`${said.kicker} · ${SITE}`}
          headline={said.headline}
          detail={said.detail}
        />
      </div>
      <div class="actions">
        {#if first && safeUrl(first.homepage)}
          <a class="ink" href={safeUrl(first.homepage)} target="_blank" rel="noopener noreferrer">
            Open {first.name} status
          </a>
        {/if}
        <a class="soft" href="#services">All services</a>
      </div>
    </div>
    <p class="connection">
      <span id="connection-label">{status.connection.label}</span> · {status.connection.detail}
    </p>
  </div>
</header>

<style>
  .band {
    background: var(--band-neutral);
    color: var(--text);
    padding: 24px 40px 32px;
  }
  .field-calm {
    background: var(--band-calm);
  }
  .field-attention {
    background: var(--band-attention);
  }
  .field-problem {
    background: var(--band-problem);
  }
  .inner {
    max-width: var(--content-max);
    margin: 0 auto;
    display: grid;
    gap: 24px;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 18px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 24px;
    font-weight: 700;
    color: inherit;
    text-decoration: none;
  }
  .nav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .nav a {
    color: inherit;
    text-decoration: none;
    padding: 8px 14px;
    border-radius: var(--radius-pill);
    font-weight: 600;
    min-height: 40px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .nav a.current {
    background: var(--text);
    color: var(--bg);
  }
  .count {
    font-size: 12px;
    padding: 0 7px;
    border-radius: var(--radius-pill);
    background: rgb(255 255 255 / 0.55);
    color: #1b1407;
  }
  .count.hot {
    background: var(--field-problem);
  }
  .tools {
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .soft,
  .ink {
    border: 0;
    border-radius: var(--radius-pill);
    padding: 10px 18px;
    font: 600 15px var(--font-sans);
    cursor: pointer;
    text-decoration: none;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .soft {
    background: rgb(255 255 255 / 0.7);
    color: #1b1407;
  }
  .ink {
    background: var(--text);
    color: var(--bg);
  }
  :global([data-theme='dark']) .soft {
    background: rgb(255 255 255 / 0.12);
    color: var(--text);
  }
  .say {
    display: flex;
    flex-wrap: wrap;
    gap: 24px 32px;
    align-items: flex-end;
  }
  .words {
    flex: 999 1 620px;
    min-width: 0;
  }
  .actions {
    flex: 1 1 300px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .connection {
    margin: 0;
    font-size: 13px;
    opacity: 0.75;
  }
  @media (max-width: 700px) {
    .band {
      padding: 16px 16px 22px;
    }
    .tools {
      margin-left: 0;
    }
    .say {
      gap: 14px;
    }
  }
</style>
