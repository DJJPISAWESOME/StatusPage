// Radio output level. The listener's saved volume is never changed by alerts:
// the element's volume is volume × alert duck × a short fade-in when a stream starts.
export function createRadioControl(
  audio,
  { fadeMs = 1100, setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now() } = {}
) {
  let volume = audio.volume,
    duck = 1,
    entry = 1,
    timer = null;
  const clamp = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
  function apply() {
    const level = clamp(volume * duck * entry);
    if (audio.volume !== level) audio.volume = level;
  }
  function cancel() {
    clearTimer(timer);
    timer = null;
  }
  return {
    get volume() {
      return volume;
    },
    setVolume(value) {
      volume = clamp(value);
      apply();
    },
    setDuckGain(value) {
      duck = clamp(value);
      apply();
    },
    // Start silent while connecting so a stream never bursts in at full volume.
    connecting() {
      cancel();
      entry = 0;
      apply();
    },
    playing() {
      cancel();
      const start = now(),
        from = entry;
      const tick = () => {
        const t = Math.min(1, (now() - start) / fadeMs);
        entry = from + (1 - from) * t * t * (3 - 2 * t);
        apply();
        timer = t < 1 ? setTimer(tick, 30) : null;
      };
      tick();
    },
    reset() {
      cancel();
      entry = 1;
      apply();
    }
  };
}
