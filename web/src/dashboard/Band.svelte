<!--
  The dashboard's top band, in the colour of the current state: navigation, the radio and the
  controls, then one plain sentence ("Google Workspace is down.") with the next useful actions.
-->
<script lang="ts">
  import { boardSummary } from '$shared/board-services.js';
  import { useSignal } from '$lib/signal.svelte';
  import { servicesSentence } from '$lib/sentences/services';
  import { withLocal } from '$lib/sentences/local';
  import { withMonitor } from '$lib/sentences/monitor';
  import { safeUrl } from '$lib/format';
  import { logoClick } from '$lib/train';
  import { SITE } from '$lib/site';
  import Sentence from '../components/Sentence.svelte';

  let { onsettings, onlocation }: { onsettings: () => void; onlocation: () => void } = $props();
  const signal = useSignal();
  const { status, radio, weather } = signal;
  const summary = $derived(boardSummary(status.services, status.now));
  const said = $derived(
    withMonitor(
      withLocal(servicesSentence(summary, signal.causeOf), summary, signal.local.report),
      status.raw?.localMonitor
    )
  );
  // When a local root cause leads the sentence, its section is the first action.
  const localLeads = $derived(
    !!signal.local.report?.rootCauses?.length && said.headline === signal.local.report.rootCauses[0].headline
  );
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
          <span aria-hidden="true">{radio.active ? 'Ⅱ' : '▶'}</span>
          <span class="station">{radio.station.name}</span><span class="short" aria-hidden="true">Radio</span>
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
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2" /><path
              d="M10 2a8 8 0 0 1 0 16z"
              fill="currentColor"
            />
          </svg>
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
        {#if localLeads}<a class="ink" href="#local-network">See our network</a>{/if}
        {#if first && safeUrl(first.homepage)}
          <a
            class={localLeads ? 'soft' : 'ink'}
            href={safeUrl(first.homepage)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open {first.name} status
          </a>
        {/if}
        {#if signal.local.report && !localLeads}<a class="soft" href="#local-network">On our network</a>{/if}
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
    flex: 0 1 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .connection {
    margin: 0;
    font-size: 13px;
    opacity: 0.75;
  }
  .short {
    display: none;
  }
  #theme,
  #settings-button {
    width: 44px;
    padding: 0;
    justify-content: center;
    font-size: 18px;
  }
  .nav a:not(.current):hover,
  .soft:hover {
    background: rgb(255 255 255 / 0.9);
  }
  :global([data-theme='dark']) .nav a:not(.current):hover,
  :global([data-theme='dark']) .soft:hover {
    background: rgb(255 255 255 / 0.2);
  }
  .ink:hover {
    opacity: 0.88;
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
  /*
    Phones (concept C-Phone): the band holds the brand, the radio and the sentence; the sections
    move to a bar along the bottom of the screen. Every control is at least 44px.
  */
  @media (max-width: 600px) {
    .band {
      padding: 12px 16px 20px;
    }
    .inner {
      gap: 14px;
    }
    .bar {
      gap: 8px;
    }
    .brand {
      font-size: 20px;
      min-height: 44px;
      margin-right: auto;
    }
    .brand img {
      width: 24px;
      height: 24px;
    }
    /* The tools join the bar: radio, theme and settings beside the brand, then a second row
       with the place and the Board button. */
    .tools {
      display: contents;
    }
    #radio-quick {
      order: 1;
    }
    #theme {
      order: 2;
    }
    #settings-button {
      order: 3;
    }
    #location-button {
      order: 4;
      flex: 1 1 auto;
      min-width: 0;
    }
    #location-button span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    #board {
      order: 5;
    }
    .station {
      display: none;
    }
    .short {
      display: inline;
    }
    .soft,
    .ink {
      padding: 10px 14px;
      font-size: 14px;
    }
    .nav {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 30;
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 4px;
      padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
      background: var(--bg);
      box-shadow: 0 -1px 0 var(--border);
    }
    .nav a {
      justify-content: center;
      min-height: 44px;
      padding: 0 4px;
      font-size: 13px;
      gap: 3px;
    }
    .nav a:not(.current) {
      color: var(--text);
    }
    .count:not(.hot) {
      display: none;
    }
    .say {
      gap: 12px;
    }
    .say :global(.size-band .kicker) {
      font-size: 15px;
    }
    .say :global(.size-band .headline) {
      font-size: 36px;
      line-height: 1.04;
      text-wrap: balance;
    }
    .say :global(.size-band .detail) {
      font-size: 16px;
    }
    .actions {
      gap: 8px;
    }
  }
</style>
