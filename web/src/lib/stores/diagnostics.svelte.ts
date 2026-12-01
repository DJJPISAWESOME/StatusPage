// Live network diagnostics measured by this browser (shared logic in public/diagnostics.js),
// exposed as reactive state. The dashboard samples every 10 seconds while its panel is on
// screen; the Board every 5 seconds while it is open.
import { createDiagnostics, type DiagnosticsState } from '$shared/diagnostics.js';

const EMPTY: DiagnosticsState = {
  samples: [],
  stats: { count: 0, replies: 0, median: null, p95: null, jitter: null, loss: null },
  resolvers: [],
  endpoints: [],
  drift: null,
  events: []
};

export class DiagnosticsStore {
  state = $state.raw<DiagnosticsState>(EMPTY);
  running = $state(false);
  online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
  #diag: ReturnType<typeof createDiagnostics>;

  constructor(interval: number) {
    this.#diag = createDiagnostics({
      interval,
      onChange: () => {
        this.state = this.#diag.state;
        this.online = navigator.onLine;
      }
    });
  }
  start(): void {
    if (this.running) return;
    this.running = true;
    this.#diag.start();
  }
  stop(): void {
    this.running = false;
    this.#diag.stop();
  }
}
