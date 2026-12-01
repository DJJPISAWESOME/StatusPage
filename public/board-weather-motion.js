// Turn forecast columns from the right. Phone-sized daily rows use the top
// edge. Only the transform runs per frame, with a stationary first and last pose.
export function weatherCardEntrance(card, groupIndex) {
  if (!card.matches('.tv-hour, .mc-day')) return null;
  const topHinge = card.matches('.mc-day') && matchMedia('(max-width: 1000px)').matches;
  const axis = topHinge ? 'X' : 'Y';
  const origin = topHinge ? 'center top' : 'right center';
  const index = Array.prototype.indexOf.call(card.parentElement.children, card);
  return {
    frames: [
      { transform: `perspective(960px) rotate${axis}(-32deg)`, transformOrigin: origin },
      { transform: `perspective(960px) rotate${axis}(0deg)`, transformOrigin: origin }
    ],
    timing: { duration: 540, delay: Math.min(index, groupIndex, 6) * 26, easing: 'cubic-bezier(.33,0,.28,1)' }
  };
}

const forecastSlot = card => card.dataset.hour ?? card.dataset.date;

// Retain the face of a card when just one of its readings changes. At an hour
// or date rollover the common cards stay mounted while the strip gains a slot.
export function reconcileForecastCards(grid, nextGrid, updateContents) {
  const nextCards = Array.from(nextGrid.children);
  const slots = new Set(nextCards.map(forecastSlot));
  const mounted = new Map();
  for (const card of Array.from(grid.children)) {
    const slot = forecastSlot(card);
    if (slots.has(slot)) mounted.set(slot, card);
    else card.remove();
  }
  if (grid.style.cssText !== nextGrid.style.cssText) grid.style.cssText = nextGrid.style.cssText;
  for (const [index, fresh] of nextCards.entries()) {
    const previous = mounted.get(forecastSlot(fresh));
    if (previous && !previous.isEqualNode(fresh)) {
      previous.className = fresh.className;
      previous.ariaCurrent = fresh.ariaCurrent;
      updateContents(previous, fresh);
    }
    const card = previous ?? fresh;
    if (grid.children[index] !== card) grid.insertBefore(card, grid.children[index] ?? null);
  }
}
