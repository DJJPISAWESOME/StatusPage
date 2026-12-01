// Forecast shaping shared by the dashboard and the Board's weather pages.
import type { Json } from './api';

export interface ModelSeries {
  name: string;
  kind?: string;
  available: boolean;
  fetchedAt?: string;
  points: [number, number | null][];
  /** Hourly precipitation (in) over the same hours, when the model provides it. */
  precipitation: [number, number | null][];
}

const pick = (m: Json, field: string, start: number, end: number): [number, number | null][] =>
  m.available && Array.isArray(m.hourly?.[field])
    ? (m.hourly?.time || [])
        .map((t: number, i: number) => [t, m.hourly[field][i] ?? null] as [number, number | null])
        .filter(([t]: [number, number | null]) => t >= start && t <= end)
    : [];

/**
 * Each AI model's hourly temperatures (and precipitation, when given) from `start` for `hours`
 * (Unix seconds). Works for any number of models: the Worker decides which ones cover the area.
 */
export function modelSeries(models: Json[] = [], start: number, hours = 48): ModelSeries[] {
  const end = start + hours * 3600;
  return models.map(m => ({
    name: m.name,
    kind: m.kind,
    available: !!m.available,
    fetchedAt: m.fetchedAt,
    points: pick(m, 'temperature_2m', start, end),
    precipitation: pick(m, 'precipitation', start, end)
  }));
}

export const hasValues = (series: ModelSeries[]): boolean =>
  series.some(m => m.points.some(([, v]) => Number.isFinite(v)));

/** Readings a browser shows with a compass direction: 225 → "SW". */
export const compass = (degrees: unknown): string =>
  typeof degrees === 'number' && Number.isFinite(degrees)
    ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8]
    : '';

export const uvLabel = (uv: unknown): string =>
  typeof uv === 'number' && Number.isFinite(uv)
    ? `${Math.round(uv)} · ${uv < 3 ? 'low' : uv < 6 ? 'moderate' : uv < 8 ? 'high' : 'very high'}`
    : '—';

export const boardAqi = (air: Json): string =>
  air?.available
    ? `${Math.round(air.aqi)} · ${air.aqi <= 50 ? 'good' : air.aqi <= 100 ? 'moderate' : air.aqi <= 150 ? 'unhealthy for sensitive groups' : 'unhealthy'}`
    : 'Unavailable';

export const daylight = (seconds: unknown): string =>
  typeof seconds === 'number' && Number.isFinite(seconds)
    ? `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} m`
    : '—';
