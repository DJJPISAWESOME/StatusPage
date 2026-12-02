// Type declarations for the plain logic modules in ../shared (also used by the Worker in ../src).
// They are deliberately loose: the data comes from JSON APIs whose shapes live in src/ (Worker),
// and these modules are covered by their own unit tests in test/.
type Any = any;
type Fn = (...args: Any[]) => Any;

declare module '$shared/board-services.js' {
  export const SERVICE_ROUNDS: number;
  export const LAYERS: readonly { id: string; name: string; detail: string; ids: string[] }[];
  export const servicePages: Fn;
  export const servicePageDuration: (duration: number, pages: number) => number;
  export const serviceSlot: (elapsed: number, duration: number, pages: number) => number;
  export const boardSummary: (services: Any[], now?: number) => Any;
  export const issuePages: (issues: Any[], size: number) => Any[][];
  export const ago: (value: Any, now?: number) => string | null;
  export const until: (value: Any, now?: number, timeZone?: string) => string | null;
  export const layerOf: (service: Any) => { id: string; name: string; detail: string; ids: string[] };
  export const servicesByLayer: (services: Any[]) => { layer: Any; services: Any[] }[];
  export const elapsed: (value: Any, now?: number) => string | null;
}
declare module '$shared/board-weather.js' {
  export const WARREN: { latitude: number; longitude: number; label: string; timezone: string };
  export const currentHour: (stamp: number, now?: number) => boolean;
  export const localDayIndex: (times?: number[], timezone?: string, now?: number) => number;
  export const localConditions: (conditions: Any, now?: number) => { current: Any; fallbackFields: string[] };
  export const weatherEffect: (code: number, isDay?: number) => string;
  export const localParts: (
    stamp: number,
    timezone?: string
  ) => { date: string; hour: number; minute: number; weekday: string };
  export const restOfDay: Fn;
  export const modelDailyHighs: (models?: Any[], timezone?: string, now?: number, days?: number) => Any[];
  export const weekWatch: (daily: Any, timezone?: string) => { day: string; title: string; detail: string }[];
}
declare module '$shared/board-status.js' {
  export const boardStatus: (service: Any, now?: number) => string;
  export const boardChanges: (
    previous: Map<string, string> | undefined,
    services: Any[],
    now?: number
  ) => { next: Map<string, string>; changes: { name: string; from: string; to: string }[] };
}
declare module '$shared/board-sound.js' {
  export const SOUND_SCHEDULE: Any;
  export const breakingMode: (now?: number, schedule?: Any) => 'full' | 'silent';
  export const createBreakingGate: (options?: Any) => { pick(stories?: Any[], now?: number): Any };
}
declare module '$shared/board-alerts.js' {
  export const tones: Record<string, number[]>;
  export const MOTIF: Any;
  export const STINGS: Any;
  export const spokenChange: (change: Any) => string;
  export const spokenBreaking: (story: Any) => string;
  export const preferredAlertVoice: (voices?: Any[]) => Any;
  export const stingLength: (style: string) => number;
  export interface BoardAlerts {
    newscast(cast: Any): boolean;
    stopNewscast(): void;
    readonly busy: boolean;
    start(): void;
    stop(): void;
    breaking(story: Any, style: string): void;
    announce(changes: Any[]): void;
  }
  export const createBoardAlerts: (options: {
    setDuckGain: (value: number) => void;
    button: Any;
    host?: Any;
    onNewscast?: (cast: Any) => void;
  }) => BoardAlerts;
}
declare module '$shared/closings.js' {
  export const updatedLabel: (text: Any) => string;
  export const kindLabel: (kind: string) => string;
  export const closingText: (entry: Any) => string;
  export const spokenClosing: (entry: Any) => string;
  export const closingsSummary: (data: Any) => Any;
  export const newHomeClosings: (data: Any, storage?: Any, key?: string, now?: Date) => Any[];
}
declare module '$shared/news-desk.js' {
  export const DESK: Readonly<Record<string, string>>;
  export const VENDOR_SERVICES: Readonly<Record<string, string[]>>;
  export const relatedServices: (
    item: Any,
    services?: Any[],
    stateOf?: (s: Any) => string,
    names?: Record<string, string>
  ) => { service: Any; state: string; text: string }[];
  export const daysUntil: (date: string, now?: number) => number | null;
}
declare module '$shared/diagnostics.js' {
  export const RESOLVERS: readonly Any[];
  export const ENDPOINTS: readonly Any[];
  export const latencyStats: Fn;
  export const staticProbe: Fn;
  export interface DiagnosticsState {
    samples: { at: number; ms: number | null }[];
    stats: {
      count: number;
      replies: number;
      median: number | null;
      p95: number | null;
      jitter: number | null;
      loss: number | null;
    };
    resolvers: { name: string; ok: boolean; ms: number | null }[];
    endpoints: { name: string; ok: boolean; ms: number | null }[];
    drift: number | null;
    events: { at: number; text: string }[];
  }
  export const createDiagnostics: (options?: Any) => {
    start(): void;
    stop(): void;
    readonly state: DiagnosticsState;
  };
}
declare module '$shared/network-report.js' {
  export const launchPending: (network: Any) => boolean;
  export const missingPlanned: (network: Any) => number[];
  export const upstreamMatches: Fn;
  export const buildNetworkReport: Fn;
  export const appendNetworkFeed: (report: Any, patch: Any) => Any;
  export const reportPage: (
    events: Any[],
    index: number,
    size?: number
  ) => { page: number; pages: number; events: Any[] };
  export const asnLabel: (report: Any, asn: Any) => string;
  export const visibleNetworkASNs: (report: Any, page: number, index?: number, size?: number) => number[];
  export const networkReportState: (report: Any, section: Any) => string;
  export const launchTransitions: (networks?: Any[], storage?: Any, key?: string) => Any[];
  export const routeSummary: (report: Any) => { title: string; detail: string } | null;
  export const inNorthAmerica: Fn;
}
declare module '$shared/network-board.js' {
  export interface Row {
    label: string;
    detail: string;
    value: string;
    tone: string;
  }
  export const WINDOW: number;
  export const ongoing: (event: Any) => boolean;
  export const displayRows: (diag: Any, context?: Any) => Row[];
  export const networkRows: (report: Any) => Row[];
  export const beyondRows: (report: Any, now?: number) => Row[];
  export const networkVerdict: (groups: { title: string; rows: Row[] }[]) => {
    tone: string;
    title: string;
    detail: string;
  };
  export const pathHops: (report: Any, diag: Any, context?: Any) => Any[];
  export const timelineLanes: (report: Any, now?: number) => Any[];
  export const timelineDays: (now?: number, timeZone?: string) => string[];
  export const timelineReports: (report: Any) => Any[];
  export const launchSteps: (report: Any, network: Any) => Any[];
  export const securitySteps: (security: Any) => Any[];
  export const feedDiagnostic: (feed: Any) => string;
  export const timelineSection: (report: Any) => { available: boolean; limited: boolean; events: Any[] };
}
declare module '$shared/policy.js' {
  export const scopeService: (service: Any, ids?: string[]) => Any;
  export const quietHours: (alerts: Any, date?: Date) => boolean;
  export const shouldNotify: (previous: Any, next: Any, alerts: Any, date?: Date) => boolean;
  export const disagreement: (models: Any, now?: number) => number | null;
  export const historySummary: (
    data: Any,
    serviceCount: number
  ) => { coverage: number | null; operationalShare: number | null };
}
declare module '$shared/preferences.js' {
  export interface Preferences {
    hiddenServices: string[];
    components: Record<string, string[]>;
    panelOrder: string[];
    hiddenPanels: string[];
    density: 'comfortable' | 'compact';
    alerts: {
      enabled: boolean;
      severity: 'outage' | 'degraded' | 'maintenance';
      recoveries: boolean;
      quiet: boolean;
      start: string;
      end: string;
    };
  }
  export const PANELS: string[];
  export const PANEL_NAMES: string[];
  export const normalizePreferences: (value?: Any) => Preferences;
  export const readPreferences: () => Preferences;
  export const savePreferences: (value: Any) => Preferences;
}
declare module '$shared/radio-player.js' {
  export class RadioRecovery {
    constructor(audio: HTMLAudioElement, onState: (message: string) => void, options?: Any);
    active: boolean;
    start(station: Any): void;
    stop(): void;
    adopt(station: Any): void;
  }
}
declare module '$shared/radio-control.js' {
  export const createRadioControl: (
    audio: HTMLAudioElement,
    options?: Any
  ) => {
    readonly volume: number;
    setVolume(value: number): void;
    setDuckGain(value: number): void;
    connecting(): void;
    playing(): void;
    reset(): void;
  };
}
declare module '$shared/stations.js' {
  export interface Station {
    id: string;
    name: string;
    frequency: string;
    stream: string;
    site: string;
    fallbacks?: { url: string; verified: boolean }[];
  }
  export const STATIONS: Station[];
}
declare module '$shared/status-snapshot.js' {
  export const acceptsSnapshot: (previous: Any, next: Any) => boolean;
}
declare module '$shared/update-check.js' {
  export const createUpdateCheck: (options: {
    onUpdate: (version: string) => void;
    fetcher?: Any;
    interval?: number;
    doc?: Any;
  }) => { start(): void; check(): Promise<void>; stop(): void };
}
declare module '$shared/weather-icons.js' {
  export const weatherInfo: (value: Any) => { kind: string; label: string };
  export const aqiLabel: (aqi: number) => string;
}
declare module '$shared/easter-train.js' {
  export const trainCode: (buffer: string) => boolean;
  export const trainCars: (names?: string[]) => string[];
}
declare module '$shared/dependencies.js' {
  export const possibleCause: (
    service: Any,
    services?: Any[],
    options?: { stateOf?: (s: Any) => string; cloud?: Any }
  ) => { id: string; name: string; title: string; source: string } | null;
  export const causeText: (cause: Any) => string;
}
declare module '$shared/ai-outlook.js' {
  export interface ModelDay {
    high: number;
    low: number;
    precipitation: number | null;
    snowfall: number | null;
    wind: number | null;
    gust: number | null;
    cloud: number | null;
  }
  export interface OutlookRow {
    date: string;
    weekday: string;
    stamp: number;
    models: (ModelDay | null)[];
    gap: number | null;
    rain: 'yes' | 'split' | 'no';
    snow: 'yes' | 'split' | 'no';
    agreement: string;
  }
  export const modelDays: (models?: Any[], timezone?: string, now?: number, days?: number) => OutlookRow[];
  export const agreement: (days: ModelDay[]) => Any;
  export const dayName: (row: OutlookRow, now?: number) => string;
  export const outlookSummary: (
    rows: OutlookRow[],
    now?: number,
    count?: number
  ) => { tone: 'agree' | 'split'; kind: string; text: string }[];
}
declare module '$shared/public-status.js' {
  export const STATES: string[];
  export const UPDATE_STATES: string[];
  export const STATE_WORDS: Record<string, string>;
  export const UPDATE_WORDS: Record<string, string>;
  export const leak: (text: string) => string | null;
  export const sanitizePublic: (doc: Any) => Any;
  export const clock: (value: Any, timeZone?: string, now?: number) => string;
  export const stateWords: (row: Any, timeZone?: string, now?: number) => string;
  export const worst: (rows: Any[]) => Any[];
  export const publicSentence: (
    data: Any,
    now?: number
  ) => { field: 'calm' | 'attention' | 'problem' | 'neutral'; headline: string; detail: string };
}
