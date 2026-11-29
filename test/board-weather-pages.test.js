import test from 'node:test';
import assert from 'node:assert/strict';
import { restOfDay, schoolDayOutlook, modelDailyHighs, weekWatch, localParts } from '../public/board-weather.js';

// Sunday 2026-11-29 12:00 ET = 17:00 UTC
const now = Date.parse('2026-11-29T17:00:00Z');
const start = Date.parse('2026-11-29T00:00:00Z') / 1000;
const hourly = { time: Array.from({ length: 72 }, (_, i) => start + i * 3600) };
hourly.temperature_2m = hourly.time.map((_, i) => 40 + (i % 24));
hourly.precipitation_probability = hourly.time.map((_, i) => i % 10);
hourly.weather_code = hourly.time.map(() => 3);
hourly.wind_speed_10m = hourly.time.map(() => 5);

test('local parts use the board time zone', () => {
  assert.deepEqual(localParts(now / 1000), { date: '2026-11-29', hour: 12, minute: 0, weekday: 'Sun' });
});

test('rest of today groups the next hours into day parts', () => {
  const parts = restOfDay(hourly, now);
  assert.deepEqual(parts.map(p => p.name), ['Afternoon', 'Evening', 'Overnight', 'Morning']);
  assert.ok(Number.isFinite(parts[0].temperature));
  assert.equal(parts[0].code, 3);
});

test('school-day outlook skips the weekend and finds Monday', () => {
  const outlook = schoolDayOutlook(hourly, now);
  assert.equal(outlook.label, 'Mon');
  assert.deepEqual(outlook.moments.map(m => m.label), ['Buses', 'Lunch & recess', 'Dismissal']);
  assert.equal(outlook.moments[0].temperature, 40 + 12); // Mon 07:00 ET = 12:00 UTC
});

test('AI model daily highs and agreement', () => {
  const models = [{ available: true, hourly: { time: hourly.time, temperature_2m: hourly.temperature_2m } }, { available: true, hourly: { time: hourly.time, temperature_2m: hourly.temperature_2m.map(v => v + 4) } }];
  const rows = modelDailyHighs(models, 'America/New_York', now);
  assert.equal(rows[0].date, '2026-11-30');
  assert.equal(rows[0].gap, 4);
  assert.equal(rows[0].agreement, 'Some spread');
  assert.equal(modelDailyHighs([models[0], { available: false }], 'America/New_York', now)[0].agreement, 'One model');
});

test('week watch notes wind, freezes and soaking rain', () => {
  const daily = { time: [start, start + 86400], wind_gusts_10m_max: [40, 10], temperature_2m_min: [40, 29], precipitation_probability_max: [80, 10], precipitation_sum: [0.8, 0], uv_index_max: [2, 2] };
  assert.deepEqual(weekWatch(daily).map(n => n.title), ['Windy Sun', 'Soaking rain Sun', 'Freezing Mon morning']);
});
