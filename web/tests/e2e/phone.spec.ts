// The dashboard on a phone (concept C-Phone): no sideways scrolling, the state band with the
// headline, the sections in a bar along the bottom, and every control at least 44px.
import { test, expect, openDashboard } from './fixtures';

/** Visible controls smaller than 44px. Links inside running text are exempt (WCAG 2.5.5). */
function smallTargets(page: import('@playwright/test').Page): Promise<string[]> {
  return page.evaluate(() => {
    const small: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(
      'a[href], button, select, input:not([type=hidden]), summary'
    )) {
      if (el.closest('.sr-only, .skip, [hidden], dialog:not([open])')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(el).visibility === 'hidden') continue;
      const parent = el.parentElement;
      const inline =
        el.tagName === 'A' &&
        getComputedStyle(el).display === 'inline' &&
        !!parent &&
        parent.textContent!.trim().length > el.textContent!.trim().length + 2;
      if (inline) continue;
      if (box.width < 43.5 || box.height < 43.5)
        small.push(
          `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${el.textContent!.trim().slice(0, 24)}" ${Math.round(box.width)}×${Math.round(box.height)}`
        );
    }
    return small;
  });
}

for (const [width, height] of [
  [360, 780],
  [390, 844],
  [430, 932]
]) {
  test.describe(`${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test('no sideways scroll, a state band and a bottom section bar', async ({ page }) => {
      await openDashboard(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const band = page.locator('header.band');
      await expect(band.locator('h1')).toBeVisible();
      expect((await band.locator('h1').boundingBox())!.y).toBeLessThan(height / 2);
      const nav = page.getByRole('navigation', { name: 'Sections' });
      const box = (await nav.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(height);
      expect(box.width).toBe(width);
      // It stays there while the page scrolls, and its links go to the sections.
      await page.mouse.wheel(0, 2000);
      await expect.poll(async () => Math.round((await nav.boundingBox())!.y + box.height)).toBe(height);
      await nav.getByRole('link', { name: 'News' }).click();
      await expect(page).toHaveURL(/#news$/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test('every control is at least 44px', async ({ page }) => {
      await openDashboard(page);
      await expect(page.locator('#news')).toBeVisible();
      await page.waitForLoadState('networkidle').catch(() => {});
      expect(await smallTargets(page)).toEqual([]);
    });
  });
}
