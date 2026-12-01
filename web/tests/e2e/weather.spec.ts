import { test, expect, openDashboard } from './fixtures';

test('local weather, the AI model chart, the 7-day outlook and sky details', async ({ page }) => {
  await openDashboard(page);
  await expect(page.locator('#location-name')).toContainText('Providence');
  await expect(page.locator('#health .card').filter({ hasText: 'Providence' })).toContainText(
    /\d+° partly cloudy[\s\S]*air 32 · good/i
  );
  // ECharts draws the model comparison as SVG.
  await expect(page.locator('#forecast-chart svg path').first()).toBeAttached();
  await page.locator('#forecast summary').click();
  await expect(page.locator('#forecast-table tbody tr')).toHaveCount(17);
  await expect(page.locator('#daily-forecast .daily-row')).toHaveCount(7);
  await expect(page.locator('#sky-panel')).toContainText(/Sunrise[\s\S]*Sunset[\s\S]*Daylight/);
});

test('a chosen city is kept; IP location can be restored', async ({ page }) => {
  await openDashboard(page);
  await page.locator('#location-button').click();
  await page.locator('#place-query').fill('Newport');
  await page.locator('#place-form button').click();
  await page.locator('.place-result').click();
  await expect(page.locator('#location-name')).toContainText('Newport');
  await page.reload();
  await expect(page.locator('#location-name')).toContainText('Newport');
  await page.locator('#location-button').click();
  await page.locator('#use-ip').click();
  await expect(page.locator('#location-name')).toContainText('Providence');
});

test('a failed forecast says so instead of showing stale numbers', async ({ page }) => {
  await page.route('**/api/weather?**', route => route.fulfill({ status: 503, json: { error: 'down' } }));
  await openDashboard(page);
  await expect(page.locator('#health .card').filter({ hasText: 'Providence' })).toContainText('Unavailable');
  await expect(page.locator('#forecast-chart')).toContainText('Forecast unavailable');
  await expect(page.locator('#weather-alerts')).toContainText('NWS alerts could not be checked');
});
