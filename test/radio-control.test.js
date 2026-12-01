import test from 'node:test';
import assert from 'node:assert/strict';
import { createRadioControl } from '../shared/radio-control.js';

test('radio output combines saved volume with alert ducking without changing the saved volume', () => {
  const audio = { volume: 0.5 },
    control = createRadioControl(audio);
  control.setVolume(0.8);
  assert.equal(audio.volume, 0.8);
  control.setDuckGain(0.25);
  assert.equal(audio.volume, 0.2);
  assert.equal(control.volume, 0.8);
  control.setDuckGain(1);
  assert.equal(audio.volume, 0.8);
  control.setVolume(7);
  assert.equal(control.volume, 1);
  control.setVolume(Number.NaN);
  assert.equal(control.volume, 0);
});

test('a connecting stream starts silent and fades in once playing', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const audio = { volume: 0.6 },
    control = createRadioControl(audio, { fadeMs: 1000 });
  control.connecting();
  assert.equal(audio.volume, 0);
  control.playing();
  assert.equal(audio.volume, 0);
  t.mock.timers.tick(500);
  assert.ok(audio.volume > 0.2 && audio.volume < 0.4);
  t.mock.timers.tick(600);
  assert.equal(audio.volume, 0.6);
  control.connecting();
  control.reset();
  assert.equal(audio.volume, 0.6);
});

import { RadioRecovery } from '../shared/radio-player.js';
import { readLimited } from '../src/security.js';
test('a stall during the reconnect backoff does not leave the radio stuck', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audio = new EventTarget();
  audio.paused = true;
  audio.pause = () => {
    audio.paused = true;
  };
  let plays = 0;
  audio.play = async () => {
    plays++;
  };
  const states = [],
    radio = new RadioRecovery(audio, state => states.push(state));
  radio.start({ stream: 'https://example.test/a' });
  await Promise.resolve();
  audio.dispatchEvent(new Event('error')); // backoff begins
  audio.dispatchEvent(new Event('stalled')); // must not cancel the backoff
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(plays, 2, 'the backoff timer still reconnects');
});
test('a stall while audio keeps playing from its buffer does not reconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audio = new EventTarget();
  audio.paused = true;
  audio.currentTime = 0;
  audio.pause = () => {
    audio.paused = true;
  };
  let plays = 0;
  audio.play = async () => {
    plays++;
    audio.paused = false;
  };
  const radio = new RadioRecovery(audio, () => {});
  radio.start({ stream: 'https://example.test/a' });
  await Promise.resolve();
  audio.dispatchEvent(new Event('playing'));
  audio.dispatchEvent(new Event('stalled'));
  audio.currentTime = 14;
  t.mock.timers.tick(15000);
  await Promise.resolve();
  assert.equal(plays, 1, 'still playing, so no reconnect');
  assert.equal(radio.attempt, 0);
  // A real stall, where playback stops moving, still reconnects.
  audio.dispatchEvent(new Event('waiting'));
  t.mock.timers.tick(15000);
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(plays, 2);
});
test('a byte-order mark decides UTF-16 even without a charset header', async () => {
  assert.equal(await readLimited(new Response(new Uint8Array([0xfe, 0xff, 0, 0x6f, 0, 0x6b])), 100), 'ok');
});
