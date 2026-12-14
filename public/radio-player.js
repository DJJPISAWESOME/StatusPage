export class RadioRecovery {
  constructor(
    audio,
    onState,
    {
      setTimer = setTimeout,
      clearTimer = clearTimeout,
      onConnecting = () => {},
      onPlaying = () => {},
      onGiveUp = () => {},
      signal
    } = {}
  ) {
    this.onConnecting = onConnecting;
    this.onPlaying = onPlaying;
    this.onGiveUp = onGiveUp;
    this.audio = audio;
    this.onState = onState;
    this.setTimer = (fn, ms) => setTimer(fn, ms);
    this.clearTimer = id => clearTimer(id);
    this.active = false;
    this.generation = 0;
    // The signal removes these listeners when this copy of Signal is retired by a hot swap.
    const on = { signal };
    audio.addEventListener('error', () => this.retry(), on);
    audio.addEventListener('stalled', () => this.watch(), on);
    audio.addEventListener('waiting', () => this.watch(), on);
    audio.addEventListener(
      'playing',
      () => {
        if (!this.active) {
          audio.pause();
          return;
        }
        this.clear();
        this.onPlaying();
        this.onState('Live stream');
        this.timer = this.setTimer(() => {
          this.attempt = 0;
        }, 30000);
      },
      on
    );
    audio.addEventListener('ended', () => this.retry(), on);
  }
  clear() {
    this.clearTimer(this.timer);
    this.timer = null;
  }
  stop() {
    this.active = false;
    this.retryPending = false;
    this.generation++;
    this.clear();
    this.audio.pause();
  }
  sourcesFor(station) {
    return [
      station.stream,
      ...(station.fallbacks || [])
        .filter(x => x.verified === true && /^https:\/\//.test(x.url))
        .map(x => x.url)
    ];
  }
  start(station) {
    this.stop();
    this.active = true;
    this.attempt = 0;
    this.sources = this.sourcesFor(station);
    this.connect();
  }
  /** Takes over a stream that is already playing (after a hot swap) without interrupting it. */
  adopt(station) {
    this.generation++;
    this.clear();
    this.active = true;
    this.retryPending = false;
    this.attempt = 0;
    this.sources = this.sourcesFor(station);
    if (this.audio.paused || this.audio.error) return this.connect();
    this.onPlaying();
    this.onState('Live stream');
  }
  // A stall or wait arms a 15-second watchdog. Browsers also report "stalled" when a source has
  // simply finished downloading while it keeps playing from its buffer, so the watchdog only
  // reconnects if playback has not moved on since it was armed.
  watch() {
    if (!this.active || this.retryPending) return;
    this.clear();
    const from = this.audio.currentTime || 0;
    this.timer = this.setTimer(() => {
      if (!this.audio.paused && (this.audio.currentTime || 0) > from + 1) this.timer = null;
      else this.retry();
    }, 15000);
  }
  async connect() {
    const generation = ++this.generation;
    this.onConnecting();
    this.onState(this.attempt ? 'Reconnecting to station…' : 'Connecting to station…');
    this.audio.src = this.sources[Math.min(this.attempt, this.sources.length - 1)];
    this.watch();
    try {
      await this.audio.play();
    } catch (error) {
      if (generation !== this.generation || !this.active) return;
      if (error.name === 'NotAllowedError') {
        this.stop();
        this.onState('Select play to allow audio');
      } else this.retry();
    }
  }
  retry() {
    if (!this.active || this.retryPending) return;
    this.clear();
    if (this.attempt >= 3) {
      this.stop();
      this.onState('Stream unavailable · retry or open station');
      this.onGiveUp();
      return;
    }
    this.attempt++;
    this.retryPending = true;
    this.audio.pause();
    this.onState(`Reconnecting · attempt ${this.attempt} of 3`);
    this.timer = this.setTimer(
      () => {
        this.retryPending = false;
        if (this.active) this.connect();
      },
      1000 * 2 ** this.attempt
    );
  }
}
