import test from 'node:test';
import assert from 'node:assert/strict';
import { levelGain } from '../public/audio-leveler.js';
test('leveler attenuates loud audio, recovers slowly, and respects the selected maximum', () => {
  assert.ok(levelGain(1, 0.2, 0.4) < 1);
  assert.ok(levelGain(0.5, 0.005, 0.4) > 0.5);
  let gain = 1;
  for (let i = 0; i < 1000; i++) gain = levelGain(gain, 0.4, 0.4);
  assert.equal(gain, 0.2);
  for (let i = 0; i < 1000; i++) gain = levelGain(gain, 0.002, 0.4);
  assert.equal(gain, 1);
  assert.equal(levelGain(0.7, 0, 0.4), 0.7);
  assert.equal(levelGain(0.7, 0.2, 0), 0.7);
  assert.equal(levelGain(0.7, NaN, 0.4), 0.7);
});
test('leveler settles toward target on simulated tracks without exceeding volume ceiling', () => {
  let gain = 0.75;
  for (let i = 0; i < 100; i++) gain = levelGain(gain, 0.3 * 0.4 * gain, 0.4);
  assert.ok(gain < 0.45 && gain > 0.2);
  for (let i = 0; i < 400; i++) gain = levelGain(gain, 0.08 * 0.4 * gain, 0.4);
  assert.ok(gain > 0.9 && gain <= 1);
});
