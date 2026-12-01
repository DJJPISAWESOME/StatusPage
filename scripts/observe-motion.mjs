// Keep completed effects observable without pausing them or changing their timing.
export async function observeMotion(page, samples = []) {
  await page.addInitScript(samples => {
    // Follow the browser's real frames, including any that run before a Playwright click returns.
    function renderedFrames(panel, reading, animation) {
      return new Promise(resolve => {
        const frames = [];
        function sample() {
          if (!reading.isConnected) return resolve(frames);
          const text = reading.firstChild,
            card = getComputedStyle(panel),
            bounds = panel.closest('#tv-content') || document.documentElement;
          const range = document.createRange();
          // Hit-test both ends of the text, not the panel's empty padding.
          const readable = [0, text.length - 1].every(index => {
            range.setStart(text, index);
            range.setEnd(text, index + 1);
            const r = range.getBoundingClientRect();
            return reading.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          });
          const matrix = new DOMMatrix(card.transform === 'none' ? undefined : card.transform);
          frames.push({
            text: reading.textContent,
            readable,
            opacity: Number(card.opacity) * Number(getComputedStyle(reading).opacity),
            tilt: Math.hypot(matrix.m13, matrix.m23, matrix.m31, matrix.m32),
            paint: card.boxShadow,
            scrollHeight: bounds.scrollHeight,
            overflow: bounds.scrollWidth - bounds.clientWidth
          });
          if (animation.pending || animation.playState === 'running') requestAnimationFrame(sample);
          else resolve(frames);
        }
        requestAnimationFrame(sample);
      });
    }
    function slideFrames(track, animation) {
      const old = track.querySelector('[inert]'),
        live = track.querySelector('#tv-content');
      const stage = track.parentElement;
      const header = document.querySelector('.tv-header'),
        footer = document.getElementById('tv-radio-dock');
      return new Promise(resolve => {
        const frames = [];
        function sample() {
          if (!old?.isConnected) return resolve(frames);
          const a = old.getBoundingClientRect(),
            b = live.getBoundingClientRect(),
            clip = stage.getBoundingClientRect();
          frames.push({
            old: a.left - clip.left,
            live: b.left - clip.left,
            width: clip.width,
            footer: footer.getBoundingClientRect().top,
            header: header.getBoundingClientRect().bottom,
            twoReports: !!old.firstElementChild && !!live.firstElementChild && old.ariaHidden === 'true'
          });
          if (animation.pending || animation.playState === 'running') requestAnimationFrame(sample);
          else resolve(frames);
        }
        requestAnimationFrame(sample);
      });
    }
    function forecastTurns(grid) {
      const cards = Array.from(grid.children, slot => slot.firstElementChild);
      return new Promise(resolve => {
        const order = new Set();
        let simultaneous = 0;
        function sample() {
          if (!grid.isConnected) return resolve({ order: [...order], simultaneous, settled: false });
          const poses = cards.map(card => {
            const style = getComputedStyle(card);
            return {
              opacity: Number(style.opacity),
              tilt: Math.abs(new DOMMatrix(style.transform === 'none' ? undefined : style.transform).m13)
            };
          });
          const turning = poses
            .map((pose, i) => (pose.opacity > 0.04 && pose.tilt > 0.012 ? i : -1))
            .filter(i => i !== -1);
          turning.forEach(i => order.add(i));
          simultaneous = Math.max(simultaneous, turning.length);
          if (
            cards.some(card =>
              card
                .getAnimations()
                .some(a => a.id === 'page-enter' && (a.pending || a.playState === 'running'))
            )
          )
            requestAnimationFrame(sample);
          else
            resolve({
              order: [...order],
              simultaneous,
              settled: poses.every(pose => pose.opacity === 1 && pose.tilt < 0.001)
            });
        }
        requestAnimationFrame(sample);
      });
    }
    const animate = Element.prototype.animate;
    window.motionStarts = [];
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      const sample = samples.find(({ id, target }) => animation.id === id && this.matches(target));
      const reading = sample && this.querySelector(sample.reading);
      const frames =
        animation.id === 'board-report-slide'
          ? slideFrames(this, animation)
          : reading
            ? renderedFrames(this, reading, animation)
            : undefined;
      const sequence =
        animation.id === 'page-enter' && this.matches('.tv-forecast-slot:first-child > article')
          ? forecastTurns(this.parentElement.parentElement)
          : undefined;
      window.motionStarts.push({
        element: this,
        animation,
        frames,
        sequence,
        report: this.closest('#tv-content')?.dataset.report
      });
      return animation;
    };
  }, samples);
  return (id, selector = '*') =>
    page.evaluate(
      ([id, selector]) =>
        window.motionStarts.filter(start => start.animation.id === id && start.element.matches(selector))
          .length,
      [id, selector]
    );
}
