import { test, expect, openBoard, channel } from './fixtures';

test('regional outages: one sentence, the towns and the local map', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openBoard(page);
  await channel(page, 'power');
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('42 customers are without power.');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'attention');
  await expect(content.locator('.tv-power-count')).toHaveText('42 customers affected');
  await expect(content.locator('.card').filter({ hasText: 'Warren' })).toContainText('12');
  await expect(content.locator('.card').filter({ hasText: 'Bristol' })).toContainText('30');
  await expect(content.locator('.tv-local-map img').first()).toBeAttached();
  await expect(content.locator('.pin')).toHaveCount(2);
  await expect(content.locator('a[href="https://outagemap.rienergy.com/OMAP"]')).toBeVisible();
  await expect(content.locator('iframe')).toHaveCount(0);
  const attribution = await content.locator('.attribution').boundingBox();
  const rail = await page.locator('#tv-radio-dock').boundingBox();
  expect(attribution!.y + attribution!.height).toBeLessThanOrEqual(rail!.y);
});
