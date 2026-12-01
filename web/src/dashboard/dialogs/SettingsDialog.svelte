<!--
  Dashboard settings, stored only in this browser: density, section order and visibility,
  notifications (while the app is open), and which services and components to follow.
-->
<script lang="ts">
  import { PANELS, PANEL_NAMES, type Preferences } from '$legacy/preferences.js';
  import { useSignal } from '$lib/signal.svelte';
  import Dialog from '../../components/Dialog.svelte';
  import type { Json } from '$lib/api';

  const { status } = useSignal();
  let dialog = $state<Dialog>();
  let feedback = $state('');
  let query = $state('');
  // Re-read on open so the notification button reflects the current permission.
  let tick = $state(0);
  export function open() {
    feedback = '';
    tick++;
    dialog?.show();
  }
  const p = $derived(status.preferences);
  const enabled = $derived((void tick, status.backgroundAlerts()));
  function save(change: (next: Preferences) => void, reset = true) {
    const next = structuredClone($state.snapshot(status.preferences)) as Preferences;
    change(next);
    status.savePreferences(next, reset);
  }
  function move(index: number, by: -1 | 1) {
    save(next => {
      const order = next.panelOrder;
      [order[index], order[index + by]] = [order[index + by], order[index]];
    }, false);
  }
  async function toggleNotifications() {
    if (enabled) {
      save(next => (next.alerts.enabled = false));
      tick++;
      return;
    }
    if (!globalThis.Notification) {
      feedback = 'This browser does not support notifications.';
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      feedback = 'Notifications are blocked. Review browser site permissions to enable them.';
      return;
    }
    try {
      await navigator.serviceWorker?.register('/sw.js');
    } catch {}
    save(next => (next.alerts.enabled = true));
    tick++;
    feedback = 'Notifications enabled for future changes while the app is open.';
  }
  const services = $derived(
    ((status.raw?.services || []) as Json[])
      .map(s => ({ ...s, components: (s.components || []).filter((c: Json) => !c.group) }))
      .filter(s =>
        `${s.name} ${s.components.map((c: Json) => c.name).join(' ')}`
          .toLowerCase()
          .includes(query.toLowerCase())
      )
  );
  const panelName = (id: string) => PANEL_NAMES[PANELS.indexOf(id)];
</script>

<Dialog bind:this={dialog} id="settings-dialog" title="Your dashboard" closeLabel="Close dashboard settings">
  <p role="status" class="feedback">{feedback}</p>
  <section>
    <h3>Make it yours</h3>
    <label class="field">
      Density
      <select
        aria-label="Density"
        value={p.density}
        onchange={e =>
          save(
            next => (next.density = (e.currentTarget as HTMLSelectElement).value as Preferences['density']),
            false
          )}
      >
        <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
      </select>
    </label>
    <p class="fine">
      Board view cycles through services, weather, a regional power outage map when reported, network and
      news, three minutes each.
    </p>
    {#each p.panelOrder as id, index (id)}
      <div class="panel-row">
        <label class="check">
          <input
            type="checkbox"
            checked={!p.hiddenPanels.includes(id)}
            disabled={!p.hiddenPanels.includes(id) && p.hiddenPanels.length >= PANELS.length - 1}
            onchange={e =>
              save(next => {
                next.hiddenPanels = (e.currentTarget as HTMLInputElement).checked
                  ? next.hiddenPanels.filter(x => x !== id)
                  : [...next.hiddenPanels, id];
              }, false)}
          />
          {panelName(id)}
        </label>
        <button
          class="button"
          type="button"
          aria-label={`Move ${panelName(id)} up`}
          disabled={index === 0}
          onclick={() => move(index, -1)}
        >
          ↑
        </button>
        <button
          class="button"
          type="button"
          aria-label={`Move ${panelName(id)} down`}
          disabled={index === PANELS.length - 1}
          onclick={() => move(index, 1)}
        >
          ↓
        </button>
      </div>
    {/each}
  </section>
  <section>
    <h3>Incident notifications</h3>
    <p class="fine">
      Opt in to updates while this app is open, including a background tab. Closed-browser push is not
      enabled. Preview data never triggers notifications.
    </p>
    <button class="button" type="button" onclick={toggleNotifications}>
      {enabled ? 'Disable notifications' : 'Enable notifications'}
    </button>
    <label class="field">
      Notify me about
      <select
        aria-label="Notify me about"
        value={p.alerts.severity}
        onchange={e =>
          save(
            next =>
              (next.alerts.severity = (e.currentTarget as HTMLSelectElement)
                .value as Preferences['alerts']['severity'])
          )}
      >
        <option value="outage">Outages</option><option value="degraded">
          Outages and degradation
        </option><option value="maintenance">All issues and maintenance</option>
      </select>
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={p.alerts.recoveries}
        onchange={e => save(next => (next.alerts.recoveries = (e.currentTarget as HTMLInputElement).checked))}
      /> Recovery notifications
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={p.alerts.quiet}
        onchange={e => save(next => (next.alerts.quiet = (e.currentTarget as HTMLInputElement).checked))}
      /> Quiet hours (this device’s timezone)
    </label>
    {#each [['start', 'Quiet hours start'], ['end', 'Quiet hours end']] as [key, name] (key)}
      <label class="field">
        {name}
        <input
          type="time"
          aria-label={name}
          value={p.alerts[key as 'start' | 'end']}
          onchange={e =>
            save(next => (next.alerts[key as 'start' | 'end'] = (e.currentTarget as HTMLInputElement).value))}
        />
      </label>
    {/each}
  </section>
  <section>
    <h3>Services and regions</h3>
    <p class="fine">
      Select provider components to narrow status coverage where supported. Unmapped incidents retain
      provider-wide context. Empty component selection means provider-wide. History and diagnostics always
      retain provider-wide coverage.
    </p>
    <input
      type="search"
      placeholder="Find a service or region"
      aria-label="Find a service or region in settings"
      bind:value={query}
    />
    {#each services as s (s.id)}
      <details>
        <summary>{s.name}</summary>
        <label class="check">
          <input
            type="checkbox"
            checked={!p.hiddenServices.includes(s.id)}
            onchange={e =>
              save(next => {
                next.hiddenServices = (e.currentTarget as HTMLInputElement).checked
                  ? next.hiddenServices.filter(x => x !== s.id)
                  : [...next.hiddenServices, s.id];
              })}
          /> Show service and allow its notifications
        </label>
        {#if p.components[s.id]?.length}
          <button class="button" type="button" onclick={() => save(next => delete next.components[s.id])}>
            Use provider-wide coverage
          </button>
        {/if}
        {#each s.components as c (c.id)}
          <label class="check">
            <input
              type="checkbox"
              checked={p.components[s.id]?.includes(c.id) ?? false}
              onchange={e =>
                save(next => {
                  const ids = next.components[s.id] || [];
                  next.components[s.id] = (e.currentTarget as HTMLInputElement).checked
                    ? [...ids, c.id]
                    : ids.filter(x => x !== c.id);
                })}
            />
            {c.name}
          </label>
        {:else}<p class="fine">Provider-wide coverage; no component catalog available.</p>{/each}
      </details>
    {/each}
  </section>
</Dialog>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    border-top: 1px solid var(--border);
    padding-top: var(--space-3);
  }
  h3 {
    font-size: var(--text-md);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .check {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    min-height: 32px;
  }
  .panel-row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
  .panel-row .check {
    flex: 1;
  }
  details {
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
  }
  summary {
    cursor: pointer;
  }
  .feedback:empty {
    display: none;
  }
</style>
