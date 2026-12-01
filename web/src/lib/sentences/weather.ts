// What the Weather channel says: "41° and snowing.", with the sky as the field colour.
import { weatherInfo } from '$legacy/weather-icons.js';
import type { Sentence } from './types';
import type { Json } from '../api';

/** The sky colour behind the weather pages: pale blue for clear, grey-blue for cloud and snow. */
export const SKY: Record<string, string> = {
  sun: '#d3e8f8',
  partly: '#d7e5f1',
  cloud: '#cfe0f2',
  fog: '#d9dfe6',
  rain: '#bfd0e2',
  sleet: '#c6d3e2',
  snow: '#cfe0f2',
  storm: '#b8c4d6',
  night: '#c9cfe6',
  unknown: '#dde4ec'
};

const PHRASE: Record<string, string> = {
  sun: 'clear',
  partly: 'partly cloudy',
  cloud: 'cloudy',
  fog: 'foggy',
  rain: 'raining',
  sleet: 'freezing rain',
  snow: 'snowing',
  storm: 'stormy',
  unknown: ''
};

export function skyOf(code: unknown, isDay: unknown = 1): string {
  const kind = weatherInfo(code).kind;
  return isDay === 0 && (kind === 'sun' || kind === 'partly') ? SKY.night : SKY[kind] || SKY.unknown;
}

/** "41° and snowing." / "68° and partly cloudy." */
export function nowHeadline(current: Json): string {
  if (!Number.isFinite(current?.temperature_2m)) return 'Weather is unavailable.';
  const kind = weatherInfo(current.weather_code).kind;
  const words = current.is_day === 0 && kind === 'sun' ? 'clear tonight' : PHRASE[kind];
  return `${Math.round(current.temperature_2m)}°${words ? ` and ${words}` : ''}.`;
}

/** The kicker: an NWS alert when there is one, else where this is. */
export function weatherKicker(alerts: Json[] = [], place = 'Warren'): string {
  const alert = alerts[0];
  return alert
    ? `${alert.event}${alert.expires ? ` until ${new Date(alert.expires).toLocaleTimeString([], { hour: 'numeric' })}` : ''}`
    : `Right now in ${place}`;
}

/** "High 45°, low 32°. 70% chance of rain today." */
export function todayDetail(daily: Json, day: number): string {
  const hi = daily?.temperature_2m_max?.[day],
    lo = daily?.temperature_2m_min?.[day],
    rain = daily?.precipitation_probability_max?.[day];
  const parts = [
    Number.isFinite(hi) && Number.isFinite(lo) ? `High ${Math.round(hi)}°, low ${Math.round(lo)}°.` : '',
    Number.isFinite(rain)
      ? rain >= 20
        ? `${Math.round(rain)}% chance of rain or snow today.`
        : 'Dry today.'
      : ''
  ];
  return parts.filter(Boolean).join(' ');
}

/** When the next hours bring a change worth saying: "Rain likely around 3 PM." */
export function hoursHeadline(
  hours: { t: number; code: unknown; rain: number }[],
  timeZone?: string
): string {
  const wet = hours.find(h => Number.isFinite(h.rain) && h.rain >= 50);
  if (!hours.length) return 'Hourly forecast unavailable.';
  if (!wet) return 'A dry few hours ahead.';
  const at = new Date(wet.t * 1000).toLocaleTimeString([], {
    hour: 'numeric',
    ...(timeZone ? { timeZone } : {})
  });
  const kind = weatherInfo(wet.code).kind;
  return `${kind === 'snow' ? 'Snow' : 'Rain'} likely around ${at}.`;
}

/** "AI models agree: a high of 70° Tuesday." / "AI models disagree about Thursday." */
export function modelsHeadline(
  rows: { weekday: string; highs: (number | null)[]; gap: number | null }[]
): string {
  if (!rows.length) return 'AI forecasts are unavailable.';
  const split = rows.find(r => r.gap !== null && r.gap > 5);
  if (split) return `AI models disagree about ${dayName(split.weekday)}.`;
  const next = rows[0];
  const known = next.highs.filter((v): v is number => v !== null);
  const mean = known.reduce((a, b) => a + b, 0) / Math.max(1, known.length);
  return `AI models agree: a high of ${Math.round(mean)}° ${dayName(next.weekday)}.`;
}

const DAYS: Record<string, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday'
};
export const dayName = (short: string): string => DAYS[short] || short;

export function weekHeadline(notes: { title: string; detail: string }[]): Sentence['headline'] {
  return notes.length ? `${notes[0].title}.` : 'A quiet week ahead.';
}

/** The outlook's first plain-language line as a headline ("AI models agree: 1–3 in. of snow Thursday."). */
export function outlookHeadline(lines: { text: string }[]): string {
  return lines.length ? `${lines[0].text}.` : 'AI forecasts are unavailable.';
}
