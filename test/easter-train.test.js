import test from 'node:test';
import assert from 'node:assert/strict';
import { trainCode, trainCars } from '../public/easter-train.js';

test('typing train or choo calls the train', () => {
  assert.equal(trainCode('xxtrain'), true);
  assert.equal(trainCode('CHOO'), true);
  assert.equal(trainCode('trai'), false);
});

test('freight cars carry services needing attention, or an all-clear', () => {
  assert.deepEqual(trainCars(['Cloudflare', 'Akamai']), ['Cloudflare', 'Akamai']);
  assert.deepEqual(trainCars(['a', 'b', 'c', 'd', 'e']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(trainCars([]), ['All', 'systems', 'on', 'time']);
});
