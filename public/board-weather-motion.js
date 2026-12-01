// The face opens from its left edge. Its slot is already on the Board while it
// waits; the next face starts only after the previous one lies flat.
export function weatherCardEntrance(card, delay) {
  return {
    element: card,
    id: 'page-enter',
    series: card.parentElement.parentElement,
    frames: [
      { transform: 'perspective(1100px) rotateY(68deg)', opacity: 0 },
      { opacity: 1, offset: 0.34 },
      { transform: 'perspective(1100px) rotateY(0deg)', opacity: 1 }
    ],
    timing: { duration: 300, delay, easing: 'cubic-bezier(.36,0,.22,1)' }
  };
}

export function forecastSlot(card) {
  const slot = document.createElement('div');
  slot.className = 'tv-forecast-slot';
  slot.append(card);
  return slot;
}

const slotKey = slot => slot.firstElementChild.dataset.hour ?? slot.firstElementChild.dataset.date;

// Retain the face of a card when just one of its readings changes. At an hour
// or date rollover the common cards stay mounted while the strip gains a slot.
export function reconcileForecastCards(grid, nextGrid, updateContents) {
  const nextSlots = Array.from(nextGrid.children);
  const keys = new Set(nextSlots.map(slotKey));
  const mounted = new Map();
  for (const slot of Array.from(grid.children)) {
    const key = slotKey(slot);
    if (keys.has(key)) mounted.set(key, slot);
    else slot.remove();
  }
  if (grid.style.cssText !== nextGrid.style.cssText) grid.style.cssText = nextGrid.style.cssText;
  for (const [index, freshSlot] of nextSlots.entries()) {
    const slot = mounted.get(slotKey(freshSlot)) ?? freshSlot;
    const previous = slot.firstElementChild,
      fresh = freshSlot.firstElementChild;
    if (previous !== fresh && !previous.isEqualNode(fresh)) {
      previous.className = fresh.className;
      previous.ariaCurrent = fresh.ariaCurrent;
      updateContents(previous, fresh);
    }
    if (grid.children[index] !== slot) grid.insertBefore(slot, grid.children[index] ?? null);
  }
}
