import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateCheck } from '../public/update-check.js';
import { appVersion } from '../scripts/version.mjs';

const reply = version => async () => new Response(JSON.stringify({ version }), { status: 200 });

test('an unchanged version does nothing; a new one triggers one update', async () => {
  let served = 'a',
    updates = [];
  const check = createUpdateCheck({
    onUpdate: v => updates.push(v),
    fetcher: async (...args) => reply(served)(...args),
    doc: null
  });
  await check.check();
  await check.check();
  assert.deepEqual(updates, []);
  served = 'b';
  await check.check();
  await check.check();
  assert.deepEqual(updates, ['b'], 'reported once, then checks stop');
});

test('a missing version file (local development) stops checks quietly', async () => {
  let calls = 0;
  const check = createUpdateCheck({
    onUpdate: () => assert.fail('no update'),
    fetcher: async () => (calls++, new Response('', { status: 404 })),
    doc: null
  });
  await check.check();
  await check.check();
  assert.equal(calls, 1);
});

test('network errors and bad files are ignored until a real answer arrives', async () => {
  let mode = 'error',
    updates = 0;
  const check = createUpdateCheck({
    onUpdate: () => updates++,
    fetcher: async () => {
      if (mode === 'error') throw new TypeError('offline');
      return mode === 'junk' ? new Response('{}') : new Response(JSON.stringify({ version: mode }));
    },
    doc: null
  });
  await check.check();
  mode = 'junk';
  await check.check();
  mode = 'v1';
  await check.check();
  mode = 'v2';
  await check.check();
  assert.equal(updates, 1);
});

test('the build version is a stable hash of the app and Worker files', () => {
  const a = appVersion(),
    b = appVersion();
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, b);
});
