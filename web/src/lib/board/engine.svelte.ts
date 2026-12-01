// The Board's rotation engine, separate from how channels are drawn. Five channels air for three
// minutes each (Power only while the utility reports outages, or while testing it). Inside a
// channel, pages advance on their own clock:
//   Services: the overview, "On our network" (where the server runs local checks), one page
//             per issue, then the 7-day Uptime page, sharing 3 minutes.
//   Weather: five pages, 36 seconds each, holding on the last.
//   Network: a page every 45 seconds, or sooner when more than four pages share the 3 minutes
//            (the launch page only while a network is still pending, "Routes from here" only
//            where the server traces routes);
//            the timeline's report list turns every 15 seconds.
//   News: two pages, 90 seconds each.
// Progress segments in the header show where the channel is; selecting one jumps there and keeps
// the channel's overall timer consistent. Everything here is plain state plus a 1-second tick.
import { servicePageDuration, serviceSlot } from '$shared/board-services.js';

export const CHANNEL_MS = 3 * 60_000;
export const CHANNELS = ['services', 'weather', 'power', 'network', 'news'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_NAMES: Record<Channel, string> = {
  services: 'Services',
  weather: 'Weather',
  power: 'Power',
  network: 'Network',
  news: 'News'
};
export const WEATHER_PAGES = [
  'Local conditions',
  'Hour by hour',
  'AI weather outlook',
  'The week ahead',
  'Alerts & sky'
];
export const NEWS_PAGES = ['Tech front page', 'National & Rhode Island'];
export const NETWORK_STEP = 45_000;
export const REPORT_STEP = 15_000;
export const UPTIME_PAGE = 'Uptime · 7 days';
export const SERVICES_OVERVIEW = 'Overview';
export const LOCAL_PAGE = 'On our network';

export interface EngineInputs {
  /** Services needing attention, each with its own page. */
  issueCount: () => number;
  /** Network page titles in rotation order. */
  networkPages: () => string[];
  /** True while the utility reports outages for the area. */
  powerActive: () => boolean;
  /** Pages of reports on the routing timeline. */
  reportPages: () => number;
  /** True when the server reports local checks (the "On our network" page). */
  localPage?: () => boolean;
}

export class BoardEngine {
  active = $state(false);
  scene = $state<Channel>('services');
  powerTest = $state(false);
  deadline = $state(0);
  now = $state(Date.now());
  servicePage = $state(0);
  weatherPage = $state(0);
  networkPage = $state(0);
  newsPage = $state(0);
  reportIndex = $state(0);
  /** Bumped whenever the visible page changes, for page transitions. */
  turn = $state(0);
  #serviceSlot = 0;
  #weatherDeadline = 0;
  #networkDeadline = 0;
  #reportDeadline = 0;
  #newsDeadline = 0;
  #timer: ReturnType<typeof setInterval> | undefined;
  readonly #in: EngineInputs;
  readonly #clock: () => number;

  constructor(inputs: EngineInputs, clock: () => number = () => Date.now()) {
    this.#in = inputs;
    this.#clock = clock;
  }

  /** Channels in the rotation right now. */
  get channels(): Channel[] {
    return CHANNELS.filter(id => id !== 'power' || this.powerTest || this.#in.powerActive());
  }
  /** Whether the Services channel has its "On our network" page. */
  get hasLocal(): boolean {
    return !!this.#in.localPage?.();
  }
  /** Index of the first issue page in the Services channel. */
  get issueOffset(): number {
    return this.hasLocal ? 2 : 1;
  }
  get onLocal(): boolean {
    return this.scene === 'services' && this.hasLocal && this.servicePage === 1;
  }
  servicePages(): string[] {
    const issues = this.#in.issueCount();
    return [
      SERVICES_OVERVIEW,
      ...(this.hasLocal ? [LOCAL_PAGE] : []),
      ...Array.from({ length: issues }, (_, i) => `Issue ${i + 1} of ${issues}`),
      UPTIME_PAGE
    ];
  }
  pages(id: Channel): string[] {
    return id === 'weather'
      ? WEATHER_PAGES
      : id === 'network'
        ? this.#in.networkPages()
        : id === 'services'
          ? this.servicePages()
          : id === 'news'
            ? NEWS_PAGES
            : ['Local outages'];
  }
  step(id: Channel): number {
    return id === 'services'
      ? servicePageDuration(CHANNEL_MS, this.servicePages().length)
      : id === 'weather'
        ? CHANNEL_MS / WEATHER_PAGES.length
        : id === 'network'
          ? Math.min(NETWORK_STEP, CHANNEL_MS / Math.max(1, this.#in.networkPages().length))
          : id === 'news'
            ? CHANNEL_MS / NEWS_PAGES.length
            : CHANNEL_MS;
  }
  /** Progress segments: one per page airing (Network repeats its pages to fill 3 minutes). */
  segments(id: Channel): { label: string; title: string; fill: number; current: boolean }[] {
    const pages = this.pages(id),
      step = this.step(id);
    const count = id === 'services' ? pages.length : Math.ceil(CHANNEL_MS / step);
    const elapsed =
      id === this.scene && this.active ? Math.max(0, CHANNEL_MS - (this.deadline - this.now)) : 0;
    return Array.from({ length: count }, (_, i) => ({
      label: `${String(i + 1).padStart(2, '0')} ${pages[i % pages.length]}`,
      title: pages[i % pages.length],
      fill: Math.max(0, Math.min(1, (elapsed - i * step) / step)),
      current: id === this.scene && this.active && elapsed >= i * step && elapsed < (i + 1) * step
    }));
  }
  get secondsLeft(): number {
    return Math.max(0, Math.ceil((this.deadline - this.now) / 1000));
  }
  get countdown(): string {
    const s = this.secondsLeft;
    return `Next channel in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  /** The page on screen for the current channel, as an index into pages(scene). */
  get page(): number {
    return {
      services: this.servicePage,
      weather: this.weatherPage,
      network: this.networkPage,
      news: this.newsPage,
      power: 0
    }[this.scene];
  }
  get onUptime(): boolean {
    return this.scene === 'services' && this.servicePage === this.servicePages().length - 1;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.scene = 'services';
    this.#draw();
    clearInterval(this.#timer);
    this.#timer = setInterval(() => this.tick(), 1000);
  }
  stop(): void {
    this.active = false;
    this.powerTest = false;
    clearInterval(this.#timer);
  }

  /** Enter the current channel from its first page. */
  #draw(): void {
    const now = this.#clock();
    this.now = now;
    if (!this.channels.includes(this.scene)) this.scene = this.channels[0];
    this.servicePage = this.#serviceSlot = 0;
    this.weatherPage = this.networkPage = this.newsPage = 0;
    this.#weatherDeadline = now + this.step('weather');
    this.#networkDeadline = now + this.step('network');
    this.#reportDeadline = now + REPORT_STEP;
    this.#newsDeadline = now + this.step('news');
    this.deadline = now + CHANNEL_MS;
    this.turn++;
  }

  next(): void {
    const wasTest = this.powerTest;
    if (this.scene === 'network') this.#rememberNextReport();
    const channels = this.channels,
      at = channels.indexOf(this.scene);
    this.scene = channels[(at + 1) % channels.length];
    if (wasTest) this.powerTest = false;
    this.#draw();
  }

  /** Jump to a channel. Selecting the channel already on air changes nothing, timer included. */
  select(id: Channel): void {
    if (!this.active || id === this.scene) return;
    if (this.scene === 'network') this.#rememberNextReport();
    if (this.powerTest && id !== 'power') this.powerTest = false;
    this.scene = id;
    this.#draw();
  }

  testPower(): void {
    this.powerTest = true;
    this.scene = 'power';
    this.#draw();
  }

  /** The utility stopped reporting outages (or failed) while Power was on air. */
  powerEnded(): void {
    if (this.active && this.scene === 'power' && !this.powerTest) {
      this.scene = 'network';
      this.#draw();
    }
  }

  /** Jump to segment i of the channel on air. */
  seek(id: Channel, i: number): void {
    if (id !== this.scene) return;
    const now = this.#clock(),
      step = this.step(id),
      pages = this.pages(id);
    this.now = now;
    this.deadline = now + CHANNEL_MS - i * step;
    if (id === 'weather') {
      this.weatherPage = i % pages.length;
      this.#weatherDeadline = now + step;
    } else if (id === 'network') {
      this.#rememberNextReport();
      this.networkPage = i % pages.length;
      this.#networkDeadline = now + step;
      this.#reportDeadline = now + REPORT_STEP;
    } else if (id === 'services') {
      this.servicePage = i % pages.length;
      this.#serviceSlot = i;
    } else if (id === 'news') {
      this.newsPage = i % pages.length;
      this.#newsDeadline = now + step;
    }
    this.turn++;
  }

  /** "Previous/Next": cycles the Services pages without touching the channel timer. */
  turnService(direction: 1 | -1): void {
    const count = this.servicePages().length;
    this.servicePage = (this.servicePage + direction + count) % count;
    this.turn++;
  }
  /** Shows issue i (0-based) of the Services channel. */
  showIssue(i: number): void {
    this.servicePage = i + this.issueOffset;
    this.turn++;
  }

  turnReport(direction: 1 | -1 = 1): void {
    const count = Math.max(1, this.#in.reportPages());
    this.#reportDeadline = this.#clock() + REPORT_STEP;
    if (count === 1) return;
    this.reportIndex = (this.reportIndex + direction + count) % count;
    this.turn++;
  }

  // Leaving the timeline moves its report list on, so the next airing shows new reports.
  #rememberNextReport(): void {
    if (this.networkPage === 2) this.reportIndex++;
  }

  /** Keeps indices valid when the number of pages changes (an issue resolved, a network launched). */
  clamp(): void {
    const services = this.servicePages().length;
    if (this.servicePage >= services) this.servicePage = 0;
    if (this.networkPage >= this.#in.networkPages().length) this.networkPage = 0;
  }

  tick(): void {
    if (!this.active) return;
    const now = this.#clock();
    this.now = now;
    if (now >= this.deadline) return this.next();
    this.clamp();
    if (this.scene === 'network' && now >= this.#networkDeadline) {
      this.#rememberNextReport();
      this.networkPage = (this.networkPage + 1) % this.#in.networkPages().length;
      this.#networkDeadline = now + this.step('network');
      this.#reportDeadline = now + REPORT_STEP;
      this.turn++;
    }
    if (this.scene === 'network' && this.networkPage === 2 && now >= this.#reportDeadline) this.turnReport();
    if (this.scene === 'services') {
      const count = this.servicePages().length,
        slot = serviceSlot(CHANNEL_MS - (this.deadline - now), CHANNEL_MS, count);
      if (slot !== this.#serviceSlot) {
        this.servicePage = (this.servicePage + slot - this.#serviceSlot + count) % count;
        this.#serviceSlot = slot;
        this.turn++;
      }
    }
    if (this.scene === 'weather' && now >= this.#weatherDeadline) {
      this.weatherPage = Math.min(WEATHER_PAGES.length - 1, this.weatherPage + 1);
      this.#weatherDeadline = now + this.step('weather');
      this.turn++;
    }
    if (this.scene === 'news' && now >= this.#newsDeadline) {
      this.newsPage = (this.newsPage + 1) % NEWS_PAGES.length;
      this.#newsDeadline = now + this.step('news');
      this.turn++;
    }
  }
}
