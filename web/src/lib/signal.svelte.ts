// The app's state in one place, shared through Svelte context. Pages read from here and call its
// methods; they hold no data logic of their own, so layouts can be redone freely.
import { getContext, setContext } from 'svelte';
import { createUpdateCheck } from '$shared/update-check.js';
import { StatusStore, effective } from './stores/status.svelte';
import { RadioStore } from './stores/radio.svelte';
import { WeatherStore } from './stores/weather.svelte';
import {
  NewsStore,
  ClosingsStore,
  ConnectionStore,
  PowerStore,
  BoardWeatherStore,
  KevStore,
  CloudHealthStore,
  LocalStore
} from './stores/feeds.svelte';
import { WatchStore } from './stores/watch.svelte';
import { WeekHistoryStore } from './stores/history.svelte';
import { DiagnosticsStore } from './stores/diagnostics.svelte';
import { VersionStore } from './version.svelte';
import { BoardAlertsController } from './board/alerts.svelte';
import { hotSwap, type Handoff } from './hot-swap';
import { causeResolver, type CauseOf } from './causes';
import { session, store } from './storage';
import { RANK } from './format';

const KEY = Symbol('signal');

export class Signal {
  status = new StatusStore();
  radio: RadioStore;
  weather = new WeatherStore();
  news = new NewsStore();
  kev = new KevStore();
  cloud = new CloudHealthStore();
  /** Checks inside the district's network (Rust server only; empty elsewhere). */
  local = new LocalStore();
  /** The possible cause behind a troubled service (its cloud in trouble), or null. */
  causeOf = $derived<CauseOf>(
    causeResolver(this.status.boardServices, this.cloud.data, s => effective(s, this.status.now))
  );
  closings = new ClosingsStore();
  connection = new ConnectionStore();
  watch = new WatchStore();
  power = new PowerStore();
  boardWeather = new BoardWeatherStore();
  week = new WeekHistoryStore();
  version: VersionStore;
  alerts: BoardAlertsController;
  board = $state(false);
  theme = $state<'light' | 'dark'>('dark');
  /** The overview's notice line (preview data, offline, a network launch). */
  notice = $state('');
  updateNotice = $state('');
  /** Screen-reader announcements (the train). */
  announcement = $state('');
  /** Bumped to send the train (five clicks on a logo). */
  trainRuns = $state(0);
  #updates = createUpdateCheck({ onUpdate: version => void this.applyUpdate(version) });

  constructor(audio: HTMLAudioElement, handoff?: Handoff) {
    this.radio = new RadioStore(audio);
    this.alerts = new BoardAlertsController(value => this.radio.setDuckGain(value));
    this.version = new VersionStore(
      handoff?.version ? { version: handoff.version, since: handoff.since, how: 'hot swap' } : undefined
    );
    const saved = store.get<string | null>('theme', null);
    this.theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
  }

  toggleTheme(): void {
    this.theme = this.theme === 'dark' ? 'light' : 'dark';
    store.set('theme', this.theme);
  }

  /** Services in an outage or degraded, worst first (the train's freight). */
  troubled(): string[] {
    return this.status.services
      .filter(s => ['outage', 'degraded'].includes(effective(s)))
      .sort((a, b) => RANK[effective(a)] - RANK[effective(b)])
      .map(s => s.name);
  }

  async setBoard(on: boolean, fullscreen = false): Promise<void> {
    this.board = on;
    if (!fullscreen) return;
    try {
      if (on) await document.documentElement.requestFullscreen();
      else if (document.fullscreenElement) await document.exitFullscreen();
    } catch {}
  }

  startUpdates(): void {
    this.#updates.start();
    void this.version.load();
  }
  stopUpdates(): void {
    this.#updates.stop();
  }

  /**
   * After a deploy: a hidden page updates at once; a visible one says so and waits 30 seconds,
   * longer while the Board plays an alert or the breaking sounder (never more than five minutes). With the
   * radio on, the page is hot-swapped so the music never stops; otherwise it reloads. Either way a
   * Board comes back as a Board.
   */
  async applyUpdate(version: string): Promise<void> {
    const update = async () => {
      if (this.radio.active) {
        try {
          await hotSwap({
            handoff: {
              radio: true,
              station: this.radio.stationId,
              board: this.board,
              version,
              since: Date.now()
            },
            retire: () => globalThis.__signalApp?.stop()
          });
          return;
        } catch (error) {
          // Fall through to a reload; the radio resumes after it.
          console.warn('Hot swap unavailable; reloading instead.', error);
        }
      }
      if (this.board) session.set('resume-board');
      if (this.radio.active) session.set('resume-radio');
      location.reload();
    };
    if (document.hidden) return update();
    this.updateNotice = `A new version of Signal is ready. This page will update in 30 seconds${
      this.radio.active ? '; the radio keeps playing' : ''
    }.`;
    const deadline = Date.now() + 5 * 60000;
    const whenQuiet = () => {
      if (this.alerts.busy && Date.now() < deadline) setTimeout(whenQuiet, 10000);
      else void update();
    };
    setTimeout(whenQuiet, 30000);
  }

  /** Picks up after a hot swap (the stream is still playing) or a reload (start it again). */
  resume(handoff?: Handoff): void {
    if (handoff?.board) this.board = true;
    if (handoff?.radio) {
      if (handoff.station) this.radio.stationId = handoff.station;
      this.radio.adopt();
    }
    if (session.take('resume-board')) this.board = true;
    if (session.take('resume-radio')) this.radio.resume();
  }

  dispose(): void {
    this.stopUpdates();
    this.status.close();
    this.watch.stop();
    this.alerts.stop();
    this.radio.dispose();
  }
}

export function provideSignal(signal: Signal): Signal {
  return setContext(KEY, signal);
}
export function useSignal(): Signal {
  return getContext<Signal>(KEY);
}

export function boardDiagnostics(): DiagnosticsStore {
  return new DiagnosticsStore(5000);
}
