import { test, expect, openBoard, channel } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('the tech front page with breaking news and the vendor’s status page', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'news');
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('The Signal Desk');
  await expect(content.locator('.mc-lead h2')).toBeVisible();
  await expect(content.locator('.mc-breaking')).toContainText(/BREAKING[\s\S]*preview/);
  await expect(content.locator('.mc-related')).toContainText(/Status pages[\s\S]*Google Workspace: Operational/i);
  await expect(content.locator('.mc-section')).toHaveCount(4);
});

test('National & Rhode Island, East Bay first', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'news');
  await page.getByRole('button', { name: '02 National & Rhode Island', exact: true }).click();
  await expect(page.locator('#tv-content .mc-world-columns')).toContainText(
    /National[\s\S]*winter storm[\s\S]*Rhode Island[\s\S]*Warren harbor[\s\S]*East Bay/i
  );
});

test('the ticker carries breaking, tech, national and Rhode Island headlines', async ({ page }) => {
  await openBoard(page);
  const ticker = page.locator('#tv-ticker');
  await expect(ticker).toContainText(/BREAKING[\s\S]*Your status page · Google Workspace: Operational[\s\S]*TECH NEWS[\s\S]*NATIONAL[\s\S]*RHODE ISLAND/);
});
