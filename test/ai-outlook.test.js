import test from 'node:test';
import assert from 'node:assert/strict';
import { modelDays, outlookSummary, agreement } from '../shared/ai-outlook.js';
import { splitModels } from '../src/weather.js';

const now = Date.parse('2026-12-01T15:00:00Z');
// Hourly stamps for Dec 2 to Dec 6 (local, America/New_York starts at 05:00 UTC).
const start = Date.parse('2026-12-02T05:00:00Z') / 1000;
const hours = Array.from({ length: 5 * 24 }, (_, i) => start + i * 3600);
const day = i => Math.floor(i / 24);
const model = (m, values) => ({
  name: `Model ${m}`,
  available: true,
  hourly: {
    time: hours,
    temperature_2m: hours.map((_, i) => 40 + (values.temp?.(day(i), m) ?? 0) + (i % 24) / 4),
    precipitation: hours.map((_, i) => values.rain?.(day(i), m) ?? 0),
    snowfall: hours.map((_, i) => values.snow?.(day(i), m) ?? 0),
    wind_speed_10m: hours.map((_, i) => values.wind?.(day(i), m) ?? 5),
    cloud_cover: hours.map(() => 50)
  }
});

test('each model day has a high, low, rain, snow, wind and cloud, and an agreement', () => {
  const models = [
    model(0, { snow: d => (d === 1 ? 0.1 : 0), rain: d => (d === 3 ? 0.02 : 0) }),
    model(1, { snow: d => (d === 1 ? 0.06 : 0), temp: d => (d === 2 ? 10 : 0) }),
    { name: 'Down', available: false }
  ];
  const rows = modelDays(models, 'America/New_York', now);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].date, '2026-12-02');
  assert.equal(rows[0].models[2], null);
  assert.equal(rows[0].models[0].high, 45.75);
  assert.equal(rows[0].models[0].low, 40);
  assert.ok(Math.abs(rows[1].models[0].snowfall - 2.4) < 1e-9);
  assert.equal(rows[1].snow, 'yes');
  assert.equal(rows[2].agreement, 'Models split', 'a 10° gap is a split');
  assert.equal(rows[3].rain, 'split');
  assert.equal(rows[4].agreement, 'Models agree');
  assert.equal(agreement([rows[0].models[0]]).agreement, 'One model');
});

test('the summary says when the models agree on snow or split on rain', () => {
  const rows = modelDays(
    [
      model(0, {
        snow: d => (d === 1 ? 0.1 : 0),
        rain: d => (d === 3 ? 0.02 : 0),
        wind: d => (d === 4 ? 30 : 5)
      }),
      model(1, {
        snow: d => (d === 1 ? 0.06 : 0),
        temp: d => (d === 2 ? 10 : 0),
        wind: d => (d === 4 ? 28 : 5)
      })
    ],
    'America/New_York',
    now
  );
  assert.deepEqual(
    outlookSummary(rows, now).map(l => l.text),
    [
      'AI models agree: 1–2 in. of snow Thursday',
      'AI models differ by 10° on Friday’s high',
      'AI models split on Saturday rain',
      'Windy Sunday: AI models show 28–30 mph winds'
    ]
  );
  const calm = modelDays([model(0, {}), model(1, {})], 'America/New_York', now);
  assert.match(outlookSummary(calm, now)[0].text, /no notable rain, snow or wind/);
});

test('one multi-model answer splits into one block per model', () => {
  const [a, b] = splitModels({
    timezone: 'America/New_York',
    hourly: {
      time: [1, 2],
      temperature_2m_ecmwf_aifs025_single: [40, 41],
      snowfall_ecmwf_aifs025_single: [0.1, 0],
      temperature_2m_ncep_aigfs025: [null, null]
    }
  });
  assert.equal(a.available, true);
  assert.deepEqual(a.hourly, { time: [1, 2], temperature_2m: [40, 41], snowfall: [0.1, 0] });
  assert.equal(b.available, false);
  assert.throws(() => splitModels({}));
});
