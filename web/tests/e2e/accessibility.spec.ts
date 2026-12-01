import { test, expect, openDashboard, openBoard, channel, axe } from './fixtures';

// Each check runs on its own page: Firefox 15x can crash the tab when axe runs over a page that
// has been through several of these interactions (a browser bug, not a page error).
test('dashboard with live diagnostics has no WCAG 2.1 AA violations', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#diagnostics').scrollIntoViewIfNeeded();
  await page.locator('#diagnostics .diag-facts').waitFor();
  expect(await axe(page)).toEqual([]);
});

test('dashboard in the light theme, with history loaded, has no violations', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#theme').click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('#history-refresh').click();
  await expect(page.locator('#history-results')).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test('dialogs have no violations and close with Escape', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#settings-button').click();
  expect(await axe(page, '#settings-dialog')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await page.locator('.service-open').first().click();
  expect(await axe(page, '#service-dialog')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.locator('#location-button').click();
  expect(await axe(page, '#location-dialog')).toEqual([]);
});

test('every Board page has no violations', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openBoard(page);
  await page.getByRole('button', { name: 'Dismiss closings', exact: true }).click();
  for (const id of ['services', 'weather', 'power', 'network', 'news']) {
    if (id !== 'services') await channel(page, id);
    const segments = page.locator(`[data-tv-channel=${id}] .tv-channel-segment`);
    const count = Math.min(await segments.count(), 5);
    for (let i = 0; i < count; i++) {
      await segments.nth(i).click();
      await page.waitForTimeout(150);
      expect({ page: `${id} ${i + 1}`, violations: await axe(page) }).toEqual({
        page: `${id} ${i + 1}`,
        violations: []
      });
    }
  }
});

test('keyboard: skip link, focus ring targets and channel buttons', async ({ page }) => {
  await openDashboard(page);
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
  await page.locator('#board').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#tv-board')).toBeVisible();
  await page.getByRole('button', { name: 'Show news channel', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#tv-board')).toHaveAttribute('data-scene', 'news');
});
