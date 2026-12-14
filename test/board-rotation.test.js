import test from 'node:test';
import assert from 'node:assert/strict';
import { createRotation, pageMsFor } from '../public/board-rotation.js';

const make = () => {
  const channels = {
    services: { id: 'services', pages: 2, pageMs: 10_000 },
    weather: { id: 'weather', pages: 3, pageMs: 5_000 },
    power: { id: 'power', pages: 1, pageMs: 8_000, visible: false },
    news: { id: 'news', pages: 1, pageMs: 6_000 }
  };
  return { rotation: createRotation({ channels: () => Object.values(channels) }), channels };
};

test('page time is bounded so a lone page is neither a flash nor forever', () => {
  assert.equal(pageMsFor(1), 90_000);
  assert.equal(pageMsFor(4), 45_000);
  assert.equal(pageMsFor(30), 15_000);
  assert.equal(pageMsFor(0), 90_000);
});

test('pages turn after pageMs, then the next shown channel follows', () => {
  const { rotation } = make();
  rotation.start('services', 0);
  assert.equal(rotation.tick(9_999), null);
  assert.equal(rotation.tick(10_000), 'page');
  assert.equal(rotation.view(10_000).page, 1);
  assert.equal(rotation.view(10_000).remainingMs, 10_000);
  assert.equal(rotation.tick(20_000), 'channel');
  assert.equal(rotation.id, 'weather', 'power is hidden, so it is skipped');
  assert.equal(rotation.tick(25_000), 'page');
  assert.equal(rotation.tick(30_000), 'page');
  assert.equal(rotation.tick(35_000), 'channel');
  assert.equal(rotation.id, 'news');
  assert.equal(rotation.tick(41_000), 'channel');
  assert.equal(rotation.id, 'services', 'wraps around');
});

test('a hidden channel appears and disappears without breaking the position', () => {
  const { rotation, channels } = make();
  channels.power.visible = true;
  rotation.start('weather', 0);
  for (const t of [5_000, 10_000, 15_000]) rotation.tick(t);
  assert.equal(rotation.view(15_000).id, 'power');
  channels.power.visible = false;
  assert.equal(rotation.view(16_000).id, 'services', 'falls back to the first shown channel');
  assert.equal(rotation.view(16_000).page, 0);
});

test('page counts can shrink while a page is showing', () => {
  const { rotation, channels } = make();
  rotation.start('services', 0);
  rotation.turn(1, {}, 1000);
  channels.services.pages = 1;
  assert.equal(rotation.view(2000).page, 0);
});

test('manual navigation restarts the page time and honors the ends', () => {
  const { rotation } = make();
  rotation.start('weather', 0);
  assert.equal(rotation.turn(-1, {}, 100), false, 'stops at the first page');
  assert.equal(rotation.turn(1, {}, 1000), true);
  assert.equal(rotation.tick(5_999), null, 'the page time restarted at 1000');
  assert.equal(rotation.tick(6_000), 'page');
  assert.equal(rotation.turn(1, {}, 6000), false, 'stops at the last page');
  assert.equal(rotation.turn(1, { wrap: true }, 6000), true);
  assert.equal(rotation.page, 0);
  assert.equal(rotation.go('news', 5, 7000), true);
  assert.equal(rotation.id, 'news');
  assert.equal(rotation.go('nope'), false);
});

test('a locked rotation wraps inside its channel (incident mode) until unlocked', () => {
  const { rotation } = make();
  rotation.start('services', 0);
  rotation.lock('services');
  assert.equal(rotation.tick(10_000), 'page');
  assert.equal(rotation.tick(20_000), 'page');
  assert.equal(rotation.id, 'services');
  assert.equal(rotation.page, 0);
  rotation.unlock();
  rotation.tick(30_000);
  assert.equal(rotation.tick(40_000), 'channel');
  assert.equal(rotation.id, 'weather');
});

test('progress and countdown follow the page position', () => {
  const { rotation } = make();
  rotation.start('weather', 0);
  assert.deepEqual(rotation.progress('weather', 2_500), [0.5, 0, 0]);
  rotation.tick(5_000);
  assert.deepEqual(rotation.progress('weather', 7_500), [1, 0.5, 0]);
  assert.deepEqual(rotation.progress('news', 7_500), [0]);
  assert.equal(rotation.view(7_500).remainingMs, 7_500);
});
