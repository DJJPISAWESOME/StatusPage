import test from 'node:test';
import assert from 'node:assert/strict';
import { createRadioControl } from '../public/radio-control.js';

test('radio output combines saved volume with alert ducking without changing the saved volume', () => {
  const audio = { volume: 0.5 }, control = createRadioControl(audio);
  control.setVolume(0.8); assert.equal(audio.volume, 0.8);
  control.setDuckGain(0.25); assert.equal(audio.volume, 0.2); assert.equal(control.volume, 0.8);
  control.setDuckGain(1); assert.equal(audio.volume, 0.8);
  control.setVolume(7); assert.equal(control.volume, 1);
  control.setVolume(Number.NaN); assert.equal(control.volume, 0);
});

test('a connecting stream starts silent and fades in once playing', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const audio = { volume: 0.6 }, control = createRadioControl(audio, { fadeMs: 1000 });
  control.connecting(); assert.equal(audio.volume, 0);
  control.playing(); assert.equal(audio.volume, 0);
  t.mock.timers.tick(500); assert.ok(audio.volume > 0.2 && audio.volume < 0.4);
  t.mock.timers.tick(600); assert.equal(audio.volume, 0.6);
  control.connecting(); control.reset(); assert.equal(audio.volume, 0.6);
});
