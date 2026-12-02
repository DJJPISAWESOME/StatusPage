import { describe, expect, it } from 'vitest';
import { withMonitor, monitorSilent } from './monitor';
import type { Sentence } from './types';

const calm: Sentence = {
  field: 'calm',
  kicker: 'All clear',
  headline: 'Everything is working.',
  detail: 'All 34.'
};
const down: Sentence = {
  field: 'problem',
  kicker: '1 thing',
  headline: 'Google Workspace is down.',
  detail: 'Since 9 AM.'
};
const slow: Sentence = { field: 'attention', kicker: '1 thing', headline: 'Zoom is slow.', detail: '' };
const silent = {
  state: 'silent',
  since: '2026-12-02T14:42:00Z',
  email: { configured: true, alertSentAt: '2026-12-02T14:50:00Z' }
};

describe('the local monitor', () => {
  it('says when the district’s server has gone quiet, as attention', () => {
    const said = withMonitor(calm, silent);
    expect(said.field).toBe('attention');
    expect(said.headline).toMatch(
      /^The district’s local monitor hasn’t reported since \d{1,2}:\d{2}\s?[AP]M\.$/
    );
    expect(said.detail).toMatch(/IT was emailed at/);
    expect(withMonitor(slow, silent).detail).toMatch(/Also: Zoom is slow\./);
  });
  it('never hides an outage, and stays out of the way when all is well', () => {
    const said = withMonitor(down, silent);
    expect(said.headline).toBe('Google Workspace is down.');
    expect(said.detail).toMatch(/Also: The district’s local monitor hasn’t reported since/);
    expect(withMonitor(calm, { state: 'ok' })).toBe(calm);
    expect(withMonitor(calm, undefined)).toBe(calm);
    expect(monitorSilent({ state: 'waiting' })).toBe(false);
    expect(withMonitor(calm, { ...silent, email: { configured: false } }).detail).toMatch(/isn’t set up/);
  });
});
