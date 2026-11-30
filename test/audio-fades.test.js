import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudioFades } from '../public/audio-fades.js';
function setup() {
  const audio = new EventTarget();
  audio.volume = 0.4;
  const player = {
    setVolume(value) {
      this.volume = value;
    }
  };
  return { audio, player, fades: createAudioFades(audio, () => player) };
}
test('transition gains preserve user volume and cancellation prevents stale handoffs', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { audio, player, fades } = setup();
  let switched = false;
  fades.fade('radio', 0, 600, () => {
    switched = true;
  });
  t.mock.timers.tick(300);
  assert.ok(audio.volume > 0 && audio.volume < 0.4);
  assert.equal(fades.volume, 0.4);
  fades.volumeTo(0.2);
  assert.equal(fades.volume, 0.2);
  assert.ok(audio.volume < 0.2);
  fades.reset();
  assert.equal(audio.volume, 0.2);
  t.mock.timers.tick(1000);
  assert.equal(switched, false);
  assert.equal(audio.volume, 0.2);
  fades.set('youtube', 0);
  assert.equal(player.volume, 0);
  fades.fade('youtube', 1, 1100);
  t.mock.timers.tick(1200);
  assert.equal(player.volume, 20);
  assert.equal(fades.volume, 0.2);
});
test('media output events cannot rewrite the master volume', () => {
  const { audio, player, fades } = setup();
  fades.set('youtube', 0.5);
  audio.volume = 0.6;
  audio.dispatchEvent(new Event('volumechange'));
  assert.equal(fades.volume, 0.4);
  fades.set('radio', 1);
  assert.equal(audio.volume, 0.4);
  assert.equal(player.volume, 20);
});
test('mute and volume edits stay authoritative during a fade', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { audio, player, fades } = setup();
  fades.set('youtube', 0);
  fades.fade('youtube', 1, 1200);
  t.mock.timers.tick(300);
  assert.ok(player.volume > 0 && player.volume < 20);
  fades.volumeTo(0);
  t.mock.timers.tick(300);
  assert.equal(player.volume, 0);
  fades.volumeTo(0.8);
  t.mock.timers.tick(700);
  assert.equal(player.volume, 80);
  assert.equal(audio.volume, 0.8);
  fades.set('youtube', 0);
  fades.fade('youtube', 1, 1200);
  t.mock.timers.tick(300);
  fades.holdYoutube();
  const held = player.volume;
  t.mock.timers.tick(2000);
  assert.equal(player.volume, held);
  fades.fade('youtube', 1, 1200);
  t.mock.timers.tick(1300);
  assert.equal(player.volume, 80);
  fades.volumeTo(NaN);
  assert.equal(audio.volume, 0);
  assert.equal(player.volume, 0);
});
test('radio connection stays silent until playing and reconnect cancels an old ramp', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { audio, fades } = setup();
  fades.set('radio', 0);
  t.mock.timers.tick(15000);
  assert.equal(audio.volume, 0);
  fades.fade('radio', 1, 1100);
  t.mock.timers.tick(300);
  assert.ok(audio.volume > 0 && audio.volume < 0.4);
  fades.set('radio', 0);
  t.mock.timers.tick(1500);
  assert.equal(audio.volume, 0);
  fades.volumeTo(0.6);
  fades.fade('radio', 1, 1100);
  t.mock.timers.tick(1200);
  assert.equal(audio.volume, 0.6);
});

test('alert ducking and restore compose with transitions, capture attenuation and remote mute', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { audio, player, fades } = setup();
  fades.levelTo(0.6);
  fades.duckTo(0.25);
  assert.equal(audio.volume, 0.1);
  assert.equal(fades.volume, 0.4);
  fades.fade('radio', 0, 650);
  t.mock.timers.tick(700);
  fades.set('youtube', 0);
  fades.fade('youtube', 1, 1100);
  t.mock.timers.tick(1200);
  assert.equal(player.volume, 6);
  fades.volumeTo(0);
  fades.duckTo(1);
  fades.set('radio', 0);
  fades.fade('radio', 1, 1100);
  t.mock.timers.tick(1200);
  assert.equal(audio.volume, 0);
  assert.equal(player.volume, 0);
  fades.volumeTo(0.2);
  fades.set('youtube', 0);
  assert.equal(audio.volume, 0.2);
  fades.reset();
  assert.equal(audio.volume, 0.2);
  assert.equal(player.volume, 12);
  fades.duckTo(0.25);
  fades.volumeTo(0.6);
  fades.duckTo(1);
  assert.equal(audio.volume, 0.6);
  assert.equal(player.volume, 36);
  assert.equal(fades.volume, 0.6);
});

test('both sources use the same master; obsolete trim options cannot attenuate requests', () => {
  const audio = { volume: 0.4 },
    player = {
      setVolume(value) {
        this.volume = value;
      }
    };
  const fades = createAudioFades(audio, () => player, { youtubeTrim: 0.1 });
  for (const master of [0, 0.1, 0.4, 1]) {
    fades.volumeTo(master);
    assert.equal(audio.volume, master);
    assert.equal(player.volume, Math.round(master * 100));
  }
});

test('radio balance attenuates only radio, ramps independently and preserves mute and handoffs', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { audio, player, fades } = setup();
  fades.volumeTo(0.4);
  fades.radioLevelTo(0.5);
  assert.equal(audio.volume, 0.4);
  t.mock.timers.tick(1200);
  assert.equal(audio.volume, 0.2);
  assert.equal(player.volume, 40);
  assert.equal(fades.volume, 0.4);
  fades.duckTo(0.25);
  assert.equal(audio.volume, 0.05);
  assert.equal(player.volume, 10);
  fades.volumeTo(0);
  fades.radioLevelTo(1);
  t.mock.timers.tick(1200);
  assert.equal(audio.volume, 0);
  assert.equal(player.volume, 0);
  fades.volumeTo(0.6);
  fades.duckTo(1);
  let handedOff = false;
  fades.fade('radio', 0, 650, () => (handedOff = true));
  fades.radioLevelTo(0.2);
  t.mock.timers.tick(1200);
  assert.equal(handedOff, true);
  assert.equal(audio.volume, 0);
  assert.equal(player.volume, 60);
  fades.reset();
  assert.equal(audio.volume, 0.12);
  fades.radioLevelTo(100);
  t.mock.timers.tick(1200);
  assert.equal(audio.volume, 0.6, 'Balance cannot amplify');
});
