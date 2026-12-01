import { describe, expect, it, beforeEach, vi } from 'vitest';
import { BoardEngine, CHANNEL_MS, NETWORK_STEP } from './engine.svelte';

function engine({ issues = 2, power = true, network = 4, reports = 3 } = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const e = new BoardEngine(
    {
      issueCount: () => issues,
      networkPages: () => ['At a glance', 'The path', 'Routing timeline', 'Launch control'].slice(0, network),
      powerActive: () => power,
      reportPages: () => reports
    },
    clock
  );
  const advance = (ms: number) => {
    for (let t = 0; t < ms; t += 1000) {
      now += 1000;
      e.tick();
    }
  };
  return { e, advance, set: (t: number) => (now = t) };
}

describe('Board rotation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('airs each channel for three minutes, Power only while active', () => {
    const { e, advance } = engine({ power: false });
    e.start();
    expect(e.channels).toEqual(['services', 'weather', 'network', 'news']);
    const seen = [e.scene];
    for (let i = 0; i < 4; i++) {
      advance(CHANNEL_MS);
      seen.push(e.scene);
    }
    expect(seen).toEqual(['services', 'weather', 'network', 'news', 'services']);
  });

  it('gives Services an overview, one page per issue and the Uptime page', () => {
    const { e, advance } = engine({ issues: 2 });
    e.start();
    expect(e.servicePages()).toEqual(['Overview', 'Issue 1 of 2', 'Issue 2 of 2', 'Uptime · 7 days']);
    expect(e.segments('services')).toHaveLength(4);
    const pages = [e.servicePage];
    for (let i = 0; i < 3; i++) {
      advance(CHANNEL_MS / 4);
      pages.push(e.servicePage);
    }
    expect(pages).toEqual([0, 1, 2, 3]);
    expect(e.onUptime).toBe(true);
    e.showIssue(0);
    expect(e.servicePage).toBe(1);
  });

  it('turns weather pages every 36 seconds and holds on the last', () => {
    const { e, advance } = engine();
    e.start();
    e.select('weather');
    const pages = [];
    for (let i = 0; i < 6; i++) {
      pages.push(e.weatherPage);
      advance(36_000);
    }
    expect(pages.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(e.scene).toBe('power');
  });

  it('turns network pages every 45 seconds and moves reports along', () => {
    const { e, advance } = engine();
    e.start();
    e.select('network');
    advance(NETWORK_STEP * 2);
    expect(e.networkPage).toBe(2);
    advance(15_000);
    expect(e.reportIndex).toBe(1);
    e.turnReport(-1);
    expect(e.reportIndex).toBe(0);
  });

  it('keeps the timer when the channel on air is selected again; seeking moves it', () => {
    const { e, advance } = engine();
    e.start();
    e.select('weather');
    advance(5000);
    const left = e.secondsLeft;
    e.select('weather');
    expect(e.secondsLeft).toBe(left);
    e.seek('weather', 3);
    expect(e.weatherPage).toBe(3);
    expect(e.countdown).toBe('Next channel in 1:12');
  });

  it('tests Power on demand and leaves it when the test ends', () => {
    const { e } = engine({ power: false });
    e.start();
    e.testPower();
    expect(e.scene).toBe('power');
    e.next();
    expect(e.scene).toBe('network');
    expect(e.powerTest).toBe(false);
  });

  it('drops the launch page when the network launches', () => {
    let pages = 4;
    const e = new BoardEngine({
      issueCount: () => 0,
      networkPages: () => ['a', 'b', 'c', 'd'].slice(0, pages),
      powerActive: () => false,
      reportPages: () => 1
    });
    e.start();
    e.select('network');
    e.seek('network', 3);
    pages = 3;
    e.clamp();
    expect(e.networkPage).toBe(0);
  });
});
