// Shared feeds read by both the dashboard and the Board: news, closings, this connection's edge
// details, regional power outages and the 7-day service history. Each keeps the last good answer
// when a refresh fails and says so, instead of blanking the screen.
import { api, ApiError, type Json } from '../api';
import { WARREN } from '$shared/board-weather.js';

export class NewsStore {
  /** null while loading; { error: true } when never loaded; refreshFailed when stale. */
  data = $state.raw<Json | null>(null);
  #version = 0;
  async refresh(): Promise<Json | null> {
    const version = ++this.#version;
    try {
      const data = await api('/api/news');
      if (version !== this.#version) return null;
      this.data = data;
      return data;
    } catch {
      if (version !== this.#version) return null;
      this.data = this.data && !this.data.error ? { ...this.data, refreshFailed: true } : { error: true };
      return null;
    }
  }
  get ok(): Json | null {
    return this.data && !this.data.error ? this.data : null;
  }
}

export class ClosingsStore {
  data = $state.raw<Json | null>(null);
  async refresh(): Promise<Json | null> {
    try {
      this.data = await api('/api/closings');
      return this.data;
    } catch {
      return null;
    }
  }
}

export class ConnectionStore {
  network = $state.raw<Json | null>(null);
  failed = $state(false);
  async load(): Promise<void> {
    try {
      this.network = await api('/api/network');
      this.failed = false;
    } catch {
      this.failed = true;
    }
  }
}

export class PowerStore {
  data = $state.raw<Json | null>(null);
  #version = 0;
  async refresh(): Promise<Json | null> {
    const version = ++this.#version;
    try {
      const data = await api(`/api/power?lat=${WARREN.latitude}&lon=${WARREN.longitude}&region=RI`);
      if (version === this.#version) this.data = data;
      return data;
    } catch {
      if (version === this.#version) this.data = null;
      return null;
    }
  }
  cancel(): void {
    this.#version++;
  }
}

/** The Board's own weather for Warren, RI. */
export class BoardWeatherStore {
  forecast = $state.raw<Json | null>(null);
  #version = 0;
  async refresh(valid: (data: Json) => boolean): Promise<void> {
    const version = ++this.#version;
    try {
      const data = await api(`/api/weather?lat=${WARREN.latitude}&lon=${WARREN.longitude}`);
      if (version !== this.#version) return;
      if (!valid(data)) throw Error('Missing weather');
      this.forecast = { ...data, refreshFailed: false };
    } catch {
      if (version !== this.#version) return;
      if (this.forecast) this.forecast = { ...this.forecast, refreshFailed: true };
    }
  }
  cancel(): void {
    this.#version++;
  }
}

/** CISA Known Exploited Vulnerabilities, matched to the vendors Signal watches (/api/kev). */
export class KevStore {
  /** null while loading; { available: false } when the catalog could not be read. */
  data = $state.raw<Json | null>(null);
  async refresh(): Promise<void> {
    try {
      this.data = await api('/api/kev');
    } catch {
      this.data = this.data?.available ? { ...this.data, refreshFailed: true } : { available: false };
    }
  }
}

/**
 * Local monitoring (/api/local): checks the Rust server runs inside the district's network.
 * The Cloudflare Worker has no such route, so a 404 (or { configured: false }) means "not
 * configured" and nothing is shown. A failed refresh keeps the last answer, marked stale.
 */
export class LocalStore {
  /** null while loading; { configured: false } when there is nothing to show. */
  data = $state.raw<Json | null>(null);
  async refresh(): Promise<void> {
    try {
      const data = await api('/api/local');
      this.data = data?.configured ? data : { configured: false };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) this.data = { configured: false };
      else if (this.data?.configured) this.data = { ...this.data, refreshFailed: true };
      else this.data = { configured: false };
    }
  }
  /** The report when local checks are configured, else null. */
  get report(): Json | null {
    return this.data?.configured ? this.data : null;
  }
}

/** Cloud providers' networks as Cloudflare Radar sees them (/api/cloud-health), for possible causes. */
export class CloudHealthStore {
  data = $state.raw<Json | null>(null);
  async refresh(): Promise<void> {
    try {
      this.data = await api('/api/cloud-health');
    } catch {
      // Keep the last answer; possible causes from status pages still work without it.
    }
  }
}
