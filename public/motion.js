// Mark live changes without moving text or changing its contrast.
const activeEffects = new Set();
let preference;

export function createPageMotion(root, { entrance, sequence } = {}) {
  if (!preference) {
    preference = matchMedia('(prefers-reduced-motion: reduce)');
    function stopHiddenMotion() {
      if (preference.matches || document.hidden) for (const effect of activeEffects) effect.cancel();
    }
    preference.addEventListener('change', stopHiddenMotion);
    document.addEventListener('visibilitychange', stopHiddenMotion);
  }
  let page, entered, snapshot;
  const entrances = new Map(),
    highlights = new Map(),
    tails = new WeakMap();

  function reset() {
    for (const playing of [entrances, highlights]) {
      for (const effect of playing.values()) effect.cancel();
      playing.clear();
    }
    page = undefined;
    entered = false;
    snapshot = undefined;
  }

  function animate(element, id, index = 0, recipe, lead = 0) {
    if (!root.contains(element) || !element.animate) return;
    const entering = id !== 'data-change';
    const playing = entering ? entrances : highlights;
    playing.get(element)?.cancel();
    recipe ??= entering && entrance?.(element, index);
    let frames;
    if (entering) {
      // Lift the whole tile as a single surface. Its labels, focus ring and shadow
      // all stay intact, including the columns at the edges of a narrow display.
      frames = recipe?.frames ?? [{ translate: '0 -4px' }, { translate: '0 0' }];
    } else if (element instanceof SVGGeometryElement) {
      frames = [{ strokeWidth: `${Number.parseFloat(getComputedStyle(element).strokeWidth) + 2}px` }, {}];
    } else {
      const tint = 'var(--mc-accent, var(--gold, var(--accent, currentColor)))';
      const highlight = { boxShadow: `inset 0 -2px 0 ${tint}` };
      frames = [highlight, { ...highlight, offset: 0.35 }, {}];
    }
    const timing = {
      duration: entering ? 330 : 900,
      delay: entering ? Math.min(index, 4) * 16 : 0,
      easing: entering ? 'cubic-bezier(.35,0,.25,1)' : 'ease-out',
      fill: 'backwards',
      ...recipe?.timing,
      id
    };
    timing.delay += lead;
    const effect = element.animate(frames, timing);
    playing.set(element, effect);
    activeEffects.add(effect);
    const release = () => {
      activeEffects.delete(effect);
      if (playing.get(element) === effect) playing.delete(element);
    };
    effect.onfinish = release;
    effect.oncancel = release;
    return effect;
  }

  // Link each turn to the preceding face's actual finish. Absolute stagger
  // times can skip several faces at once when a TV misses a batch of frames.
  function playCue(cue, lead) {
    const previous = cue.series && tails.get(cue.series);
    const waiting = previous && previous.playState !== 'finished' && previous.playState !== 'idle';
    const recipe = waiting ? { ...cue, timing: { ...cue.timing, delay: 30 } } : cue;
    const effect = animate(cue.element, cue.id, 0, recipe, waiting ? 0 : lead);
    if (!cue.series || !effect) return;
    tails.set(cue.series, effect);
    if (waiting) {
      effect.pause();
      effect.currentTime = 0;
      const resume = () => {
        if (
          effect.playState === 'paused' &&
          entrances.get(cue.element) === effect &&
          root.contains(cue.element)
        )
          effect.play();
      };
      previous.finished.then(resume, resume);
    }
  }

  function reveal(groups, values, lead = 0) {
    if (preference.matches || document.hidden) return;
    // Read visibility for the whole batch before starting any effects.
    const visible = [...new Set(groups)].filter(group => group?.getClientRects().length);
    if (sequence) {
      for (const cue of sequence(visible, values)) playCue(cue, lead);
    } else visible.forEach((group, index) => animate(group, 'page-enter', index));
  }

  function update(key, { groups = [], values, lead = 0 } = {}, action) {
    if (key !== page) {
      reset();
      page = key;
    }
    const entrance = action === 'enter' && !entered;
    if (entrance) entered = true;
    const canAnimate = !preference.matches && !document.hidden;
    if (entrance) reveal(groups, values, lead);
    if (!values) return;
    const next = new Map();
    const changed = new Set();
    for (const [name, reading] of values) {
      if (!reading) continue;
      const element = reading.element ?? reading;
      const value = reading.element ? reading.value : element.textContent;
      next.set(name, value);
      if (
        action !== 'seed' &&
        !entrance &&
        snapshot &&
        (!snapshot.has(name) || !Object.is(snapshot.get(name), value))
      ) {
        changed.add(element);
      }
    }
    snapshot = next;
    if (canAnimate) {
      const visible = [...changed].filter(element => element.getClientRects().length);
      for (const element of visible) animate(element, 'data-change');
    }
  }

  return {
    enter: (key, view) => update(key, view, 'enter'),
    refresh: (key, view) => update(key, view, 'refresh'),
    seed: (key, view) => update(key, view, 'seed'),
    reveal,
    // The departing report keeps its current pose until it leaves the screen.
    // Release its effects separately when the slide finishes or is interrupted.
    freeze() {
      const effects = [...entrances.values(), ...highlights.values()];
      for (const effect of effects) effect.pause();
      entrances.clear();
      highlights.clear();
      return () => {
        for (const effect of effects) effect.cancel();
      };
    },
    reset
  };
}
