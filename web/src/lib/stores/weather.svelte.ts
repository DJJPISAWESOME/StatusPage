// The dashboard's weather: the viewer's place (IP, a saved city or the device) and its forecast.
// Coordinates are rounded to two decimals (about 1 km) before any weather request.
import { api, type Json } from '../api';
import { store } from '../storage';

export interface Place {
  latitude: number;
  longitude: number;
  label: string;
  source?: string;
  timezone?: string;
}
export const PROVIDENCE_DEFAULT: Place = {
  latitude: 41.82,
  longitude: -71.41,
  label: 'Providence, RI',
  source: 'fallback',
  timezone: 'America/New_York'
};
const SOURCES: Record<string, string> = {
  cloudflare: 'Approximate IP location · Cloudflare',
  manual: 'Your saved location',
  device: 'Device location · chosen by you',
  fallback: 'Rhode Island default · IP location unavailable'
};

export function validPlace(p: Json): p is Place {
  return (
    !!p &&
    typeof p.latitude === 'number' &&
    Number.isFinite(p.latitude) &&
    Math.abs(p.latitude) <= 90 &&
    typeof p.longitude === 'number' &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.longitude) <= 180 &&
    typeof p.label === 'string'
  );
}

export class WeatherStore {
  place = $state<Place | null>(null);
  forecast = $state.raw<Json | null>(null);
  /** 'loading' while a forecast is on its way, 'error' when the last attempt failed. */
  phase = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  tides = $state.raw<Json | null>(null);
  sourceLabel = $derived(this.place ? SOURCES[this.place.source || ''] || 'Selected location' : 'Determining approximate location');
  timezone = $derived<string | undefined>(this.forecast?.conditions?.timezone || this.place?.timezone || undefined);
  #version = 0;

  async start(): Promise<void> {
    const saved = store.get<Json>('place', null);
    if (validPlace(saved) && saved.source === 'manual') await this.choose(saved);
    else await this.useIP();
  }

  async choose(place: Place, persist = false): Promise<void> {
    if (!validPlace(place)) return;
    this.place = {
      ...place,
      latitude: Math.round(place.latitude * 100) / 100,
      longitude: Math.round(place.longitude * 100) / 100
    };
    if (persist) store.set('place', this.place);
    await this.load();
  }

  async useIP(): Promise<void> {
    store.delete('place');
    try {
      await this.choose(await api('/api/location'));
    } catch {
      await this.choose(PROVIDENCE_DEFAULT);
    }
  }

  useDevice(onError: (message: string) => void): void {
    if (!navigator.geolocation) return onError('Device location is unavailable. Choose a city.');
    navigator.geolocation.getCurrentPosition(
      pos => {
        store.delete('place');
        void this.choose({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          label: 'Device location',
          source: 'device',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
        });
      },
      () =>
        onError('Device location was unavailable or permission was denied. Your current location choice is unchanged.'),
      { timeout: 10000, maximumAge: 0 }
    );
  }

  async search(query: string): Promise<Place[]> {
    const data = await api(`/api/places?q=${encodeURIComponent(query.trim())}`);
    return data.results || [];
  }

  async load(): Promise<void> {
    if (!this.place) return;
    const version = ++this.#version;
    const { latitude, longitude } = this.place;
    this.phase = 'loading';
    try {
      const data = await api(`/api/weather?lat=${latitude}&lon=${longitude}`);
      if (version !== this.#version) return;
      this.forecast = data;
      this.phase = 'ready';
    } catch {
      if (version !== this.#version) return;
      this.forecast = null;
      this.phase = 'error';
    }
  }

  /** NOAA tides (Providence station), loaded once on request. */
  async loadTides(): Promise<void> {
    if (this.tides) return;
    try {
      this.tides = await api('/api/tides');
    } catch {
      this.tides = { predictions: [] };
    }
  }
}

const PROVIDENCE = { latitude: 41.807, longitude: -71.401 };
/** Great-circle distance in km; tides are shown only within 60 km of the Providence station. */
export function kmFromProvidence(place: { latitude: number; longitude: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(PROVIDENCE.latitude - place.latitude),
    dLon = rad(PROVIDENCE.longitude - place.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(place.latitude)) * Math.cos(rad(PROVIDENCE.latitude)) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
