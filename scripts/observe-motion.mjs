// Keep completed effects observable without pausing them or changing their timing.
export async function observeMotion(page) {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.motionStarts = [];
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      window.motionStarts.push({ element: this, animation });
      return animation;
    };
  });
  return (id, selector = '*') =>
    page.evaluate(
      ([id, selector]) =>
        window.motionStarts.filter(start => start.animation.id === id && start.element.matches(selector))
          .length,
      [id, selector]
    );
}
