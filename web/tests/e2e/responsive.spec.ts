import { test, expect, openDashboard, channel } from './fixtures';

const noSideScroll = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const [width, height] of [
  [1920, 1080],
  [1366, 768],
  [390, 844]
]) {
  test(`dashboard and Board fit ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDashboard(page);
    expect(await noSideScroll(page)).toBe(true);
    if (width < 900) await expect(page.locator('#mobile-theme')).toBeVisible();
    await page.locator('#board').click();
    for (const id of ['services', 'weather', 'network', 'news']) {
      await channel(page, id);
      expect(await noSideScroll(page)).toBe(true);
    }
    if (width === 1920) {
      // At the design size every page fits without scrolling inside the content area.
      for (const id of ['services', 'weather', 'network', 'news']) {
        await channel(page, id);
        const fits = await page.locator('#tv-content').evaluate(el => el.scrollHeight <= el.clientHeight + 1);
        expect({ id, fits }).toEqual({ id, fits: true });
      }
    }
  });
}

test('a 4K screen scales the Board up uniformly', async ({ page }) => {
  await page.setViewportSize({ width: 3840, height: 2160 });
  await openDashboard(page);
  await page.locator('#board').click();
  await expect(page.locator('#tv-board')).toBeVisible();
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scale', '2');
  // Scaled, the frame still covers the screen exactly.
  const box = await page.locator('#tv-board').boundingBox();
  expect(Math.round(box!.width)).toBe(3840);
  expect(Math.round(box!.height)).toBe(2160);
});
