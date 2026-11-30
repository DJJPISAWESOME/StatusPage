// A small Easter egg: type "train" (or "choo") anywhere outside a text field, or click the
// Signal logo five times, and a steam train crosses the bottom of the screen. Its freight
// cars carry the services that need attention, or "All systems on time" when none do.
const WORDS = ['train', 'choo'];

/** True when the typed letters end with a trigger word. */
export function trainCode(buffer) {
  return WORDS.some(word => buffer.toLowerCase().endsWith(word));
}

/** Labels for the freight cars: up to four services needing attention, or an all-clear. */
export function trainCars(names = []) {
  const list = names.filter(Boolean).slice(0, 4);
  return list.length ? list : ['All', 'systems', 'on', 'time'];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}
const wheel = (cx, r = 9) =>
  svg('g', { class: 'train-wheel' }, [
    svg('circle', { cx, cy: 64, r }),
    svg('circle', { cx, cy: 64, r: 2.5, class: 'train-hub' }),
    svg('circle', { cx: cx + r * 0.55, cy: 64, r: 1.8, class: 'train-hub' })
  ]);

function locomotive() {
  return svg('svg', { viewBox: '0 0 150 76', class: 'train-engine', 'aria-hidden': 'true' }, [
    svg('rect', { x: 10, y: 40, width: 122, height: 16, rx: 3, class: 'train-frame' }),
    svg('rect', { x: 34, y: 22, width: 76, height: 22, rx: 11, class: 'train-boiler' }),
    svg('rect', { x: 96, y: 8, width: 34, height: 36, rx: 3, class: 'train-cab' }),
    svg('rect', { x: 102, y: 14, width: 12, height: 11, rx: 2, class: 'train-window' }),
    svg('rect', { x: 92, y: 4, width: 42, height: 6, rx: 2, class: 'train-roof' }),
    svg('path', { d: 'M44 22 l-3 -14 h14 l-3 14 z', class: 'train-stack' }),
    svg('circle', { cx: 36, cy: 33, r: 5, class: 'train-lamp' }),
    svg('path', { d: 'M10 56 l-9 10 h18 z', class: 'train-cowcatcher' }),
    wheel(30),
    wheel(56, 11),
    wheel(84, 11),
    wheel(118),
    svg('line', { x1: 62, y1: 64, x2: 90, y2: 64, class: 'train-rod' })
  ]);
}
function car(label) {
  const box = document.createElement('div');
  box.className = 'train-car';
  const name = document.createElement('span');
  name.textContent = label;
  box.append(name);
  box.append(
    svg(
      'svg',
      {
        viewBox: '0 0 100 22',
        class: 'train-car-wheels',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true'
      },
      [svg('circle', { cx: 22, cy: 11, r: 9 }), svg('circle', { cx: 78, cy: 11, r: 9 })]
    )
  );
  return box;
}

/** A short two-note steam whistle, synthesized; nothing is downloaded. */
function whistle() {
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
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

export function installTrain({ cars = () => [], logo = null, sound = () => true, announce = () => {} } = {}) {
  let typed = '',
    running = false,
    clicks = [];
  function run() {
    if (running) return;
    running = true;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const layer = document.createElement('div');
    layer.className = 'train-egg';
    layer.setAttribute('aria-hidden', 'true');
    const train = document.createElement('div');
    train.className = 'train';
    const steam = document.createElement('div');
    steam.className = 'train-steam';
    for (let i = 0; i < 4; i++) {
      const puff = document.createElement('i');
      puff.style.setProperty('--i', i);
      steam.append(puff);
    }
    const engine = document.createElement('div');
    engine.className = 'train-loco';
    engine.append(steam, locomotive());
    train.append(engine, ...trainCars(cars()).map(car));
    layer.append(train);
    document.body.append(layer);
    announce('All aboard! A train is passing by.');
    if (sound()) whistle();
    const finish = () => {
      layer.remove();
      running = false;
    };
    const park = () => {
      layer.classList.add('train-still');
      setTimeout(finish, 4000);
    };
    if (reducedMotion.matches) {
      park();
      return;
    }
    const width = train.getBoundingClientRect().width;
    const ride = train.animate(
      [{ transform: `translateX(${innerWidth}px)` }, { transform: `translateX(${-width - 40}px)` }],
      { duration: Math.max(7000, (innerWidth + width) * 6), easing: 'linear' }
    );
    function parkDuringRide(event) {
      if (!event.matches) return;
      park();
      ride.cancel();
    }
    function endRide() {
      reducedMotion.removeEventListener('change', parkDuringRide);
      if (!layer.classList.contains('train-still')) finish();
    }
    reducedMotion.addEventListener('change', parkDuringRide);
    ride.finished.then(endRide, endRide);
  }
  document.addEventListener('keydown', event => {
    const target = event.target;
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
  });
  for (const element of [logo].flat().filter(Boolean))
    element.addEventListener('click', event => {
      const now = Date.now();
      clicks = [...clicks.filter(at => now - at < 3000), now];
      if (clicks.length >= 5) {
        clicks = [];
        event.preventDefault();
        run();
      }
    });
  return { run };
}
