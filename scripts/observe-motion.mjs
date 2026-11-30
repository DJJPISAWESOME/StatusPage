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
    const animate = Element.prototype.animate;
    window.motionStarts = [];
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      const sample = samples.find(({ id, target }) => animation.id === id && this.matches(target));
      const reading = sample && this.querySelector(sample.reading);
      const frames = reading ? renderedFrames(this, reading, animation) : undefined;
      window.motionStarts.push({ element: this, animation, frames });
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
