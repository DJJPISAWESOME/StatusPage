// The radio: one <audio id="audio"> element that lives outside the app (index.html), driven by
// the shared stream-recovery and volume modules. Station, volume and play state are remembered
// in this browser. After a hot swap the new copy adopts the stream that is still playing.
import { RadioRecovery } from '$legacy/radio-player.js';
import { createRadioControl } from '$legacy/radio-control.js';
import { STATIONS, type Station } from '$legacy/stations.js';
import { api } from '../api';
import { lifetime } from '../lifetime';
import { store } from '../storage';

export class RadioStore {
  readonly audio: HTMLAudioElement;
  stationId = $state('river');
  volume = $state(0.4);
  message = $state('Ready when you are');
  /** On: playing or reconnecting. The play button and hot swap follow this, not audio.paused. */
  active = $state(false);
  /** Audibly playing right now (for the Board's equalizer). */
  playing = $state(false);
  station = $derived<Station>(STATIONS.find(s => s.id === this.stationId) || STATIONS[0]);

  #recovery: RadioRecovery;
  #output: ReturnType<typeof createRadioControl>;
  #metadataFor: string | null = null;
  #timer: ReturnType<typeof setInterval>;

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
    const saved = store.get('station', 'river');
    this.stationId = STATIONS.some(s => s.id === saved) ? saved : 'river';
    this.#output = createRadioControl(audio);
    this.#recovery = new RadioRecovery(
      audio,
      (message: string) => {
        this.message = message;
        this.active = this.#recovery.active;
      },
      {
        onConnecting: () => this.#output.connecting(),
        onPlaying: () => this.#output.playing(),
        signal: lifetime
      }
    );
    const volume = store.get('volume', 0.4);
    this.setVolume(Number.isFinite(volume) ? volume : 0.4);
    const on = { signal: lifetime };
    const paint = () => (this.playing = !audio.paused && !audio.ended && audio.readyState >= 3);
    for (const type of ['playing', 'pause', 'waiting', 'ended', 'emptied', 'error'])
      audio.addEventListener(type, paint, on);
    audio.addEventListener('playing', () => void this.nowPlaying(), on);
    this.#timer = setInterval(() => void this.nowPlaying(), 60000);
  }

  get stations(): Station[] {
    return STATIONS;
  }

  toggle(): void {
    if (this.#recovery.active) this.stop('Stopped');
    else this.#recovery.start(this.station);
    this.active = this.#recovery.active;
  }

  stop(message: string): void {
    this.#recovery.stop();
    this.#output.reset();
    this.message = message;
    this.active = false;
  }

  start(): void {
    this.#recovery.start(this.station);
    this.active = this.#recovery.active;
  }

  /** Takes over a stream that kept playing through a hot swap. */
  adopt(): void {
    this.#recovery.adopt(this.station);
    this.active = this.#recovery.active;
    this.playing = !this.audio.paused;
  }

  selectStation(id: string): void {
    this.stationId = STATIONS.some(s => s.id === id) ? id : 'river';
    store.set('station', this.stationId);
    if (this.#recovery.active) this.#recovery.start(this.station);
    else this.message = 'Ready when you are';
  }

  setVolume(value: number): void {
    this.#output.setVolume(value);
    this.volume = this.#output.volume;
    store.set('volume', this.volume);
  }

  /** Board alerts lower (or mute) the radio without touching the listener's volume. */
  setDuckGain(value: number): void {
    this.#output.setDuckGain(value);
  }

  /** After a reload the radio starts again; a browser that needs a click gets a clear message. */
  resume(): void {
    this.start();
    setTimeout(() => {
      if (this.#recovery.active && this.audio.paused) this.stop('Press play to resume the radio');
    }, 6000);
  }

  async nowPlaying(): Promise<void> {
    const station = this.#recovery.active ? this.station : null;
    if (!station || this.audio.paused || document.hidden || this.#metadataFor === station.id) return;
    const id = station.id;
    this.#metadataFor = id;
    const still = () => this.#recovery.active && this.station.id === id && !this.audio.paused;
    try {
      const data = await api(`/api/radio?station=${encodeURIComponent(id)}`);
      if (still())
        this.message = data.available ? data.title : `${station.name} · Live radio · track info unavailable`;
    } catch {
      if (still()) this.message = `${station.name} · Live radio · track info unavailable`;
    } finally {
      if (this.#metadataFor === id) this.#metadataFor = null;
    }
  }

  /**
   * Lets go of the element without pausing it (the app is unmounting, usually for a hot swap):
   * pending reconnect timers see an inactive radio and do nothing, and the new copy adopts it.
   */
  dispose(): void {
    clearInterval(this.#timer);
    const recovery = this.#recovery as unknown as { active: boolean; clear(): void; generation: number };
    recovery.active = false;
    recovery.generation++;
    recovery.clear();
  }
}
