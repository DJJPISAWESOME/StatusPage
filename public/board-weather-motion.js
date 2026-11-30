// A forecast column opens from its right edge. A wide report panel (including
// each daily forecast row on a small screen) opens from the top instead. Both
// hinges keep the moving face within its grid cell and the text fully opaque.
export function weatherCardEntrance(card, index) {
  if (!card.matches('.tv-hour, .mc-day, .mc-local > section')) return null;
  const conditions = card.matches('.mc-local > section');
  const topHinge = conditions || (card.matches('.mc-day') && matchMedia('(max-width: 1000px)').matches);
  const axis = topHinge ? 'X' : 'Y';
  const angle = conditions ? 25 : 47;
  const side = topHinge ? '0 -3px' : '3px 0';
  const origin = topHinge ? 'center top' : 'right center';
  return {
    frames: [
      {
        transform: `perspective(960px) rotate${axis}(-${angle}deg)`,
        transformOrigin: origin,
        boxShadow: `inset ${side} 0 color-mix(in srgb, var(--mc-accent) 65%, transparent)`
      },
      {
        transform: `perspective(960px) rotate${axis}(0deg)`,
        transformOrigin: origin,
        boxShadow: `inset ${side} 0 transparent`
      }
    ],
    timing: {
      duration: conditions ? 560 : 655,
      delay: Math.min(index, 7) * 52,
      easing: 'cubic-bezier(0.22, 0.66, 0.31, 1)'
    }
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
