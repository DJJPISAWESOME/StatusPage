import { test, expect, openDashboard } from './fixtures';

test('three stations, The River by default; play and stop the same audio element', async ({ page }) => {
  await openDashboard(page);
  expect(await page.locator('#station option').count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('#station')).toHaveValue('river');
  await page.locator('#radio-play').click();
  await expect(page.locator('#radio-play')).toHaveAttribute('aria-label', 'Stop radio');
  await expect
    .poll(() => page.evaluate(() => !(document.getElementById('audio') as HTMLAudioElement).paused))
    .toBe(true);
  // The audio element lives outside the app root.
  expect(await page.evaluate(() => document.getElementById('audio')!.closest('#app'))).toBeNull();
  await page.locator('#radio-play').click();
  await expect(page.locator('#radio-play')).toHaveAttribute('aria-label', 'Play radio');
  await expect(page.locator('#radio-state')).toHaveText('Stopped');
  expect(await page.evaluate(() => (document.getElementById('audio') as HTMLAudioElement).paused)).toBe(true);
});

test('station and volume are remembered', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#station').selectOption('wror');
  await page.locator('#volume').fill('0.7');
  await page.reload();
  await expect(page.locator('#station')).toHaveValue('wror');
  await expect(page.locator('#volume')).toHaveValue('0.7');
  await expect(page.locator('#station-site')).toHaveAttribute('href', 'https://wror.com/');
});

test('the radio moves into the Board dock and back', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#board').click();
  await expect(page.locator('#tv-radio-dock #station')).toBeVisible();
  await page.locator('#station').selectOption({ index: 1 });
  await expect(page.locator('#tv-radio-dock #radio-state')).toBeVisible();
  await page.locator('#tv-exit').click();
  await expect(page.locator('#tv-board')).toHaveCount(0);
  await expect(page.locator('#station')).toHaveValue('wror');
  await expect(page.locator('audio')).toHaveCount(1);
});
