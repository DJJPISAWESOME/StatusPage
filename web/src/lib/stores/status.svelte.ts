// Service status: the shared snapshot from /api/status and the /api/live WebSocket, scoped by
// this viewer's preferences (hidden services, chosen components), plus opt-in browser
// notifications. Falls back to polling once a minute while the socket is down, and the local
// preview (which has no WebSocket) answers /api/live with 503, which lands here as a close.
import { acceptsSnapshot } from '$legacy/status-snapshot.js';
import { scopeService, shouldNotify } from '$legacy/policy.js';
import { readPreferences, savePreferences, type Preferences } from '$legacy/preferences.js';
import { api, type Json } from '../api';
import { lifetime } from '../lifetime';
import { LABELS } from '../format';

export type Service = Json;

/** Effective state: a check older than the service's own limit is unconfirmed, never operational. */
export function effective(s: Service, now = Date.now()): string {
  return s.checkedAt && now - Date.parse(s.checkedAt) > s.staleAfterMs ? 'unknown' : s.status;
}
export function statusLabel(s: Service, now = Date.now()): string {
  return effective(s, now) !== s.status
    ? 'Stale · unconfirmed'
    : s.held
      ? `${LABELS[s.status] || 'Unconfirmed'} · check failed`
      : s.error
        ? 'Source unavailable'
        : s.note
          ? 'Update feed'
          : LABELS[s.status] || 'Unconfirmed';
}

export class StatusStore {
  raw = $state.raw<Json | null>(null);
  preferences = $state<Preferences>(readPreferences());
  /** Bumped every minute so ages and stale states re-evaluate without new data. */
  now = $state(Date.now());
  connection = $state({ live: false, label: 'Connecting', detail: 'Shared service updates' });
  demo = $derived(!!this.raw?.demo);
  updatedAt = $derived<string | null>(this.raw?.updatedAt ?? null);
  history = $derived<Json[]>(this.raw?.history || []);
  /** The services this viewer follows, with component scoping applied. */
  services = $derived<Service[]>(
    (this.raw?.services || [])
      .filter((s: Service) => !this.preferences.hiddenServices.includes(s.id))
      .map((s: Service) => scopeService(s, this.preferences.components[s.id]))
  );
  /** Every service for the Board: scoped where the viewer chose components, never hidden. */
  boardServices = $derived<Service[]>(
    (this.raw?.services || []).map((s: Service) => this.services.find(scoped => scoped.id === s.id) || s)
  );
  counts = $derived.by(() => {
    const count = (key: string) => this.services.filter(s => effective(s, this.now) === key).length;
    return {
      healthy: count('operational'),
      issues: count('outage') + count('degraded') + count('maintenance'),
      unknown: count('unknown')
    };
  });

  #socket: WebSocket | null = null;
  #reconnect: ReturnType<typeof setTimeout> | undefined;
  #fallback: ReturnType<typeof setInterval> | undefined;
  #attempts = 0;
  #baseline = new Map<string, string>();

  receive(snapshot: Json): void {
    if (!acceptsSnapshot(this.raw, snapshot)) return;
    this.raw = snapshot;
    this.#notifyChanges();
  }

  async load(): Promise<void> {
    try {
      this.receive(await api('/api/status'));
    } catch {
      this.connection = { ...this.connection, detail: 'Status feed unavailable' };
    }
  }

  /** Background notifications only fire while enabled and permitted (see Settings). */
  backgroundAlerts(): boolean {
    return this.preferences.alerts.enabled && globalThis.Notification?.permission === 'granted';
  }

  connect(): void {
    const open = this.#socket?.readyState;
    if (
      (document.hidden && !this.backgroundAlerts()) ||
      open === WebSocket.OPEN ||
      open === WebSocket.CONNECTING
    )
      return;
    clearTimeout(this.#reconnect);
    const socket = new WebSocket(
      `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/live`
    );
    this.#socket = socket;
    socket.addEventListener('open', () => {
      this.#attempts = 0;
      this.connection = { live: true, label: 'Live connection', detail: 'Updates pushed as they arrive' };
      clearInterval(this.#fallback);
      this.#fallback = undefined;
    });
    socket.addEventListener('message', event => {
      if (event.data === 'pong') return;
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'snapshot') this.receive(data);
      } catch {}
    });
    socket.addEventListener('close', () => {
      if (this.#socket !== socket || lifetime.aborted) return;
      this.#socket = null;
      this.connection = {
        live: false,
        label: document.hidden ? 'Paused in background' : 'Reconnecting',
        detail: 'One shared fallback request / minute'
      };
      if (!document.hidden || this.backgroundAlerts()) {
        this.#reconnect = setTimeout(
          () => this.connect(),
          Math.min(60000, 1000 * 2 ** this.#attempts++) + Math.random() * 1000
        );
        this.#fallback ??= setInterval(() => void this.load(), 60000);
      }
    });
    socket.addEventListener('error', () => socket.close());
  }

  /** Called every minute: keeps the socket alive and re-evaluates stale states. */
  heartbeat(): void {
    this.now = Date.now();
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send('ping');
  }

  pause(): void {
    clearTimeout(this.#reconnect);
    clearInterval(this.#fallback);
    this.#fallback = undefined;
    this.#socket?.close(1000, 'Background');
  }

  close(reason = 'Update'): void {
    clearTimeout(this.#reconnect);
    clearInterval(this.#fallback);
    const socket = this.#socket;
    this.#socket = null;
    socket?.close(1000, reason);
  }

  savePreferences(next: Preferences, resetBaseline = true): void {
    this.preferences = savePreferences(next);
    if (resetBaseline) this.#baseline.clear();
  }

  #notifyChanges(): void {
    const snapshot = this.raw;
    for (const service of this.services) {
      const next = effective(service);
      const previous = this.#baseline.get(service.id);
      this.#baseline.set(service.id, next);
      if (!snapshot?.demo && this.backgroundAlerts() && shouldNotify(previous, next, this.preferences.alerts))
        void sendNotification(service, previous!, next);
    }
  }
}

// One notification per change across tabs (Web Locks) and per day (storage).
async function sendNotification(service: Service, previous: string, next: string): Promise<void> {
  const action = async () => {
    try {
      const key = `${service.id}:${previous}:${next}:${service.checkedAt}`;
      let seen: Record<string, number> = JSON.parse(localStorage.getItem('signal:notifications') || '{}');
      seen = Object.fromEntries(Object.entries(seen).filter(([, at]) => Date.now() - at < 86400000));
      if (seen[key]) return;
      seen[key] = Date.now();
      localStorage.setItem('signal:notifications', JSON.stringify(seen));
      const title = `${service.name}: ${next === 'operational' ? 'recovered' : next}`;
      const options = {
        body: service.scope || service.incidents?.[0]?.title || 'Open Signal for provider details.',
        tag: `signal-${service.id}`,
        icon: '/icon.svg'
      };
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration) await registration.showNotification(title, options);
      else new Notification(title, options);
    } catch {
      /* Permission or storage can change while the app is open. */
    }
  };
  if (navigator.locks) await navigator.locks.request('signal-notifications', action);
  else await action();
}
