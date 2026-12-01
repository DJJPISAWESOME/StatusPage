// The AI model outlook: each model's day (high, low, rain, snow, wind, cloud), how far the
// models are apart, and a few plain-language lines ("AI models agree: 1–3 in. of snow
// Thursday", "AI models split on Saturday rain"). Shared by the Board and the dashboard.
import { localParts, WARREN } from './board-weather.js';

const WET = 0.05; // inches of liquid that make a day wet
const SNOWY = 0.1; // inches of snow that make a day snowy
const sum = values => values.reduce((a, b) => a + b, 0);

/** Each available model's day, from tomorrow on, for up to `days` days. */
export function modelDays(models = [], timezone = WARREN.timezone, now = Date.now(), days = 15) {
  const today = localParts(now / 1000, timezone).date,
    byDay = new Map();
  models.forEach((model, m) => {
    if (!model.available) return;
    const h = model.hourly || {};
    (h.time || []).forEach((stamp, i) => {
      const local = localParts(stamp, timezone);
      if (local.date <= today) return;
      let row = byDay.get(local.date);
      if (!row) {
        row = { date: local.date, weekday: local.weekday, stamp, models: models.map(() => null) };
        byDay.set(local.date, row);
      }
      const day = (row.models[m] ||= { temps: [], rain: [], snow: [], wind: [], gust: [], cloud: [] });
      const push = (list, value) => Number.isFinite(value) && list.push(value);
      push(day.temps, h.temperature_2m?.[i]);
      push(day.rain, h.precipitation?.[i]);
      push(day.snow, h.snowfall?.[i]);
      push(day.wind, h.wind_speed_10m?.[i]);
      push(day.gust, h.wind_gusts_10m?.[i]);
      push(day.cloud, h.cloud_cover?.[i]);
    });
  });
  return [...byDay.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(row => ({
      ...row,
      models: row.models.map(d =>
        d?.temps.length
          ? {
              high: Math.max(...d.temps),
              low: Math.min(...d.temps),
              precipitation: d.rain.length ? sum(d.rain) : null,
              snowfall: d.snow.length ? sum(d.snow) : null,
              wind: d.wind.length ? Math.max(...d.wind) : null,
              gust: d.gust.length ? Math.max(...d.gust) : null,
              cloud: d.cloud.length ? sum(d.cloud) / d.cloud.length : null
            }
          : null
      )
    }))
    .filter(row => row.models.some(Boolean))
    .slice(0, days)
    .map(row => ({ ...row, ...agreement(row.models.filter(Boolean)) }));
}

/** How far apart the models are on one day. */
export function agreement(days) {
  const highs = days.map(d => d.high),
    wet = days.map(d => (d.precipitation ?? 0) >= WET),
    snowy = days.map(d => (d.snowfall ?? 0) >= SNOWY);
  const gap = days.length > 1 ? Math.max(...highs) - Math.min(...highs) : null;
  const split = flags => (flags.every(Boolean) ? 'yes' : flags.some(Boolean) ? 'split' : 'no');
  const rain = split(wet),
    snow = split(snowy);
  const label =
    days.length < 2
      ? 'One model'
      : gap > 5 || rain === 'split' || snow === 'split'
        ? 'Models split'
        : gap > 2
          ? 'Some spread'
          : 'Models agree';
  return { gap, rain, snow, agreement: label };
}

const range = (values, digits = 1) => {
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const f = v => (v < 1 && digits ? v.toFixed(digits) : String(Math.round(v)));
  return f(lo) === f(hi) ? `${f(lo)}` : `${f(lo)}–${f(hi)}`;
};
/** "Thursday" this week, "Thu Dec 10" further out. */
export function dayName(row, now = Date.now()) {
  const days = (Date.parse(`${row.date}T12:00:00Z`) - now) / 86400000;
  const date = new Date(`${row.date}T12:00:00Z`);
  return days < 6
    ? date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
    : date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Up to `count` plain-language lines about the days ahead, earliest first. */
export function outlookSummary(rows, now = Date.now(), count = 4) {
  const lines = [];
  for (const row of rows) {
    const days = row.models.filter(Boolean),
      name = dayName(row, now);
    if (days.length < 2) continue;
    const snow = days.map(d => d.snowfall ?? 0),
      rain = days.map(d => d.precipitation ?? 0);
    if (row.snow === 'yes')
      lines.push({
        tone: 'agree',
        kind: 'snow',
        text: `AI models agree: ${range(snow)} in. of snow ${name}`
      });
    else if (row.snow === 'split')
      lines.push({ tone: 'split', kind: 'snow', text: `AI models split on ${name} snow` });
    else if (row.rain === 'yes' && Math.max(...rain) >= 0.25)
      lines.push({
        tone: 'agree',
        kind: 'rain',
        text: `AI models agree: rain ${name} (${range(rain, 2)} in.)`
      });
    else if (row.rain === 'split' && Math.max(...rain) >= 0.1)
      lines.push({ tone: 'split', kind: 'rain', text: `AI models split on ${name} rain` });
    if (row.gap !== null && row.gap > 8)
      lines.push({
        tone: 'split',
        kind: 'temperature',
        text: `AI models differ by ${Math.round(row.gap)}° on ${name}’s high`
      });
    const winds = days.map(d => d.wind).filter(Number.isFinite);
    if (winds.length === days.length && Math.min(...winds) >= 25)
      lines.push({
        tone: 'agree',
        kind: 'wind',
        text: `Windy ${name}: AI models show ${range(winds, 0)} mph winds`
      });
  }
  if (!lines.length && rows.length)
    lines.push({
      tone: 'agree',
      kind: 'calm',
      text: `AI models see no notable rain, snow or wind through ${dayName(rows.at(-1), now)}`
    });
  return lines.slice(0, count);
}
