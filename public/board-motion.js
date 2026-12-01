import { weatherCardEntrance } from './board-weather-motion.js';

// The same report can be a row of columns on TV and a stack on a phone.
// Measure the batch before starting effects so its order follows the layout.
function readingOrder(elements) {
  return elements
    .map(element => ({ element, rect: element.getBoundingClientRect() }))
    .filter(
      ({ element, rect }) =>
        (rect.width && rect.height) || (element instanceof SVGGeometryElement && (rect.width || rect.height))
    )
    .sort((a, b) => Math.round(a.rect.top / 8) - Math.round(b.rect.top / 8) || a.rect.left - b.rect.left)
    .map(({ element }) => element);
}

export function boardSequence(groups, values = new Map()) {
  const readings = new Map(groups.map(group => [group, []]));
  for (const reading of values.values()) {
    const element = reading.element ?? reading;
    if (readings.has(element)) continue;
    let parent = element.parentElement;
    while (parent && !readings.has(parent)) parent = parent.parentElement;
    if (parent) readings.get(parent).push(element);
  }
  const cues = [];
  let delay = 0;
  for (const group of readingOrder(groups)) {
    // Each forecast is one face: temperature, icon and wind turn together.
    if (group.matches('.tv-hour, .mc-day')) {
      const cue = weatherCardEntrance(group, delay);
      cues.push(cue);
      delay += cue.timing.duration + 30;
      continue;
    }
    const start = delay;
    delay += 270;
    cues.push({
      element: group,
      id: 'page-enter',
      frames: [
        { translate: '-8px 0', opacity: 0.78 },
        { translate: '0 0', opacity: 1 }
      ],
      timing: { delay: start, duration: 250 }
    });
    if (group.matches('.tv-heading')) continue;
    readingOrder(readings.get(group)).forEach((element, index) => {
      const line = element.matches('.tv-model-line');
      cues.push({
        element,
        id: 'reading-enter',
        frames: line
          ? [{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }]
          : [
              { translate: '-5px 0', opacity: 0.72 },
              { translate: '0 0', opacity: 1 }
            ],
        timing: { delay: start + 70 + index * (line ? 690 : 150), duration: line ? 660 : 140 }
      });
    });
  }
  return cues;
}

// Both reports ride the same track. Their edges stay together even if the
// display misses a frame. Only the report field moves; the ticker stays live.
export function slideReports(viewport, from, to, render, onFinish) {
  const [oldChannel, oldPage] = from.split('/');
  const [newChannel, newPage] = to.split('/');
  const tuning = oldChannel !== newChannel;
  const backwards = !tuning && Number(newPage) < Number(oldPage);
  const old = viewport.cloneNode(false);
  old.removeAttribute('id');
  old.setAttribute('aria-hidden', 'true');
  old.inert = true;
  const { scrollTop, scrollLeft } = viewport;
  if (backwards) viewport.after(old);
  else viewport.before(old);
  old.append(...viewport.childNodes);
  old.scrollTop = scrollTop;
  old.scrollLeft = scrollLeft;
  render(tuning ? 260 : 155);
  const poses = [{ transform: 'translateX(0%)' }, { transform: 'translateX(-100%)' }];
  const effect = viewport.parentElement.animate(backwards ? poses.reverse() : poses, {
    id: 'board-report-slide',
    duration: tuning ? 600 : 410,
    easing: 'cubic-bezier(.47,0,.23,1)',
    fill: 'both'
  });
  effect.onfinish = onFinish;
  return () => {
    effect.onfinish = null;
    old.remove();
    effect.cancel();
  };
}
