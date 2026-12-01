// Layout checks shared by the Board and phone specs.
import { expect, type Page } from '@playwright/test';

/** Dismisses any Board pop-ups so they don't sit over the page being checked. */
export async function dismissNotices(page: Page): Promise<void> {
  // Pop-ups queue (closings, then a network alarm…), so keep closing until none is left.
  await expect(async () => {
    for (const close of await page.locator('.tv-notice .close').all())
      await close.click({ timeout: 1000 }).catch(() => {});
    await expect(page.locator('.tv-notice')).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

/**
 * What doesn't fit on the Board page on screen: scrolling (page or content area) and visible
 * elements that reach outside the viewport. Screen-reader text, the scrolling ticker and the
 * decorative sky are left out. An empty list means the page fits.
 */
export function boardOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const root = document.documentElement;
    if (root.scrollHeight > innerHeight + 1 || root.scrollWidth > innerWidth + 1)
      problems.push(`page scrolls: ${root.scrollWidth}×${root.scrollHeight}`);
    const content = document.querySelector('#tv-content')!;
    if (content.scrollHeight > content.clientHeight + 1)
      problems.push(`content scrolls by ${content.scrollHeight - content.clientHeight}px`);
    for (const el of document.querySelectorAll('#tv-board *')) {
      if (el.closest('.sr-only, .ticker, .sky')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(el).visibility === 'hidden') continue;
      // A text box squeezed shorter than its one line (clipped, not clamped on purpose).
      const style = getComputedStyle(el);
      if (
        /hidden|clip/.test(style.overflowY) &&
        ['', 'none'].includes(style.getPropertyValue('-webkit-line-clamp')) &&
        !el.children.length &&
        el.scrollHeight > el.clientHeight + 4
      )
        problems.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} is clipped`);
      if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1)
        problems.push(
          `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} at ${Math.round(box.left)},${Math.round(box.top)}–${Math.round(box.right)},${Math.round(box.bottom)}`
        );
    }
    return problems;
  });
}

/** Font size of the page's headline, in CSS pixels. */
export function headlineSize(page: Page): Promise<number> {
  return page.locator('#tv-content h1').evaluate(h => parseFloat(getComputedStyle(h).fontSize));
}

/** Whether two boxes overlap. */
export function intersects(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
