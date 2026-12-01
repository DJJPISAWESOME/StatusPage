import { test, expect, openDashboard, KEV } from './fixtures';

test('vendor news with status, exploited flaws, Patch Tuesday, security, national and local', async ({
  page
}) => {
  await page.route('**/api/kev', route => route.fulfill({ json: KEV }));
  await openDashboard(page);
  const desk = page.locator('#news-desk');
  await expect(desk.locator('.vendor-news')).toContainText(
    /WHAT YOUR VENDORS ANNOUNCED[\s\S]*Google[\s\S]*Jamf[\s\S]*Apple/
  );
  await expect(desk.locator('.news-watch')).toContainText(
    /Exploited flaws in software you run[\s\S]*Google Chrome[\s\S]*you run this/
  );
  await expect(desk.locator('.news-watch')).toContainText('Patch Tuesday');
  await expect(desk.locator('.news-world')).toContainText(
    /Security[\s\S]*National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor/i
  );
  expect(await desk.locator('a[href^="https:"]').count()).toBeGreaterThan(0);
  await expect(desk.locator('a[target=_blank]').first()).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#health .card').filter({ hasText: 'Security' })).toContainText('1 to patch');
});

test('without the CISA catalog the panel says so', async ({ page }) => {
  await page.route('**/api/kev', route => route.fulfill({ status: 503, json: { error: 'down' } }));
  await openDashboard(page);
  await expect(page.locator('#news-desk .news-watch')).toContainText('catalog is unavailable');
});

test('news that never loads says it is unavailable', async ({ page }) => {
  await page.route('**/api/news', route => route.fulfill({ status: 503, json: { error: 'down' } }));
  await openDashboard(page);
  await expect(page.locator('#news-desk')).toContainText('News is unavailable right now');
  await expect(page.locator('#breaking')).toHaveCount(0);
  await expect(page.locator('#news-updated')).toHaveText('Unavailable');
});
