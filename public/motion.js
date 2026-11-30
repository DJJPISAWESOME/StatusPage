// Keep the displayed reading exact. A brief tint marks an update without moving the text.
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
    const style = getComputedStyle(element);
    const opacity = Number(style.opacity);
    const entering = id === 'page-enter';
    const tint = 'var(--mc-accent, var(--gold, var(--accent, currentColor)))';
    let from;
    // Stay inside the final bounds even when the last row meets a scroll container's edge.
    if (entering) from = { opacity: opacity * 0.65, scale: '0.992' };
    else if (element instanceof SVGGeometryElement) {
      // Emphasize the actual curve, preserving its shape and solid or dashed stroke.
      from = { strokeWidth: `${Number.parseFloat(style.strokeWidth) + 1.5}px` };
    } else {
      from = {
        opacity: opacity * 0.82,
        backgroundColor: `color-mix(in srgb, ${tint} 20%, ${style.backgroundColor})`
      };
    }
    const effect = element.animate([from, {}], {
      id,
      duration: entering ? 260 : 520,
      delay: entering ? Math.min(index, 4) * 30 : 0,
      easing: 'cubic-bezier(0.2, 0.72, 0.28, 1)',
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

  function update(key, { groups = [], values } = {}, enter) {
    if (key !== page) {
      reset();
      page = key;
    }
    const entrance = enter && !entered;
    if (enter) entered = true;
    const canAnimate = !preference.matches && !document.hidden;
    if (entrance && canAnimate) {
      let index = 0;
      for (const group of new Set(groups)) if (group) animate(group, 'page-enter', index++);
    }
    if (!values) return;
    const next = new Map();
    const changed = new Set();
    for (const [name, reading] of values) {
      if (!reading) continue;
      const element = reading.element ?? reading;
      const value = reading.element ? reading.value : element.textContent;
      next.set(name, value);
      if (!entrance && snapshot && (!snapshot.has(name) || !Object.is(snapshot.get(name), value))) {
        changed.add(element);
      }
    }
    snapshot = next;
    if (canAnimate) for (const element of changed) animate(element, 'data-change');
  }

  return {
    enter: (key, view) => update(key, view, true),
    refresh: (key, view) => update(key, view, false),
    reset
  };
}
