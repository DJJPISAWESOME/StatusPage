import { describe, expect, it } from 'vitest';
import {
  routesSentence,
  activeText,
  eventText,
  retiredText,
  routeLine,
  usualLine,
  viaLine,
  timelineReports,
  freshChanges
} from './routes';
import { shortValue } from './local';
// @ts-expect-error -- plain JS fixtures shared with the preview server, without types
import { fixtureLocal } from '../../../../test/fixtures.mjs';

const tz = 'America/New_York';
const at = (iso: string) => new Date(iso).toISOString();

describe('Routes from here', () => {
  it('a confirmed detour leads, with when it began and the usual way', () => {
    const paths = fixtureLocal('routes').paths;
    const said = routesSentence(paths, tz);
    expect(said.field).toBe('attention');
    expect(said.kicker).toBe('Routes from here · 1 route has changed');
    expect(said.headline).toBe(
      'DNS to Resolver B is taking the long way: through Chicago via Example Exchange (+22 ms).'
    );
    expect(said.detail).toMatch(
      /^Since \d{1,2}:\d\d [AP]M\. Usually Providence → Boston → New York · 9 hops · 10 ms\.$/
    );
  });

  it('usual routes read calmly; learning and failures are said plainly', () => {
    expect(routesSentence(fixtureLocal('calm').paths, tz)).toMatchObject({
      field: 'calm',
      headline: 'Traffic takes its usual routes.',
      detail: '3 routes are traced every 15 minutes.'
    });
    const learning = fixtureLocal('calm').paths;
    for (const t of learning.targets) t.state = 'learning';
    expect(routesSentence(learning, tz).headline).toBe('Learning the usual routes.');
    expect(routesSentence({ supported: false, targets: [] }, tz).headline).toBe(
      'Traceroute isn’t supported here.'
    );
  });

  it('times read in the board’s time zone', () => {
    const event = {
      text: 'DNS to Resolver B is back to the usual route through New York.',
      at: at('2026-12-01T16:05:00Z'),
      since: at('2026-12-01T16:05:00Z'),
      recovered: true
    };
    expect(eventText(event, tz)).toBe(
      'DNS to Resolver B is back to the usual route through New York at 11:05 AM.'
    );
    const detour = {
      ...event,
      text: 'DNS to Resolver B is taking the long way.',
      since: at('2026-12-01T14:42:00Z'),
      recovered: false
    };
    expect(eventText(detour, tz)).toBe('DNS to Resolver B is taking the long way from 9:42 AM.');
    expect(activeText({ active: { text: 'X is taking the long way.', since: detour.since } }, tz)).toBe(
      'X is taking the long way, since 9:42 AM.'
    );
    expect(
      retiredText({ text: 'Resolver C was removed from the resolvers.', at: at('2026-12-01T19:10:00Z') }, tz)
    ).toBe('Resolver C was removed from the resolvers at 2:10 PM.');
  });

  it('a route in words', () => {
    const t = fixtureLocal('default').paths.targets[0];
    expect(routeLine(t)).toBe('Providence → Boston → New York · 9 hops · 10 ms');
    expect(viaLine(t)).toBe('via Example Regional, Example Backbone and Example Service');
    expect(usualLine(t)).toBe('Usually Providence → Boston → New York · 9 hops · 10 ms');
    expect(routeLine({ error: 'login.example.org doesn’t resolve' })).toBe(
      'login.example.org doesn’t resolve'
    );
  });

  it('ongoing changes join the routing timeline and pop up once', () => {
    const routes = fixtureLocal('routes').paths;
    expect(timelineReports(routes)).toHaveLength(1);
    expect(timelineReports(fixtureLocal('default').paths)).toEqual([]);
    const first = freshChanges(routes, null);
    expect(first.fresh).toEqual([]);
    expect(freshChanges(routes, first.keys).fresh).toEqual([]);
    expect(freshChanges(routes, new Set()).fresh.map(t => t.name)).toEqual(['Resolver B']);
  });

  it('reachability values are short', () => {
    const checks = fixtureLocal('routes').groups.find((g: { name: string }) => g.name === 'From here').checks;
    expect(shortValue(checks[0])).toBe('Slow');
    expect(shortValue(checks[1])).toBe('200 ms');
  });
});
