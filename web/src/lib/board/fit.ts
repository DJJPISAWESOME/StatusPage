// Keeps a Board page's sentence inside the room it is given. The headline starts at its design
// size and steps down (never below MIN_HEADLINE px) until it fits its line clamp and the block
// fits its box; if it still doesn't, the detail drops to one line and then out. Re-runs when the
// box or the words change. Sizes come from CSS: this only sets --fit (a factor on the headline)
// and data-tight (0, 1 or 2) on the node.
//
// 'box' (the default) fits the sentence to its own box (a page's flexible .say). 'page' is for a
// sentence above a chart: it also counts the whole page overflowing, so on a short screen the
// sentence gives up its detail before the chart is squeezed below its minimum.

/** The smallest headline the Board draws, in CSS pixels. */
export const MIN_HEADLINE = 72;

type Mode = 'box' | 'page';

function overflows(node: HTMLElement, page: HTMLElement | null): boolean {
  // The headline is clamped (two lines, or one on chart pages): a hidden line means too big.
  for (const h of node.querySelectorAll<HTMLElement>('.headline')) {
    const line = parseFloat(getComputedStyle(h).lineHeight) || h.clientHeight;
    if (h.scrollHeight > h.clientHeight + line * 0.3) return true;
  }
  if (page && page.scrollHeight > page.clientHeight + 1) return true;
  // The block as a whole: from the top of its first child to the bottom of its last.
  const kids = [...node.children].filter(k => k.getClientRects().length);
  if (!kids.length) return false;
  const top = Math.min(...kids.map(k => k.getBoundingClientRect().top));
  const bottom = Math.max(...kids.map(k => k.getBoundingClientRect().bottom));
  return bottom - top > node.clientHeight + 1;
}

export function fit(node: HTMLElement, mode: Mode = 'box') {
  let frame = 0;
  let last = '';
  const page = mode === 'page' ? node.closest<HTMLElement>('.page') : null;
  function run() {
    frame = 0;
    if (!node.isConnected || !node.clientHeight) return;
    node.style.setProperty('--fit', '1');
    node.dataset.tight = '0';
    // Narrow screens stack the Board and let it scroll; nothing to fit.
    if (matchMedia('(max-width: 1100px)').matches) return;
    const headline = node.querySelector<HTMLElement>('.headline');
    const base = headline ? parseFloat(getComputedStyle(headline).fontSize) : 0;
    const over = () => overflows(node, page);
    if (over() && base) {
      const floor = Math.min(1, MIN_HEADLINE / base);
      // Largest factor in [floor, 1] that fits, to within 2%.
      let lo = floor,
        hi = 1;
      node.style.setProperty('--fit', String(floor));
      if (!over()) {
        while (hi - lo > 0.02) {
          const mid = (lo + hi) / 2;
          node.style.setProperty('--fit', String(mid));
          if (over()) hi = mid;
          else lo = mid;
        }
      }
      node.style.setProperty('--fit', lo.toFixed(3));
      for (const tight of ['1', '2']) {
        if (!over()) break;
        node.dataset.tight = tight;
      }
    }
    last = `${node.clientWidth}x${node.clientHeight}`;
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(run);
  };
  // Box changes (a resize, a notice narrowing the sentence) and word changes.
  const sizes = new ResizeObserver(() => {
    if (`${node.clientWidth}x${node.clientHeight}` !== last) schedule();
  });
  sizes.observe(node);
  const sentence = node.querySelector('.sentence');
  const widths = new ResizeObserver(schedule);
  if (sentence) widths.observe(sentence, { box: 'content-box' });
  const words = new MutationObserver(schedule);
  words.observe(node, { childList: true, subtree: true, characterData: true });
  // In page mode, the page's other parts arriving or resizing (a chart loading) count too.
  const parts = new MutationObserver(() => {
    widths.disconnect();
    if (sentence) widths.observe(sentence, { box: 'content-box' });
    for (const part of page?.children || []) if (part !== node) widths.observe(part);
    schedule();
  });
  if (page) {
    parts.observe(page, { childList: true });
    for (const part of page.children) if (part !== node) widths.observe(part);
  }
  void document.fonts?.ready.then(schedule);
  schedule();
  return {
    destroy() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      widths.disconnect();
      words.disconnect();
      parts.disconnect();
    }
  };
}
