// The train Easter egg's non-visual parts: the trigger (typing "train" or "choo", or five clicks on
// the logo) and the synthesized whistle. The word matching and freight cars come from
// public/easter-train.js; the drawing is components/Train.svelte.
import { trainCode } from '$shared/easter-train.js';

/** Tracks typed letters outside text fields; calls `run` when a trigger word is typed. */
export function trainKeys(run: () => void): (event: KeyboardEvent) => void {
  let typed = '';
  return event => {
    const target = event.target as Element | null;
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      target?.closest?.('input,textarea,select,[contenteditable="true"]')
    )
      return;
    if (!/^[a-z]$/i.test(event.key)) {
      typed = '';
      return;
    }
    typed = (typed + event.key).slice(-8);
    if (trainCode(typed)) {
      typed = '';
      run();
    }
  };
}

let clicks: number[] = [];
/** Five clicks on a Signal logo within three seconds. Returns true when the train should run. */
export function logoClick(event: MouseEvent): boolean {
  const now = Date.now();
  clicks = [...clicks.filter(at => now - at < 3000), now];
  if (clicks.length < 5) return false;
  clicks = [];
  event.preventDefault();
  return true;
}

/** A short two-note steam whistle, synthesized; nothing is downloaded. */
export function whistle(): void {
  const Context =
    globalThis.AudioContext ||
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  try {
    const ctx = new Context(),
      out = ctx.createGain(),
      filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 1.2;
    out.gain.value = 0;
    filter.connect(out);
    out.connect(ctx.destination);
    const start = ctx.currentTime + 0.05;
    for (const [at, length] of [
      [0, 0.45],
      [0.6, 0.9]
    ]) {
      out.gain.setValueAtTime(0, start + at);
      out.gain.linearRampToValueAtTime(0.06, start + at + 0.06);
      out.gain.setValueAtTime(0.06, start + at + length - 0.1);
      out.gain.linearRampToValueAtTime(0, start + at + length);
    }
    for (const frequency of [370, 466, 554]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = frequency;
      osc.connect(filter);
      osc.start(start);
      osc.stop(start + 1.6);
    }
    setTimeout(() => void ctx.close().catch(() => {}), 2200);
  } catch {}
}
