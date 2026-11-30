// Shared feeds read by both the dashboard and the Board: news, closings, this connection's edge
// details, regional power outages and the 7-day service history. Each keeps the last good answer
// when a refresh fails and says so, instead of blanking the screen.
import { api, type Json } from '../api';
import { WARREN } from '$legacy/board-weather.js';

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

/** The Board's own weather for Warren, RI, with optional coastal context. */
export class BoardWeatherStore {
  forecast = $state.raw<Json | null>(null);
  coast = $state.raw<{ marine: Json; tides: Json } | null>(null);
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
    const [marine, tides] = await Promise.allSettled([
      api(`/api/marine?lat=${WARREN.latitude}&lon=${WARREN.longitude}`),
      api('/api/tides')
    ]);
    if (version !== this.#version) return;
    this.coast = {
      marine: marine.status === 'fulfilled' ? marine.value : this.coast?.marine || null,
      tides: tides.status === 'fulfilled' ? tides.value : this.coast?.tides || null
    };
  }
  cancel(): void {
    this.#version++;
  }
}
