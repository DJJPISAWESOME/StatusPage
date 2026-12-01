import { test, expect, openDashboard } from './fixtures';

test('the Signal Desk: lead, watch list, four sections and national and local news', async ({ page }) => {
  await openDashboard(page);
  const desk = page.locator('#news-desk');
  await expect(desk.locator('.news-lead')).toBeVisible();
  await expect(desk.locator('.news-sections .news-column')).toHaveCount(4);
  await expect(desk.locator('.news-world')).toContainText(/National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor/i);
  await expect(desk.locator('.news-watch')).toContainText('Patch Tuesday');
  expect(await desk.locator('a[href^="https:"]').count()).toBeGreaterThan(0);
  await expect(desk.locator('a[target=_blank]').first()).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#news-updated')).toContainText('Updated');
});

test('news that never loads says it is unavailable', async ({ page }) => {
  await page.route('**/api/news', route => route.fulfill({ status: 503, json: { error: 'down' } }));
  await openDashboard(page);
  await expect(page.locator('#news-desk')).toContainText('News is unavailable right now');
  await expect(page.locator('#breaking')).toHaveCount(0);
  await expect(page.locator('#news-updated')).toHaveText('Unavailable');
});
