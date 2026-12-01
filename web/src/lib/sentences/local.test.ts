import { describe, expect, it } from 'vitest';
import { localSentence, withLocal, shortValue, ordered } from './local';
import { BoardEngine } from '../board/engine.svelte';
// The preview fixtures double as realistic answers from the Rust server's /api/local.
// @ts-expect-error -- plain JS fixtures shared with the preview server, without types
import { fixtureLocal } from '../../../../test/fixtures.mjs';
import type { Sentence } from './types';

const cloudDown: Sentence = {
  field: 'attention',
  kicker: '4 things need attention',
  headline: 'Cloudflare is down.',
  detail: 'Akamai and OpenAI are slow.'
};
const cloudCalm: Sentence = {
  field: 'calm',
  kicker: 'All clear',
  headline: 'Everything is working.',
  detail: 'All 34 confirmed services are normal for US users.'
};
const outage = { issues: [{}, {}, {}, {}], counts: { outage: 1, degraded: 2 } };
const slow = { issues: [{}], counts: { outage: 0, degraded: 1 } };
const none = { issues: [], counts: { outage: 0, degraded: 0 } };

describe('On our network', () => {
  it('leads with the root cause and names what it takes down', () => {
    const report = fixtureLocal('battery');
    report.rootCauses[0].affects = ['Bristol printers'];
    const said = localSentence(report);
    expect(said.field).toBe('problem');
    expect(said.headline).toBe('The Bristol building is on battery power.');
    expect(said.kicker).toBe('On our network · 4 things need attention');
    expect(said.detail).toContain('38 min of battery left');
    expect(said.detail).toContain('Bristol printers is unreachable because of it.');
    expect(said.detail).toContain('Also: Aspen is down from inside the district.');
  });

  it('is calm when everything is fine, and honest before the first checks', () => {
    const said = localSentence(fixtureLocal('calm'));
    expect(said).toMatchObject({ field: 'calm', headline: 'Everything on our network is working.' });
    expect(said.detail).toBe('15 checks across Core, Building, Apps and From here are normal.');
    const starting = fixtureLocal('calm');
    for (const g of starting.groups) for (const c of g.checks) c.state = 'unknown';
    expect(localSentence(starting).headline).toBe('Our network checks are starting.');
    expect(localSentence(null).field).toBe('neutral');
  });

  it('a local problem outranks a cloud outage at the top of the screen', () => {
    const said = withLocal(cloudDown, outage, fixtureLocal('battery'));
    expect(said.field).toBe('problem');
    expect(said.headline).toBe('The Bristol building is on battery power.');
    expect(said.kicker).toBe('8 things need attention');
    expect(said.detail).toContain('Also: Cloudflare is down.');
  });

  it('a local matter needing a look beats slow services but not an outage', () => {
    const local = fixtureLocal('default');
    const kept = withLocal(cloudDown, outage, local);
    expect(kept.headline).toBe('Cloudflare is down.');
    expect(kept.detail).toBe('Akamai and OpenAI are slow. On our network, 2 things need a look.');
    const led = withLocal({ ...cloudDown, headline: 'Akamai is slow.' }, slow, local);
    expect(led.headline).toBe('Quad9 is down; Cloudflare is answering for us.');
    expect(led.field).toBe('attention');
    const calm = withLocal(cloudCalm, none, local);
    expect(calm.headline).toBe('Quad9 is down; Cloudflare is answering for us.');
    expect(calm.detail).not.toContain('Also');
    expect(withLocal(cloudCalm, none, fixtureLocal('calm'))).toBe(cloudCalm);
    expect(withLocal(cloudCalm, none, null)).toBe(cloudCalm);
  });

  it('short values say the one thing to read from across the room', () => {
    const checks = fixtureLocal('battery').groups.flatMap((g: { checks: object[] }) => g.checks);
    const value = (name: string) => shortValue(checks.find((c: { name: string }) => c.name === name));
    expect(value('Bristol UPS')).toBe('On battery');
    expect(value('Warren UPS')).toBe('Utility power');
    expect(value('Aspen')).toBe('Down');
    expect(value('Staff portal')).toBe('Cert 9 days');
    expect(value('Core switch')).toBe('1.8 ms');
    expect(value('Resolvers')).toBe('182/s');
    expect(shortValue({ name: 'x', state: 'unknown', cause: 'Core switch' })).toBe('Unreachable');
    const order = ordered(fixtureLocal('battery').groups[1].checks).map((c: { name: string }) => c.name);
    expect(order[0]).toBe('Bristol UPS');
  });

  it('the Services channel gets its page after the overview only when configured', () => {
    let local = false;
    const e = new BoardEngine({
      issueCount: () => 2,
      networkPages: () => ['At a glance'],
      powerActive: () => false,
      reportPages: () => 1,
      localPage: () => local
    });
    expect(e.servicePages()).toEqual(['Overview', 'Issue 1 of 2', 'Issue 2 of 2', 'Uptime · 7 days']);
    local = true;
    expect(e.servicePages()).toEqual([
      'Overview',
      'On our network',
      'Issue 1 of 2',
      'Issue 2 of 2',
      'Uptime · 7 days'
    ]);
    e.start();
    e.seek('services', 1);
    expect(e.onLocal).toBe(true);
    e.showIssue(0);
    expect(e.servicePage).toBe(2);
    expect(e.onLocal).toBe(false);
    e.stop();
  });
});
