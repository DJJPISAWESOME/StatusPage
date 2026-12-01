<!-- Choose the weather location: a city search, Providence, the IP location or the device. -->
<script lang="ts">
  import { useSignal } from '$lib/signal.svelte';
  import { PROVIDENCE_DEFAULT, type Place } from '$lib/stores/weather.svelte';
  import Dialog from '../../components/Dialog.svelte';

  const { weather } = useSignal();
  let dialog = $state<Dialog>();
  let query = $state('');
  let results = $state<Place[] | null>(null);
  let message = $state('');
  let busy = $state(false);
  export function open() {
    message = '';
    results = null;
    dialog?.show();
  }
  async function search(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    message = 'Searching…';
    try {
      results = await weather.search(query);
      message = results.length ? '' : 'No locations found. Try a nearby city.';
    } catch (error) {
      message = (error as Error).message;
    } finally {
      busy = false;
    }
  }
  function choose(place: Place, persist = false) {
    dialog?.close();
    void weather.choose(place, persist);
  }
</script>

<Dialog
  bind:this={dialog}
  id="location-dialog"
  title="Your weather, your location."
  closeLabel="Close location settings"
>
  <p class="muted">IP location is approximate. Choose a city to keep its forecast on this device.</p>
  <form id="place-form" onsubmit={search}>
    <label for="place-query">City or ZIP code</label>
    <div class="row">
      <input
        id="place-query"
        type="search"
        placeholder="Providence or 02903"
        required
        minlength="2"
        maxlength="80"
        bind:value={query}
      />
      <button class="button primary" disabled={busy}>Search</button>
    </div>
  </form>
  <div id="place-results" aria-live="polite">
    {#if message}<p class="fine">{message}</p>{/if}
    {#each results || [] as place, i (i)}
      <button class="button place-result" type="button" onclick={() => choose(place, true)}>
        {place.label}
      </button>
    {/each}
  </div>
  <div class="row">
    <button
      id="use-ri"
      class="button"
      type="button"
      onclick={() => choose({ ...PROVIDENCE_DEFAULT, source: 'manual' }, true)}
    >
      Use Providence, RI
    </button>
    <button
      id="use-ip"
      class="button"
      type="button"
      onclick={() => {
        dialog?.close();
        void weather.useIP();
      }}
    >
      Use IP location
    </button>
    <button
      id="use-gps"
      class="button"
      type="button"
      onclick={() =>
        weather.useDevice(text => {
          message = text;
        })}
    >
      Use device location
    </button>
  </div>
  <p class="fine">
    Device location is requested only when you select it. Coordinates are rounded to about 1 km before weather
    requests. Manual choices are stored only in this browser.
  </p>
</Dialog>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .row {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .row input {
    flex: 1;
  }
  #place-results {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>
