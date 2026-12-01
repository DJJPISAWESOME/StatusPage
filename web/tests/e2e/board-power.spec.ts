import { test, expect, openBoard, channel } from './fixtures';

test('regional outages: the official count, towns and the local map', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page);
  await channel(page, 'power');
  const content = page.locator('#tv-content');
  await expect(content.locator('.tv-power-count')).toHaveText('42 customers affected');
  await expect(content).toContainText(/Warren · 12 affected[\s\S]*Bristol · 30 affected/);
  await expect(content.locator('.tv-local-map')).toHaveCount(1);
  await expect(content.locator('.tv-local-map img').first()).toBeAttached();
  await expect(content.locator('.pin')).toHaveCount(2);
  await expect(content.locator('a[href="https://outagemap.rienergy.com/OMAP"]')).toBeVisible();
  await expect(content.locator('iframe')).toHaveCount(0);
  const attribution = await content.locator('.attribution').boundingBox();
  const dock = await page.locator('#tv-radio-dock').boundingBox();
  expect(attribution!.y + attribution!.height).toBeLessThanOrEqual(dock!.y);
});
