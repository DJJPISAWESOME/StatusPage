// Mark live changes without moving text or changing its contrast.
const activeEffects = new Set();
let preference;

export function createPageMotion(root) {
  if (!preference) {
    preference = matchMedia('(prefers-reduced-motion: reduce)');
    preference.addEventListener('change', () => {
      if (preference.matches) for (const effect of activeEffects) effect.cancel();
    });
  }
  let page, entered, snapshot;
  const playing = new Map();

  function reset() {
    for (const effect of playing.values()) effect.cancel();
    playing.clear();
    page = undefined;
    entered = false;
    snapshot = undefined;
  }

  function animate(element, id, index = 0) {
    if (!root.contains(element) || !element.animate || !element.getClientRects().length) return;
    playing.get(element)?.cancel();
    const entering = id === 'page-enter';
    const tint = 'var(--mc-accent, var(--gold, var(--accent, currentColor)))';
    let frames;
    // The moving left inset keeps the slide inside its own panel, including on a narrow Board.
    if (entering) {
      frames = [
        { translate: '-20px 0', clipPath: 'inset(0 38% 0 20px)' },
        { translate: '0 0', clipPath: 'inset(0)', offset: 0.94 },
        {}
      ];
    } else if (element instanceof SVGGeometryElement) {
      // Emphasize the actual curve, preserving its shape and solid or dashed stroke.
      frames = [{ strokeWidth: `${Number.parseFloat(getComputedStyle(element).strokeWidth) + 2}px` }, {}];
    } else {
      const highlight = { boxShadow: `inset 0 -3px 0 ${tint}` };
      frames = [highlight, { ...highlight, offset: 0.35 }, {}];
    }
    const effect = element.animate(frames, {
      id,
      duration: entering ? 510 : 950,
      delay: entering ? Math.min(index, 5) * 48 : 0,
      easing: entering ? 'cubic-bezier(0.24, 0.65, 0.3, 1)' : 'ease-out',
      fill: 'backwards'
    });
    playing.set(element, effect);
    activeEffects.add(effect);
    const release = () => {
      activeEffects.delete(effect);
      if (playing.get(element) === effect) playing.delete(element);
    };
    effect.onfinish = release;
    effect.oncancel = release;
  }

  function reveal(groups) {
    if (preference.matches || document.hidden) return;
    let index = 0;
    for (const group of new Set(groups)) if (group) animate(group, 'page-enter', index++);
  }

  function update(key, { groups = [], values } = {}, action) {
    if (key !== page) {
      reset();
      page = key;
    }
    const entrance = action === 'enter' && !entered;
    if (entrance) entered = true;
    const canAnimate = !preference.matches && !document.hidden;
    if (entrance) reveal(groups);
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
    if (canAnimate) for (const element of changed) animate(element, 'data-change');
  }

  return {
    enter: (key, view) => update(key, view, 'enter'),
    refresh: (key, view) => update(key, view, 'refresh'),
    seed: (key, view) => update(key, view, 'seed'),
    reveal,
    reset
  };
}
