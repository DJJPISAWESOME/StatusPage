<!-- Local SVG weather artwork (no icon font or emoji); weatherInfo() in shared/weather-icons.js names the kind. -->
<script lang="ts">
  import { weatherInfo } from '$shared/weather-icons.js';
  let { code, size = 96 }: { code: unknown; size?: number } = $props();
  const info = $derived(weatherInfo(code));
  const sun = $derived(info.kind === 'sun' ? { cx: 64, cy: 52 } : { cx: 44, cy: 38 });
  const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
</script>

<svg
  viewBox="0 0 128 112"
  width={size}
  height={(size * 112) / 128}
  role="img"
  aria-label={info.label}
  class="weather-icon icon-{info.kind}"
>
  <title>{info.label}</title>
  {#if info.kind === 'unknown'}
    <circle cx="64" cy="52" r="32" fill="#284760" stroke="#aac3d8" stroke-width="3" />
    <text x="64" y="66" text-anchor="middle" fill="#f2f7fc" font-size="40" font-family="Arial">?</text>
  {:else}
    {#if info.kind === 'sun' || info.kind === 'partly'}
      <g stroke="#ffd36b" stroke-width="4" stroke-linecap="round">
        {#each rays as a, i (i)}
          <line
            x1={sun.cx + Math.cos(a) * 27}
            y1={sun.cy + Math.sin(a) * 27}
            x2={sun.cx + Math.cos(a) * 36}
            y2={sun.cy + Math.sin(a) * 36}
          />
        {/each}
      </g>
      <circle cx={sun.cx} cy={sun.cy} r="21" fill="#ffce5d" stroke="#ffe6a3" stroke-width="2" />
    {/if}
    {#if info.kind !== 'sun'}
      <path
        d="M28 76C9 76 8 49 28 47C28 21 65 15 76 40C94 30 110 43 107 57C124 61 119 78 104 78H28Z"
        fill="#e4eff7"
        stroke="#c4d8e8"
        stroke-width="2"
      />
    {/if}
    {#if ['rain', 'sleet', 'storm'].includes(info.kind)}
      <g stroke="#79cfff" stroke-width="5" stroke-linecap="round">
        {#each [35, 65, 95] as x (x)}<line x1={x} y1="87" x2={x - 5} y2="99" />{/each}
      </g>
    {/if}
    {#if info.kind === 'storm'}
      <path d="M69 54L52 84H65L57 105L88 72H73L84 54Z" fill="#ffcf5e" stroke="#fff0ab" stroke-width="1" />
    {/if}
    {#if info.kind === 'snow' || info.kind === 'sleet'}
      <g stroke="#e4f4ff" stroke-width="2" stroke-linecap="round">
        {#each [35, 65, 95] as x (x)}
          <path d="M{x - 5} 94H{x + 5}M{x} 89V99M{x - 4} 90L{x + 4} 98M{x + 4} 90L{x - 4} 98" />
        {/each}
      </g>
    {/if}
    {#if info.kind === 'fog'}
      <g stroke="#aacbdc" stroke-width="4" stroke-linecap="round">
        {#each [87, 98] as y (y)}<line x1="24" x2="106" y1={y} y2={y} />{/each}
      </g>
    {/if}
  {/if}
</svg>

<style>
  svg {
    flex: none;
  }
</style>
