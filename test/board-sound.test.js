import test from 'node:test';
import assert from 'node:assert/strict';
import { breakingMode, createBreakingGate } from '../shared/board-sound.js';
import { createBoardAlerts, spokenBreaking, stingLength } from '../shared/board-alerts.js';

const et = iso => Date.parse(iso); // times below are UTC; Eastern is UTC-5 in December
test('breaking sound plays on weekday daytimes and is silent at night and on weekends', () => {
  assert.equal(breakingMode(et('2026-11-30T11:59:00Z')), 'silent'); // Mon 6:59 AM
  assert.equal(breakingMode(et('2026-11-30T12:00:00Z')), 'full'); // Mon 7:00 AM
  assert.equal(breakingMode(et('2026-11-30T15:00:00Z')), 'full'); // Mon 10:00 AM
  assert.equal(breakingMode(et('2026-11-30T22:59:00Z')), 'full'); // Mon 5:59 PM
  assert.equal(breakingMode(et('2026-11-30T23:00:00Z')), 'silent'); // Mon 6:00 PM
  assert.equal(breakingMode(et('2026-11-29T16:00:00Z')), 'silent'); // Sunday
});

test('each breaking story is announced once, with a cooldown and an hourly cap', () => {
  const store = new Map(),
    storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const now = et('2026-11-30T13:00:00Z');
  const story = (n, minutesAgo = 5) => ({
    url: `https://example.test/${n}`,
    title: `Story ${n}`,
    source: 'Wire',
    publishedAt: new Date(now - minutesAgo * 60000).toISOString()
  });
  const gate = createBreakingGate({ storage });
  assert.equal(gate.pick([story(1)], now).title, 'Story 1');
  assert.equal(gate.pick([story(1)], now + 20 * 60000), null, 'never twice');
  assert.equal(gate.pick([story(2)], now + 5 * 60000), null, 'cooldown');
  assert.equal(gate.pick([story(2)], now + 16 * 60000).title, 'Story 2');
  assert.equal(gate.pick([story(3)], now + 32 * 60000).title, 'Story 3');
  assert.equal(gate.pick([story(4)], now + 48 * 60000), null, 'three an hour');
  assert.equal(gate.pick([story(5, 180)], now + 70 * 60000), null, 'stale stories are skipped');
  assert.equal(
    createBreakingGate({ storage }).pick([story(1)], now + 120 * 60000),
    null,
    'remembered across reloads'
  );
});

test('a breaking announcement mutes the radio for the sting and while speaking', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gains = [];
  let utterance;
  const host = {
    localStorage: { getItem: () => null },
    speechSynthesis: {
      speak: u => {
        utterance = u;
      },
      cancel() {},
      getVoices: () => []
    },
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    }
  };
  const alerts = createBoardAlerts({ setDuckGain: v => gains.push(v), button: { setAttribute() {} }, host });
  alerts.start();
  const story = { title: 'Chrome zero-day patched', source: 'Wire' };
  alerts.breaking(story, 'full');
  assert.deepEqual(gains, [0], 'radio muted for the sting');
  t.mock.timers.tick(stingLength('full') * 1000 + 200);
  assert.equal(utterance.text, spokenBreaking(story));
  assert.deepEqual(gains, [0], 'still muted while the headline is spoken');
  utterance.onstart();
  t.mock.timers.tick(5000);
  assert.deepEqual(gains, [0]);
  utterance.onend();
  assert.equal(gains.at(-1), 1, 'radio back afterwards');
  alerts.breaking(story, 'chime');
  assert.equal(gains.at(-1), 1, 'unknown styles are ignored');
  // Speech that never starts (blocked by the browser) unmutes after 3 seconds.
  alerts.breaking(story, 'full');
  t.mock.timers.tick(stingLength('full') * 1000 + 200);
  t.mock.timers.tick(3100);
  assert.equal(gains.at(-1), 1);
  alerts.stop();
});
