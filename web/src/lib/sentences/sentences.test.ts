import { describe, expect, it } from 'vitest';
import { servicesSentence, issueSentence, causeSentence } from './services';
import { nowHeadline, todayDetail, hoursHeadline, modelsHeadline, skyOf, SKY, weekHeadline } from './weather';
import { networkSentence } from './network';
import { newsSentence } from './news';
import { powerSentence } from './power';
import { list } from './types';

const svc = (name: string, extra = {}) => ({ id: name.toLowerCase(), name, ...extra });
const summary = (issues: { service: object; state: string }[], counts = {}, total = 32) => ({
  total,
  issues,
  counts: {
    operational: total - issues.length,
    degraded: 0,
    outage: 0,
    maintenance: 0,
    unknown: 0,
    ...counts
  }
});

describe('services', () => {
  it('lists names in plain English', () => {
    expect(list(['A'])).toBe('A');
    expect(list(['A', 'B'])).toBe('A and B');
    expect(list(['A', 'B', 'C'])).toBe('A, B and C');
  });
  it('is calm when everything works', () => {
    const s = servicesSentence(summary([]));
    expect(s).toMatchObject({ field: 'calm', kicker: 'All clear', headline: 'Everything is working.' });
  });
  it('leads with outages and follows with slow services', () => {
    const s = servicesSentence(
      summary([
        { service: svc('Google Workspace'), state: 'outage' },
        { service: svc('Clever'), state: 'degraded' },
        { service: svc('Zoom'), state: 'degraded' }
      ])
    );
    expect(s.field).toBe('attention');
    expect(s.kicker).toBe('3 things need attention');
    expect(s.headline).toBe('Google Workspace is down.');
    expect(s.detail).toBe('Clever and Zoom are slow.');
  });
  it('names a likely cause when the snapshot links one', () => {
    const clever = svc('Clever');
    const causeOf = (service: { id: string }) =>
      service.id === 'clever'
        ? { id: 'aws', name: 'AWS', title: 'Elevated errors in us-east-1.', source: 'status page' }
        : null;
    const s = servicesSentence(summary([{ service: clever, state: 'degraded' }]), causeOf);
    expect(s.headline).toBe('Clever is slow.');
    expect(s.detail).toBe('Likely cause: AWS is having trouble — Elevated errors in us-east-1.');
    expect(causeSentence([svc('Zoom')])).toBe('');
  });
  it('keeps the headline short with many outages', () => {
    const issues = ['A', 'B', 'C', 'D', 'E'].map(n => ({ service: svc(n), state: 'outage' }));
    expect(servicesSentence(summary(issues)).headline).toBe('A, B, C and 2 more are down.');
  });
  it('says when nothing can be confirmed', () => {
    expect(servicesSentence(summary([], { operational: 0, unknown: 32 })).headline).toBe(
      'Status can’t be confirmed.'
    );
  });
  it('describes one issue with its incident', () => {
    const s = issueSentence(
      {
        service: svc('Cloudflare', { incidents: [{ title: 'Workers errors', impact: 'outage' }] }),
        state: 'outage'
      },
      0,
      4,
      'Network & DNS'
    );
    expect(s).toMatchObject({
      kicker: '1 of 4 · Network & DNS layer',
      headline: 'Cloudflare is down.',
      detail: 'Workers errors.'
    });
  });
});

describe('weather', () => {
  it('says the temperature and the sky', () => {
    expect(nowHeadline({ temperature_2m: 40.6, weather_code: 73 })).toBe('41° and snowing.');
    expect(nowHeadline({ temperature_2m: 68, weather_code: 2 })).toBe('68° and partly cloudy.');
    expect(nowHeadline({})).toBe('Weather is unavailable.');
  });
  it('paints the sky', () => {
    expect(skyOf(73)).toBe(SKY.snow);
    expect(skyOf(0, 0)).toBe(SKY.night);
  });
  it('gives the day in one line', () => {
    expect(
      todayDetail(
        { temperature_2m_max: [45], temperature_2m_min: [32], precipitation_probability_max: [70] },
        0
      )
    ).toBe('High 45°, low 32°. 70% chance of rain or snow today.');
  });
  it('flags the first wet hour', () => {
    const t = Date.UTC(2026, 11, 1, 20) / 1000;
    expect(hoursHeadline([{ t, code: 61, rain: 80 }], 'UTC')).toBe('Rain likely around 8 PM.');
    expect(hoursHeadline([{ t, code: 1, rain: 10 }])).toBe('A dry few hours ahead.');
  });
  it('says whether the AI models agree', () => {
    expect(modelsHeadline([{ weekday: 'Tue', highs: [70, 71], gap: 1 }])).toBe(
      'AI models agree: a high of 71° Tuesday.'
    );
    expect(
      modelsHeadline([
        { weekday: 'Tue', highs: [70, 71], gap: 1 },
        { weekday: 'Thu', highs: [40, 50], gap: 10 }
      ])
    ).toBe('AI models disagree about Thursday.');
    expect(weekHeadline([])).toBe('A quiet week ahead.');
  });
});

describe('network', () => {
  const rows = [
    { label: 'Latency to Signal', detail: '', value: '31 ms', tone: 'ok' },
    { label: 'Packet loss', detail: '', value: '0%', tone: 'ok' }
  ];
  it('is calm when the network is fine', () => {
    const s = networkSentence({ tone: 'ok', title: '', detail: '' }, rows);
    expect(s).toMatchObject({ field: 'calm', headline: 'The network is fine.' });
    expect(s.detail).toContain('31 ms to Signal with 0% loss.');
  });
  it('says this building is offline', () => {
    expect(
      networkSentence({ tone: 'bad', title: 'Problem at this display', detail: '' }, rows, false)
    ).toMatchObject({
      field: 'problem',
      headline: 'This building is offline.'
    });
  });
  it('names where the problem is', () => {
    const s = networkSentence(
      { tone: 'bad', title: 'Problem with our networks', detail: 'AS1: no routes · AS2: x' },
      rows
    );
    expect(s).toMatchObject({
      field: 'problem',
      headline: 'Our network has a problem.',
      detail: 'AS1: no routes.'
    });
  });
});

describe('news', () => {
  it('leads with an exploited flaw in software you run', () => {
    const s = newsSentence(null, {
      available: true,
      items: [
        {
          cveID: 'CVE-1',
          vendor: 'Google',
          product: 'Chrome',
          name: 'Use after free',
          dateAdded: '2026-11-30',
          dueDate: '2026-12-21',
          ours: true
        }
      ]
    });
    expect(s).toMatchObject({
      pill: 'Patch now · in your stack',
      headline: 'Chrome has a flaw that attackers are already using.'
    });
    expect(s.detail).toBe('Use after free · patch by 2026-12-21.');
  });
  it('falls back to breaking news, then vendor news', () => {
    expect(
      newsSentence({ breaking: [{ title: 'Big story', desk: 'local', source: 'WPRI 12' }] }, null).pill
    ).toBe('Breaking · Rhode Island');
    expect(
      newsSentence(
        { vendorNews: [{ vendor: 'Jamf', title: 'Jamf Pro 11.12 released', publishedAt: '2026-12-01' }] },
        null
      )
    ).toMatchObject({
      kicker: 'Jamf announced',
      headline: 'Jamf Pro 11.12 released'
    });
  });
});

describe('power', () => {
  it('counts customers without power', () => {
    expect(
      powerSentence({ available: true, count: 42, towns: [{ name: 'Warren', count: 12 }] }).headline
    ).toBe('42 customers are without power.');
    expect(powerSentence({ available: true, count: 0 })).toMatchObject({
      field: 'calm',
      headline: 'The power is on.'
    });
    expect(powerSentence(null).headline).toBe('Power status is unavailable.');
  });
});
