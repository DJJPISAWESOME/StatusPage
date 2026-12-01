// Everything the Board says out loud and pops up: service changes, the network alarm, a network
// launch, East Bay closings and breaking news. Sound, speech and radio ducking
// come from shared/board-alerts.js unchanged; this module decides what to announce and holds the
// on-screen notice as plain data for the Notice component.
import { createBoardAlerts, type BoardAlerts } from '$shared/board-alerts.js';
import { boardChanges } from '$shared/board-status.js';
import { breakingMode, createBreakingGate } from '$shared/board-sound.js';
import { kindLabel, spokenClosing } from '$shared/closings.js';
import { asnLabel } from '$shared/network-report.js';
import { LABELS } from '../format';
import { createNetworkAlarm, spokenNetwork } from '../network-alarm';
import type { Json } from '../api';

export interface NoticeRow {
  name: string;
  text: string;
  tone: string;
}
export interface Notice {
  id: number;
  tone: string;
  icon: string;
  kicker: string;
  title: string;
  rows: NoticeRow[];
  more?: string;
  dismissLabel: string;
  /** How long it stays on screen, for the lifetime bar. */
  ms: number;
}

const TITLES: Record<string, string> = {
  outage: 'Service outage',
  degraded: 'Service degraded',
  unknown: 'Status unconfirmed',
  maintenance: 'Maintenance update',
  operational: 'Service restored'
};
const ICONS: Record<string, string> = {
  outage: '!',
  degraded: '!',
  unknown: '?',
  maintenance: '↻',
  operational: '✓'
};
const PRIORITY = ['outage', 'degraded', 'unknown', 'maintenance', 'operational'];
const TEST_STATES = ['outage', 'degraded', 'maintenance', 'operational', 'unknown'];

export class BoardAlertsController {
  soundOn = $state(true);
  notice = $state<Notice | null>(null);
  active = $state(false);
  readonly sound: BoardAlerts;
  #button: {
    onclick: (() => void) | null;
    textContent: string;
    setAttribute(name: string, value: string): void;
  };
  #previous: Map<string, string> | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #ids = 0;
  #tests = 0;
  #gate = createBreakingGate();
  #alarm = createNetworkAlarm();

  constructor(setDuckGain: (value: number) => void) {
    // board-alerts.js paints a button and owns its click; this stand-in turns that into state.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.#button = {
      onclick: null,
      textContent: '',
      setAttribute(name: string, value: string) {
        if (name === 'aria-pressed') self.soundOn = value === 'true';
      }
    };
    this.sound = createBoardAlerts({
      setDuckGain,
      button: this.#button
    });
  }

  toggleSound(): void {
    this.#button.onclick?.();
  }
  start(): void {
    this.active = true;
    this.sound.start();
  }
  stop(): void {
    this.active = false;
    this.sound.stop();
    this.#alarm.reset();
    this.dismiss();
  }
  /** True while an alert or the breaking sounder plays (an update waits for it). */
  get busy(): boolean {
    return this.active && this.sound.busy;
  }

  #show(notice: Omit<Notice, 'id'>): void {
    this.notice = { ...notice, id: ++this.#ids };
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => this.dismiss(), notice.ms);
  }
  dismiss(): void {
    clearTimeout(this.#noticeTimer);
    this.notice = null;
  }

  /** Every snapshot: announce services whose state changed. The first one is silent. */
  snapshot(services: Json[]): void {
    const result = boardChanges(this.#previous, services);
    this.#previous = result.next;
    this.changes(result.changes);
  }

  changes(changes: { name: string; from: string; to: string }[], test = false): void {
    if (!this.active || !changes.length) return;
    this.sound.announce(changes);
    const state = PRIORITY.find(status => changes.some(c => c.to === status)) || 'unknown';
    this.#show({
      tone: state,
      icon: ICONS[state],
      kicker: test ? 'TEST ALERT' : 'SERVICE UPDATE',
      title: TITLES[state],
      rows: changes.slice(0, 3).map(c => ({
        name: c.name,
        text: `${LABELS[c.from] || 'Unconfirmed'} → ${LABELS[c.to] || 'Unconfirmed'}`,
        tone: c.to
      })),
      more:
        changes.length > 3
          ? `+ ${changes.length - 3} other services changed. See the Services channel.`
          : undefined,
      dismissLabel: 'Dismiss service update',
      ms: 18000
    });
  }

  /** Test alert cycles outage, degraded, maintenance, recovery and unconfirmed. */
  test(): void {
    const to = TEST_STATES[this.#tests++ % TEST_STATES.length];
    this.changes([{ name: 'Test service', from: to === 'operational' ? 'outage' : 'operational', to }], true);
  }
  testBreaking(): void {
    this.sound.breaking(
      { title: 'This is a test of the Signal Desk breaking news sound', source: 'Signal' },
      'full'
    );
  }

  launch(network: Json, report: Json): void {
    if (!this.active) return;
    this.sound.announce([
      {
        name: `AS${network.asn}`,
        from: 'unknown',
        to: 'operational',
        spoken: `Network launch. A S ${network.asn} is now announced and visible to route observers.`
      }
    ]);
    const retired: number[] = network.launch?.replaces || [];
    this.#show({
      tone: 'operational',
      icon: '✓',
      kicker: 'NETWORK LAUNCH',
      title: `AS${network.asn} is live`,
      rows: [
        {
          name: asnLabel(report, network.asn),
          text: `Routes now visible in BGP · upstreams are read from live AS paths${retired.length ? ` · ${retired.map(a => `AS${a}`).join(' and ')} no longer monitored` : ''}`,
          tone: 'operational'
        }
      ],
      dismissLabel: 'Dismiss network launch',
      ms: 18000
    });
  }

  /** Route changes the server confirmed (two traces in a row): a notice, no sound. */
  route(targets: Json[], timeZone?: string): void {
    if (!this.active || !targets.length) return;
    const at = (value: string) =>
      new Date(value).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        ...(timeZone ? { timeZone } : {})
      });
    this.#show({
      tone: 'degraded',
      icon: '↝',
      kicker: 'ROUTE CHANGE',
      title: targets.length === 1 ? targets[0].subject : `${targets.length} routes changed`,
      rows: targets.slice(0, 3).map(t => ({
        name: `${t.name} · since ${at(t.active.since)}`,
        text: t.active.what.replace(/^is /, '').replace(/^\w/, (c: string) => c.toUpperCase()),
        tone: 'degraded'
      })),
      dismissLabel: 'Dismiss route change',
      ms: 30000
    });
  }

  closings(entries: Json[]): void {
    if (!this.active || !entries.length) return;
    this.sound.announce(
      entries.slice(0, 3).map(entry => ({
        name: entry.name,
        from: 'operational',
        to: 'maintenance',
        spoken: spokenClosing(entry)
      }))
    );
    this.#show({
      tone: 'maintenance',
      icon: '!',
      kicker: 'CLOSINGS & DELAYS',
      title: entries.length === 1 ? entries[0].name : `${entries.length} East Bay closings`,
      rows: entries.slice(0, 4).map(entry => ({
        name: `${kindLabel(entry.kind)} · ${entry.name}`,
        text: entry.status,
        tone: 'maintenance'
      })),
      dismissLabel: 'Dismiss closings',
      ms: 30000
    });
  }

  /** New news: the sounder and spoken headline for a major breaking story. */
  news(news: Json, now = Date.now()): void {
    if (!this.active || !news || news.error) return;
    const story = this.#gate.pick(
        (news.breaking || []).filter((item: Json) => item.major),
        now
      ),
      mode = breakingMode(now);
    if (story && mode !== 'silent') this.sound.breaking(story, mode);
  }

  /**
   * The Network verdict, checked every second while the Board is on. Three minutes of "bad"
   * plays the outage tone and speaks once; recovery after that speaks once.
   */
  network(verdict: { tone: string; title: string; detail: string }, now = Date.now()): void {
    if (!this.active) return;
    const event = this.#alarm.update(verdict.tone, now);
    if (!event) return;
    const down = event.kind === 'down';
    const first = verdict.detail.split(' · ')[0] || '';
    this.sound.announce([
      {
        name: 'Network',
        from: down ? 'operational' : 'outage',
        to: down ? 'outage' : 'operational',
        spoken: spokenNetwork(event, verdict.title, down ? first : '', now)
      }
    ]);
    this.#show({
      tone: down ? 'outage' : 'operational',
      icon: down ? '!' : '✓',
      kicker: 'NETWORK ALERT',
      title: down ? verdict.title : 'Network recovered',
      rows: [
        {
          name: down ? 'For 3 minutes or more' : 'Back to normal',
          text: down ? first || verdict.detail : verdict.title,
          tone: down ? 'outage' : 'operational'
        }
      ],
      dismissLabel: 'Dismiss network alert',
      ms: down ? 60000 : 18000
    });
  }
}
