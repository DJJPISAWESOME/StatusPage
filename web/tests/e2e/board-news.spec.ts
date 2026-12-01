import { test, expect, openBoard, channel, KEV } from './fixtures';

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1920, height: 1080 }));

test('an exploited flaw in software you run leads the Signal Desk', async ({ page }) => {
  await page.route('**/api/kev', route => route.fulfill({ json: KEV }));
  await openBoard(page);
  await channel(page, 'news');
  const content = page.locator('#tv-content');
  await expect(content.locator('h1')).toHaveText('Chrome has a flaw that attackers are already using.');
  await expect(content).toContainText('Patch now · in your stack');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-field', 'neutral');
  await expect(content.locator('.mc-breaking')).toContainText(/BREAKING[\s\S]*preview/);
  await expect(content.locator('.mc-related')).toContainText(
    /Status pages[\s\S]*Google Workspace: Operational/i
  );
  await expect(content.locator('.story')).toHaveCount(3);
  await expect(page.locator('#tv-ticker')).toContainText(
    /EXPLOITED · SOFTWARE YOU RUN[\s\S]*Google Chrome · CVE-2026-0001/
  );
});

test('without the catalog, the breaking story leads', async ({ page }) => {
  await page.route('**/api/kev', route => route.fulfill({ status: 503, json: { error: 'down' } }));
  await openBoard(page);
  await channel(page, 'news');
  await expect(page.locator('#tv-content h1')).toHaveText(/browser emergency update/);
  await expect(page.locator('#tv-content')).toContainText('Breaking');
});

test('National & Rhode Island, East Bay first', async ({ page }) => {
  await openBoard(page);
  await channel(page, 'news');
  await page.getByRole('button', { name: '02 National & Rhode Island', exact: true }).click();
  // The East Bay story leads; the cards carry the rest without repeating it.
  await expect(page.locator('#tv-content h1')).toContainText('Warren harbor');
  const columns = page.locator('#tv-content .mc-world-columns');
  await expect(columns).toContainText(/Rhode Island[\s\S]*Providence[\s\S]*National[\s\S]*winter storm/i);
  await expect(columns).not.toContainText('Warren harbor');
});

test('the ticker carries breaking, vendor, national and Rhode Island headlines', async ({ page }) => {
  await openBoard(page);
  await expect(page.locator('#tv-ticker')).toContainText(
    /BREAKING[\s\S]*Your status page · Google Workspace: Operational[\s\S]*VENDOR NEWS[\s\S]*NATIONAL[\s\S]*RHODE ISLAND/
  );
});
