import test from 'node:test';
import assert from 'node:assert/strict';
import { closingsSummary, newHomeClosings, spokenClosing, updatedLabel } from '../public/closings.js';

const data = {
  available: true,
  count: 2,
  schoolCount: 2,
  updated: 'MONDAY, NOV 30 AT 6:09 PM',
  home: [{ name: 'Bristol Warren Regional Schools', status: '2 Hour Delay', kind: 'delayed', home: true }],
  entries: [
    { name: 'Bristol Warren Regional Schools', status: '2 Hour Delay', kind: 'delayed', home: true },
    { name: 'Cranston Public Schools', status: 'Closed', kind: 'closed', home: false }
  ]
};
const memory = () => {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
};

test('the summary puts home closings first and counts the rest', () => {
  const summary = closingsSummary(data);
  assert.equal(summary.home.length, 1);
  assert.deepEqual(
    summary.others.map(e => e.name),
    ['Cranston Public Schools']
  );
  assert.equal(closingsSummary({ available: false }), null);
});

test('a home closing is announced once a day, and again if its status changes', () => {
  const storage = memory(),
    now = new Date('2026-12-07T11:00:00Z');
  assert.equal(newHomeClosings(data, storage, 'k', now).length, 1);
  assert.equal(newHomeClosings(data, storage, 'k', now).length, 0);
  const closed = { ...data, home: [{ ...data.home[0], status: 'Closed', kind: 'closed' }] };
  assert.equal(newHomeClosings(closed, storage, 'k', now).length, 1);
  assert.equal(newHomeClosings(data, storage, 'k', new Date('2026-12-08T11:00:00Z')).length, 1);
});

test('closings are spoken plainly', () => {
  assert.equal(spokenClosing(data.home[0]), 'School delay. Bristol Warren Regional Schools: 2 Hour Delay.');
});

test('the update time reads naturally', () => {
  assert.equal(updatedLabel('MONDAY, NOV 30 AT  6:09 PM'), 'Monday, Nov 30 at  6:09 PM');
});
